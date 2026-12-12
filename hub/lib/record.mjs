// @ts-check
// The only module that writes a project's record: hub.json, plan.json, questions.json, choices.json and .written.
// Every write for one project goes through one in-process queue; reads do not queue.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { projectDir, readJson, readSettings, settingsProblem, writeJsonAtomic, snapshot, messageOf } from './state.mjs';
import { emptyPlan, validatePlan, applyChanges, diffPlans, today, stampBlock, STATUSES, SCHEMA_VERSION, MAX_TITLE, MAX_REASON, renameShown, statusOf, webAddress, linkLabel, MAX_LINKS } from './plan.mjs';
import { findConflicts } from './conflicts.mjs';
import { parseDecisions, MAX_NOTE } from './decisions.mjs';

/** @typedef {import('./state.mjs').Env} Env */
/** @typedef {import('../types.js').Settings} Settings */
/** @typedef {import('../types.js').Plan} Plan */
/** @typedef {import('../types.js').Ruling} Ruling */
/** @typedef {import('../types.js').Question} Question */
/** @typedef {import('../types.js').QuestionBody} QuestionBody */
/** @typedef {import('../types.js').ApproveBody} ApproveBody */
/** @typedef {import('../types.js').StatusBody} StatusBody */
/** @typedef {import('../types.js').OrderBody} OrderBody */
/** @typedef {import('../types.js').RenameBody} RenameBody */
/** @typedef {import('../types.js').RenameUndoBody} RenameUndoBody */
/** @typedef {import('../types.js').HoldBody} HoldBody */
/** @typedef {import('../types.js').Held} Held */
/** @typedef {import('../types.js').RenameUndone} RenameUndone */
/** @typedef {import('../types.js').LinkBody} LinkBody */
/** @typedef {import('../types.js').LinkResult} LinkResult */
/** @typedef {import('../types.js').Step} StepItem */
/** @typedef {import('../types.js').Goal} GoalItem */
/** @typedef {import('../types.js').Move} Move */
/** @typedef {import('../types.js').Seen} Seen */
/** @typedef {import('../types.js').StepLink} StepLink */
/** @typedef {import('../types.js').UndoBody} UndoBody */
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
/** @typedef {import('../types.js').Choice} Choice */
/** @typedef {import('../types.js').ChoiceOption} ChoiceOption */
/** @typedef {import('../types.js').ChoiceBody} ChoiceBody */
/** @typedef {import('../types.js').PickBody} PickBody */
/** @typedef {import('../types.js').PickResult} PickResult */
/** @typedef {import('../types.js').DocReader} DocReader */
/** @typedef {import('../types.js').OfferLine} OfferLine */
/** @typedef {import('../types.js').OfferResult} OfferResult */
/** @typedef {import('../types.js').ChoiceSource} ChoiceSource */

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
  return { dir, hub: path.join(dir, 'hub.json'), plan: path.join(dir, 'plan.json'), questions: path.join(dir, 'questions.json'), choices: path.join(dir, 'choices.json'), decided: path.join(dir, 'decided'), written: path.join(dir, '.written'), baseline: path.join(dir, '.written.json'), history: path.join(dir, '.history') };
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
  && optionalWords((/** @type {Record<string, unknown>} */ (q)).by)
  && optionalWords((/** @type {Record<string, unknown>} */ (q)).noTouches);

/**
 * questions.json as read: the questions the hub can show, every entry as written (a write keeps the ones it cannot
 * show as they were), and what is wrong with the rest. A file that is not a list is never written over.
 * @param {Files} f
 * @returns {{ questions: Question[], entries: unknown[], problems: string[], notList: boolean }}
 */
function readQuestionFile(f) {
  const r = readListFile(f.questions, isQuestion, { file: 'questions.json', one: 'question', needs: 'an id, the question in words and a list of changes' });
  return { questions: r.items, entries: r.entries, problems: r.problems, notList: r.notList };
}

/**
 * A list file of the record (questions.json, choices.json) as read: the entries the hub can show, every entry as
 * written, and what is wrong with the rest.
 * @template T
 * @param {string} file
 * @param {(x: unknown) => x is T} isEntry
 * @param {{ file: string, one: string, needs: string }} words
 * @returns {{ items: T[], entries: unknown[], problems: string[], notList: boolean }}
 */
function readListFile(file, isEntry, words) {
  if (!exists(file)) return { items: [], entries: [], problems: [], notList: false };
  /** @type {unknown} */
  let read;
  try { read = readJson(file); } catch (e) {
    return { items: [], entries: [], problems: [`${words.file} cannot be read, so no ${words.one} is shown: ${messageOf(e)}`], notList: true };
  }
  if (!Array.isArray(read)) return { items: [], entries: [], problems: [`${words.file} is not a list, so no ${words.one} is shown. Fix or remove the file.`], notList: true };
  /** @type {string[]} */
  const problems = [];
  read.forEach((x, i) => { if (!isEntry(x)) problems.push(`${words.file}: entry ${i + 1} is not a ${words.one} (each needs ${words.needs}), so it is not shown`); });
  return { items: read.filter(isEntry), entries: read, problems, notList: false };
}

/**
 * Whether an entry of choices.json is a choice the hub can show: an id, the question in words, and a list of options
 * each with a name, a trade-off in words and a list of changes.
 * @param {unknown} c
 * @returns {c is Choice}
 */
const isChoice = (c) => {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
  const x = /** @type {Record<string, unknown>} */ (c);
  return typeof x.id === 'string' && !!x.id && typeof x.question === 'string' && optionalWords(x.by) && Array.isArray(x.options)
    && x.options.every((o) => !!o && typeof o === 'object' && typeof o.name === 'string' && typeof o.tradeoff === 'string' && Array.isArray(o.changes));
};
/** @param {Files} f */
const readChoiceFile = (f) => readListFile(f.choices, isChoice, { file: 'choices.json', one: 'choice', needs: 'an id, the question in words and its options' });
/**
 * What is wrong with a reason a step names no touches (t46): one line of at most 200 characters, or none.
 * @param {unknown} why
 * @returns {string | null}
 */
const touchesReasonProblem = (why) => (why === undefined || why === null || (typeof why === 'string' && why.trim() && !/[\r\n]/.test(why) && why.length <= 200)
  ? null : 'The reason a step names no touches (noTouches) is one line of at most 200 characters');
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
  const chosen = readChoiceFile(f);
  let outside = null;
  if (!bad) {
    const summary = pendingOutside(f, plan);
    if (summary) outside = { summary, since: fs.statSync(f.plan).mtime.toISOString() };
  }
  return {
    settings, plan, questions: read.questions, problems: [...problems, ...read.problems, ...chosen.problems], outside, planBad: !!bad, questionsBad: read.notList,
    // a choice left beside its ruling (the hub stopped between the two writes) is settled, not open
    choices: chosen.items.filter((c) => !plan.rulings.some((r) => r && r.questionId === c.id)), choicesBad: chosen.notList,
  };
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
 * @param {Partial<QuestionBody> | { question?: unknown, recommendation?: unknown, changes?: unknown, by?: unknown, noTouches?: unknown }} [body]
 * @param {Env} [env]
 * @returns {Promise<AskResult>}
 */
