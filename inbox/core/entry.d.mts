/** The kinds the front desk posts, a work session replies to, and the front desk closes. */
export type DeskKind = 'request' | 'message'
export type Kind = 'question' | 'owed' | 'decision' | 'caveat' | 'report' | DeskKind
export type Status = 'open' | 'answered' | 'done'
export interface Entry {
  id: string
  kind: Kind
  status: Status
  /** The poster's project; for a front desk kind, the project it is addressed to. */
  project: string
  /** The poster's checkout; for a front desk kind, the checkout it is addressed to, or '' for any of the project's. */
  dir: string
  item: string
  title: string
  created: string
  answered: string
  ref: string
  /** Frontmatter lines the library does not understand, kept as written. */
  extra: string[]
  body: string
  /** The text under `## Answer`: the user's words, or for a front desk kind the reply of the session that took it. */
  answer: string
}
export const KINDS: Kind[]
export const STATUSES: Status[]
export const KEYS: string[]
export const ID_RE: RegExp
/** One front desk kind: everything in which it differs from the other. */
export interface DeskRow {
  /** The entry's title, which the server sets. */
  title: string
  /** Whether a post carries a body (then it must), or no text at all. */
  hasBody: boolean
  /** What a post of the kind does, for the refusals that name it. */
  does: string
  /** The list a work session's `mine` puts an open one under. */
  list: 'requests' | 'messages'
  /** What that `mine` says beside the list, as `<kind>_note`. */
  note: string
  /** What the reply to a post tells the front desk to do. */
  next: string
  /** What a reply's `text` is, for the refusal of a reply without one. */
  replyText: string
  /** What the accepted reply to `answer` carries beside the committed text. */
  accepted(entry: Entry): { said?: string; next?: string }
  /** The sentence that wakes the sessions an entry is addressed to; the id is its only variable part. */
  wake(id: string): string
}
export const DESK_KINDS: Record<DeskKind, DeskRow>
export function isDeskKind(kind: unknown): kind is DeskKind
/** Whether an entry of a front desk kind, or the target of one, is addressed to this session. */
export function addresses(target: { project: string; dir: string }, who: { project?: unknown; dir?: unknown }): boolean
/** A question or an owed action needs the user; the other kinds inform them. */
export function needsUser(kind: string): boolean
/** The sentence a front desk's mod passes on in place of the nudge for an open entry that needs the user; the id is its only variable part. */
export function speakUp(id: string): string
export function isAnswerHeading(line: string): boolean
export function hasAnswerHeading(text: string): boolean
/** Text that can be a frontmatter value: no line break and no control character but a tab. */
export function isOneLine(v: unknown): v is string
export function trimBlankLines(text: string): string
export function parseEntry(text: string): { ok: true; entry: Entry } | { ok: false; reason: string }
/** Throws for a frontmatter value that is not one line. */
export function serializeEntry(entry: Entry): string
