// Every shape the hub stores or sends, in one place. The hub's files stay plain JavaScript (.mjs, and the page's
// ui/7*-hub*.js); they name these types in JSDoc, and the TypeScript compiler checks them against the code:
//
//   npx --yes -p typescript@5.9.3 -p @types/node@18.19.130 -c 'tsc -p hub/jsconfig.json --typeRoots "$(dirname "$(command -v tsc)")/../@types"'
//
// (docs/development.md says more). Nothing here is installed or loaded when the hub runs.
//
// When the hub moves into Weaver-Web (stage two), Weaver-Web's Rust structs lead and generate these definitions
// (ts-rs or specta), and this file is replaced. So the shapes are ones serde maps cleanly:
//   - every union of objects is tagged by a `kind` string (serde: #[serde(tag = "kind")]), except these:
//       - Claude Code's own settings and hook input (ClaudeSettings, HookInput), as Claude Code's format has them;
//       - WriteResult, tagged by `ok` (true, or false with the problems);
//       - GhResult, tagged by `ok`, as the hub's call to gh answers;
//   - ids and dates are strings: a Day is YYYY-MM-DD, a Moment is ISO-8601 (new Date().toISOString());
//   - no field is sometimes one type and sometimes another, except those listed in docs/development.md under
//     "Shapes to straighten in stage two", which stored files depend on;
//   - an optional field is marked `?` and is left out when it has no value; a field that is always written but
//     may have no value is `T | null` (serde: Option<T> without skip_serializing_if). Never both.

// ---------- words for strings ----------

/** A local calendar date, YYYY-MM-DD, in the project's time zone. */
export type Day = string;
/** A moment, ISO-8601 with the time zone (2026-12-04T15:20:00.000Z). */
export type Moment = string;
/** A goal or step id: letters, digits, dots, dashes and underscores, starting with a letter or digit. */
export type ItemId = string;
/** A GitHub repository, owner/name. */
export type RepoName = string;

/** A step's status as the record writes it. On screen: To do, In progress, In review, Waiting on you, Done. */
export type Status = 'not started' | 'in work' | 'in review' | 'waiting on you' | 'done';
/** The words on screen for a status. */
export type StatusWord = 'To do' | 'In progress' | 'In review' | 'Waiting on you' | 'Done';
/**
 * One day of a step's history as stored: the status, optionally followed by a note in brackets,
 * "in work (waiting on CI)". (Stage two: { status, note }; see "Shapes to straighten in stage two".)
 */
export type HistoryText = string;

// ---------- the decider ----------

/**
 * Who decided a ruling, mirroring Weaver-Web's `enum Principal { Server, Person { person_id: String } }`.
 * In stage one personId is "local:<hub.json's person>"; stage two's IAM gives the real id. name is the name shown.
 * Made only by decider(settings) in hub/lib/record.mjs.
 */
export type Principal =
  | { kind: 'person'; personId: string; name: string }
  | { kind: 'server' };

// ---------- stored: <state folder>/projects/<name>/ ----------

/** A repository in hub.json, as the hub writes it: its folder relative to the root, and its GitHub name. */
export interface RepoLink { path: string; github: RepoName }
/** A repository in hub.json: written by the hub as a RepoLink; a bare "owner/name" written by hand also reads. */
export type RepoEntry = RepoLink | RepoName;

/** hub.json: a project's settings. */
export interface Settings {
  /** Absent in files written before 2026-12-04, which read as version 1; every write sets it. */
  schemaVersion?: 1;
  name: string;
  /** The folder the map is built from, an absolute path. */
  root: string;
  repos: RepoEntry[];
  /** Who rules: the name written in every ruling's by ("Todd"). */
  person: string;
  /** An IANA time zone, America/Chicago unless set. */
  timeZone: string;
  /** Days a step may keep its status before it counts as stuck. */
  stuckDays: number;
  /** Retired 2026-12-07 with the hub's chat: files written before keep them, and nothing reads them. */
  assistant?: unknown;
  sessionId?: unknown;
}

/** A block marked by hand on a goal or step: who decided it and when are stamped by the hub, never proposed. */
export interface Block {
  reason?: string;
  by: string;
  at: Moment;
}

/** A pull request a step names. */
export interface PrLink { repo: RepoName; number: number }
/** When, and by what, a step's current status was set (step t21): by hand, or by a pull request's event. */
export type StatusSet = { at: Moment; by: 'hand' } | { at: Moment; by: 'pr'; pr: PrLink };

/** The mark a hold (propose.mjs hold, step t58) leaves on a step: the open approval or choice it waits on, and why. Not a blocker; it goes when the owner rules on that card. */
export interface Held { on: string; reason: string; at: Moment; by: 'Claude Code' }

/** The mark a rename (propose.mjs rename, step t57) leaves on a goal or step; shown until a ruling is made after `at`. */
export interface Renamed { from: string; to: string; at: Moment; by: 'Claude Code' }

export type Goal = {
  id: ItemId;
  title?: string;
  /** Set by rename, never by a change; Undo puts `from` back. */
  renamed?: Renamed;
  summary?: string;
  /** Map references: a route as "METHOD /path", a module by its node id, a file or folder by its path. */
  touches?: string[];
  block?: Block;
};

/** A link a step carries: a pull request, a report page, a release. Only http and https addresses. */
export interface StepLink { label: string; url: string }

export type Step = {
  id: ItemId;
  goal: ItemId;
  title?: string;
  /** Set by rename, never by a change; Undo puts `from` back. */
  renamed?: Renamed;
  /** Up to 20 links, added with propose.mjs link (no approval round) or by a question's changes. */
  links?: StepLink[];
  /** The latest status's one-line headline (status --headline), shown before its note; the next status without one clears it. */
  headline?: string;
  /** Who set the current status, and when; written by the hub alone (absent on steps written before step t21). */
  set?: StatusSet;
  /** One entry per local date. A step added by a ruling starts with {}; a hand-written one may have none. */
  history?: Record<Day, HistoryText>;
  touches?: string[];
  repos?: string[];
  prs?: PrLink[];
  waitsOn?: ItemId[];
  block?: Block;
  /** Set by hold, never by a change; shown only while its card is open (step t58). */
  held?: Held;
};

/** What a change sets on a goal: any of its fields but the id. `block: null` in an update clears the block. */
export type GoalValue = Partial<Omit<Goal, 'id' | 'block' | 'renamed'>> & { block?: Block | null };
/** What a change sets on a step: any of its fields but the id. `block: null` in an update clears the block. */
// a step's headline and daily log come only from status, never from a change
export type StepValue = Partial<Omit<Step, 'id' | 'block' | 'headline' | 'history' | 'renamed' | 'held'>> & { block?: Block | null };
export type ChangeOp = 'add' | 'update' | 'remove';

/** A change to a goal. A ruling's record of an Undo names the fields it changed instead of a value. */
export interface GoalChange { op: ChangeOp; kind: 'goal'; id: ItemId; value?: GoalValue; fields?: string[] }
/** A change to a step. */
export interface StepChange { op: ChangeOp; kind: 'step'; id: ItemId; value?: StepValue; fields?: string[] }
/** One change a question proposes, or a ruling made, tagged by the kind of item it changes. */
export type Change = GoalChange | StepChange;