export function askQuestion(name, { question, recommendation, changes, by, noTouches } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    if (typeof question !== 'string' || !question.trim()) return { ok: false, problems: ['The question has no words'] };
    if (recommendation !== undefined && recommendation !== null && typeof recommendation !== 'string') return { ok: false, problems: ['The recommendation must be words'] };
    if (by !== undefined && by !== null && typeof by !== 'string') return { ok: false, problems: ['Who proposed it (by) must be a name'] };
    const noTouchesProblem = touchesReasonProblem(noTouches);
    if (noTouchesProblem) return { ok: false, problems: [noTouchesProblem] };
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
    const q = { id, asked: new Date().toISOString(), by: by || 'Claude Code', question, ...(typeof recommendation === 'string' ? { recommendation } : {}), changes: list0, ...(typeof noTouches === 'string' ? { noTouches } : {}) };
    writeJsonAtomic(f.questions, [...read.entries, q]);
    return { ok: true, id };
  });
}

/**
 * Why a question from a choice cannot be approved yet, or null: it waits until a pick of its choice names it (a pick
 * that stopped after writing it leaves it waiting, and the choice could still be settled another way).
 * @param {Question} q
 * @param {Plan} plan
 * @returns {string | null}
 */
export function waitsForChoice(q, plan) {
  if (!q.fromChoice) return null;
  const settled = plan.rulings.find((r) => r && r.questionId === q.fromChoice && r.choice);
  if (settled && settled.choice && settled.choice.approval === q.id) return null;
  // settled without this option (only a hand edit leaves such a question): nothing will pick it now
  if (settled) return `Its choice ${q.fromChoice} was settled without this option: decline it.`;
  return `Not picked yet: this waits for its choice ${q.fromChoice}. Pick this option in Choices first.`;
}

/** @param {Question} q */
const touchedBy = (q) => [...new Set((q.changes || []).map((c) => c && c.id).filter(Boolean))];

/**
 * The changes as they were approved: each block a change sets carries the person and the time of the approval, even
 * one a later change in the same question clears (the plan then has no block to read the stamp from).
 * @param {Change[]} changes
 * @param {{ by: string, at: string }} who
 * @returns {Change[]}
 */
function stampedChanges(changes, who) {
  return (changes || []).map((c) => (c && c.value && c.value.block ? /** @type {Change} */ ({ ...c, value: stampBlock(c.value, who) }) : c));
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
    // a picked option's approval only once its pick is recorded (a pick that stopped leaves it waiting)
    const waits = waitsForChoice(q, current);
    if (waits) return { ok: false, problems: [waits] };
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
      ...(typeof q.noTouches === 'string' ? { noTouches: q.noTouches } : {}),
      answer: (typeof note === 'string' && note.trim()) || 'Approved', changes: stampedChanges(q.changes, { by: person, at }), warnings, outside,
    };
    // the holds on this question go in the same write (step t58)
    const steps = applied.plan.steps.map((s) => { if (!s.held || s.held.on !== q.id) return s; const { held, ...rest } = s; return rest; });
    const next = { ...applied.plan, steps, rulings: [...applied.plan.rulings, ruling] };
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
 * decline(name, { id }, env) -> { ok }: drops the question; nothing is recorded. Refused while plan.json cannot be
 * read whole, as ask and approve are: the question may have been approved already, and that must show first.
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
    const { problems: planProblems } = loadPlan(f);
    if (planProblems.length) return { ok: false, problems: planProblems };
    writeJsonAtomic(f.questions, read.entries.filter((x) => x !== q));
    dropHolds(f, q.id);
    return { ok: true };
  });
}

/**
 * withdraw(name, { id }, env): a session takes back its own open question (to ask a better one). Like a decline it
 * drops the question and records nothing in the plan; unlike one it needs no page key, and the session is not told.
 * @param {string} name
 * @param {{ id?: string }} [body]
 * @param {Env} [env]
 * @returns {Promise<WriteResult & { question?: string }>}
 */
export function withdraw(name, { id } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const read = readQuestionFile(f);
    const q = read.questions.find((x) => x.id === id);
    if (!q) return { ok: false, error: `There is no open question ${typeof id === 'string' ? id : ''} to withdraw: it was approved, declined or withdrawn already.` };
    const { plan, problems: planProblems } = loadPlan(f);
    if (planProblems.length) return { ok: false, problems: planProblems };
    // a question still listed beside its ruling (the hub stopped between the two writes) was approved: not withdrawn
    if (plan.rulings.some((r) => r.questionId === q.id)) return { ok: false, error: `Question ${q.id} was approved already.` };
    writeJsonAtomic(f.questions, read.entries.filter((x) => x !== q));
    dropHolds(f, q.id);
    return { ok: true, question: String(q.question || '') };
  });
}

/** A choice has two to four options; one option is a question. */
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;
const MAX_OPTION_NAME = 120;
/** @param {unknown} v */
const isText = (v) => typeof v === 'string';

/**
 * choose(name, { question, options, by }, env) -> { ok, id } or the problems: a decision between two to four
 * options, kept in choices.json until the page picks one or none. Each option's changes must apply to the plan as it
 * is and leave a valid plan, as a question's must. The body comes from a request, so each field is checked.
 * @param {string} name
 * @param {Partial<ChoiceBody> | { question?: unknown, options?: unknown, by?: unknown, noTouches?: unknown }} [body]
 * @param {Env} [env]
 * @returns {Promise<AskResult>}
 */
export function choose(name, { question, options, by, noTouches } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    if (typeof question !== 'string' || !question.trim()) return { ok: false, problems: ['The question has no words'] };
    if (by !== undefined && by !== null && typeof by !== 'string') return { ok: false, problems: ['Who proposed it (by) must be a name'] };
    const noTouchesProblem = touchesReasonProblem(noTouches);
    if (noTouchesProblem) return { ok: false, problems: [noTouchesProblem] };
    if (!Array.isArray(options) || options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) {
      return { ok: false, problems: [`A choice has two to four options; this one has ${Array.isArray(options) ? options.length : 'none'}. For a single go-ahead, ask a question instead.`] };
    }
    const { plan, problems: planProblems } = loadPlan(f);
    if (planProblems.length) return { ok: false, problems: planProblems };
    /** @type {string[]} */
    const problems = [];
    /** @type {ChoiceOption[]} */
    const kept = [];
    /** @type {Set<string>} */
    const names = new Set();
    const who = { by: personOf(settings), at: new Date().toISOString() };
    options.forEach((/** @type {unknown} */ raw, i) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { problems.push(`Option ${i + 1} is not an option (each is { name, tradeoff, changes })`); return; }
      const o = /** @type {Record<string, unknown>} */ (raw);
      const label0 = isText(o.name) ? String(o.name).trim() : '';
      if (!label0) { problems.push(`Option ${i + 1} has no name`); return; }
      const label = `Option ${i + 1} ("${label0}")`;
      if (label0.length > MAX_OPTION_NAME) problems.push(`${label} has a long name: keep it under ${MAX_OPTION_NAME} characters and put the rest in its trade-off`);
      if (names.has(label0.toLowerCase())) problems.push(`${label} has the same name as another option`);
      names.add(label0.toLowerCase());
      const tradeoff = isText(o.tradeoff) ? String(o.tradeoff).trim() : '';
      if (!tradeoff) problems.push(`${label} has no trade-off: say in a sentence or two what picking it means`);
      if (o.changes !== undefined && o.changes !== null && !Array.isArray(o.changes)) { problems.push(`${label}: the changes must be a list`); return; }
      /** @type {Change[]} */
      const changes = Array.isArray(o.changes) ? o.changes : [];
      if (changes.length > MAX_CHANGES) { problems.push(`${label} carries ${changes.length} changes; an option can carry at most ${MAX_CHANGES}`); return; }
      // the draft as Approve would write it, checked as a question's is: an option that could never be approved is refused now
      const checked = applyChanges(plan, changes, who);
      for (const p of checked.problems.length ? checked.problems : validatePlan(checked.plan)) problems.push(`${label}: ${p}`);
      kept.push({ name: label0, tradeoff, changes });
    });
    if (problems.length) return { ok: false, problems };
    const read = readChoiceFile(f);
    if (read.notList) return { ok: false, problems: read.problems };
    const id = uniqueId('c', new Set([...read.items.map((c) => c.id), ...plan.rulings.map((r) => r && r.questionId).filter(isText)]));
    /** @type {Choice} */
    const c = { id, asked: who.at, by: by || 'Claude Code', question, options: kept, ...(typeof noTouches === 'string' ? { noTouches } : {}) };
    writeJsonAtomic(f.choices, [...read.entries, c]);
    return { ok: true, id };
  });
}

