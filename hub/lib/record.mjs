// @ts-check
// The only module that writes a project's record: hub.json, plan.json, questions.json and .written.
// Every write for one project goes through one in-process queue; reads do not queue.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { projectDir, readJson, readSettings, settingsProblem, writeJsonAtomic, snapshot, messageOf } from './state.mjs';
import { emptyPlan, validatePlan, applyChanges, diffPlans, today, STATUSES, SCHEMA_VERSION } from './plan.mjs';
import { findConflicts } from './conflicts.mjs';

/** @typedef {import('./state.mjs').Env} Env */
/** @typedef {import('../types.js').Settings} Settings */
/** @typedef {import('../types.js').Plan} Plan */
/** @typedef {import('../types.js').Ruling} Ruling */
/** @typedef {import('../types.js').Question} Question */
/** @typedef {import('../types.js').QuestionBody} QuestionBody */
/** @typedef {import('../types.js').ApproveBody} ApproveBody */
/** @typedef {import('../types.js').StatusBody} StatusBody */
/** @typedef {import('../types.js').UndoBody} UndoBody */
/** @typedef {import('../types.js').AssistantBody} AssistantBody */
/** @typedef {import('../types.js').Change} Change */
/** @typedef {import('../types.js').Diff} Diff */
/** @typedef {import('../types.js').Principal} Principal */
/** @typedef {import('../types.js').RecordRead} RecordRead */
/** @typedef {import('../types.js').MapLookup} MapLookup */
/** @typedef {import('../types.js').LinkedPr} LinkedPr */
/** @typedef {import('../types.js').WriteResult} WriteResult */
/** @typedef {import('../types.js').AskResult} AskResult */
/** @typedef {import('../types.js').RulingResult} RulingResult */
/** @typedef {import('../types.js').WriteRefusal} WriteRefusal */

/** @type {Map<string, Promise<unknown>>} */
const queues = new Map();

/**
 * Run fn after every earlier write on this project; a failure does not stop the next one.
 * @template T
 * @param {string} name
 * @param {() => T | Promise<T>} fn
 * @returns {Promise<T>}
 */
function queued(name, fn) {
  const tail = queues.get(name) || Promise.resolve();
  const run = tail.then(fn);
  const next = run.catch(() => {});
  queues.set(name, next);
  next.then(() => { if (queues.get(name) === next) queues.delete(name); });
  return run;
}

/**
 * @param {string} name
 * @param {Env} env
 */
const files = (name, env) => {
  const dir = projectDir(name, env);
  return { dir, hub: path.join(dir, 'hub.json'), plan: path.join(dir, 'plan.json'), questions: path.join(dir, 'questions.json'), written: path.join(dir, '.written'), baseline: path.join(dir, '.written.json'), history: path.join(dir, '.history') };
};

/** @typedef {ReturnType<typeof files>} Files */

/** @param {string} file */
const exists = (file) => fs.existsSync(file);
/** @param {string | Buffer} text */
const hashText = (text) => crypto.createHash('sha256').update(text).digest('hex');
/** @param {string} file */
const sha = (file) => hashText(fs.readFileSync(file));
/**
 * @param {string} prefix
 * @param {Set<string>} taken
 */
const uniqueId = (prefix, taken) => {
  const base = `${prefix}-${Date.now().toString(36)}`;
  let id = base, n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
};
/** Words, or nothing (older questions were written with null). @param {unknown} v */
const optionalWords = (v) => v === undefined || v === null || typeof v === 'string';
/**
 * Whether an entry of questions.json is a question the hub can show: an object with an id and words, and a list of
 * changes (each change is checked when it is applied).
 * @param {unknown} q
 * @returns {q is Question}
 */
const isQuestion = (q) => !!q && typeof q === 'object' && !Array.isArray(q)
  && typeof (/** @type {Record<string, unknown>} */ (q)).id === 'string' && !!(/** @type {Record<string, unknown>} */ (q)).id
  && typeof (/** @type {Record<string, unknown>} */ (q)).question === 'string'
  && Array.isArray((/** @type {Record<string, unknown>} */ (q)).changes)
  && optionalWords((/** @type {Record<string, unknown>} */ (q)).recommendation)
  && optionalWords((/** @type {Record<string, unknown>} */ (q)).by);