/** One decision in the record. Rulings are never edited or removed. */
export interface Ruling {
  id: string;
  at: Moment;
  /** The name shown: "Decided by Todd". */
  by: string;
  /** Who decided, as a principal. Rulings written before 2026-12-04 have none and still read. */
  byPrincipal?: Principal;
  question: string;
  recommendation?: string;
  /** Why a step it adds names no files, as the proposer said (t46). */
  noTouches?: string;
  /** The person's own words, or "Approved". */
  answer: string;
  changes: Change[];
  /** The conflicts the person approved past. */
  warnings: string[];
  /** A change to plan.json made outside a ruling and still waiting when this one was made, in words. */
  outside: string | null;
  /** The .history snapshot of the plan before this ruling changed it (only when it changed the plan). */
  before?: string;
  /** For an Undo: the id of the ruling it undid. */
  undoes?: string;
  /** The question this ruling answered (rulings from Approve, from 2026-12-04): a question is approved once. For a pick, the choice's id. */
  questionId?: string;
  /** For a pick or None of these on a choice (2026-12-08): every option, the one picked and the approval it became. */
  choice?: ChoiceRecord;
  /** The owner's note with a pick or None of these, verbatim (2026-12-08). */
  note?: string;
}

/** plan.json: the ratified plan. Also .written.json (the plan as the hub last wrote it) and each .history snapshot. */
export interface Plan {
  /** Absent in files written before 2026-12-04, which read as version 1; every write sets it. Another version is refused. */
  schemaVersion?: 1;
  goals: Goal[];
  steps: Step[];
  rulings: Ruling[];
}

/** One open question, in questions.json (a list of these). */
export interface Question {
  id: string;
  asked: Moment;
  /** Who proposed it: "Claude Code" unless the proposer says. */
  by: string;
  question: string;
  recommendation?: string;
  changes: Change[];
  /** The choice whose picked option this question carries (2026-12-08). */
  fromChoice?: string;
  /** Why a step it adds names no files, folders or endpoints in touches, as the proposer said (t46). */
  noTouches?: string;
}

/** One option of a choice: a short name, its trade-off in words, and the plan changes it would make. */
export interface ChoiceOption { name: string; tradeoff: string; changes: Change[] }
/** An entry of choices.json: an open decision between two to four options, until the page picks one or none. */
export interface Choice {
  id: string;
  asked: Moment;
  /** Who proposed it: "Claude Code" unless the proposer says. */
  by: string;
  question: string;
  options: ChoiceOption[];
  /** Why a step an option adds names no touches, as the proposer said (t46); a picked option's approval carries it. */
  noTouches?: string;
  /** For a choice offered from a document's decision block (2026-12-08): where it came from, as offered. */
  source?: ChoiceSource;
  /** The goals or steps it is about, from the block's about: (a document's choice). */
  about?: ItemId[];
  /** The option name recommended, from the block's recommend: (a document's choice). */
  recommend?: string;
}
/** Where a document's choice came from: the document's id as the Document column knows it, the block's id, the sha256 of its lines and when it was offered. */
export interface ChoiceSource { document: string; block: string; digest: string; offered: Moment }
/** Reads a document for the record (hub/server.mjs builds it): its text and title, or null when it is gone or larger than the hub serves. */
export interface DocReader { read(id: string): { text: string; title: string } | null }
/** One line of an offer: what became of one block, or of an open choice from the document. */
export interface OfferLine {
  block: string | null;
  outcome: 'offered' | 'again' | 'open' | 'settled' | 'settled-changed' | 'malformed' | 'withdrawn';
  /** The choice's id (offered, again, open, withdrawn). */
  id?: string;
  /** For again: the choice it replaced. */
  replaced?: string;
  /** For settled: the ruling. */
  ruling?: string;
  problem?: string;
}
/** What offering a document gives back. */
export type OfferResult = { ok: true; title: string; lines: OfferLine[] } | WriteRefusal;
/** A decision block read from a Markdown document (hub/lib/decisions.mjs): its id, question, options as key and meaning, the key recommended, the goals or steps it is about, and the sha256 of its inner lines. */
export interface DecisionBlock { id: string; question: string; options: { key: string; meaning: string }[]; recommend: string | null; about: string[]; digest: string; line: number }
/** A malformed decision block: its id when it has one, the line of its fence (from 1), and what is wrong. */
export interface DecisionProblem { id: string | null; line: number; problem: string }
/** What a pick recorded (Ruling.choice): every option, the index picked (null for None of these), and the approval it became (null when none). */
export interface ChoiceRecord {
  options: ChoiceOption[]; picked: number | null; approval: string | null;
  /** For a document's choice: its document and block, the block's sha256, the whole document's sha256 as read for the pick, and the copy kept of it (relative to the project's state folder). */
  source?: { document: string; block: string; digest: string; docDigest: string; copy: string };
}

// ---------- stored: <state folder>/ ----------

/** <state folder>/server.json: the running hub, for propose.mjs. */
export interface ServerFile { pid: number; port: number; url: string; token: string; startedAt: Moment }
/** What hub/lib/client.mjs callHub gives back when the hub answered: its status and its JSON body (null when none). */
export interface HubAnswer { ok: boolean; status: number; data: unknown }
/** <state folder>/hub.lock: one hub per state folder. url is null until the hub listens. */
export interface HubLock { pid: number; url: string | null; startedAt: Moment }
/** <state folder>/settings.json: the hub's own settings. */
export interface HubSettingsFile { projectsRoot?: string }

// ---------- read from GitHub (hub/lib/github.mjs) ----------

export type PrState = 'open' | 'closed' | 'merged';
export type Checks = 'passing' | 'failing' | 'pending' | 'none';
export type Review = 'approved' | 'changes requested' | 'waiting' | 'none';

/** A pull request as the hub reads it from gh. */
export interface Pr {
  repo: RepoName;
  number: number;
  title: string;
  url: string;
  state: PrState;
  draft: boolean;
  opened: Moment | null;
  /** When it merged or closed. */
  closed: Moment | null;
  merged: boolean;
  head: string;
  base: string;
  checks: Checks;
  review: Review;
  /** Its branch is in another repository (a fork). */
  cross: boolean;
  /** CodeRabbit's verdict, from the minute read of an open card (step t55); not in a list read. */
  cr?: CrVerdict | null;
}