/**
 * The open choice id names, with the plan, or why it cannot be settled: none open by that id, the plan unreadable,
 * or a ruling for it already (a choice left beside its ruling when the hub stopped between the two writes).
 * @param {Files} f
 * @param {unknown} id
 * @returns {{ ok: true, choice: Choice, entries: unknown[], plan: Plan } | { ok: false, problems: string[] }}
 */
function openChoice(f, id) {
  const read = readChoiceFile(f);
  if (read.notList) return { ok: false, problems: read.problems };
  const choice = read.items.find((x) => x.id === id);
  if (!choice) return { ok: false, problems: [`There is no open choice ${isText(id) ? id : ''}: it was settled or withdrawn already.`] };
  const { plan, problems } = loadPlan(f);
  if (problems.length) return { ok: false, problems };
  const done = plan.rulings.find((r) => r && r.questionId === choice.id);
  if (done) {
    // left beside its ruling when the hub stopped between the two writes: cleared now, so it never stays listed
    writeJsonAtomic(f.choices, read.entries.filter((x) => x !== choice));
    return { ok: false, problems: [`Choice ${choice.id} was settled already, in ruling ${done.id}.`] };
  }
  return { ok: true, choice, entries: read.entries, plan };
}

/**
 * Drops any question a stopped pick left for this choice (fromChoice), but the one kept: a choice settled another
 * way, or withdrawn, leaves no approval for an option nobody picked.
 * @param {Files} f
 * @param {string} choiceId
 * @param {string | null} keep
 * @returns {{ ok: true, dropped: string[] } | { ok: false, problems: string[] }} dropped: the ids of the approvals it
 * dropped, whose holds (step t58) go too
 */
function dropLeftApprovals(f, choiceId, keep) {
  const read = readQuestionFile(f);
  if (read.notList) return { ok: false, problems: read.problems };
  const left = read.questions.filter((q) => q.fromChoice === choiceId && q.id !== keep);
  if (left.length) writeJsonAtomic(f.questions, read.entries.filter((x) => !left.includes(/** @type {Question} */ (x))));
  return { ok: true, dropped: left.map((q) => q.id) };
}

/**
 * Records the ruling that settles a choice (the option picked, or null for None of these) and drops the choice.
 * @param {Files} f
 * @param {Settings} settings
 * @param {{ choice: Choice, entries: unknown[], plan: Plan }} open
 * @param {number | null} picked
 * @param {string | null} approval
 * @param {string} at
 * @param {{ note: string | null, read: { text: string, docDigest: string } | null, alsoOn?: string[] }} [extra] the owner's note, and for a document's choice the document as read for the pick, and the approvals a stopped pick left, dropped beside it, whose holds go too
 * @returns {PickResult}
 */
function settle(f, settings, { choice, entries, plan }, picked, approval, at, { note, read, alsoOn = [] } = { note: null, read: null }) {
  const id = uniqueId('r', new Set(plan.rulings.map((r) => r.id)));
  /** @type {Ruling} */
  const ruling = {
    id, at, by: personOf(settings), byPrincipal: decider(settings),
    questionId: choice.id, question: choice.question,
    answer: picked === null ? 'None of these' : `Picked: ${choice.options[picked].name}`,
    changes: [], warnings: [], outside: pendingOutside(f, plan),
    choice: { options: choice.options, picked, approval },
  };
  if (note) ruling.note = note;
  if (choice.source && read && ruling.choice) {
    const copy = `decided/${id}.md`;
    ruling.choice.source = { document: choice.source.document, block: choice.source.block, digest: choice.source.digest, docDigest: read.docDigest, copy };
  }
  // its holds (step t58) go in the ruling's own write, so a stop before the choice file is written leaves none
  const cards = new Set([choice.id, ...alsoOn]);
  const steps = plan.steps.map((s) => { if (!s.held || !cards.has(s.held.on)) return s; const { held, ...rest } = s; return rest; });
  const next = { ...plan, steps, rulings: [...plan.rulings, ruling] };
  const bad = validatePlan(next);
  if (bad.length) return { ok: false, problems: bad };
  // the copy of what was ruled on goes first: a hub that stops before the ruling leaves only a copy no ruling names
  if (ruling.choice && ruling.choice.source && read) writeTextAtomic(path.join(f.decided, `${id}.md`), read.text);
  writePlan(f, next);
  writeJsonAtomic(f.choices, entries.filter((x) => x !== choice));
  return { ok: true, ruling, approval };
}

/**
 * The owner's note with a pick, checked: none, or words of at most MAX_NOTE characters, kept verbatim.
 * @param {unknown} note
 * @returns {{ ok: true, note: string | null } | { ok: false, status: 400, problems: string[] }}
 */
function noteOf(note) {
  if (note === undefined || note === null || note === '') return { ok: true, note: null };
  if (typeof note !== 'string') return { ok: false, status: 400, problems: ['A note with a pick must be words.'] };
  if (note.length > MAX_NOTE) return { ok: false, status: 400, problems: [`A note with a pick is at most ${MAX_NOTE} characters; this one has ${note.length}.`] };
  return { ok: true, note: note.trim() ? note : null };
}

/**
 * Writes text to a file by a temporary file and a rename, as writeJsonAtomic writes JSON.
 * @param {string} file
 * @param {string} text
 */
function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* nothing to clean */ }
    throw e;
  }
}

/** @param {string} text */
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

