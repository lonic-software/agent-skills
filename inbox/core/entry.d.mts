export type Kind = 'question' | 'owed' | 'decision' | 'caveat' | 'report' | 'request'
export type Status = 'open' | 'answered' | 'done'
export interface Entry {
  id: string
  kind: Kind
  status: Status
  /** The poster's project; for a request, the project it asks. */
  project: string
  /** The poster's checkout; for a request, the checkout it asks, or '' for any of the project's. */
  dir: string
  item: string
  title: string
  created: string
  answered: string
  ref: string
  /** Frontmatter lines the library does not understand, kept as written. */
  extra: string[]
  body: string
  /** The text under `## Answer`: the user's words, or for a request the asked session's report. */
  answer: string
}
export const KINDS: Kind[]
export const STATUSES: Status[]
export const KEYS: string[]
export const ID_RE: RegExp
export const REQUEST_TITLE: string
/** Whether a request, or the target of one, is addressed to this session. */
export function addresses(target: { project: string; dir: string }, who: { role?: unknown; project?: unknown; dir?: unknown }): boolean
/** A question or an owed action needs the user; the other kinds inform them. */
export function needsUser(kind: string): boolean
export function isAnswerHeading(line: string): boolean
export function hasAnswerHeading(text: string): boolean
/** Text that can be a frontmatter value: no line break and no control character but a tab. */
export function isOneLine(v: unknown): v is string
export function trimBlankLines(text: string): string
export function parseEntry(text: string): { ok: true; entry: Entry } | { ok: false; reason: string }
/** Throws for a frontmatter value that is not one line. */
export function serializeEntry(entry: Entry): string