/** A CodeRabbit review of a pull request (step t21): when, of which commit, its state, and the comments it counts (null: none named). */
export interface CrReview { at: Moment; commit: string; state: string; count: number | null }
/** CodeRabbit's summary comment: the commit it last covered, and whether that pass found nothing. */
export interface CrSummary { commit: string; clean: boolean }
/** One pull request as gh pr view gives it, with CodeRabbit's reviews and summary. */
export interface PrView {
  repo: RepoName; number: number; state: PrState; draft: boolean; opened: Moment | null; closed: Moment | null; merged: boolean;
  /** Its latest commit (headRefOid). */
  head: string;
  /** When that commit was made (its committedDate), or null when GitHub did not say. */
  headAt: Moment | null;
  reviews: CrReview[];
  summary: CrSummary | null;
  /** Its checks and GitHub's review decision, as in a list read (step t55). */
  checks: Checks;
  review: Review;
}
/** The severity a CodeRabbit line comment gives itself (step t55); 'other' when it names none. */
export type CrSeverity = 'critical' | 'major' | 'minor' | 'trivial' | 'other';
/** One CodeRabbit line comment that starts a thread: the commit it was made on, its severity, when. */
export interface CrComment { commit: string; severity: CrSeverity; at: Moment }
export type CrCommentsFetch = { ok: true; comments: CrComment[] } | { ok: false; message: string };
/** What a pull request card says of CodeRabbit (step t55): its round, its latest verdict's commit, that round's comments by severity (null: not read), clean, and whether a newer commit waits for it. */
export interface CrVerdict { round: number; commit: string; counts: Record<CrSeverity, number> | null; clean: boolean; behind: boolean; /** its summary is on a commit its review has not reached yet: the round is running */ reviewing: boolean }
/** What the minute read of an open card last saw (step t55): when it began (ms), the pull request's state, checks and review, and CodeRabbit's verdict. */
export interface WatchedPr { at: number; state: PrState; draft: boolean; closed: Moment | null; merged: boolean; checks: Checks; review: Review; cr: CrVerdict }
export type PrViewFetch = { ok: true; view: PrView } | { ok: false; message: string };
/**
 * What the hub saw of a pull request (step t21, kept in .seen.json): its draft state since when at the earliest, the
 * last read that saw it (checked), and the last press that read its latest commit not yet clean (look). clean is
 * left by builds before the review of PR 33 and never read.
 */
export interface SeenEntry { draft: boolean; at: Moment; checked?: Moment; look?: { commit: string; at: Moment }; clean?: { commit: string; at: Moment } }
/** Keyed "owner/name#12", the repository in lower case. */
export type Seen = Record<string, SeenEntry>;
/** What noteSeen reads of a pull request: a list read's or a view. */
export type SeenInput = Pick<PrView, 'repo' | 'number' | 'draft' | 'opened' | 'state'> & Partial<Pick<PrView, 'head' | 'summary'>>;
/** What a pull request (or a step's, together) says: a status, its note and headline, and when the event that gave it happened. */
export interface Signal { status: Status; note: string; headline: string; at: Moment; pr: PrLink }
/** A status the press writes: on the event's day in the project's time zone, set by the pull request. */
export interface Move extends Signal { step: ItemId; day: Day }
/** What CodeRabbit last said; a clean summary's time is null (the rules give it the earliest it could be). */
export type Verdict = { kind: 'clean'; commit: string; at: Moment | null } | { kind: 'comments'; count: number | null; at: Moment } | { kind: 'none' };

/** How the last read of a repository's pull requests went; 'reading' until the hub has read it once. */
export type PrStatus = 'ok' | 'missing' | 'signed-out' | 'error' | 'reading';

/** fetchPrs(): one repository's read. */
export interface PrFetch {
  status: Exclude<PrStatus, 'reading'>;
  message?: string;
  items: Pr[];
  /** On an answer that is ok: the limit asked for, and limited: true when GitHub gave that many. */
  limit?: number;
  limited?: boolean;
  /** When the hub began the last read of this repository that succeeded: its items are from then (step t55). */
  read?: string;
}
/** What the hub holds per repository: the last read, keeping the last good items when a read fails. */
export type PrsHeld = Record<RepoName, PrFetch>;

/** A stack: a pull request based on another one's branch joins that one's stack. members start with the root. */
export interface Stack { root: number; members: number[] }

/** gh's result, from runGh(). */
export type GhResult =
  | { ok: true; stdout: string; stderr: string }
  | { ok: false; missing?: boolean; timedOut?: boolean; code?: number | null; stderr?: string; error: string };

// ---------- sent: the payload a project's page receives (hub/lib/computed.mjs) ----------

/** A pull request in the payload: its days in the project's time zone and the steps that name it. */
export interface PrItem extends Pr {
  openedOn: Day | null;
  closedOn: Day | null;
  steps: ItemId[];
}
/** A step's linked pull request, for blockers and conflicts. */
export interface LinkedPr extends PrItem { open: boolean }
export interface StackWithSteps extends Stack { steps: ItemId[] }

/** One repository's pull requests in the payload. */
export interface RepoPrs {
  status: PrStatus;
  message?: string;
  limited?: true;
  limit?: number;
  items: PrItem[];
  stacks: StackWithSteps[];
}

export type BlockerKind = 'question' | 'checks' | 'waits-on' | 'stuck' | 'hand';
/** What holds a step up. "Blocked" is never a status: it is this, computed. */
export interface Blocker {
  step: ItemId;
  kind: BlockerKind;
  reason: string;
  /** The date the reason dates from. */
  since: Day | null;
  /** The day it began to hold the step up (the strip turns Blocked there). */
  from: Day;
}

export type ConflictKind = 'started' | 'broken-wait' | 'cycle' | 'off-map' | 'collision' | 'goal-left' | 'overlap';
/** What a draft would break in the ratified plan. */
export interface Conflict { kind: ConflictKind; ids: ItemId[]; message: string; /** for an overlap: the id of the other open question */ question?: string }

export interface DiffItem { kind: 'goal' | 'step'; id: ItemId; title?: string }
export interface DiffChange { kind: 'goal' | 'step'; id: ItemId; fields: string[] }
/** What a draft adds, changes and removes, goals and steps. */
export interface Diff { added: DiffItem[]; changed: DiffChange[]; removed: DiffItem[] }

/** An open question as an approval: the draft plan it makes, its diff and conflicts, and the changes that no longer apply. */
export interface DecisionApproval extends Question {
  kind: 'decision';
  draft: Plan;
  diff: Diff;
  conflicts: Conflict[];
  problems: string[];
}
/** A choice's option as the page shows it: drawn on the plan as an approval's changes are. */
export interface OptionCard extends ChoiceOption {
  draft: Plan;
  diff: Diff;
  conflicts: Conflict[];
  problems: string[];
}
/** An open choice as the page shows it: each option drawn, and the open questions and choices that change the same goals or steps. */
export interface ChoiceCard extends Omit<Choice, 'options' | 'source'> {
  options: OptionCard[];
  /** For a document's choice: its document, block and title, and whether its passage is as offered ('same'), changed or gone. */
  source?: { document: string; block: string; title: string; state: 'same' | 'changed' | 'gone' };
  overlaps: { question: string; ids: ItemId[] }[];
}
/** A pull request in a stack, open, merged or closed, riding inside its stack's merge approval. */
export interface StackedPr {
  number: number;
  title: string;
  url: string;
  checks: Checks;
  review: Review;
  draft: boolean;
  stackedOn: number | null;
  steps: ItemId[];
  state: 'open' | 'merged' | 'closed';
}
/** A stack whose root is open, not a draft, and based on main. Shown, not merged: stage one never writes to GitHub. */
export interface MergeApproval {
  kind: 'merge';
  /** "owner/name#12" */
  id: string;
  repo: RepoName;
  number: number;
  title: string;
  url: string;
  checks: Checks;
  review: Review;
  stackedOn: null;
  opened: Moment | null;
  steps: ItemId[];
  stacked: StackedPr[];
  /** CodeRabbit's verdict, once the minute read of an open page has read the card (step t55). */
  cr: CrVerdict | null;
}
export type Approval = DecisionApproval | MergeApproval;

/** A dot on the strip: a ruling on the day it was made, or a report on the date its header or file name gives. */
export interface StripEvent { kind: 'ruling' | 'report'; id: string; on: Day; label: string }

