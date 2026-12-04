// The only module that writes a project's record: hub.json, plan.json, questions.json and .written.
// Every write for one project goes through one in-process queue; reads do not queue.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { projectDir, readJson, writeJsonAtomic, snapshot } from './state.mjs';
import { emptyPlan, validatePlan, applyChanges, diffPlans, today, STATUSES } from './plan.mjs';
import { findConflicts } from './conflicts.mjs';

const queues = new Map();

// Run fn after every earlier write on this project; a failure does not stop the next one.
function queued(name, fn) {
  const tail = queues.get(name) || Promise.resolve();
  const run = tail.then(fn);
  const next = run.catch(() => {});
  queues.set(name, next);
  next.then(() => { if (queues.get(name) === next) queues.delete(name); });
  return run;
}

const files = (name, env) => {
  const dir = projectDir(name, env);
  return { dir, hub: path.join(dir, 'hub.json'), plan: path.join(dir, 'plan.json'), questions: path.join(dir, 'questions.json'), written: path.join(dir, '.written'), history: path.join(dir, '.history') };
};

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const exists = (file) => fs.existsSync(file);
const uniqueId = (prefix, taken) => {
  const base = `${prefix}-${Date.now().toString(36)}`;
  let id = base, n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
};
const readQuestions = (f) => (exists(f.questions) ? readJson(f.questions) : []);
const noteWritten = (f) => fs.writeFileSync(f.written, sha(f.plan) + '\n', { mode: 0o600 });

// Newest snapshot's plan, or null.
function newestSnapshot(f) {
  let names;
  try { names = fs.readdirSync(f.history); } catch { return null; }
  names.sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  for (const n of names.reverse()) {
    try {
      const plan = readJson(path.join(f.history, n, 'plan.json'));
      if (!validatePlan(plan).length) return { name: n, plan };
    } catch { /* try an older one */ }
  }
  return null;
}

// Read plan.json: { plan, problems, exists }. A bad file gives the last good plan and says why.
function loadPlan(f) {
  if (!exists(f.plan)) return { plan: emptyPlan(), problems: [], exists: false };
  let plan, problems;
  try {
    plan = readJson(f.plan);
    problems = validatePlan(plan).map((p) => `plan.json: ${p}`);
  } catch (e) {
    problems = [`plan.json cannot be used: ${e.message}`];
  }
  if (!problems.length) return { plan, problems, exists: true };
  const good = newestSnapshot(f);
  return { plan: good ? good.plan : emptyPlan(), problems, exists: true, bad: true };
}

function summarize(diff) {
  const t = (x) => `${x.kind} ${x.id}${x.title ? ` (${x.title})` : ''}`;
  const parts = [
    ...diff.added.map((x) => `added ${t(x)}`),
    ...diff.changed.map((x) => `changed ${t(x)}: ${x.fields.join(', ')}`),
    ...diff.removed.map((x) => `removed ${t(x)}`),
  ];
  return parts.join('; ');
}

export async function readRecord(name, env = process.env) {
  const f = files(name, env);
  const settings = readJson(f.hub);
  const { plan, problems, bad } = loadPlan(f);
  const questions = readQuestions(f);
  let outside = null;
  if (!bad && exists(f.plan) && exists(f.written)) {
    if (sha(f.plan) !== fs.readFileSync(f.written, 'utf8').trim()) {
      const snap = newestSnapshot(f);
      outside = { summary: summarize(diffPlans(snap ? snap.plan : emptyPlan(), plan)) || 'The file was rewritten with no change to goals or steps', since: fs.statSync(f.plan).mtime.toISOString() };
    }
  }
  return { settings, plan, questions, problems, outside };
}

export function askQuestion(name, { question, recommendation, changes = [], by = 'Claude Code' } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    if (typeof question !== 'string' || !question.trim()) return { ok: false, problems: ['The question has no words'] };
    const { plan, problems: planProblems } = loadPlan(f);
    if (planProblems.length) return { ok: false, problems: planProblems };
    const checked = applyChanges(plan, changes);
    if (checked.problems.length) return { ok: false, problems: checked.problems };
    const list = readQuestions(f);
    const id = uniqueId('q', new Set(list.map((q) => q.id)));
    list.push({ id, asked: new Date().toISOString(), by: by || 'Claude Code', question, recommendation, changes });
    writeJsonAtomic(f.questions, list);
    return { ok: true, id };
  });
}

const touchedBy = (q) => [...new Set((q.changes || []).map((c) => c && c.id).filter(Boolean))];