/**
 * questions.json as read: the questions the hub can show, every entry as written (a write keeps the ones it cannot
 * show as they were), and what is wrong with the rest. A file that is not a list is never written over.
 * @param {Files} f
 * @returns {{ questions: Question[], entries: unknown[], problems: string[], notList: boolean }}
 */
function readQuestionFile(f) {
  if (!exists(f.questions)) return { questions: [], entries: [], problems: [], notList: false };
  /** @type {unknown} */
  let read;
  try { read = readJson(f.questions); } catch (e) {
    return { questions: [], entries: [], problems: [`questions.json cannot be read, so no question is shown: ${messageOf(e)}`], notList: true };
  }
  if (!Array.isArray(read)) return { questions: [], entries: [], problems: ['questions.json is not a list, so no question is shown. Fix or remove the file.'], notList: true };
  /** @type {string[]} */
  const problems = [];
  read.forEach((q, i) => { if (!isQuestion(q)) problems.push(`questions.json: entry ${i + 1} is not a question (each needs an id, the question in words and a list of changes), so it is not shown`); });
  return { questions: read.filter(isQuestion), entries: read, problems, notList: false };
}
/** The most changes one question may carry. */
export const MAX_CHANGES = 200;
/** @param {Files} f */
const lastHash = (f) => (exists(f.written) ? fs.readFileSync(f.written, 'utf8').trim() : null);

/**
 * value with schemaVersion: 1, first. Every write of hub.json and plan.json goes through this; a file read without
 * one is version 1 and gets it on its next write, never on a read.
 * @template {object} T
 * @param {T} value
 * @returns {T & { schemaVersion: 1 }}
 */
const versioned = (value) => Object.assign({ schemaVersion: SCHEMA_VERSION }, value, { schemaVersion: SCHEMA_VERSION });

/**
 * hub.json, whole, with its schemaVersion.
 * @param {Files} f
 * @param {Settings} settings
 */
const writeSettings = (f, settings) => {
  // checked again just before the write: a hub.json of another version is never written over
  if (fs.existsSync(f.hub)) readSettings(f.hub);
  writeJsonAtomic(f.hub, versioned(settings));
};

/**
 * Write plan.json, keep an exact copy as the baseline (.written.json), and note the hash of the text written.
 * @param {Files} f
 * @param {Plan} plan
 */
function writePlan(f, plan) {
  const value = versioned(plan);
  const text = JSON.stringify(value, null, 2) + '\n';
  writeJsonAtomic(f.plan, value);
  writeJsonAtomic(f.baseline, value);
  fs.writeFileSync(f.written, hashText(text) + '\n', { mode: 0o600 });
}

/**
 * A plan file, or null when it cannot be read or is not a plan.
 * @param {string} file
 * @returns {Plan | null}
 */
function readPlanFile(file) {
  try {
    const plan = readJson(file);
    return validatePlan(plan).length ? null : /** @type {Plan} */ (plan);
  } catch { return null; }
}

/**
 * The plan as the hub last wrote it, or null.
 * @param {Files} f
 */
const readBaseline = (f) => readPlanFile(f.baseline);

/**
 * @param {Files} f
 * @param {string} snap
 */
const snapshotPlan = (f, snap) => readPlanFile(path.join(f.history, snap, 'plan.json'));

/**
 * Read plan.json: { plan, problems, exists, bad }. A bad or missing-after-writing file gives the last written plan and says why.
 * @param {Files} f
 * @returns {{ plan: Plan, problems: string[], exists: boolean, bad?: true }}
 */
function loadPlan(f) {
  if (!exists(f.plan)) {
    if (!exists(f.written)) return { plan: emptyPlan(), problems: [], exists: false };
    return { plan: readBaseline(f) || emptyPlan(), problems: ['plan.json is missing, though the hub wrote one before'], exists: false, bad: true };
  }
  /** @type {unknown} */
  let plan;
  /** @type {string[]} */
  let problems;
  try {
    plan = readJson(f.plan);
    problems = validatePlan(plan).map((p) => `plan.json: ${p}`);
  } catch (e) {
    problems = [`plan.json cannot be used: ${e instanceof Error ? e.message : String(e)}`];
  }
  if (!problems.length) return { plan: /** @type {Plan} */ (plan), problems, exists: true };
  return { plan: readBaseline(f) || emptyPlan(), problems, exists: true, bad: true };
}