/** One bar on the strip: a stack of pull requests. Days count from 0, the range's first day. */
export interface StripBar {
  lane: RepoName;
  root: number;
  startDay: number;
  endDay: number;
  /** For a stack still open, the day a blocker on one of its steps began to hold it up, inside the bar; or null. */
  blockedFrom: number | null;
  steps: ItemId[];
}
/** The strip for a range of days. */
export interface Strip { from: Day; to: Day; days: Day[]; bars: StripBar[]; rulings: StripEvent[] }
/** GET /hub/api/projects/<name>/strip?from&to. reading: pull requests are still being read back to from; partial: from is further back than the hub reads. */
export interface StripAnswer extends Strip { today: Day; reading: boolean; partial: boolean }

/** A change to plan.json made outside a ruling, waiting for one. */
export interface Outside { summary: string; since: Moment }

/** The project as the page needs it. */
export interface ProjectInfo { name: string; root: string; person: string; timeZone: string }

export interface Progress { done: number; total: number }

/** A step or goal that names something the map does not have (hub/lib/conflicts.mjs offMapItems, step t67). */
export interface OffMapItem { kind: 'step' | 'goal'; id: ItemId; title: string; names: string[] }

/** Everything a project's page shows: the record as read, and what the hub works out from it. */
export interface Payload {
  /** When the owner last set the goals' order (step t53), read before the plan; null when never. */
  orderAt?: Moment | null;
  project: ProjectInfo;
  today: Day;
  plan: Plan;
  progress: Record<ItemId, Progress>;
  approvals: Approval[];
  /** The open choices (2026-12-08). */
  choices: ChoiceCard[];
  blockers: Blocker[];
  outside: Outside | null;
  problems: string[];
  prs: Record<RepoName, RepoPrs>;
  events: StripEvent[];
  /** The default range, the 14 days ending today; other ranges come from the strip route. */
  strip: Strip;
  /** The project's reports and its own docs, newest first, without their text (the documents route has it). */
  documents: DocListed[];
  /** Each map reference the plan and its drafts name, as the map's card id, or null when nothing on the map has it. */
  mapIds: Record<string, string | null>;
  /** Every step and goal that names something not on the map, with those names (step t67); empty with no map. */
  offMap: OffMapItem[];
  /** Whether the project has a map (graph.json and index.html in its map folder); the empty page reloads once it does. */
  map: boolean;
  /** The map page's stamp (index.html's time, file number and size), null with no map: the map page reloads when it changes (t65). */
  mapStamp: string | null;
  /** The paired Claude Code session, the others seen lately, and the staging tray. */
  pairing: PairingView;
  /** The hub's preferences, the same on every project (2026-12-10). */
  preferences: Preferences;
}

// ---------- documents: the project's reports and its own Markdown docs ----------

/** A shared copy as hub/lib/shared.mjs lists it in <project state>/shared/shared.json. */
export interface Share {
  /** The copy's file name in the shared folder: the source's base name, 8 hex of a hash, its extension. */
  file: string;
  /** The document's path in its repository, such as docs/superpowers/specs/x.md. */
  source: string;
  repo: RepoName;
  /** The pull request whose merge or close removes the copy. */
  number: number;
  step: string | null;
  /** When it was shared (ISO). */
  at: string;
  sha256: string;
}
/** POST /hub/api/projects/<name>/shared: share a copy, or take one away with remove: true (no text then). */
export interface ShareBody {
  source: string;
  number: number;
  /** One of the project's repositories; may be left out when it has exactly one. */
  repo?: RepoName;
  step?: string;
  text?: string;
  remove?: boolean;
}
/** Where a document comes from: the project's reports (<project state>/reports/), its own docs/ folder, or a shared copy (<project state>/shared/). */
export type DocSource = 'report' | 'docs' | 'shared';
/** Where a project's documents are (hub/server.mjs docPlaces): its reports folder, its root, its shared copies' folder. */
export interface DocPlaces { reportsDir: string; root: string | null; sharedDir: string }
/** What a shared copy is a copy of, as its document entry carries it. */
export type ShareInfo = Pick<Share, 'source' | 'repo' | 'number' | 'step' | 'at'>;
/** A document as the payload lists it: everything but its text. */
export interface DocMeta {
  /** r:<file> for a report, d:<path under docs/> for one of the project's own docs, s:<file> for a shared copy. */
  id: string;
  source: DocSource;
  /** A report's or a shared copy's file name, or docs/<path> for one of the project's own docs. */
  file: string;
  title: string;
  /** From the header, else a leading YYYY-MM-DD in the file name; null when neither gives one. */
  date: Day | null;
  /** The goal ids, step ids or card references its header names. */
  about: string[];
  summary: string;
  kind: 'md' | 'html';
  /** The file's revision (its time and size as the hub last read it): it changes when any of the file changes. */
  rev: string;
  /** A shared copy's: what it is a copy of, and the pull request whose merge or close removes it. */
  share?: ShareInfo;
  /** When the file was last written (ISO time): the Document column's Latest reports go by it. */
  added: string;
}
/** A document as the payload lists it: also the key that opens it in the page's frame and the path the session opens. */
export interface DocListed extends DocMeta {
  /** HMAC-SHA256 of the project and the id under a key the hub makes at each start, as hex. Opens only this document. */
  key: string;
  /** docs/<path> in the project for one of its own docs; a report's full path. */
  path: string;
}
/** A document as indexed: also its plain text, at most 20,000 characters, for search. */
export interface Doc extends DocMeta { text: string }
/** GET /hub/api/projects/<name>/documents: every document with its text, for the page's search. */
export interface DocumentsAnswer { documents: Doc[] }
/** A report printed as a PDF (hub/lib/pdf.mjs), or why not, with the status the hub answers. */
export type PdfResult = { ok: true; pdf: Buffer } | { ok: false; status: number; error: string };
/** GET /hub/api/projects/<name>/documents/<id> for a Markdown document (an HTML report is served as its own page). */
export interface MarkdownDocAnswer { title: string; markdown: string; decisions?: DocDecisionView[] }
/** One decision block of a document as the page draws it (hub/lib/decisions.mjs decisionViews): its state, the open choice or the ruling, and why a malformed one is not a decision. */
export interface DocDecisionView {
  block: string;
  /** The line of the block's fence in the Markdown answered (from 1): the page finds the block by it. */
  line: number;
  state: 'open' | 'changed' | 'settled' | 'ruled-earlier' | 'not-offered' | 'malformed';
  choiceId?: string;
  ruling?: { id: string; answer: string; by: string; at: Moment; note?: string };
  offered?: Moment;
  problem?: string;
}

/** GET /hub/api/projects: one line per project on the front page. */
export interface ProjectSummary {
  name: string;
  root: string | null;
  /** Open questions. */
  waiting: number;
  /** Whether a Claude Code session is paired with the project. */
  paired: boolean;
  map: boolean;
  /** Why the project's record could not be read. */
  problem?: string;
}

/** GET /hub/api/folders: the folders a new project can be made from. */
export interface FolderList { root: string | null; folders: string[]; error?: string }

// ---------- the paired Claude Code session and the staging tray (hub/lib/pairing.mjs) ----------