/**
 * blockState(choice, docs) -> 'same', 'changed' or 'gone': a document's choice against its passage as the document
 * reads now (a choice not from a document is always 'same'). A block now malformed counts as changed.
 * @param {Choice} choice
 * @param {DocReader} docs
 * @param {{ text: string } | null} [read] the document as already read, so a caller that keeps the text checks that same text
 * @returns {'same' | 'changed' | 'gone'}
 */
export function blockState(choice, docs, read) {
  const src = choice.source;
  if (!src) return 'same';
  const got = read === undefined ? docs.read(src.document) : read;
  if (!got) return 'gone';
  const { blocks, bad } = parseDecisions(got.text);
  const b = blocks.find((x) => x.id === src.block);
  if (b) return b.digest === src.digest ? 'same' : 'changed';
  return bad.some((x) => x.id === src.block) ? 'changed' : 'gone';
}

/**
 * The document a choice came from, read again for a pick: refused when its document or passage is gone or the
 * passage changed after it was offered, whatever the page showed. A choice not from a document needs no reading.
 * @param {Choice} choice
 * @param {DocReader | undefined} docs
 * @returns {{ ok: true, read: { text: string, docDigest: string } | null } | { ok: false, status: 409, problems: string[] }}
 */
function passageNow(choice, docs) {
  if (!choice.source) return { ok: true, read: null };
  if (!docs) return { ok: false, status: 409, problems: ['The hub cannot read the document this choice came from.'] };
  // read once: the text checked is the text copied and hashed
  const got = docs.read(choice.source.document);
  const state = blockState(choice, docs, got);
  if (!got || state === 'gone') return { ok: false, status: 409, problems: ['Its document or passage is gone: the session offers it again, or withdraws it.'] };
  if (state === 'changed') return { ok: false, status: 409, problems: ['This passage changed after it was offered: the session offers it again.'] };
  return { ok: true, read: { text: got.text, docDigest: sha256(got.text) } };
}

/**
 * offerDocument(name, { document, by }, docs, env) -> { ok, title, lines } or why not: a session offers a
 * document's decision blocks. Each new block becomes a choice (its options change nothing in the plan); an open one
 * whose block is unchanged stays; one whose block changed is withdrawn and offered again; one whose block is gone or
 * malformed is withdrawn; a settled block is left, and one changed since its ruling says how to ask again.
 * @param {string} name
 * @param {{ document?: unknown, by?: unknown }} body
 * @param {DocReader} docs
 * @param {Env} [env]
 * @returns {Promise<OfferResult>}
 */
export function offerDocument(name, { document, by } = {}, docs, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    if (typeof document !== 'string' || !document) return { ok: false, status: 400, problems: ['Name the document to offer.'] };
    if (by !== undefined && by !== null && typeof by !== 'string') return { ok: false, status: 400, problems: ['Who proposed it (by) must be a name'] };
    const got = docs.read(document);
    const { plan, problems: planProblems } = loadPlan(f);
    if (planProblems.length) return { ok: false, problems: planProblems };
    const read = readChoiceFile(f);
    if (read.notList) return { ok: false, problems: read.problems };
    if (!got) {
      // gone (renamed or removed): its open choices are withdrawn, so no card is left that nothing can pick
      const left = read.items.filter((c) => c.source && c.source.document === document);
      if (!left.length) return { ok: false, problems: [`There is no such document as ${document} here, or it is too large to offer.`] };
      /** @type {string[]} */
      const gone = [];
      for (const c of left) {
        const dropped = dropLeftApprovals(f, c.id, null);
        if (!dropped.ok) return dropped;
        gone.push(c.id, ...dropped.dropped);
      }
      writeJsonAtomic(f.choices, read.entries.filter((x) => !left.includes(/** @type {Choice} */ (x))));
      dropHolds(f, gone);
      return { ok: true, title: document, lines: left.map((c) => ({ block: c.source ? c.source.block : null, outcome: /** @type {const} */ ('withdrawn'), id: c.id, problem: `${c.source ? c.source.block : 'its block'}: its document is gone` })) };
    }
    const { blocks, bad } = parseDecisions(got.text);
    const at = new Date().toISOString();
    const known = new Set([...plan.goals.map((g) => g.id), ...plan.steps.map((s) => s.id)]);
    const taken = new Set([...read.items.map((c) => c.id), ...plan.rulings.map((r) => r && r.questionId).filter(isText)]);
    const fromHere = read.items.filter((c) => c.source && c.source.document === document);
    /** @type {unknown[]} */
    let entries = [...read.entries];
    /** @type {OfferLine[]} */
    const lines = [];
    /** @type {Set<Choice>} */
    const handled = new Set();
    /** @param {Choice} c @param {string} why */
    const withdrawOne = (c, why) => {
      entries = entries.filter((x) => x !== c);
      handled.add(c);
      lines.push({ block: c.source ? c.source.block : null, outcome: 'withdrawn', id: c.id, problem: why });
    };
    for (const b of blocks) {
      const open = fromHere.find((c) => c.source && c.source.block === b.id);
      const settled = plan.rulings.filter((r) => r && r.choice && r.choice.source && r.choice.source.document === document && r.choice.source.block === b.id).at(-1);
      if (open && open.source && open.source.digest === b.digest) { handled.add(open); lines.push({ block: b.id, outcome: 'open', id: open.id }); continue; }
      if (!open && settled && settled.choice && settled.choice.source) {
        lines.push(settled.choice.source.digest === b.digest
          ? { block: b.id, outcome: 'settled', ruling: settled.id }
          : { block: b.id, outcome: 'settled-changed', ruling: settled.id, problem: `${b.id} has changed since its ruling: to ask again, give it a new id.` });
        continue;
      }
      if (open) { entries = entries.filter((x) => x !== open); handled.add(open); }
      const id = uniqueId('c', taken);
      taken.add(id);
      /** @type {Choice} */
      const c = {
        id, asked: at, by: isText(by) && by ? by : 'Claude Code', question: b.question,
        options: b.options.map((o) => ({ name: o.key, tradeoff: o.meaning, changes: [] })),
        source: { document, block: b.id, digest: b.digest, offered: at },
      };
      if (b.about.length) c.about = b.about;
      if (b.recommend !== null) c.recommend = b.recommend;
      entries.push(c);
      const unknown = b.about.filter((x) => !known.has(x));
      /** @type {OfferLine} */
      const line = { block: b.id, outcome: open ? 'again' : 'offered', id };
      if (open) line.replaced = open.id;
      if (unknown.length) line.problem = `about: names ${unknown.join(', ')}, which the plan does not have`;
      lines.push(line);
    }
    for (const p of bad) {
      lines.push({ block: p.id, outcome: 'malformed', problem: p.problem });
      const open = fromHere.find((c) => c.source && c.source.block === p.id && !handled.has(c));
      if (open) withdrawOne(open, `${p.id} is no longer a well-formed decision in the document`);
    }
    for (const c of fromHere) if (!handled.has(c)) withdrawOne(c, `${c.source ? c.source.block : 'its block'} is no longer in the document`);
    /** @type {string[]} */
    const gone = [];
    for (const c of handled) {
      if (entries.includes(c)) continue;
      const dropped = dropLeftApprovals(f, c.id, null);
      if (!dropped.ok) return dropped;
      gone.push(c.id, ...dropped.dropped);
    }
    writeJsonAtomic(f.choices, entries);
    // the choices that left the list take their holds (step t58)
    if (gone.length) dropHolds(f, gone);
    return { ok: true, title: got.title, lines };
  });
}