/** @param {Diff} diff */
function summarize(diff) {
  /** @param {{ kind: string, id: string, title?: string }} x */
  const t = (x) => `${x.kind} ${x.id}${x.title ? ` (${x.title})` : ''}`;
  const parts = [
    ...diff.added.map((x) => `added ${t(x)}`),
    ...diff.changed.map((x) => `changed ${t(x)}: ${x.fields.join(', ')}`),
    ...diff.removed.map((x) => `removed ${t(x)}`),
  ];
  return parts.join('; ');
}

/**
 * A change made outside a ruling, as words, or null when plan.json is as the hub wrote it.
 * @param {Files} f
 * @param {Plan} current
 * @returns {string | null}
 */
function pendingOutside(f, current) {
  const last = lastHash(f);
  if (!last || !exists(f.plan) || sha(f.plan) === last) return null;
  const base = readBaseline(f);
  return summarize(diffPlans(base || emptyPlan(), current)) || 'The file was rewritten with no change to goals or steps';
}

/** @param {Pick<Settings, 'person'>} settings */
const personProblem = (settings) => (typeof settings.person === 'string' && settings.person.trim() ? null : 'hub.json does not say who the person is, so nothing can be recorded');
/** @param {Pick<Settings, 'person'>} settings */
const personOf = (settings) => settings.person.trim();

/**
 * decider(settings) -> who decides a ruling, as a principal: the person in hub.json. The only place a ruling's
 * principal is made. In stage one the person's id is "local:<name>"; stage two's IAM gives the real one.
 * Throws when hub.json does not say who the person is (nothing is recorded then).
 * @param {Pick<Settings, 'person'>} settings
 * @returns {Principal}
 */
export function decider(settings) {
  const problem = personProblem(settings);
  if (problem) throw new Error(problem);
  const name = personOf(settings);
  return { kind: 'person', personId: `local:${name}`, name };
}

/**
 * readRecord(name, env) -> the project's settings, plan, open questions, the plan's problems and any change made
 * outside a ruling.
 * @param {string} name
 * @param {Env} [env]
 * @returns {Promise<RecordRead>}
 */
export async function readRecord(name, env = process.env) {
  const f = files(name, env);
  const settings = readSettings(f.hub);
  const { plan, problems, bad } = loadPlan(f);
  const read = readQuestionFile(f);
  let outside = null;
  if (!bad) {
    const summary = pendingOutside(f, plan);
    if (summary) outside = { summary, since: fs.statSync(f.plan).mtime.toISOString() };
  }
  return { settings, plan, questions: read.questions, problems: [...problems, ...read.problems], outside };
}

/**
 * Reads hub.json fresh and refuses when it does not say who the person is.
 * @param {Files} f
 * @returns {{ settings: Settings, problem: string | null }}
 */
function settingsFor(f) {
  /** @type {unknown} */
  const read = readJson(f.hub);
  const settings = /** @type {Settings} */ (read);
  return { settings, problem: settingsProblem(read) || personProblem(settings) };
}

/**
 * askQuestion(name, body, env) -> { ok, id } or the problems: a proposal, kept in questions.json until it is
 * approved or declined. Its changes must apply to the plan as it is. The body comes from a request, so each field
 * is checked: a question kept is always a Question.
 * @param {string} name
 * @param {Partial<QuestionBody> | { question?: unknown, recommendation?: unknown, changes?: unknown, by?: unknown }} [body]
 * @param {Env} [env]
 * @returns {Promise<AskResult>}
 */
