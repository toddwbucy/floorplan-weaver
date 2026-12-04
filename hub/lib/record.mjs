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
  return { dir, hub: path.join(dir, 'hub.json'), plan: path.join(dir, 'plan.json'), questions: path.join(dir, 'questions.json'), written: path.join(dir, '.written'), baseline: path.join(dir, '.written.json'), history: path.join(dir, '.history') };
};

const exists = (file) => fs.existsSync(file);
const hashText = (text) => crypto.createHash('sha256').update(text).digest('hex');
const sha = (file) => hashText(fs.readFileSync(file));
const uniqueId = (prefix, taken) => {
  const base = `${prefix}-${Date.now().toString(36)}`;
  let id = base, n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
};
const readQuestions = (f) => (exists(f.questions) ? readJson(f.questions) : []);
const lastHash = (f) => (exists(f.written) ? fs.readFileSync(f.written, 'utf8').trim() : null);

// Write plan.json, keep an exact copy as the baseline (.written.json), and note the hash of the text written.
function writePlan(f, plan) {
  const text = JSON.stringify(plan, null, 2) + '\n';
  writeJsonAtomic(f.plan, plan);
  writeJsonAtomic(f.baseline, plan);
  fs.writeFileSync(f.written, hashText(text) + '\n', { mode: 0o600 });
}

// The plan as the hub last wrote it, or null.
function readBaseline(f) {
  try {
    const plan = readJson(f.baseline);
    return validatePlan(plan).length ? null : plan;
  } catch { return null; }
}

const snapshotPlan = (f, snap) => {
  try {
    const plan = readJson(path.join(f.history, snap, 'plan.json'));
    return validatePlan(plan).length ? null : plan;
  } catch { return null; }
};

