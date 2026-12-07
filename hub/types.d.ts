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
//       - the lines of Claude Code's own stream-json (StreamLine, HubLine), tagged by `type`, and inside them
//         ControlResponse.response, tagged by `subtype`, and PermissionResult, tagged by `behavior`, all as
//         Claude Code's format has them;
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

/** A step's status as the record writes it. On screen: To do, In progress, In review, Waiting for approval, Done. */
export type Status = 'not started' | 'in work' | 'in review' | 'waiting on you' | 'done';
/** The words on screen for a status. */
export type StatusWord = 'To do' | 'In progress' | 'In review' | 'Waiting for approval' | 'Done';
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

/** hub.json's assistant: Claude Code, turned on per project by the person from the page. */
export interface Assistant {
  /** The engine's key in hub/lib/engines.mjs: 'claude-code'. */
  engine: string;
  enabled: boolean;
  /** Who turned it on last, and when (set on each enabling, kept when it is turned off). */
  enabledBy?: string;
  enabledAt?: Moment;
}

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
  assistant: Assistant;
  /** The Claude Code conversation the chat resumes, a UUID; null until the first message. */
  sessionId: string | null;
}

/** A block marked by hand on a goal or step: who decided it and when are stamped by the hub, never proposed. */
export interface Block {
  reason?: string;
  by: string;
  at: Moment;
}

/** A pull request a step names. */
export interface PrLink { repo: RepoName; number: number }

export type Goal = {
  id: ItemId;
  title?: string;
  summary?: string;
  /** Map references: a route as "METHOD /path", a module by its node id, a file or folder by its path. */
  touches?: string[];
  block?: Block;
};

export type Step = {
  id: ItemId;
  goal: ItemId;
  title?: string;
  /** One entry per local date. A step added by a ruling starts with {}; a hand-written one may have none. */
  history?: Record<Day, HistoryText>;
  touches?: string[];
  repos?: string[];
  prs?: PrLink[];
  waitsOn?: ItemId[];
  block?: Block;
};

/** What a change sets on a goal: any of its fields but the id. `block: null` in an update clears the block. */
export type GoalValue = Partial<Omit<Goal, 'id' | 'block'>> & { block?: Block | null };
/** What a change sets on a step: any of its fields but the id. `block: null` in an update clears the block. */
export type StepValue = Partial<Omit<Step, 'id' | 'block'>> & { block?: Block | null };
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
  /** The question this ruling answered (rulings from Approve, from 2026-12-04): a question is approved once. */
  questionId?: string;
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
}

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