export function askQuestion(name, { question, recommendation, changes, by } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    if (typeof question !== 'string' || !question.trim()) return { ok: false, problems: ['The question has no words'] };
    if (recommendation !== undefined && recommendation !== null && typeof recommendation !== 'string') return { ok: false, problems: ['The recommendation must be words'] };
    if (by !== undefined && by !== null && typeof by !== 'string') return { ok: false, problems: ['Who proposed it (by) must be a name'] };
    if (changes !== undefined && changes !== null && !Array.isArray(changes)) return { ok: false, problems: ['The changes must be a list'] };
    /** @type {Change[]} */
    const list0 = Array.isArray(changes) ? changes : [];
    if (list0.length > MAX_CHANGES) return { ok: false, problems: [`A question can carry at most ${MAX_CHANGES} changes; this one has ${list0.length}. Split it into smaller questions.`] };
    const { plan, problems: planProblems } = loadPlan(f);
    if (planProblems.length) return { ok: false, problems: planProblems };
    // the draft as Approve would write it (a block stamped by the person), checked as the plan is checked: a question
    // that could never be approved, or would break the page, is refused now. The changes are kept as proposed.
    const checked = applyChanges(plan, list0, { by: personOf(settings), at: new Date().toISOString() });
    if (checked.problems.length) return { ok: false, problems: checked.problems };
    const invalid = validatePlan(checked.plan);
    if (invalid.length) return { ok: false, problems: invalid };
    const read = readQuestionFile(f);
    if (read.notList) return { ok: false, problems: read.problems };
    // never the id of a question a ruling answered: a ruling names its question, and an approved id is not approved again
    const id = uniqueId('q', new Set([...read.questions.map((q) => q.id), ...plan.rulings.map((r) => r && r.questionId).filter((x) => typeof x === 'string')]));
    /** @type {Question} */
    const q = { id, asked: new Date().toISOString(), by: by || 'Claude Code', question, ...(typeof recommendation === 'string' ? { recommendation } : {}), changes: list0 };
    writeJsonAtomic(f.questions, [...read.entries, q]);
    return { ok: true, id };
  });
}

/** @param {Question} q */
const touchedBy = (q) => [...new Set((q.changes || []).map((c) => c && c.id).filter(Boolean))];

/**
 * The changes as they were written to the plan: a block carries the stamped by and at.
 * @param {Change[]} changes
 * @param {Plan} plan
 * @returns {Change[]}
 */
function stampedChanges(changes, plan) {
  return (changes || []).map((c) => {
    if (!c || !c.value || !c.value.block) return c;
    /** @type {Array<{ id: string, block?: import('../types.js').Block }>} */
    const items = plan[c.kind === 'goal' ? 'goals' : 'steps'] || [];
    const item = items.find((x) => x.id === c.id);
    return item && item.block ? /** @type {Change} */ ({ ...c, value: { ...c.value, block: item.block } }) : c;
  });
}

/**
 * approve(name, { id, note }, { map, prs }, env) -> the ruling, or why not: applies the question's changes to the
 * plan as it is now, and records the ruling decided by the person in hub.json (never by the request).
 * @param {string} name
 * @param {Partial<ApproveBody>} [body]
 * @param {{ map?: MapLookup | null, prs?: Record<string, LinkedPr[]> }} [ctx]
 * @param {Env} [env]
 * @returns {Promise<RulingResult>}
 */
export function approve(name, { id, note } = {}, ctx, env = process.env) {
  const { map = null, prs = {} } = ctx || {};
  return queued(name, () => {
    const f = files(name, env);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const read = readQuestionFile(f);
    const list = read.questions;
    const q = list.find((x) => x.id === id);
    if (!q) return { ok: false, problems: [`There is no open question ${id}`] };
    const { plan: current, problems: planProblems } = loadPlan(f);
    if (planProblems.length) return { ok: false, problems: planProblems };
    // one ruling per question: a question left open after its ruling was written (the hub stopped in between)
    const done = current.rulings.find((r) => r && r.questionId === q.id);
    if (done) return { ok: false, problems: [`Question ${q.id} was already approved in ruling ${done.id}. Decline it to clear it.`] };
    const at = new Date().toISOString();
    const person = personOf(settings);
    const applied = applyChanges(current, q.changes, { by: person, at });
    if (applied.problems.length) return { ok: false, problems: applied.problems.map((p) => `${p} (question ${q.id})`) };
    // a question written past askQuestion is checked as a plan before anything else reads its draft
    const invalid = validatePlan(applied.plan);
    if (invalid.length) return { ok: false, problems: invalid.map((p) => `${p} (question ${q.id})`) };
    const warnings = findConflicts({
      ratified: current, draft: applied.plan, map, prs, today: today(settings.timeZone),
      otherQuestions: list.filter((x) => x.id !== q.id).map((x) => ({ id: x.id, touchedIds: touchedBy(x) })),
    }).map((c) => c.message);
    const outside = pendingOutside(f, current);
    /** @type {Ruling} */
    const ruling = {
      id: uniqueId('r', new Set(current.rulings.map((r) => r.id))), at, by: person, byPrincipal: decider(settings),
      questionId: q.id, question: q.question, ...(typeof q.recommendation === 'string' ? { recommendation: q.recommendation } : {}),
      answer: (typeof note === 'string' && note.trim()) || 'Approved', changes: stampedChanges(q.changes, applied.plan), warnings, outside,
    };
    const next = { ...applied.plan, rulings: [...applied.plan.rulings, ruling] };
    const bad = validatePlan(next);
    if (bad.length) return { ok: false, problems: bad };
    if (!exists(f.plan)) writePlan(f, emptyPlan());
    const before = snapshot(name, env);
    if (q.changes && q.changes.length) ruling.before = before;
    writePlan(f, next);
    writeJsonAtomic(f.questions, read.entries.filter((x) => x !== q));
    return { ok: true, ruling };
  });
}