// Read plan.json: { plan, problems, exists, bad }. A bad or missing-after-writing file gives the last written plan and says why.
function loadPlan(f) {
  if (!exists(f.plan)) {
    if (!exists(f.written)) return { plan: emptyPlan(), problems: [], exists: false };
    return { plan: readBaseline(f) || emptyPlan(), problems: ['plan.json is missing, though the hub wrote one before'], exists: false, bad: true };
  }
  let plan, problems;
  try {
    plan = readJson(f.plan);
    problems = validatePlan(plan).map((p) => `plan.json: ${p}`);
  } catch (e) {
    problems = [`plan.json cannot be used: ${e.message}`];
  }
  if (!problems.length) return { plan, problems, exists: true };
  return { plan: readBaseline(f) || emptyPlan(), problems, exists: true, bad: true };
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

// A change made outside a ruling, as words, or null when plan.json is as the hub wrote it.
function pendingOutside(f, current) {
  const last = lastHash(f);
  if (!last || !exists(f.plan) || sha(f.plan) === last) return null;
  const base = readBaseline(f);
  return summarize(diffPlans(base || emptyPlan(), current)) || 'The file was rewritten with no change to goals or steps';
}

const personProblem = (settings) => (typeof settings.person === 'string' && settings.person.trim() ? null : 'hub.json does not say who the person is, so nothing can be recorded');
const personOf = (settings) => settings.person.trim();

export async function readRecord(name, env = process.env) {
  const f = files(name, env);
  const settings = readJson(f.hub);
  const { plan, problems, bad } = loadPlan(f);
  const questions = readQuestions(f);
  let outside = null;
  if (!bad) {
    const summary = pendingOutside(f, plan);
    if (summary) outside = { summary, since: fs.statSync(f.plan).mtime.toISOString() };
  }
  return { settings, plan, questions, problems, outside };
}

// Reads hub.json fresh and refuses when it does not say who the person is.
function settingsFor(f) {
  const settings = readJson(f.hub);
  return { settings, problem: personProblem(settings) };
}

export function askQuestion(name, { question, recommendation, changes = [], by = 'Claude Code' } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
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

// The changes as they were written to the plan: a block carries the stamped by and at.
function stampedChanges(changes, plan) {
  return (changes || []).map((c) => {
    if (!c || !c.value || !c.value.block) return c;
    const item = (plan[c.kind === 'goal' ? 'goals' : 'steps'] || []).find((x) => x.id === c.id);
    return item && item.block ? { ...c, value: { ...c.value, block: item.block } } : c;
  });
}

export function approve(name, { id, note } = {}, ctx, env = process.env) {
  const { map = null, prs = {} } = ctx || {};
  return queued(name, () => {
    const f = files(name, env);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const list = readQuestions(f);
    const q = list.find((x) => x.id === id);
    if (!q) return { ok: false, problems: [`There is no open question ${id}`] };
    const { plan: current, problems: planProblems } = loadPlan(f);
    if (planProblems.length) return { ok: false, problems: planProblems };
    const at = new Date().toISOString();
    const person = personOf(settings);
    const applied = applyChanges(current, q.changes, { by: person, at });
    if (applied.problems.length) return { ok: false, problems: applied.problems.map((p) => `${p} (question ${q.id})`) };
    const warnings = findConflicts({
      ratified: current, draft: applied.plan, map, prs, today: today(settings.timeZone),
      otherQuestions: list.filter((x) => x.id !== q.id).map((x) => ({ id: x.id, touchedIds: touchedBy(x) })),
    }).map((c) => c.message);
    const outside = pendingOutside(f, current);
    const ruling = {
      id: uniqueId('r', new Set(current.rulings.map((r) => r.id))), at, by: person,
      question: q.question, recommendation: q.recommendation,
      answer: (typeof note === 'string' && note.trim()) || 'Approved', changes: stampedChanges(q.changes, applied.plan), warnings, outside,
    };
    const next = { ...applied.plan, rulings: [...applied.plan.rulings, ruling] };
    const bad = validatePlan(next);
    if (bad.length) return { ok: false, problems: bad };
    if (!exists(f.plan)) writePlan(f, emptyPlan());
    const before = takeSnapshot(name, f, env);
    if (q.changes && q.changes.length) ruling.before = before;
    writePlan(f, next);
    writeJsonAtomic(f.questions, list.filter((x) => x.id !== q.id));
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
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const list = readQuestions(f);
    if (!list.some((x) => x.id === id)) return { ok: false };
    writeJsonAtomic(f.questions, list.filter((x) => x.id !== id));
    return { ok: true };
  });
}

const stamp = (iso, timeZone) => {
  const d = new Date(iso);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return `${today(timeZone, d)} ${time}`;
};

// An env passed where the options go (the old undoLast(name, env)): its keys are setting names like FLOORPLAN_HUB_STATE.
const looksLikeEnv = (v) => !!v && typeof v === 'object' && !Object.hasOwn(v, 'ruling') && Object.keys(v).some((k) => /^[A-Z][A-Z0-9_]*$/.test(k));

export const NEWER_RULING = 'A newer ruling came after this one, so it cannot be undone from here.';

/**
 * undoLast(name, { ruling }?, env): undoes the newest ruling that changed the plan and is not undone yet.
 * With ruling (an id), only when that is the one: otherwise it refuses and writes nothing, so a page undoes only
 * the ruling it names. undoLast(name, env) still works.
 */
export function undoLast(name, opts = {}, env) {
  if (env === undefined) {
    if (looksLikeEnv(opts)) { env = opts; opts = {}; } else env = process.env;
  }
  const want = opts && typeof opts.ruling === 'string' ? opts.ruling : null;
  return queued(name, () => {
    const f = files(name, env);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, error: problem };
    const { plan: current, problems } = loadPlan(f);
    if (problems.length) return { ok: false, error: problems.join('; ') };
    const undone = new Set(current.rulings.map((r) => r.undoes).filter(Boolean));
    const target = [...current.rulings].reverse().find((r) => r.before && !undone.has(r.id));
    if (!target && !want) return { ok: false, error: 'There is no ruling to undo.' };
    if (want && (!target || target.id !== want)) return { ok: false, error: NEWER_RULING };
    const snap = snapshotPlan(f, target.before);
    if (!snap) return { ok: false, error: `The saved copy from before that ruling (${target.before}) is gone, so it cannot be undone.` };
    // goals and steps come back; each step still present keeps its daily log
    const now = new Map(current.steps.map((s) => [s.id, s]));
    const steps = snap.steps.map((s) => (now.has(s.id) ? { ...s, history: now.get(s.id).history || {} } : s));
    const restored = { goals: snap.goals, steps };
    const d = diffPlans(current, restored);
    const changes = [
      ...d.added.map((x) => ({ op: 'add', kind: x.kind, id: x.id })),
      ...d.changed.map((x) => ({ op: 'update', kind: x.kind, id: x.id, fields: x.fields })),
      ...d.removed.map((x) => ({ op: 'remove', kind: x.kind, id: x.id })),
    ];
    const ruling = {
      id: uniqueId('r', new Set(current.rulings.map((r) => r.id))), at: new Date().toISOString(), by: personOf(settings),
      question: `Undo the ruling of ${stamp(target.at, settings.timeZone)}: ${target.question}`,
      answer: 'Undone', undoes: target.id, changes, warnings: [], outside: pendingOutside(f, current),
    };
    const next = { ...restored, rulings: [...current.rulings, ruling] };
    const bad = validatePlan(next);
    if (bad.length) return { ok: false, error: bad.join('; ') };
    takeSnapshot(name, f, env); // keep what is being undone
    writePlan(f, next);
    return { ok: true, ruling };
  });
}

export function setStatus(name, { step, status, note, now = new Date() } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    if (!STATUSES.includes(status)) return { ok: false, problems: [`"${status}" is not a status (use ${STATUSES.join(', ')})`] };
    const { plan, problems } = loadPlan(f);
    if (problems.length) return { ok: false, problems };
    const s = plan.steps.find((x) => x.id === step);
    if (!s) return { ok: false, problems: [`Step ${step} does not exist`] };
    const n = typeof note === 'string' ? note.trim() : '';
    const date = today(settings.timeZone, now);
    const text = n ? `${status} (${n})` : status;
    const pending = pendingOutside(f, plan);
    s.history = { ...(s.history || {}), [date]: text };
    const bad = validatePlan(plan);
    if (bad.length) return { ok: false, problems: bad };
    if (!pending) { writePlan(f, plan); return { ok: true }; }
    // a hand edit is still waiting for a ruling: the baseline takes the status entry too, so only the hand edit stays flagged
    const base = readBaseline(f);
    writeJsonAtomic(f.plan, plan);
    if (base) {
      const bs = base.steps.find((x) => x.id === step);
      if (bs) { bs.history = { ...(bs.history || {}), [date]: text }; writeJsonAtomic(f.baseline, base); }
    }
    return { ok: true };
  });
}