export type BlockerKind = 'waiting' | 'question' | 'checks' | 'waits-on' | 'stuck' | 'hand';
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
export interface Conflict { kind: ConflictKind; ids: ItemId[]; message: string }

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
/** An open pull request into another one's branch, riding inside its stack's merge approval. */
export interface StackedPr {
  number: number;
  title: string;
  url: string;
  checks: Checks;
  review: Review;
  draft: boolean;
  stackedOn: number | null;
  steps: ItemId[];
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
export interface ProjectInfo { name: string; root: string; person: string; timeZone: string; assistant: Assistant }

export interface Progress { done: number; total: number }

/** Everything a project's page shows: the record as read, and what the hub works out from it. */
export interface Payload {
  project: ProjectInfo;
  today: Day;
  plan: Plan;
  progress: Record<ItemId, Progress>;
  approvals: Approval[];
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
  /** Whether the project has a map (graph.json and index.html in its map folder); the empty page reloads once it does. */
  map: boolean;
  /** The paired Claude Code session, the others seen lately, and the staging tray. */
  pairing: PairingView;
}

// ---------- documents: the project's reports and its own Markdown docs ----------

/** Where a document comes from: the project's reports (<project state>/reports/) or its own docs/ folder. */
export type DocSource = 'report' | 'docs';
/** A document as the payload lists it: everything but its text. */
export interface DocMeta {
  /** r:<file> for a report, d:<path under docs/> for one of the project's own docs. */
  id: string;
  source: DocSource;
  /** A report's file name, or docs/<path> for one of the project's own docs. */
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
/** GET /hub/api/projects/<name>/documents/<id> for a Markdown document (an HTML report is served as its own page). */
export interface MarkdownDocAnswer { title: string; markdown: string }

/** GET /hub/api/projects: one line per project on the front page. */
export interface ProjectSummary {
  name: string;
  root: string | null;
  /** Open questions. */
  waiting: number;
  session: 'off' | 'stopped' | 'running' | 'terminal';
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
export interface SessionSeen { id: string; pid: number | null; started: Moment; source: SessionSource; lastPrompt: Moment | null; remoteId: string | null }
/** session.json: the paired session, whether the owner picked it by hand, and the last day's sessions (newest first, at most 10). */
export interface SessionFile { paired: SessionSeen | null; picked: boolean; recent: SessionSeen[] }
/** What can be staged for Claude Code. */
export type StagedKind = 'goal' | 'step' | 'card' | 'pr' | 'passage' | 'file';
/** A thing the page stages: its kind, its id (a path for a passage or a file) and its words. */
export interface StagedSelection { kind: StagedKind; id: string; label?: string }
/** A thing in the tray. sent and sentWith are set once a message took it. */
export interface StagedItem { ref: string; kind: StagedKind; id: string; label: string; staged: Moment; sent: Moment | null; sentWith: string | null }
/** A collect handed out and not yet confirmed: it goes again with the next message. */
export interface PendingCollect { ticket: string; refs: string[]; at: Moment }
/** staged.json: the tray, the refs armed for the next message, and a pending collect. */
export interface StagedFile { items: StagedItem[]; armed: string[]; pending: PendingCollect | null }
/** What the page is told about pairing (Payload.pairing). */
export interface PairingView { paired: SessionSeen | null; recent: SessionSeen[]; items: StagedItem[]; armed: string[] }
/** What a collect gives the hook: the refs to attach, and the ticket to confirm them with (null when none). */
export interface CollectResult { items: string[]; ticket: string | null }
/** staged/add */
export type StageResult = WriteResult<{ ref: string }>;
/** pair/start, from the SessionStart hook: the session's id, how it started, its terminal's Claude Code process and its Remote Control id. */
export interface PairStartBody { id: string; source: SessionSource; pid?: number | null; remoteId?: string | null }
/** pair/start's answer: the briefing to add to the session's context. */
export type PairStartResult = WriteResult<{ briefing: string }>;
/** pair/line's answer: the status line's words. */
export type PairLineResult = WriteResult<{ line: string }>;
/** pair/collect's answer. */
export type PairCollectResult = WriteResult<CollectResult>;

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

// ---------- sent: the conversation ----------

/** One line of the conversation, from Claude Code's own record of it or from the chat. */
export interface Entry {
  id: string;
  /** Null when the record had no time. */
  at: Moment | null;
  who: 'you' | 'claude' | 'tool';
  text: string;
}

/** The chat's state: 'stopped' has no process (the next message starts one). */
export type ChatState = 'idle' | 'working' | 'asking' | 'terminal' | 'stopped';

/** How a permission question's input is drawn on its card. */
export interface QuestionDetail { kind: 'command' | 'content' | 'diff'; field: string; text: string }
/** A standing permission Claude Code suggests, in words; its id is "s<index in Claude Code's list>". */
export interface Suggestion { id: string; label: string }

export interface ChatText { kind: 'text'; id: string; delta: string; whole?: true }
export interface ChatMessage { kind: 'message'; entry: Entry; replaces?: string }
export interface ChatTool { kind: 'tool'; id: string; name: string; subject: string }
export interface ChatQuestion {
  kind: 'question';
  requestId: string;
  /** The name Claude Code shows for the tool (its display_name, else its tool_name). */
  tool: string;
  /** The tool's own name (tool_name): the card shows it too when it differs from `tool`. */
  toolName: string;
  subject: string;
  subjectKey?: string;
  description: string;
  detail?: QuestionDetail;
  said?: string;
  other?: string;
  /** The id of its tool line in the conversation file: held back until Allow. */
  toolEntry?: string;
  suggestions: Suggestion[];
}
export interface ChatAnswered { kind: 'answered'; requestId: string; behavior: 'allow' | 'deny' | 'cancelled' }
export interface ChatStateEvent { kind: 'state'; state: ChatState }
export interface ChatProblem { kind: 'problem'; text: string }
/** One event of the session's chat, on the project's event stream as `chat`. */
export type ChatEvent = ChatText | ChatMessage | ChatTool | ChatQuestion | ChatAnswered | ChatStateEvent | ChatProblem;

// ---------- sent: the project's event stream (GET /hub/api/projects/<name>/events) ----------

/** event: plan */
export type PlanEvent = Payload;
/** event: problem, when the payload could not be made. */
export interface ProblemEvent { error: string }
/** event: history: entries from Claude Code's record. reset: these replace what the page had; more: earlier ones exist. */
export interface HistoryEvent { entries: Entry[]; reset: boolean; more: boolean }
/** Each event's name and its data. */
export interface StreamEvents { plan: PlanEvent; problem: ProblemEvent; chat: ChatEvent; history: HistoryEvent }

/** GET /hub/api/projects/<name>/history?before=<entry id> */
export interface HistoryAnswer { entries: Entry[]; more: boolean }

// ---------- the chat's process: Claude Code's stream-json lines (hub/lib/chat.mjs) ----------
// Claude Code's own format, not documented as a public interface; measured on 2026-12-04 with Claude Code 2.1.337.
// Every field is checked before it is used, so each is optional or unknown here.

/** A content block in a message Claude Code writes. */
export interface ContentBlock {
  type?: string;
  text?: unknown;
  id?: unknown;
  name?: unknown;
  input?: unknown;
  tool_use_id?: unknown;
  is_error?: unknown;
}
export interface SystemLine { type: 'system'; subtype?: unknown; session_id?: unknown }
export interface StreamEventLine {
  type: 'stream_event';
  parent_tool_use_id?: string | null;
  event?: { type?: unknown; index?: unknown; message?: { id?: unknown }; delta?: { type?: unknown; text?: unknown } } | null;
}
export interface AssistantLine { type: 'assistant'; parent_tool_use_id?: string | null; uuid?: unknown; message?: { id?: unknown; content?: unknown } | null }
export interface UserLine { type: 'user'; parent_tool_use_id?: string | null; message?: { content?: unknown } | null }
/** A permission question Claude Code asks (subtype can_use_tool), or another request the hub refuses. */
export interface CanUseTool {
  subtype?: unknown;
  tool_name?: unknown;
  display_name?: unknown;
  input?: unknown;
  description?: unknown;
  tool_use_id?: unknown;
  permission_suggestions?: unknown;
}
export interface ControlRequestLine { type: 'control_request'; request_id?: unknown; request?: CanUseTool | null }
export interface ControlCancelLine { type: 'control_cancel_request'; request_id?: unknown }
export interface ResultLine { type: 'result'; subtype?: unknown; is_error?: unknown; result?: unknown; errors?: unknown }
/** A line Claude Code writes on stdout that the hub reads. Lines of any other type are not shown. */
export type StreamLine = SystemLine | StreamEventLine | AssistantLine | UserLine | ControlRequestLine | ControlCancelLine | ResultLine;

/** A request the hub sends Claude Code. */
export interface ControlRequest { type: 'control_request'; request_id: string; request: { subtype: 'initialize' | 'interrupt' } }
/** Claude Code's suggestion of a standing permission, sent back as it came when the person chooses it. */
export interface PermissionUpdate {
  type?: unknown;
  destination?: unknown;
  mode?: unknown;
  behavior?: unknown;
  rules?: unknown;
  directories?: unknown;
}
/** Allow (with the input as asked, and the suggestion chosen) or Deny (with the reason Claude Code reads). */
export type PermissionResult =
  | { behavior: 'allow'; updatedInput: Record<string, unknown>; updatedPermissions?: PermissionUpdate[] }
  | { behavior: 'deny'; message: string };
/** The hub's answer to a request of Claude Code's. */
export interface ControlResponse {
  type: 'control_response';
  response:
    | { subtype: 'success'; request_id: string; response: PermissionResult }
    | { subtype: 'error'; request_id: string; error: string };
}
/** A message the person sends. */
export interface UserMessageLine {
  type: 'user';
  message: { role: 'user'; content: string };
  parent_tool_use_id: null;
  session_id: string | null;
}
/** A line the hub writes on Claude Code's stdin. */
export type HubLine = UserMessageLine | ControlRequest | ControlResponse;

// ---------- API request and response bodies (POST /hub/api/projects/<name>/<action>) ----------

/** questions: a proposal, from propose.mjs (with the hub's token). */
export interface QuestionBody { question: string; recommendation?: string; changes?: Change[]; by?: string }
/** status: a step's status for today. */
export interface StatusBody { step: ItemId; status: Status; note?: string }
/** approve (page only): note becomes the ruling's answer; empty means "Approved". */
export interface ApproveBody { id: string; note?: string }
/** decline (page only). */
export interface DeclineBody { id: string }
/** undo (page only): with ruling, only when that ruling is the newest one that can be undone. */
export interface UndoBody { ruling?: string }
/** assistant (page only). */
export interface AssistantBody { enabled: boolean }
/** chat/send (page only): the message, with the chips before it. */
export interface ChatSendBody { text: string; refs?: string[] }
/** chat/answer (page only). suggestion: the id of one the card offered. */
export interface ChatAnswerBody { requestId: string; behavior: 'allow' | 'deny'; message?: string; suggestion?: string }
/** POST /hub/api/projects (page only): a new project from a folder in the projects folder. */
export interface CreateBody { dir: string }

/** A write refused: problems or an error in words. status (in the hub only, never sent) says 400 or 409. */
export interface WriteRefusal { ok: false; problems?: string[]; error?: string; status?: 400 | 409 }
/** What a write answers: ok, with what that write gives back, or refused. */
export type WriteResult<T extends object = {}> = ({ ok: true } & T) | WriteRefusal;
/** questions */
export type AskResult = WriteResult<{ id: string }>;
/** approve, undo, assistant */
export type RulingResult = WriteResult<{ ruling: Ruling }>;
/** window (Continue in a terminal): waiting while the turn in progress ends first. */
export type WindowResult = WriteResult<{ waiting?: true }>;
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

export type SelectionKind = 'goal' | 'step' | 'card' | 'pr' | 'passage' | 'approval';
/** The one selection every column shares. */
export interface Selection { kind: SelectionKind; id: string; label: string }

export type ColumnId = 'goals' | 'approvals' | 'map' | 'details' | 'session' | 'document';
export interface ColumnDef { id: ColumnId; width?: number; floor: number; neverFolds?: boolean }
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
}
export interface Box { left: number; top: number; width: number; height: number }
export interface LayoutEvent extends Layout { stage: Box }

/** The elements each part of the page draws into. */
export interface Slots {
  goalRow: HTMLElement;
  strip: HTMLElement;
  goals: HTMLElement;
  approvals: HTMLElement;
  details: HTMLElement;
  session: HTMLElement;
  document: HTMLElement;
}

/** A goal card in the goal row: progress now and, with a draft, after. */
export interface GoalCard { id: ItemId; title: string; done: number; total: number; after: Progress | null; blocked: boolean }
export interface StepStatus { status: string; note: string; since: Day | null }
export interface PrStackRef { repo: RepoName; root: number; members: number[]; steps: ItemId[] }

/** The helpers the page's hub parts share (FloorplanHub.lib), each added by the part that owns it. */
export interface HubLib {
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
  stepChips: (step: Step, blockers: Blocker[]) => string[];
  goalStatus: (payload: Payload | null, goalId: ItemId) => string;
  cardMarks: (payload: Payload | null, approval?: DecisionApproval | null) => Record<string, string[]>;
  cardIdOf: (payload: Payload | null, ref: string) => string | null;
  goalTouches: (plan: Partial<Plan> | null | undefined, goalId: ItemId) => string[];
  touchesOf: (plan: Partial<Plan> | null | undefined, kind: string, id: ItemId) => string[];
  blockedGoalIds: (payload: Payload | null) => Set<ItemId>;
  blockedStepIds: (payload: Payload | null) => Set<ItemId>;
  dateWords: (value: unknown, timeZone?: string) => string;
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
  // ui/73-hub-approvals.js
  approvalBuilders?: { decision: (a: DecisionApproval, payload: Payload) => HTMLElement; merge: (a: MergeApproval, payload: Payload) => HTMLElement };
  // ui/71-hub-layout.js: opens a folded column (on a laptop, the Documents view for the document column)
  showColumn?: (id: ColumnId) => void;
  // ui/76-hub-documents.js
  searchDocs?: <D extends DocMeta & { text?: string }>(docs: D[], query: string) => D[];
  /** A listed document as the session reads it in a passage chip: docs/<path>, or "hub report <file> <full path>". */
  docRef?: (id: string) => string | null;
  // ui/77-hub-tray.js: a staged thing's reference (hub/lib/pairing.mjs refOf gives the same), and staging one
  refOf?: (sel: Partial<StagedSelection> | null | undefined) => string | null;
  stage?: (sel: StagedSelection) => Promise<boolean>;
}

/** The page's events: the payload, a lost touch with the hub, the selection, the layout, and the stream's chat and history. */
export interface HubPageEvents {
  payload: Payload;
  problem: string;
  select: Selection | null;
  layout: LayoutEvent;
  chat: ChatEvent;
  history: HistoryEvent;
  /** The empty page is about to reload into the map page: each part keeps what would be lost. */
  leaving: null;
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
  /** Any other write the page makes with its key (the staging tray's). */
  write<T extends object = {}>(action: string, body: object): Promise<WriteResult<T>>;
  strip(from: Day, to: Day): Promise<({ ok: true } & StripAnswer) | { ok: false; error: string }>;
  lib: HubLib;
}

/** What the map's info() says about a card (only what the hub's parts read). */
export interface CardInfo { type: string; name: string; path?: string; r?: { m: string; p: string } }
/** A section the hub adds to the map's panel. */
export interface PanelSection { top: boolean; html: string; bind: (el: HTMLElement) => void }
/** The map's own events the hub's parts listen to. */
export interface FloorplanEvents { render: unknown; transform: unknown; panel: { selected?: unknown } | null }

/** window.Floorplan: the map page's own surface (assets/viewer.html), only the parts the hub's page uses. */
export interface FloorplanPage {
  on<K extends keyof FloorplanEvents>(event: K, fn: (data: FloorplanEvents[K]) => void): void;
  /** The item panel's sections are given the id of the card it shows. */
  addPanelSection(where: 'overview' | 'item', section: (id?: string) => PanelSection | ''): void;
  cardRect?: (id: string) => DOMRect | null;
  info?: (id: string) => CardInfo | null;
  markCards?: (marks: Record<string, string[]>) => void;
  md(text: string): string;
  movePanel(el: HTMLElement): void;
  parentOf?: (id: string) => string | undefined;
  refreshPanel?: () => void;
  reveal?: (id: string) => void;
  /** Text as shown to people: invisible and reordering characters become visible [U+202E] markers. */
  revealHidden(text: unknown): string;
  setStageBox(box: Box): void;
  /** A card's right-click menu gains what build gives for it (null for nothing). */
  addMenuItem?: (build: (id: string, info: CardInfo | null) => MenuItem | null) => void;
  /** Opens the map's own right-click menu with these items. */
  openMenu?: (ev: MouseEvent, items: Array<MenuItem | MenuTitle | '-' | null>) => void;
}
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