/**
 * decline(name, { id }, env) -> { ok }: drops the question; nothing is recorded.
 * @param {string} name
 * @param {Partial<import('../types.js').DeclineBody>} [body]
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function decline(name, { id } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const read = readQuestionFile(f);
    const q = read.questions.find((x) => x.id === id);
    if (!q) return { ok: false, error: `There is no open question ${typeof id === 'string' ? id : ''} to decline: it was approved or declined already.` };
    writeJsonAtomic(f.questions, read.entries.filter((x) => x !== q));
    return { ok: true };
  });
}

/**
 * @param {string} iso
 * @param {string} timeZone
 */
const stamp = (iso, timeZone) => {
  const d = new Date(iso);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return `${today(timeZone, d)} ${time}`;
};

export const NEWER_RULING = 'A newer ruling came after this one, so it cannot be undone from here.';

/**
 * undoLast(name, { ruling }, env): undoes the newest ruling that changed the plan and is not undone yet.
 * With ruling (an id, an empty one included), only when that is the one: otherwise it refuses and writes nothing,
 * so a page undoes only the ruling it names.
 * @param {string} name
 * @param {Partial<UndoBody>} [opts]
 * @param {Env} [env]
 * @returns {Promise<RulingResult>}
 */
export function undoLast(name, opts = {}, env = process.env) {
  const where = env;
  const want = opts && typeof opts.ruling === 'string' ? opts.ruling : null;
  return queued(name, () => {
    const f = files(name, where);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, error: problem };
    const { plan: current, problems } = loadPlan(f);
    if (problems.length) return { ok: false, error: problems.join('; ') };
    const undone = new Set(current.rulings.map((r) => r.undoes).filter(Boolean));
    const target = [...current.rulings].reverse().find((r) => r.before && !undone.has(r.id));
    if (!target || !target.before) return { ok: false, error: want !== null ? NEWER_RULING : 'There is no ruling to undo.' };
    if (want !== null && target.id !== want) return { ok: false, error: NEWER_RULING };
    const snap = snapshotPlan(f, target.before);
    if (!snap) return { ok: false, error: `The saved copy from before that ruling (${target.before}) is gone, so it cannot be undone.` };
    // goals and steps come back; each step still present keeps its daily log
    const now = new Map(current.steps.map((s) => [s.id, s]));
    const steps = snap.steps.map((s) => { const kept = now.get(s.id); return kept ? { ...s, history: kept.history || {} } : s; });
    const restored = { goals: snap.goals, steps };
    const d = diffPlans(current, restored);
    /** @type {Change[]} */
    const changes = [
      ...d.added.map((x) => /** @type {Change} */ ({ op: 'add', kind: x.kind, id: x.id })),
      ...d.changed.map((x) => /** @type {Change} */ ({ op: 'update', kind: x.kind, id: x.id, fields: x.fields })),
      ...d.removed.map((x) => /** @type {Change} */ ({ op: 'remove', kind: x.kind, id: x.id })),
    ];
    /** @type {Ruling} */
    const ruling = {
      id: uniqueId('r', new Set(current.rulings.map((r) => r.id))), at: new Date().toISOString(), by: personOf(settings), byPrincipal: decider(settings),
      question: `Undo the ruling of ${stamp(target.at, settings.timeZone)}: ${target.question}`,
      answer: 'Undone', undoes: target.id, changes, warnings: [], outside: pendingOutside(f, current),
    };
    const next = { ...restored, rulings: [...current.rulings, ruling] };
    const bad = validatePlan(next);
    if (bad.length) return { ok: false, error: bad.join('; ') };
    snapshot(name, where); // keep what is being undone
    writePlan(f, next);
    return { ok: true, ruling };
  });
}

