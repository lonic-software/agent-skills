import type { Entry, Kind, Status } from './entry.mjs'
import type { Place } from './project.mjs'

export interface FileInfo {
  name: string
  kind: 'file' | 'dir' | 'other'
}
/** What reading the store needs. Nothing here rejects for a path that is not there. */
export interface ReadAccess {
  /** The file's text, or null when there is no such file. */
  read(path: string): Promise<string | null>
  /** The directory's names, or [] when there is no such directory. */
  list(dir: string): Promise<FileInfo[]>
  /** Null when there is nothing at the path. */
  stat(path: string): Promise<{ kind: FileInfo['kind']; mtimeMs: number } | null>
  /** Where the path really lands, or null when it leads nowhere. Optional. */
  realpath?(path: string): Promise<string | null>
}
/** What changing the store needs; only the server has it. */
export interface WriteAccess extends ReadAccess {
  /** Creates the directory and its parents; no error when it exists. */
  mkdir(dir: string): Promise<void>
  write(path: string, text: string): Promise<void>
  /** Creates the file only if nothing is at the path; false when something is. */
  create(path: string, text: string): Promise<boolean>
  /** Moves a file in one step, replacing a file at `to`. */
  rename(from: string, to: string): Promise<void>
  /** No error when there is nothing at the path. */
  remove(path: string): Promise<void>
}

export const STALE_LOCK_MS: number
export const FRONT_DESK_NOTE: string
export interface Layout {
  dir: string
  entries: string
  done: string
  projects: string
  sessions: string
  locks: string
  tmp: string
}
export function layout(dir: string): Layout
export function ensureStore(fs: WriteAccess, dir: string): Promise<void>

export interface Scanned {
  /** Every open or answered entry. */
  entries: Entry[]
  /** Every other `.md` file in `entries/`, with why it is not an entry. */
  unreadable: { path: string; reason: string }[]
}
export function scan(fs: ReadAccess, dir: string): Promise<Scanned>

/** One registered session: its registry file, and the record in it, which names the file's id. */
export interface Registered {
  path: string
  record: Record<string, unknown> & { id: string }
}
/** The mod's registry, read from `.sessions/`. A record is not a promise that its session is alive. */
export function registry(fs: ReadAccess, dir: string): Promise<Registered[]>
/** How many of a front desk's prompts its mod keeps. */
export const TYPED_KEEP: number
/** Where the prompts sent in the session of a registry file are kept: beside it, as `<id>.typed`. */
export function typedPath(registryPath: string): string
/** The prompts a `.typed` file holds for the session `id`, oldest first, or null when its text is not that record. */
export function readTyped(text: string | null | undefined, id: string): string[] | null
/**
 * The prompt the user sent at a registered front desk that `body` is, whole, compared with each
 * run of whitespace as one space: the text as recorded, or null when it is none of them.
 */
export function sentPrompt(fs: ReadAccess, dir: string, body: unknown): Promise<string | null>
/** The id, project and checkout of each registered work session. */
export function workSessions(fs: ReadAccess, dir: string): Promise<({ role: 'work'; id: string } & Place)[]>
/** Where the mod keeps a work session's state: beside its registry file, as `<id>.state`. */
export function statePath(registryPath: string): string
/** What Claude Code reported of a session when its mod last wrote: `waitingFor` only beside `waiting`, `since` the time that status was first recorded. */
export interface SessionState {
  status: 'busy' | 'waiting' | 'idle'
  waitingFor?: string
  since?: string
}
/** What a `.state` file says of the session `id`, with only its well-formed fields, or null when its text is not that record. */
export function readState(text: string | null | undefined, id: string): SessionState | null
/** Each registered work session as `workSessions` gives it, with the state recorded beside its registry file where one can be read. */
export function sessionStates(fs: ReadAccess, dir: string): Promise<({ role: 'work'; id: string; state?: SessionState } & Place)[]>
/** A project the store knows: the key on its file's `key:` line, and the checkouts the file lists, as spelled. */
export interface KnownProject {
  key: string
  checkouts: string[]
}
/** One item per file of `projects/` that has a `key:` line. A listed checkout may be gone. */
export function knownProjects(fs: ReadAccess, dir: string): Promise<KnownProject[]>
/** What a listed checkout is now. The answer is `dir` only when the checkout and the store (the `dir` argument) both resolve, to different paths; `unresolved` when either cannot be resolved or `fs` has no `realpath`. */
export function checkoutStanding(fs: ReadAccess, dir: string, checkout: string): Promise<'dir' | 'gone' | 'store' | 'unresolved'>
/** The known projects, each with those of its checkouts whose standing is `dir`; an access without `realpath` offers no checkout. It fails nothing. */
export function startable(fs: ReadAccess, dir: string): Promise<KnownProject[]>
/** How many characters of a session's id the front desk is shown. */
export const SHORT_ID: number