/**
 * pick(name, { id, option, note }, env, docs) -> { ok, ruling, approval } or why not: the page picks an option, with
 * the owner's note if any; a document's choice is read again first (docs), and refused if its passage changed. The pick is a
 * ruling (it changes nothing in the plan); an option with changes becomes a question in Approvals first (fromChoice
 * names the choice), so a hub that stops between the two leaves that question, and picking again finds it.
 * @param {string} name
 * @param {Partial<PickBody> | { id?: unknown, option?: unknown, note?: unknown }} [body]
 * @param {Env} [env]
 * @param {DocReader} [docs]
 * @returns {Promise<PickResult>}
 */
export function pick(name, { id, option, note } = {}, env = process.env, docs) {
  return queued(name, () => {
    const f = files(name, env);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const open = openChoice(f, id);
    if (!open.ok) return open;
    const { choice, plan } = open;
    if (typeof option !== 'number' || !Number.isInteger(option) || option < 0 || option >= choice.options.length) {
      return { ok: false, status: 400, problems: [`Pick one of the ${choice.options.length} options of choice ${choice.id} (0 to ${choice.options.length - 1}).`] };
    }
    const words = noteOf(note);
    if (!words.ok) return words;
    const read = passageNow(choice, docs);
    if (!read.ok) return read;
    const o = choice.options[option];
    const at = new Date().toISOString();
    /** @type {string | null} */
    let approval = null;
    if (o.changes.length) {
      const read = readQuestionFile(f);
      if (read.notList) return { ok: false, problems: read.problems };
      const words = `${choice.question} Picked: ${o.name}`;
      // checked against the plan as it is now, an approval a stopped pick left included: the plan may have moved since
      const checked = applyChanges(plan, o.changes, { by: personOf(settings), at });
      const invalid = checked.problems.length ? checked.problems : validatePlan(checked.plan);
      if (invalid.length) return { ok: false, problems: [`"${o.name}" no longer applies to the plan: ${invalid.join('; ')}. Pick another option, or None of these.`] };
      const left = read.questions.find((q) => q.fromChoice === choice.id);
      if (left && left.question === words) approval = left.id;
      else {
        approval = uniqueId('q', new Set([...read.questions.map((q) => q.id), ...plan.rulings.map((r) => r && r.questionId).filter(isText)]));
        /** @type {Question} */
        const q = { id: approval, asked: at, by: choice.by || 'Claude Code', question: words, recommendation: o.tradeoff, changes: o.changes, fromChoice: choice.id, ...(typeof choice.noTouches === 'string' ? { noTouches: choice.noTouches } : {}) };
        writeJsonAtomic(f.questions, [...read.entries, q]);
      }
    }
    // a question left by an earlier pick of another option (the hub stopped) gives way to this pick
    const dropped = dropLeftApprovals(f, choice.id, approval);
    if (!dropped.ok) return dropped;
    return settle(f, settings, open, option, approval, at, { note: words.note, read: read.read, alsoOn: dropped.dropped });
  });
}

/**
 * noneOfThese(name, { id, note }, env, docs) -> { ok, ruling } or why not: the page settles a choice with nothing
 * picked, with the owner's note if any (their own answer). It is recorded, as a pick is; nothing in the plan changes.
 * @param {string} name
 * @param {{ id?: unknown, note?: unknown }} [body]
 * @param {Env} [env]
 * @param {DocReader} [docs]
 * @returns {Promise<PickResult>}
 */
export function noneOfThese(name, { id, note } = {}, env = process.env, docs) {
  return queued(name, () => {
    const f = files(name, env);
    const { settings, problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const open = openChoice(f, id);
    if (!open.ok) return open;
    const words = noteOf(note);
    if (!words.ok) return words;
    const read = passageNow(open.choice, docs);
    if (!read.ok) return read;
    const dropped = dropLeftApprovals(f, open.choice.id, null);
    if (!dropped.ok) return dropped;
    return settle(f, settings, open, null, null, new Date().toISOString(), { note: words.note, read: read.read, alsoOn: dropped.dropped });
  });
}

/**
 * withdrawChoice(name, { id }, env): a session takes back its own open choice (to offer better options). Nothing
 * is recorded in the plan, as for a withdrawn question.
 * @param {string} name
 * @param {{ id?: unknown }} [body]
 * @param {Env} [env]
 * @returns {Promise<WriteResult & { question?: string }>}
 */
export function withdrawChoice(name, { id } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const open = openChoice(f, id);
    if (!open.ok) return open;
    const dropped = dropLeftApprovals(f, open.choice.id, null);
    if (!dropped.ok) return dropped;
    writeJsonAtomic(f.choices, open.entries.filter((x) => x !== open.choice));
    dropHolds(f, [open.choice.id, ...dropped.dropped]);
    return { ok: true, question: String(open.choice.question || '') };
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
    // goals and steps come back; each step still present keeps its daily log, and what is logged without a ruling
    // (its links and its headline) unless the ruling undone set that field itself
    const now = new Map(current.steps.map((s) => [s.id, s]));
    /** @param {'goal' | 'step'} kind @param {string} id @param {string} field */
    const setBy = (kind, id, field) => (target.changes || []).some((c) => c && c.kind === kind && c.id === id && (c.op === 'add' || (c.value !== undefined && c.value !== null && Object.hasOwn(c.value, field)) || (target.undoes && Array.isArray(c.fields) && c.fields.includes(field))));
    /**
     * A goal or step renamed since (step t57) keeps its title and mark, unless the ruling undone set its title itself.
     * @template {GoalItem | StepItem} T
     * @param {'goal' | 'step'} kind
     * @param {T} out
     * @param {T} kept
     * @returns {T}
     */
    const keepRename = (kind, out, kept) => (kept.renamed && !setBy(kind, kept.id, 'title') ? { ...out, title: kept.title, renamed: kept.renamed } : out);
    const steps = snap.steps.map((s) => {
      const kept = now.get(s.id);
      // a step brought back comes without a hold: undo never reopens the card it waited on (step t58)
      if (!kept) { if (!s.held) return s; const { held, ...rest } = s; return rest; }
      /** @type {Record<string, unknown>} */
      const out = { ...s, history: kept.history || {} };
      /** @type {Record<string, unknown>} */
      const now1 = kept;
      // a hold (step t58) is kept as it is now too: undo never reopens its card, so an old one could never end
      for (const field of ['links', 'headline', 'set', 'held']) {
        // a change can set links, never a headline (only a status does), so the step's latest headline always stays
        if (field === 'links' && setBy('step', s.id, field)) continue;
        if (now1[field] !== undefined) out[field] = now1[field]; else delete out[field];
      }
      return keepRename('step', /** @type {StepItem} */ (out), kept);
    });
    const goalsNow = new Map(current.goals.map((g) => [g.id, g]));
    const goals = snap.goals.map((g) => { const kept = goalsNow.get(g.id); return kept ? keepRename('goal', g, kept) : g; });
    // the goals keep the owner's order (step t53): a reorder is not undone, and a goal brought back goes to the end
    const restored = { goals: inOrder(goals, current.goals.map((g) => g.id)), steps };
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
export function setStatus(name, { step, status, note, headline, now = new Date() } = {}, env = process.env) {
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
    if (status === 'waiting on you' && !n) return { ok: false, problems: [`Say what it waits on: status ${step} "waiting on you" --note "<what the owner is to do, such as: PR 9 ready to merge>"`] };
    if (headline !== undefined && (typeof headline !== 'string' || headline.length > 120 || /[\r\n]/.test(headline))) return { ok: false, problems: ['A headline is one line of at most 120 characters: the gist, with the detail in --note'] };
    const head = typeof headline === 'string' ? headline.trim() : '';
    const date = today(settings.timeZone, now);
    const text = n ? `${status} (${n})` : status;
    // the headline belongs to this status: a status logged without one clears the last, so it never goes stale;
    // and it says it was set by hand, and when: the button's pull-request events after it win, older ones never do
    return writeStatuses(f, plan, (p) => {
      const x = p.steps.find((y) => y.id === step);
      if (!x) return;
      x.history = { ...(x.history || {}), [date]: text };
      if (head) x.headline = head; else delete x.headline;
      x.set = { at: now.toISOString(), by: 'hand' };
    });
  });
}