/** How Claude Code says a session started: SessionStart's `source`. */
export type SessionSource = 'startup' | 'resume' | 'clear' | 'compact';
/** A Claude Code session seen in a project's folder. pid is its terminal's Claude Code process, when known. */
/** heard: rulings and declines up to this moment have been told to the session (its briefing, or a message that carried them); null reads as started. */
export interface SessionSeen { id: string; pid: number | null; started: Moment; source: SessionSource; lastPrompt: Moment | null; remoteId: string | null; heard: Moment | null; /** the last reorder of the goals it was told (step t53); with none, when it started (its briefing gave the order) */ orderHeard?: Moment | null }
/** A question the page declined, kept a day so the paired session is told (the plan records nothing for a decline). */
export interface DeclinedQuestion { id: string; question: string; at: Moment }
/** session.json: the paired session, whether the owner picked it by hand, the last day's sessions (newest first, at most 10) and the last day's declined questions (at most 20). */
export interface SessionFile { paired: SessionSeen | null; picked: boolean; recent: SessionSeen[]; declined: DeclinedQuestion[]; waited?: WaitedQuestion[]; /** the last day's questions a session withdrew: wait says Withdrawn */ withdrawn?: DeclinedQuestion[] }
/** A question whose ruling (or decline) propose.mjs wait printed to the session: kept a day, so the hook does not tell it again. */
export interface WaitedQuestion { id: string; at: Moment }
/** What can be staged for Claude Code. */
export type StagedKind = 'goal' | 'step' | 'card' | 'pr' | 'passage' | 'file';
/** A thing the page stages: its kind, its id (a path for a passage or a file) and its words. */
export interface StagedSelection { kind: StagedKind; id: string; label?: string }
/** A thing in the tray. sent and sentWith are set once a message took it. */
export interface StagedItem { ref: string; kind: StagedKind; id: string; label: string; staged: Moment; sent: Moment | null; sentWith: string | null }
/** A collect handed out and not yet confirmed. Its items stay armed, so what is armed then goes with the next message. */
export interface PendingCollect { ticket: string; refs: string[]; at: Moment }
/** staged.json: the tray, the refs armed for the next message, and a pending collect. */
export interface StagedFile { items: StagedItem[]; armed: string[]; pending: PendingCollect | null }
// ---------- preferences: the hub's own, the same on every project (hub/lib/preferences.mjs) ----------

/** The hub's preferences (step t49), kept in <state folder>/preferences.json. */
export interface Preferences {
  /** When you pick something: the map goes to its work (every), or stays until Review on map / Show on map (button). */
  follow: 'every' | 'button';
  /** The focus a page opens on (step t51): the open goals first, the finished ones first, or all of them. */
  focus: 'open' | 'finished' | 'all';
  /** The save's number, its time in ms and above every number before it (0 before the first): the newest save wins on every page. */
  version: number;
}
/** writePreferences: the preferences as saved, or what is wrong with the change. */
export type PreferencesResult = WriteResult<{ preferences: Preferences }>;

/** What the page is told about pairing (Payload.pairing). */
export interface PairingView { paired: SessionSeen | null; recent: SessionSeen[]; items: StagedItem[]; armed: string[] }
/** What pairing's collect gives the hub: the refs to attach, the ticket to confirm them with (null when none), and for the paired session's typed message the moment it last heard rulings up to (null otherwise) with the declines since. */
export interface CollectResult { items: string[]; ticket: string | null; since: Moment | null; declined: DeclinedQuestion[]; /** a reorder of the goals after this is told (step t53) */ orderSince?: Moment | null }
/** staged/add */
export type StageResult = WriteResult<{ ref: string }>;
/** pair/start, from the SessionStart hook: the session's id, how it started, its terminal's Claude Code process and its Remote Control id. */
export interface PairStartBody { id: string; source: SessionSource; pid?: number | null; remoteId?: string | null }
/** pair/start's answer: the briefing to add to the session's context, and the moment of the last ruling it tells (null when none), for pair/heard once the hook printed it. */
export type PairStartResult = WriteResult<{ briefing: string; heardUpTo: Moment | null }>;
/** pair/heard, from a hook that printed the rulings it was given: the session has heard up to upTo. */
export interface PairHeardBody { sessionId: string; upTo: Moment }
/** pair/line's answer: the status line's words. */
export type PairLineResult = WriteResult<{ line: string }>;
/** pair/collect's answer to the hook: the refs, the ticket, and the rulings to tell the session, one block of lines each. */
export type PairCollectResult = WriteResult<{ items: string[]; ticket: string | null; heard: string[]; heardUpTo: Moment | null }>;

// ---------- Claude Code's settings and hook input, as hub/pair.mjs reads them ----------

/** One command hook in Claude Code's settings. */
export interface HookEntry { type: 'command'; command: string; timeout?: number }
/** A matcher group of hooks for one event. */
export interface HookGroup { matcher?: string; hooks: HookEntry[] }
/** The status line entry. */
export interface StatusLineEntry { type: 'command'; command: string; refreshInterval?: number; padding?: number }
/** The parts of Claude Code's settings.json that pair.mjs touches; every other key is kept as it is. */
export interface ClaudeSettings { hooks?: Record<string, HookGroup[]>; statusLine?: StatusLineEntry; enabledPlugins?: Record<string, boolean>; [key: string]: unknown }
/** What Claude Code writes on a hook's or the status line's stdin, as far as pair.mjs reads it. */
export interface HookInput { session_id?: string; cwd?: string; source?: SessionSource; prompt?: string; hook_event_name?: string; workspace?: { current_dir?: string } }

// ---------- sent: the project's event stream (GET /hub/api/projects/<name>/events) ----------

/** event: plan */
export type PlanEvent = Payload;
/** event: problem, when the payload could not be made. */
export interface ProblemEvent { error: string }
/** event: map, after the plan, when the map's graph.json or index.html was written: the map page reloads (t65). */
export interface MapEvent { /** The map's files written since the last event, sorted: graph.json, index.html or both. */ files: string[] }
/** Each event's name and its data. */
export interface StreamEvents { plan: PlanEvent; problem: ProblemEvent; map: MapEvent }

// ---------- API request and response bodies (POST /hub/api/projects/<name>/<action>) ----------

/** questions: a proposal, from propose.mjs (with the hub's token). */
export interface QuestionBody { question: string; recommendation?: string; changes?: Change[]; by?: string; /** Why a step it adds names no touches (t46). */ noTouches?: string }
/** status: a step's status for today. */
export interface StatusBody { step: ItemId; status: Status; note?: string; /** One line, at most 120 characters, shown before the note. */ headline?: string }
/** POST order (page only, step t53): every goal's id once, in the owner's order, the first the priority. */
export interface OrderBody { goals: ItemId[] }
/** POST rename: a goal's or step's title corrected, with no approval (step t57). */
export interface RenameBody { id: ItemId; title: string }
/** hold (step t58, session, no page key): hold a step on an open approval or choice with a reason, or off: true to end its hold. */
export interface HoldBody { step: ItemId; on?: string; reason?: string; off?: boolean }
/** POST rename-undo (page only): a rename taken back. */
export interface RenameUndoBody { id: ItemId }
/** .renames-undone.json in the project's state folder: a rename the owner undid (the title is `from` again, not `to`), kept a day (at most 20, newest first) so the paired session is told once. */
export interface RenameUndone { at: Moment; id: ItemId; from: string; to: string }
/** POST links: a link added to a step (or relabelled, for an address it has), or with remove, taken off. */
export interface LinkBody { step: ItemId; url: string; label?: string; remove?: boolean }
/** What links answers: ok with the link's label, or the problems. */
export type LinkResult = { ok: true; label: string } | WriteRefusal;
/** approve (page only): note becomes the ruling's answer; empty means "Approved". */
export interface ApproveBody { id: string; note?: string }
/** decline (page only). */
export interface DeclineBody { id: string }
/** choices: a decision between two to four options. */
export interface ChoiceBody { question: string; options: ChoiceOption[]; by?: string; /** Why a step an option adds names no touches (t46). */ noTouches?: string }
/** choices/pick (page only): the index of the option picked. choices/none (page only) takes { id }. */
export interface PickBody { id: string; option: number; note?: string }
/** undo (page only): with ruling, only when that ruling is the newest one that can be undone. */
export interface UndoBody { ruling?: string }
/** POST /hub/api/projects (page only): a new project from a folder in the projects folder. */
export interface CreateBody { dir: string }