/** An entry as a tool returns it; `answered` and `answer` only when it is answered. */
export interface Presented {
  id: string
  kind: Kind
  status: Status
  title: string
  item?: string
  ref?: string
  project: string
  dir: string
  created: string
  body: string
  answered?: string
  answer?: string
}
export function present(entry: Entry): Presented
export interface FrontDeskView {
  /** Open entries that are not of a front desk kind. */
  open: Record<string, Presented[]>
  /** Answered entries that are not of a front desk kind. */
  waiting: number
  /** Open requests and messages, with their age and how many registered work sessions each is addressed to. */
  asked: (Presented & { age_seconds: number; registered: number })[]
  /** Answered requests and messages. */
  replies: Presented[]
  /** The registered work sessions, each with the first characters of its id where it is known, and its state where one was passed. */
  sessions: (Place & { id?: string; state?: { status: SessionState['status']; waiting_for?: string; for_seconds?: number } })[]
  unreadable: Scanned['unreadable']
}
export function frontDeskView(scanned: Scanned, about?: { now?: Date; sessions?: (Place & { id?: string; state?: SessionState })[] }): FrontDeskView
export interface WorkView {
  answered: Presented[]
  open: Presented[]
  elsewhere: { answered: Presented[]; open: Presented[] }
  /** The open requests addressed to this session. */
  requests: Presented[]
  /** Present when `requests` is not empty. */
  request_note?: string
  /** The open messages addressed to this session; each body is what the user sent at the front desk. */
  messages: Presented[]
  /** Present when `messages` is not empty. */
  message_note?: string
}
export function workView(scanned: Scanned, who: Place): WorkView
export type Who = { role: 'front-desk' } | ({ role: 'work' } & Place)
/** The status-line count: what waits for this session to act. */
export function waitingCount(scanned: Scanned, who: Who): number
/** Whether a work session is shown an entry: an open one of a front desk kind addressed to it, or another kind of entry from its project. */
export function shownTo(entry: Entry, who: Place): boolean
/** The (id, status) pairs `wait` compares: for the front desk every scanned entry's, for a work session those of the entries its `mine` lists. */
export function statusPairs(scanned: Scanned, who: Who): Map<string, Status>

/**
 * What changed since `before`, and the pairs to compare the next scan with. An id no longer among
 * the pairs is reported with its entry's status while the entry is still in `entries/`, else as done.
 */
export function pairChanges(
  before: Map<string, Status>,
  scanned: Scanned,
  who: Who,
): { changes: { id: string; status: Status }[]; pairs: Map<string, Status> }

export type Outcome = { entry: Entry; refused?: undefined } | { refused: string; entry?: undefined }
export interface Store {
  /** For a front desk kind, `who` is the project and checkout it is addressed to; a request is passed no text, a message its body alone. */
  post(args: { who: Place; kind: Kind; title?: string; body?: string; item?: string; ref?: string }): Promise<Outcome>
  answer(args: { id: string; text?: string; who: Who }): Promise<Outcome>
  ack(args: { id: string; who: Who; item?: string; take?: boolean }): Promise<Outcome>
  /** False, and nothing written, while another call holds the project file's lock, or for a path that is not one line. */
  touchProject(place: Place): Promise<boolean>
}
export function createStore(deps: {
  fs: WriteAccess
  dir: string
  now?: () => Date
  /** Four lower-case hex digits. */
  randomHex?: () => string
  sleep?: (ms: number) => Promise<void>
}): Store