/**
 * inOrder(goals, ids) -> the goals in the order of ids; any not named there follow, in their own order.
 * @param {GoalItem[]} goals
 * @param {string[]} ids
 * @returns {GoalItem[]}
 */
function inOrder(goals, ids) {
  const at = new Map(ids.map((id, i) => [id, i]));
  const named = goals.filter((g) => at.has(g.id)).sort((a, b) => /** @type {number} */ (at.get(a.id)) - /** @type {number} */ (at.get(b.id)));
  return [...named, ...goals.filter((g) => !at.has(g.id))];
}

/**
 * setOrder(name, { goals }, env) -> { ok } or the problems: the goals in the owner's order (step t53), the first the
 * priority. Set on the page like a status, so written with no ruling; a hand edit waiting for a ruling stays flagged.
 * @param {string} name
 * @param {Partial<OrderBody>} [body]
 * @param {Env} [env]
 * @returns {Promise<WriteResult>}
 */
export function setOrder(name, { goals } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const { plan, problems } = loadPlan(f);
    if (problems.length) return { ok: false, problems };
    const have = plan.goals.map((g) => g.id);
    const ids = Array.isArray(goals) ? goals : [];
    const once = new Set(ids);
    const whole = Array.isArray(goals) && ids.every((id) => typeof id === 'string' && have.includes(id)) && once.size === ids.length && ids.length === have.length;
    if (!whole) return { ok: false, problems: [`The order names every goal once: ${have.join(', ')}`] };
    const r = writeStatuses(f, plan, (p) => { p.goals = inOrder(p.goals, /** @type {string[]} */ (ids)); });
    if (!r.ok) return r;
    // when the owner last set it: a running paired session is told on its next message, and the page knows which
    // plans have this write (every payload says it, as orderAt)
    // always after the last one, even if the clock stepped back or two writes share a millisecond
    const prev = orderSetAt(name, env);
    const at = new Date(Math.max(Date.now(), prev ? Date.parse(prev) + 1 : 0)).toISOString();
    writeJsonAtomic(path.join(f.dir, '.order.json'), { at });
    return { ...r, at };
  });
}

/**
 * holdStep(name, { step, on, reason } | { step, off: true }, env) -> { ok, held } or the problems: a session holds
 * a step on an approval or choice it waits on, with its reason (step t58), as a status is written: no ruling. The
 * step keeps its status; a hold is not a blocker. A new hold replaces the old; off ends it. Only a step that is not
 * done, and only on a question or choice open now. The hold goes when the owner rules on that card (dropHolds).
 * @param {string} name
 * @param {Partial<HoldBody> & { now?: Date }} [body]
 * @param {Env} [env]
 * @returns {Promise<{ ok: true, held: Held | null } | { ok: false, problems: string[] }>}
 */
export function holdStep(name, { step, on, reason, off, now = new Date() } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const { plan, problems } = loadPlan(f);
    if (problems.length) return { ok: false, problems };
    const item = plan.steps.find((s) => s.id === step);
    if (!item) {
      if (plan.goals.some((g) => g.id === step)) return { ok: false, problems: [`${step} is a goal: only a step can be held`] };
      return { ok: false, problems: [`There is no step ${typeof step === 'string' ? step : ''}`] };
    }
    if (off === true) {
      if (!item.held) return { ok: false, problems: [`Step ${step} is not held`] };
      const r = writeStatuses(f, plan, (p) => { const x = p.steps.find((s) => s.id === step); if (x) delete x.held; });
      return r.ok ? { ok: true, held: null } : r;
    }
    if (statusOf(item).status === 'done') return { ok: false, problems: [`Step ${step} is done: there is nothing to hold`] };
    if (typeof on !== 'string' || !on) return { ok: false, problems: ['A hold names the approval or choice it waits on: --on <question or choice id>'] };
    // a card with a ruling is settled, even while a stopped write leaves it listed
    const ruled = plan.rulings.some((r) => r && r.questionId === on);
    const open = !ruled && (readQuestionFile(f).questions.some((q) => q.id === on) || readChoiceFile(f).items.some((c) => c.id === on));
    if (!open) return { ok: false, problems: [`There is no open approval or choice ${on} to hold step ${step} on`] };
    if (typeof reason !== 'string') return { ok: false, problems: [`A reason is words, one line of 1 to ${MAX_REASON} characters`] };
    const why = reason.trim();
    if (/[\r\n\u2028\u2029]/.test(why)) return { ok: false, problems: ['A reason is one line: no line breaks'] };
    if (!why || why.length > MAX_REASON) return { ok: false, problems: [`A reason is 1 to ${MAX_REASON} characters (this has ${why.length})`] };
    /** @type {Held} */
    const held = { on, reason: why, at: now.toISOString(), by: 'Claude Code' };
    const r = writeStatuses(f, plan, (p) => { const x = p.steps.find((s) => s.id === step); if (x) x.held = { ...held }; });
    return r.ok ? { ok: true, held } : r;
  });
}

/**
 * dropHolds(f, on): removes every hold on a card the owner ruled on or its session withdrew (step t58), as a
 * status is written. Called inside the queued write that settles the card; a plan it cannot read is left as it is
 * (the page shows a hold only while its card is open).
 * @param {ReturnType<typeof files>} f
 * @param {string | string[]} on one card, or several (a choice and the approvals a stopped pick left for it)
 */
function dropHolds(f, on) {
  const cards = new Set(Array.isArray(on) ? on : [on]);
  /** @param {StepItem} s */
  const heldHere = (s) => !!s.held && cards.has(s.held.on);
  const { plan, problems } = loadPlan(f);
  if (problems.length || !plan.steps.some(heldHere)) return;
  writeStatuses(f, plan, (p) => { for (const s of p.steps) if (heldHere(s)) delete s.held; });
}