/**
 * setStatus(name, { step, status, note }, env) -> { ok } or the problems: the step's status for today, in its
 * history. No ruling: statuses are the daily log, not a decision.
 * @param {string} name
 * @param {Partial<StatusBody> & { now?: Date }} [body]
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function setStatus(name, { step, status, note, now = new Date() } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    if (!status || !STATUSES.includes(status)) return { ok: false, problems: [`"${status}" is not a status (use ${STATUSES.join(', ')})`] };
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
    writeJsonAtomic(f.plan, versioned(plan));
    if (base) {
      const bs = base.steps.find((x) => x.id === step);
      if (bs) { bs.history = { ...(bs.history || {}), [date]: text }; writeJsonAtomic(f.baseline, versioned(base)); }
    }
    return { ok: true };
  });
}

/**
 * setAssistant(name, { enabled }, env) -> the ruling, or why not: turns Claude Code on or off for the project,
 * recorded as a ruling first, then in hub.json.
 * @param {string} name
 * @param {Partial<AssistantBody>} [body]
 * @param {Env} [env]
 * @returns {Promise<RulingResult>}
 */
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
    /** @type {Ruling} */
    const ruling = {
      id: uniqueId('r', new Set(plan.rulings.map((r) => r.id))), at, by: person, byPrincipal: decider(settings),
      question: on ? 'Enable Claude Code for this project' : 'Turn Claude Code off for this project',
      answer: on ? 'Enabled' : 'Turned off', changes: [], warnings: [], outside: pendingOutside(f, plan),
    };
    const next = { ...plan, rulings: [...plan.rulings, ruling] };
    const bad = validatePlan(next);
    if (bad.length) return { ok: false, problems: bad };
    /** @type {import('../types.js').Assistant} */
    const assistant = { ...(settings.assistant || {}), engine: (settings.assistant && settings.assistant.engine) || 'claude-code', enabled: on };
    if (on) { assistant.enabledBy = person; assistant.enabledAt = at; }
    // the ruling first: if it fails, the switch stays as it was
    writePlan(f, next);
    writeSettings(f, { ...settings, assistant });
    return { ok: true, ruling };
  });
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * isSessionId(v): a Claude Code session id, a UUID.
 * @param {unknown} v
 * @returns {v is string}
 */
export const isSessionId = (v) => typeof v === 'string' && SESSION_ID.test(v);

/**
 * setSessionId(name, id, env): saves the Claude Code session id in hub.json. Only a session id is accepted.
 * @param {string} name
 * @param {unknown} id
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function setSessionId(name, id, env = process.env) {
  return queued(name, () => {
    if (!isSessionId(id)) return { ok: false, error: `"${id}" is not a session id` };
    const f = files(name, env);
    /** @type {Settings} */
    let settings;
    try { settings = readSettings(f.hub); } catch (e) { return { ok: false, error: messageOf(e) }; }
    writeSettings(f, { ...settings, sessionId: id });
    return { ok: true };
  });
}

/**
 * createRecord(name, settings, env): writes a new project's hub.json and an empty plan.json. The project's
 * folder must already be there (the caller made it to claim the name) and hold no hub.json yet.
 * @param {string} name
 * @param {Settings} settings
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function createRecord(name, settings, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    if (exists(f.hub)) return { ok: false, error: `There is already a project named "${name}".` };
    writePlan(f, emptyPlan());
    writeSettings(f, settings);
    return { ok: true };
  });
}