export function setAssistant(name, { enabled } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const on = enabled === true;
    const at = new Date().toISOString();
    const person = personOf(settings);
    const { plan, problems } = loadPlan(f);
    if (problems.length) return { ok: false, problems };
    const ruling = {
      id: uniqueId('r', new Set(plan.rulings.map((r) => r.id))), at, by: person,
      question: on ? 'Enable Claude Code for this project' : 'Turn Claude Code off for this project',
      answer: on ? 'Enabled' : 'Turned off', changes: [], warnings: [], outside: pendingOutside(f, plan),
    };
    const next = { ...plan, rulings: [...plan.rulings, ruling] };
    const bad = validatePlan(next);
    if (bad.length) return { ok: false, problems: bad };
    const assistant = { ...(settings.assistant || {}), enabled: on };
    if (on) { assistant.enabledBy = person; assistant.enabledAt = at; }
    // the ruling first: if it fails, the switch stays as it was
    writePlan(f, next);
    writeJsonAtomic(f.hub, { ...settings, assistant });
    return { ok: true, ruling };
  });
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isSessionId = (v) => typeof v === 'string' && SESSION_ID.test(v);

/** setSessionId(name, id, env): saves the Claude Code session id in hub.json. Only a session id is accepted. */
export function setSessionId(name, id, env = process.env) {
  return queued(name, () => {
    if (!isSessionId(id)) return { ok: false, error: `"${id}" is not a session id` };
    const f = files(name, env);
    const settings = readJson(f.hub);
    writeJsonAtomic(f.hub, { ...settings, sessionId: id });
    return { ok: true };
  });
}

/**
 * createRecord(name, settings, env): writes a new project's hub.json and an empty plan.json. The project's
 * folder must already be there (the caller made it to claim the name) and hold no hub.json yet.
 */
export function createRecord(name, settings, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    if (exists(f.hub)) return { ok: false, error: `There is already a project named "${name}".` };
    writePlan(f, emptyPlan());
    writeJsonAtomic(f.hub, settings);
    return { ok: true };
  });
}