/**
 * renameItem(name, { id, title }, env) -> { ok, kind, from, to } or the problems: a goal's or step's title
 * corrected with no ruling (step t57), as a status is. It keeps a mark ({ from, to, at, by }) so the owner sees it
 * and can undo it; a second rename while the first is still shown keeps the first from, and renaming back to it
 * removes the mark.
 * @param {string} name
 * @param {Partial<RenameBody> & { now?: Date }} [body]
 * @param {Env} [env]
 * @returns {Promise<{ ok: true, kind: 'goal' | 'step', from: string, to: string } | { ok: false, problems: string[] }>}
 */
export function renameItem(name, { id, title, now = new Date() } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const { plan, problems } = loadPlan(f);
    if (problems.length) return { ok: false, problems };
    const kind = plan.goals.some((g) => g.id === id) ? 'goal' : plan.steps.some((x) => x.id === id) ? 'step' : null;
    if (!kind) return { ok: false, problems: [`There is no goal or step ${id}`] };
    if (typeof title !== 'string') return { ok: false, problems: ['A title is words, one line of 1 to 200 characters'] };
    const to = title.trim();
    if (/[\r\n\u2028\u2029]/.test(to)) return { ok: false, problems: ['A title is one line: no line breaks'] };
    if (!to || to.length > MAX_TITLE) return { ok: false, problems: [`A title is 1 to ${MAX_TITLE} characters (this has ${to.length})`] };
    const item = /** @type {GoalItem | StepItem} */ ((kind === 'goal' ? plan.goals : plan.steps).find((x) => x.id === id));
    const was = item.title || '';
    // a title changed by hand and waiting for a ruling is not one the owner saw approved: renaming it would write
    // the same words into the baseline too and hide the hand edit
    const base = pendingOutside(f, plan) ? readBaseline(f) : null;
    const approved = base && (kind === 'goal' ? base.goals : base.steps).find((x) => x.id === id);
    if (base && (!approved || approved.title !== item.title)) {
      return { ok: false, problems: [`${kind === 'goal' ? 'Goal' : 'Step'} ${id}'s title was changed by hand and waits for the owner's ruling: rename it after that ruling.`] };
    }
    const mark = item.renamed;
    // the title the owner last saw approved: the first from of a mark still shown
    const from = mark && renameShown(plan, mark) ? mark.from : was;
    const r = writeStatuses(f, plan, (p) => {
      const x = /** @type {GoalItem | StepItem | undefined} */ ((kind === 'goal' ? p.goals : p.steps).find((y) => y.id === id));
      if (!x) return;
      x.title = to;
      if (to === from) delete x.renamed; else x.renamed = { from, to, at: afterRulings(p, now).toISOString(), by: 'Claude Code' };
    });
    return r.ok ? { ok: true, kind, from: was, to } : r;
  });
}

/**
 * undoRename(name, { id }, env) -> { ok, title } or the problems: puts a renamed goal's or step's earlier title back
 * and removes the mark. Refused, with the reason, when it has no mark or its title is not the renamed one any more.
 * @param {string} name
 * @param {Partial<RenameUndoBody> & { now?: Date }} [body]
 * @param {Env} [env]
 * @returns {Promise<{ ok: true, title: string } | { ok: false, problems: string[] }>}
 */
export function undoRename(name, { id, now = new Date() } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const { plan, problems } = loadPlan(f);
    if (problems.length) return { ok: false, problems };
    const item = /** @type {GoalItem | StepItem | undefined} */ ([...plan.goals, ...plan.steps].find((x) => x.id === id));
    if (!item) return { ok: false, problems: [`There is no goal or step ${id}`] };
    const mark = item.renamed;
    if (!mark) return { ok: false, problems: [`${id} has no rename to undo`] };
    if (item.title !== mark.to) return { ok: false, problems: [`The title of ${id} has changed since it was renamed, so there is nothing to undo`] };
    if (!renameShown(plan, mark)) return { ok: false, problems: [`A ruling was made after ${id} was renamed, so the new title stands and there is nothing to undo`] };
    const title = mark.from;
    const r = writeStatuses(f, plan, (p) => {
      const x = /** @type {GoalItem | StepItem | undefined} */ ([...p.goals, ...p.steps].find((y) => y.id === id));
      if (!x) return;
      x.title = title;
      delete x.renamed;
    });
    if (!r.ok) return r;
    // the session that renamed it hears of the undo with the owner's next message, as a ruling is told, so it does
    // not rename it again; kept a day, at most MAX_UNDONE, as declines are. The title is undone whatever happens to
    // the note
    try {
      // later than every note kept too: with the latest ruling ahead of the clock, two undos would share a moment,
      // and the session, told up to the first, would never hear the second
      const notes = readUndone(f);
      const at = new Date(notes.reduce((t, u) => Math.max(t, Date.parse(u.at) + 1), afterRulings(plan, now).getTime()));
      const kept = notes.filter((u) => at.getTime() - Date.parse(u.at) < DAY);
      writeJsonAtomic(path.join(f.dir, UNDONE_FILE), [{ at: at.toISOString(), id: String(id), from: title, to: mark.to }, ...kept].slice(0, MAX_UNDONE));
    } catch (e) { console.error(`The undo of the rename of ${id} in ${name} could not be noted for the paired session: ${e instanceof Error ? e.message : String(e)}`); }
    return { ok: true, title };
  });
}

/** The renames the owner undid lately (step t57), newest first, for the paired session to hear. */
const UNDONE_FILE = '.renames-undone.json';
const MAX_UNDONE = 20;
const DAY = 24 * 60 * 60 * 1000;

/**
 * A moment no earlier than now and after the plan's latest ruling, even if the clock stepped back: a rename shown
 * (renameShown) and an undo told (heard moves past the rulings told) compare it with the rulings' moments.
 * @param {Pick<Plan, 'rulings'>} plan
 * @param {Date} now
 * @returns {Date}
 */
const afterRulings = (plan, now) => new Date(plan.rulings.reduce((t, r) => { const at = Date.parse(r.at) + 1; return at > t ? at : t; }, now.getTime()));

/**
 * The undo notes on disk, the well-formed ones; a missing or broken file reads as none.
 * @param {Files} f
 * @returns {RenameUndone[]}
 */
function readUndone(f) {
  /** @type {unknown} */
  let raw = null;
  try { raw = readJson(path.join(f.dir, UNDONE_FILE)); } catch { raw = null; }
  if (!Array.isArray(raw)) return [];
  /** @type {RenameUndone[]} */
  const out = [];
  for (const u of raw) {
    if (u && typeof u === 'object' && typeof u.at === 'string' && !Number.isNaN(Date.parse(u.at)) && typeof u.id === 'string' && typeof u.from === 'string' && typeof u.to === 'string') out.push({ at: u.at, id: u.id, from: u.from, to: u.to });
  }
  return out;
}

/**
 * renamesUndoneAfter(name, since, env) -> the renames the owner undid after since, in the last day (step t57).
 * @param {string} name
 * @param {string} since
 * @param {Env} [env]
 * @returns {RenameUndone[]}
 */
export function renamesUndoneAfter(name, since, env = process.env) {
  const now = Date.now();
  return readUndone(files(name, env)).filter((u) => u.at > since && now - Date.parse(u.at) < DAY);
}

