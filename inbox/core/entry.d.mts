export type Kind = 'question' | 'owed' | 'decision' | 'caveat' | 'report'
export type Status = 'open' | 'answered' | 'done'
export interface Entry {
  id: string
  kind: Kind
  status: Status
  project: string
  /** The poster's checkout. */
  dir: string
  item: string
  title: string
  created: string
  answered: string
  ref: string
  /** Frontmatter lines the library does not understand, kept as written. */
  extra: string[]
  body: string
  /** The text under `## Answer`. Only the user's words, whatever the status. */
  answer: string
}
export const KINDS: Kind[]
export const STATUSES: Status[]
export const KEYS: string[]
export const ID_RE: RegExp
/** A question or an owed action needs the user; the other kinds inform them. */
export function needsUser(kind: string): boolean
export function isAnswerHeading(line: string): boolean
export function hasAnswerHeading(text: string): boolean
export function trimBlankLines(text: string): string
export function parseEntry(text: string): { ok: true; entry: Entry } | { ok: false; reason: string }
export function serializeEntry(entry: Entry): string