/** A write refused: problems or an error in words. status (in the hub only, never sent) says 400 or 409. */
export interface WriteRefusal { ok: false; problems?: string[]; error?: string; status?: 400 | 409 }
/** What a write answers: ok, with what that write gives back, or refused. */
export type WriteResult<T extends object = {}> = ({ ok: true } & T) | WriteRefusal;
/** What Check the PRs answers (step t21): each step it moved, to what, and the pull requests it could not read, as "owner/name#12". */
export interface CheckAnswer { moved: Array<{ step: ItemId; status: Status }>; unread: string[] }
/** questions */
export type AskResult = WriteResult<{ id: string }>;
/** shared: the copy kept and its document id (nothing more when one is taken away). */
export type ShareResult = WriteResult<{ share?: Share, id?: string }>;
/** approve, undo */
export type RulingResult = WriteResult<{ ruling: Ruling }>;
/** pick: the ruling, and the approval the picked option became (null when it changes nothing in the plan). */
export type PickResult = WriteResult<{ ruling: Ruling, approval: string | null }>;
/** POST /hub/api/projects */
export type CreateResult = WriteResult<{ name: string }>;
/** Any other answer the API gives when it cannot act: { error }. */
export interface ErrorAnswer { error: string }

// ---------- the record as read (hub/lib/record.mjs) ----------

export interface RecordRead {
  settings: Settings;
  plan: Plan;
  questions: Question[];
  problems: string[];
  outside: Outside | null;
  /** plan.json could not be read whole: plan is the last plan the hub wrote (or an empty one). */
  planBad: boolean;
  /** questions.json could not be read as a list: no question is shown, so one could be open unseen. */
  questionsBad: boolean;
  /** The open choices (choices.json). */
  choices: Choice[];
  /** choices.json could not be read as a list: no choice is shown, so one could be open unseen. */
  choicesBad: boolean;
}

// ---------- the map, as the hub looks references up in it (hub/lib/maplookup.mjs) ----------

export interface MapLookup {
  /** The map's card id for a reference as the plan writes it, or null. */
  resolve(ref: string): string | null;
  /** A card's name. */
  name(id: string): string;
  /** Module ids from the outermost down to the one that holds the card. */
  ownerChain(id: string): string[];
}

// ---------- the page: window.FLOORPLAN_HUB, window.Floorplan and window.FloorplanHub ----------

/** What the hub writes into a map page it serves (and the map's server reads from FLOORPLAN_HUB). */
export interface HubPageConfig {
  base: string; token: string; project: string; pageKey: string; mapBase: string;
  /** Set on the page of a project with no map yet: the map page made from an empty map. */
  empty?: true;
  /** The project's folder, on the empty page. */
  root?: string;
  /** On the empty page, a folder that may hold an older map (floorplan or show-code, by name only), or null. */
  oldMap?: string | null;
  /** On the empty page, the build's OLD MAP line for that folder, word for word, or null. */
  oldMapLine?: string | null;
  /** The hub's own clone, on the empty page: the steps by hand run its scripts. */
  clone?: string;
}
/** What the hub writes into its front page. */
export interface FrontPageConfig { base: string; token: string; pageKey: string }

/** 'option' is a choice's option shown on the map: its id is "<choice id>/<index>". */
export type SelectionKind = 'goal' | 'step' | 'card' | 'pr' | 'passage' | 'approval' | 'option';
/** The one selection every column shares. */
export interface Selection { kind: SelectionKind; id: string; label: string }

export type ColumnId = 'goals' | 'choices' | 'approvals' | 'map' | 'details' | 'document';
export interface ColumnDef { id: ColumnId; width?: number; floor: number }
export interface PlacedColumn { id: ColumnId; left: number; width: number; folded: boolean }
export interface Layout { mode: 'wide' | 'laptop'; columns: PlacedColumn[] }
/**
 * The page's layout as the person left it, kept in the browser's storage per project (never sent to the hub).
 * widths and folded are keyed by column id; opened lists side columns' ids, the one opened last at the end.
 */
export interface LayoutState {
  widths: Record<string, number>;
  folded: Record<string, boolean>;
  opened: string[];
  view?: 'map' | 'documents' | 'work';
  /** The timeline strip's height on a wide screen, when the owner changed it. */
  strip?: number;
  /** The goal row's height on a wide screen, when the owner changed it (step t52). */
  goalRow?: number;
}
export interface Box { left: number; top: number; width: number; height: number }
export interface LayoutEvent extends Layout { stage: Box }

/** The elements each part of the page draws into. */
export interface Slots {
  goalRow: HTMLElement;
  strip: HTMLElement;
  goals: HTMLElement;
  choices: HTMLElement;
  approvals: HTMLElement;
  details: HTMLElement;
  document: HTMLElement;
}

/** A goal card in the goal row: progress now and, with a draft, after. */
export interface GoalCard { id: ItemId; title: string; done: number; total: number; after: Progress | null; blocked: boolean }
export interface StepStatus { status: string; note: string; since: Day | null }
export interface PrStackRef { repo: RepoName; root: number; members: number[]; steps: ItemId[] }

/** ui/71-hub-layout.js headerMenu: a menu under a button in the map's header (Settings, Staged). */
export interface HeaderMenuOptions {
  /** The button's id, as other menus' `after` names it. */
  id: string;
  label: string;
  icon?: string;
  title?: string;
  /** The id of the button this one goes right after (now, or once that one is added). */
  after?: string;
  /** An extra class on the menu, for its own styles. */
  cls?: string;
  /** The menu's width in px (440 when not given). */
  width?: number;
  /** The menu's contents, drawn on open and on redraw. */
  draw: () => Node[];
  /** The data-menu-key of the control the keyboard goes to on open (and when the focused control is gone). */
  firstFocus?: () => string;
  onOpen?: () => void;
}
export interface HeaderMenu {
  btn: HTMLElement;
  menu: HTMLElement;
  isOpen: () => boolean;
  open: () => void;
  close: (backToButton?: boolean) => void;
  /** Draws the contents again, keeping the keyboard on the same control. */
  redraw: () => void;
  /** Changes the button's words (and the name a screen reader says). */
  setLabel: (words: string) => void;
  /** Puts the keyboard on the control with this data-menu-key, if it is there. */
  focusKey: (key: string) => void;
}