/**
 * Writes status entries into the plan (change, applied to it) with no ruling. A hand edit still waiting for a
 * ruling stays flagged: the baseline takes the same entries, so only the hand edit differs from it.
 * @param {Files} f
 * @param {Plan} plan
 * @param {(p: Plan) => void} change
 * @returns {{ ok: true } | { ok: false, problems: string[] }}
 */
function writeStatuses(f, plan, change) {
  const pending = pendingOutside(f, plan);
  change(plan);
  const bad = validatePlan(plan);
  if (bad.length) return { ok: false, problems: bad };
  if (!pending) { writePlan(f, plan); return { ok: true }; }
  const base = readBaseline(f);
  writeJsonAtomic(f.plan, versioned(plan));
  if (base) { change(base); writeJsonAtomic(f.baseline, versioned(base)); }
  return { ok: true };
}

/**
 * applyMoves(name, moves, env) -> { ok, moved } or the problems: the statuses Check the PRs works out, written in one
 * queued write with no ruling: each under its event's day, with its headline, set by its pull request. A move for a
 * step no longer in the plan is skipped. moves may be a function of the plan as it is at the write, so newest wins
 * is judged against a status logged while GitHub was being read.
 * @param {string} name
 * @param {Move[] | ((plan: Plan) => Move[])} moves
 * @param {Env} [env]
 * @returns {Promise<{ ok: true, moved: Move[] } | { ok: false, problems: string[] }>}
 */
export function applyMoves(name, moves, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    const { plan, problems } = loadPlan(f);
    if (problems.length) return { ok: false, problems };
    const ids = new Set(plan.steps.map((x) => x.id));
    const moved = (typeof moves === 'function' ? moves(plan) : moves).filter((m) => ids.has(m.step));
    if (!moved.length) return { ok: true, moved };
    const r = writeStatuses(f, plan, (p) => {
      for (const m of moved) {
        const x = p.steps.find((y) => y.id === m.step);
        if (!x) continue;
        x.history = { ...(x.history || {}), [m.day]: m.note ? `${m.status} (${m.note})` : m.status };
        if (m.headline) x.headline = m.headline; else delete x.headline;
        x.set = { at: m.at, by: 'pr', pr: { repo: m.pr.repo, number: m.pr.number } };
      }
    });
    return r.ok ? { ok: true, moved } : r;
  });
}

/**
 * readSeen(name, env) -> what the hub saw of the project's pull requests (.seen.json in its record folder): the
 * draft changes it saw and when, and when it first saw CodeRabbit clean. A missing or unreadable file is {}.
 * @param {string} name
 * @param {Env} [env]
 * @returns {Seen}
 */
export function readSeen(name, env = process.env) {
  try {
    const v = readJson(path.join(files(name, env).dir, '.seen.json'));
    return v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Seen} */ (v) : {};
  } catch { return {}; }
}
/**
 * orderSetAt(name, env) -> when the owner last set the goals' order (step t53), or null when never (or unreadable).
 * @param {string} name
 * @param {Env} [env]
 * @returns {string | null}
 */
export function orderSetAt(name, env = process.env) {
  try {
    const v = /** @type {{ at?: unknown } | null} */ (readJson(path.join(files(name, env).dir, '.order.json')));
    return v && typeof v.at === 'string' && !Number.isNaN(Date.parse(v.at)) ? v.at : null;
  } catch { return null; }
}
/**
 * writeSeen(name, seen, env): keeps what the hub saw, for the next read and after a restart.
 * @param {string} name
 * @param {Seen} seen
 * @param {Env} [env]
 * @returns {void}
 */
export function writeSeen(name, seen, env = process.env) {
  writeJsonAtomic(path.join(files(name, env).dir, '.seen.json'), seen);
}

/**
 * setLink(name, { step, url, label, remove }, env) -> { ok, label } or the problems: a link on a step, added (or
 * relabelled, for an address the step has) or taken off. No ruling, like a status: links are the log of where the
 * work is, not a decision.
 * @param {string} name
 * @param {Partial<LinkBody>} [body]
 * @param {Env} [env]
 * @returns {Promise<LinkResult>}
 */
export function setLink(name, { step, url, label, remove } = {}, env = process.env) {
  return queued(name, () => {
    const f = files(name, env);
    const { problem } = settingsFor(f);
    if (problem) return { ok: false, problems: [problem] };
    if (!webAddress(url)) return { ok: false, problems: [`"${String(url)}": a link is an http or https address, such as https://github.com/owner/repo/pull/12`] };
    const address = /** @type {string} */ (url);
    if (label !== undefined && (typeof label !== 'string' || label.length > 120)) return { ok: false, problems: ['A link\'s label is words, at most 120 characters'] };
    const { plan, problems } = loadPlan(f);
    if (problems.length) return { ok: false, problems };
    const s = plan.steps.find((x) => x.id === step);
    if (!s) return { ok: false, problems: [`Step ${step} does not exist`] };
    const links = Array.isArray(s.links) ? [...s.links] : [];
    const at = links.findIndex((l) => l && l.url === address);
    /** @type {string} */
    let said;
    if (remove) {
      if (at < 0) return { ok: false, problems: [`Step ${step} has no link to ${address}`] };
      said = links[at].label;
      links.splice(at, 1);
    } else {
      said = label && label.trim() ? label.trim() : at >= 0 ? links[at].label : linkLabel(address);
      if (at >= 0) links[at] = { label: said, url: address };
      else if (links.length >= MAX_LINKS) return { ok: false, problems: [`Step ${step} has ${MAX_LINKS} links already: unlink one first`] };
      else links.push({ label: said, url: address });
    }
    const write = (/** @type {StepItem} */ x, /** @type {StepLink[]} */ list) => { if (list.length) x.links = list; else delete x.links; };
    const pending = pendingOutside(f, plan);
    write(s, links);
    const bad = validatePlan(plan);
    if (bad.length) return { ok: false, problems: bad };
    if (!pending) { writePlan(f, plan); return { ok: true, label: said }; }
    // a hand edit is still waiting for a ruling: the baseline takes the link too, as it takes a status
    const base = readBaseline(f);
    const bs = base ? base.steps.find((x) => x.id === step) : undefined;
    if (base && bs) {
      // the same change on the baseline's own list, so a hand edit to the links stays flagged; both lists are
      // checked before either file is written
      const own = (Array.isArray(bs.links) ? bs.links : []).filter((l) => l && l.url !== address);
      const was = Array.isArray(bs.links) ? bs.links.findIndex((l) => l && l.url === address) : -1;
      if (!remove) {
        if (was < 0 && own.length >= MAX_LINKS) return { ok: false, problems: [`Step ${step} has ${MAX_LINKS} links already, as the hub last wrote the plan: unlink one first`] };
        if (was >= 0) own.splice(was, 0, { label: said, url: address }); else own.push({ label: said, url: address });
      }
      write(bs, own);
    }
    writeJsonAtomic(f.plan, versioned(plan));
    if (base && bs) writeJsonAtomic(f.baseline, versioned(base));
    return { ok: true, label: said };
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