export function approve(name, { id, note } = {}, ctx, env = process.env) {
  const { map = null, prs = {} } = ctx || {};
  return queued(name, () => {
    const f = files(name, env);
    const settings = readJson(f.hub);
    const list = readQuestions(f);
    const q = list.find((x) => x.id === id);
    if (!q) return { ok: false, problems: [`There is no open question ${id}`] };
    const { plan: current, problems: planProblems } = loadPlan(f);
    if (planProblems.length) return { ok: false, problems: planProblems };
    const at = new Date().toISOString();
    const applied = applyChanges(current, q.changes, { by: settings.person, at });
    if (applied.problems.length) return { ok: false, problems: applied.problems.map((p) => `${p} (question ${q.id})`) };
    const warnings = findConflicts({
      ratified: current, draft: applied.plan, map, prs, today: today(settings.timeZone),
      otherQuestions: list.filter((x) => x.id !== q.id).map((x) => ({ id: x.id, touchedIds: touchedBy(x) })),
    }).map((c) => c.message);
    const ruling = {
      id: uniqueId('r', new Set(current.rulings.map((r) => r.id))), at, by: settings.person,
      question: q.question, recommendation: q.recommendation,
      answer: (typeof note === 'string' && note.trim()) || 'Approved', changes: q.changes, warnings,
    };
    const next = { ...applied.plan, rulings: [...applied.plan.rulings, ruling] };
    const bad = validatePlan(next);
    if (bad.length) return { ok: false, problems: bad };
    if (!exists(f.plan)) writeJsonAtomic(f.plan, emptyPlan());
    takeSnapshot(name, f, env);
    writeJsonAtomic(f.plan, next);
    writeJsonAtomic(f.questions, list.filter((x) => x.id !== q.id));
    noteWritten(f);
    return { ok: true, ruling };
  });
}

// Never give two snapshots the same millisecond name: the second would overwrite the first.
function takeSnapshot(name, f, env) {
  let names = [];
  try { names = fs.readdirSync(f.history); } catch { /* none yet */ }
  while (names.includes(Date.now().toString(36))) { /* wait out the millisecond */ }
  return snapshot(name, env);
}

export function decline(name, { id } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const list = readQuestions(f);
    if (!list.some((x) => x.id === id)) return { ok: false };
    writeJsonAtomic(f.questions, list.filter((x) => x.id !== id));
    return { ok: true };
  });
}

export function undoLast(name, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const settings = readJson(f.hub);
    const { plan: current, problems } = loadPlan(f);
    if (problems.length) return { ok: false, error: problems.join('; ') };
    const snap = newestSnapshot(f);
    if (!snap) return { ok: false, error: 'There is nothing to undo' };
    const d = diffPlans(current, snap.plan);
    const changes = [
      ...d.added.map((x) => ({ op: 'add', kind: x.kind, id: x.id })),
      ...d.changed.map((x) => ({ op: 'update', kind: x.kind, id: x.id, fields: x.fields })),
      ...d.removed.map((x) => ({ op: 'remove', kind: x.kind, id: x.id })),
    ];
    const ruling = {
      id: uniqueId('r', new Set(current.rulings.map((r) => r.id))), at: new Date().toISOString(), by: settings.person,
      question: 'Undo the last ruling', answer: 'Undone', changes, warnings: [],
    };
    const next = { goals: snap.plan.goals, steps: snap.plan.steps, rulings: [...current.rulings, ruling] };
    const bad = validatePlan(next);
    if (bad.length) return { ok: false, error: bad.join('; ') };
    takeSnapshot(name, f, env); // keep what is being undone
    writeJsonAtomic(f.plan, next);
    noteWritten(f);
    return { ok: true, ruling };
  });
}

export function setStatus(name, { step, status, note, now = new Date() } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const settings = readJson(f.hub);
    if (!STATUSES.includes(status)) return { ok: false, problems: [`"${status}" is not a status (use ${STATUSES.join(', ')})`] };
    const { plan, problems } = loadPlan(f);
    if (problems.length) return { ok: false, problems };
    const s = plan.steps.find((x) => x.id === step);
    if (!s) return { ok: false, problems: [`Step ${step} does not exist`] };
    const n = typeof note === 'string' ? note.trim() : '';
    s.history = { ...(s.history || {}), [today(settings.timeZone, now)]: n ? `${status} (${n})` : status };
    const bad = validatePlan(plan);
    if (bad.length) return { ok: false, problems: bad };
    writeJsonAtomic(f.plan, plan);
    noteWritten(f);
    return { ok: true };
  });
}

export function setAssistant(name, { enabled } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const settings = readJson(f.hub);
    const on = enabled === true;
    const at = new Date().toISOString();
    const { plan, problems } = loadPlan(f);
    if (problems.length) return { ok: false, problems };
    const ruling = {
      id: uniqueId('r', new Set(plan.rulings.map((r) => r.id))), at, by: settings.person,
      question: on ? 'Enable Claude Code for this project' : 'Turn Claude Code off for this project',
      answer: on ? 'Enabled' : 'Turned off', changes: [], warnings: [],
    };
    const assistant = { ...(settings.assistant || {}), enabled: on };
    if (on) { assistant.enabledBy = settings.person; assistant.enabledAt = at; }
    // the ruling first: if it fails, the switch stays as it was
    writeJsonAtomic(f.plan, { ...plan, rulings: [...plan.rulings, ruling] });
    noteWritten(f);
    writeJsonAtomic(f.hub, { ...settings, assistant });
    return { ok: true, ruling };
  });
}