/** The helpers the page's hub parts share (FloorplanHub.lib), each added by the part that owns it. */
export interface HubLib {
  /** The goals followed now on the goal row: the ones clicked, and the pick's (ui/72, step t68). */
  followedGoals?: () => Set<string>;
  // ui/71-hub-layout.js
  COLUMNS?: ColumnDef[];
  GAP?: number;
  RAIL?: number;
  MARGIN?: number;
  WIDE?: number;
  BANDS?: { wide: { goalRow: number; strip: number }; laptop: { goalRow: number; strip: number } };
  layoutColumns?: (width: number, state?: Partial<LayoutState> | null) => Layout;
  openColumn?: (state: Partial<LayoutState> | null, id: string) => LayoutState;
  resizeColumn?: (state: Partial<LayoutState> | null, id: string, width: number, totalWidth: number) => LayoutState;
  resetColumn?: (state: Partial<LayoutState> | null, id: string) => LayoutState;
  nudgeColumn?: (state: Partial<LayoutState> | null, id: string, key: string, totalWidth: number) => LayoutState;
  body?: (id: string) => HTMLElement | null;
  // ui/72-hub-goalrow.js
  STATUS_WORDS: Record<Status, StatusWord>;
  statusOf: (step: Step | null | undefined) => StepStatus;
  statusWord: (step: Step) => string;
  progressOf: (plan: Partial<Plan> | null | undefined) => Record<ItemId, Progress>;
  goalCards: (payload: Payload | null, draft?: Plan | DecisionApproval | null) => GoalCard[];
  stepChips: (step: Step, blockers: Blocker[], payload?: Payload | null) => string[];
  /** The open card a held step waits on (step t58), or null: a hold shows only while its card is open, never on a done step. */
  heldOn: (step: Step, payload?: Payload | null) => { kind: 'approval' | 'choice'; id: string; question: string } | null;
  goalStatus: (payload: Payload | null, goalId: ItemId) => string;
  cardMarks: (payload: Payload | null, approval?: DecisionApproval | null, keep?: (goalId: string) => boolean) => Record<string, string[]>;
  /** The goals that have steps, every one done. */
  finishedGoalIds: (payload: Payload | null) => Set<string>;
  /** The goal row's focus on this page (step t51), and whether a goal is in it. */
  focus?: () => 'open' | 'finished' | 'all';
  inFocus?: (goalId: string) => boolean;
  /** The goals' order with one moved just before or after another (step t53); every goal still once. */
  moveGoal: (order: ItemId[], id: ItemId, target: ItemId, place: 'before' | 'after') => ItemId[];
  cardIdOf: (payload: Payload | null, ref: string) => string | null;
  goalTouches: (plan: Partial<Plan> | null | undefined, goalId: ItemId) => string[];
  touchesOf: (plan: Partial<Plan> | null | undefined, kind: string, id: ItemId) => string[];
  blockedGoalIds: (payload: Payload | null) => Set<ItemId>;
  blockedStepIds: (payload: Payload | null) => Set<ItemId>;
  dateWords: (value: unknown, timeZone?: string) => string;
  /** Who set a step's status and when (step t21): "set by PR #12 at 3:10 PM", the date before the time when not today; '' with no stamp. */
  setWords: (step: Partial<Step> | null | undefined, timeZone: string, today?: Day) => string;
  decidedBy: (ruling: Ruling, timeZone?: string) => string;
  rulingsFor: (plan: Partial<Plan> | null | undefined, kind: string, id: ItemId) => Ruling[];
  approvalsFor: (payload: Payload | null, kind: string, id: ItemId) => DecisionApproval[];
  reviewed: (payload: Payload | null, selection: Selection | null) => DecisionApproval | null;
  itemOf: {
    (plan: Partial<Plan> | null | undefined, kind: 'goal', id: ItemId): Goal | null;
    (plan: Partial<Plan> | null | undefined, kind: 'step', id: ItemId): Step | null;
    (plan: Partial<Plan> | null | undefined, kind: string, id: ItemId): Goal | Step | null;
  };
  stepsOf: (plan: Partial<Plan> | null | undefined, goalId: ItemId) => Step[];
  timeZoneOf: (payload: Payload | null) => string;
  personOf: (payload: Payload | null) => string;
  prStack: (payload: Payload | null, id: string) => PrStackRef | null;
  stepsForPr: (payload: Payload | null, id: string) => ItemId[];
  make: <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: unknown) => HTMLElementTagNameMap[K];
  chip: (word: string) => HTMLSpanElement;
  progressLine: (card: GoalCard) => HTMLDivElement;
  stageRect: () => DOMRect | null;
  /** false: a selection only lights its cards, and Review on map still moves the map (t47; t49's setting sets it). */
  follow: boolean;
  // ui/71-hub-layout.js
  headerMenu?: (o: HeaderMenuOptions) => HeaderMenu | null;
  // ui/77-hub-tray.js: a moment as the tray says it (the time today, else the date and time), for Settings too
  clockOf?: (iso: unknown) => string;
  /** The selection's own cards on the map (t47). */
  selectionCards: (payload: Payload | null, sel: Selection | null) => string[];
  /** Whether you moved the map since the hub took it to the selection's work (t47). */
  awayFromWork: () => boolean;
  /** A Review on map / Show on map press, or a goal click with button false (t47). */
  pressShow: (sel: Selection, opts?: { button?: boolean }) => void;
  /** Keeps a button's label in step: "Back to the work" while its item is selected and the map was moved (t47). */
  workButton: (btn: HTMLButtonElement, sel: Selection, word: string) => void;
  // ui/73-hub-approvals.js
  approvalBuilders?: { decision: (a: DecisionApproval, payload: Payload) => HTMLElement; merge: (a: MergeApproval, payload: Payload) => HTMLElement };
  /** The Choices column's card for an open choice, drawn by the Document column in place of a document's decision block (78-hub-choices.js). */
  choiceCard?: (card: ChoiceCard, opts?: { inDocument?: boolean }) => HTMLElement | null;
  /** Opens a document in the Document column, scrolled to one of its decision blocks when named (76-hub-documents.js). */
  openDocument?: (id: string, block?: string) => Promise<void>;
  /** Draws the open document's decision cards again, the keyboard focus kept or given to want (76-hub-documents.js). */
  drawDocChoices?: (want: string | null) => void;
  /** "1 step added, 1 goal changed" from a diff; empty when it changes nothing. */
  changeWords?: (diff: Partial<Diff> | null | undefined) => string;
  /** A card's warnings as one closed line, "3 warnings", that opens on a click (ui/73, step t67); key keeps it open across redraws. */
  warningsFold?: (warnings: Conflict[], key: string, payload: Payload | null) => HTMLElement;
  /** Opens Details on the plan-wide list of steps and goals that name something not on the map (ui/74, step t67). */
  showOffMap?: () => void;
  /** The layout as it was placed last, or null before the first (ui/71-hub-layout.js). */
  lastLayout?: () => LayoutEvent | null;
  /** For the document column and Details: null while it shows; else the visible control leading back to it, its rail or a laptop's view button (ui/71-hub-layout.js). */
  wayTo?: (id: ColumnId) => HTMLButtonElement | null;
  /** Opens an HTML report in the sheet over the map; back gives focus to what opened it when the sheet closes (ui/79-hub-report-sheet.js). */
  openReportSheet?: (id: string, back?: () => void) => void;
  /** Download PDF for an HTML report, with the line beside it saying what is happening (ui/76-hub-documents.js). */
  pdfButton?: (doc: DocMeta) => { button: HTMLButtonElement; note: HTMLElement };
  // ui/71-hub-layout.js: opens a folded column (on a laptop, the Documents view for the document column)
  showColumn?: (id: ColumnId, opts?: { ifRoom?: boolean; reveal?: boolean }) => void;
  /** After a ruling: bring the card at that place in the column (or its last card) to the column's top. */
  landOn?: (cards: HTMLElement[], index: number) => void;
  // ui/76-hub-documents.js
  searchDocs?: <D extends DocMeta & { text?: string }>(docs: D[], query: string) => D[];
  /** A listed document as the session reads it in a passage chip: docs/<path>, or "hub report <file> <full path>". */
  docRef?: (id: string) => string | null;
  // ui/77-hub-tray.js: a staged thing's reference (hub/lib/pairing.mjs refOf gives the same), and staging one
  refOf?: (sel: Partial<StagedSelection> | null | undefined) => string | null;
  stage?: (sel: StagedSelection) => Promise<boolean>;
}

/** The page's events: the payload, a lost touch with the hub, the selection and the layout. */
export interface HubPageEvents {
  payload: Payload;
  problem: string;
  select: Selection | null;
  layout: LayoutEvent;
  /** The page is about to reload (the empty page into the map page, or a rebuilt map): each part keeps what would be lost. */
  leaving: null;
  /** The goal row's focus changed on this page (step t51). */
  focus: 'open' | 'finished' | 'all';
}

/** window.FloorplanHub: the page's link to the hub (ui/70-hub.js), only on a map page the hub serves. */
export interface FloorplanHub {
  payload: Payload | null;
  selection: Selection | null;
  problem: string | null;
  slots: Slots | null;
  on<K extends keyof HubPageEvents>(event: K, fn: (data: HubPageEvents[K]) => void): void;
  emit<K extends keyof HubPageEvents>(event: K, data: HubPageEvents[K]): void;
  select(sel: Selection | null): void;
  approve(id: string, note?: string): Promise<RulingResult>;
  decline(id: string): Promise<WriteResult>;
  undo(rulingId?: string): Promise<RulingResult>;
  refresh(): Promise<WriteResult>;
  /** Check the PRs (step t21): the steps it moved and the pull requests it could not read. */
  check(): Promise<WriteResult<CheckAnswer>>;
  /** Any other write the page makes with its key (the staging tray's). */
  write<T extends object = {}>(action: string, body: object): Promise<WriteResult<T>>;
  strip(from: Day, to: Day): Promise<({ ok: true } & StripAnswer) | { ok: false; error: string }>;
  lib: HubLib;
}

/** What the map's info() says about a card (only what the hub's parts read). */
export interface CardInfo { type: string; name: string; path?: string; r?: { m: string; p: string } }
/** A section the hub adds to the map's panel. */
/** top: after the header section (after other top sections); 'head': right under the header, above them. */
export interface PanelSection { top: boolean | 'head'; html: string; bind: (el: HTMLElement) => void }
/** The map's own events the hub's parts listen to. */
export interface FloorplanEvents { render: unknown; transform: unknown; panel: { selected?: unknown } | null }

/** window.Floorplan: the map page's own surface (assets/viewer.html), only the parts the hub's page uses. */
export interface FloorplanPage {
  on<K extends keyof FloorplanEvents>(event: K, fn: (data: FloorplanEvents[K]) => void): void;
  /** The item panel's sections are given the id of the card it shows. */
  addPanelSection(where: 'overview' | 'item', section: (id?: string, info?: CardInfo | null) => PanelSection | ''): void;
  cardRect?: (id: string) => DOMRect | null;
  info?: (id: string) => CardInfo | null;
  markCards?: (marks: Record<string, string[]>) => void;
  /** Opens the deepest board holding every card in ids and fits them; false, and nothing moves, when none is on the map (t47). */
  showCards?: (ids: string[], opts?: { after?: () => void; /** Called instead of after when a newer render overtook the move. */ dropped?: () => void }) => boolean;
  /** Where the map is: its board and zoom, to give back to restoreView (t47). */
  mapView?: () => MapView;
  /** Puts the map back on a board and zoom mapView gave (t47). */
  restoreView?: (view: MapView, opts?: { after?: () => void; /** Called instead of after when a newer render overtook the restore. */ dropped?: () => void }) => void;
  md(text: string): string;
  /** The map was rebuilt: says so and reloads the page in place (the hub's map event calls it, t65). */
  mapUpdated?: () => void;
  movePanel(el: HTMLElement): void;
  parentOf?: (id: string) => string | undefined;
  refreshPanel?: () => void;
  /** Opens Details on a panel of its own: html is put in place, then bind fills it (the Health list, the off-map list). */
  showPanel?: (html: string, bind: (el: HTMLElement) => void) => void;
  /** Closes that panel, back to what Details showed. */
  closePanel?: () => void;
  reveal?: (id: string) => void;
  /** Text as shown to people: invisible and reordering characters become visible [U+202E] markers. */
  revealHidden(text: unknown): string;
  setStageBox(box: Box): void;
  /** A card's right-click menu gains what build gives for it (null for nothing). */
  addMenuItem?: (build: (id: string, info: CardInfo | null) => MenuItem | null) => void;
  /** A button in the map's header (Settings uses it). */
  addHeaderButton?: (b: { id?: string; label?: string; icon?: string; svg?: string; title?: string; onClick?: (ev: MouseEvent, btn: HTMLButtonElement) => void }) => HTMLButtonElement;
  /** Opens the map's own right-click menu with these items. */
  openMenu?: (ev: MouseEvent, items: Array<MenuItem | MenuTitle | '-' | null>) => void;
}
/** Where the map is: the board it shows and its pan and zoom (t47). */
export interface MapView { container: string; t: { x: number; y: number; k: number }; /** The board shown or being drawn, when the map says (mapView gives it; restoreView ignores it). */ to?: string }
/** An item of the map's right-click menu. icon is one of the map's icon names. */
export interface MenuItem { label: string; icon?: string; hint?: string; run: () => void }
/** The menu's title line. */
export interface MenuTitle { title: string }

declare global {
  interface Window {
    FLOORPLAN_HUB?: HubPageConfig;
    Floorplan?: FloorplanPage;
    FloorplanHub?: FloorplanHub;
  }
}

// ---------- the hub-report skill's checker (hub/skills/hub-report/check-report.mjs) ----------

/** One broken rule (an error) or one thing for a person to look at (a warning). */
export interface ReportNote { rule: string; msg: string }
/** What check-report.mjs finds in one report; its JSON output with --json. */
export interface ReportCheck {
  file: string;
  errors: ReportNote[];
  warnings: ReportNote[];
  info: { words: number; prose_sentences: number; long_sentences: number; charts: number; svgs: number; headings: string[] };
}

// ---------- the hub-report skill in Claude Code's skills folder (hub/lib/skill-install.mjs) ----------

/** How the installed hub-report skill stands against the repository's. */
export type SkillState = 'missing' | 'current' | 'outdated' | 'edited' | 'own' | 'link' | 'notdir';
/** What install or remove did, in words for the terminal; ok false means it did not succeed, and it may have done part of its work. */
export interface SkillResult { ok: boolean; words: string }
