// One entry: frontmatter of flat `key: value` lines, a body the posting agent writes, and a final
// `## Answer` section that holds the user's words.

export const KINDS = ['question', 'owed', 'decision', 'caveat', 'report']
export const STATUSES = ['open', 'answered', 'done']
export const KEYS = ['id', 'kind', 'status', 'project', 'dir', 'item', 'title', 'created', 'answered', 'ref']
export const ID_RE = /^\d{4}-\d{2}-\d{2}-[0-9a-f]{4}$/

/** A question or an owed action needs the user; the other kinds inform them. */
export function needsUser(kind) {
  return kind === 'question' || kind === 'owed'
}

/**
 * The one test for the Answer heading. `post` refuses a body with such a line and the parser
 * splits at the first one, so the section below it never holds text an agent posted.
 */
export function isAnswerHeading(line) {
  return /^ {0,3}##[ \t]+answer[ \t]*#*[ \t]*$/i.test(line)
}

export function hasAnswerHeading(text) {
  return text.split(/\r?\n/).some(isAnswerHeading)
}

/** Text with `\n` line ends and no blank lines at either end; what is between is kept as written. */
export function trimBlankLines(text) {
  const lines = text.split(/\r?\n/)
  while (lines.length > 0 && lines[0].trim() === '') lines.shift()
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop()
  return lines.join('\n')
}

// A value is written plain unless a YAML reader (Obsidian's properties) would misread the line.
function writeValue(v) {
  const risky = v !== v.trim() || /: | #|:$/.test(v) || /^["'[\]{}&*!|>%@`#,]/.test(v) || /^[-?] /.test(v)
  return risky ? JSON.stringify(v) : v
}

function readValue(raw) {
  const v = raw.trim()
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try {
      const parsed = JSON.parse(v)
      if (typeof parsed === 'string') return parsed
    } catch {
      // not a quoted value after all: keep it as written
    }
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'")
  return v
}

/**
 * @param {string} text an entry file's text
 * @returns {{ ok: true, entry: object } | { ok: false, reason: string }}
 */
export function parseEntry(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return { ok: false, reason: 'no frontmatter' }
  const close = lines.findIndex((line, i) => i > 0 && line.trim() === '---')
  if (close < 0) return { ok: false, reason: 'the frontmatter is not closed' }
  const entry = { extra: [] }
  for (const line of lines.slice(1, close)) {
    const field = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/.exec(line)
    if (field && KEYS.includes(field[1]) && !(field[1] in entry)) entry[field[1]] = readValue(field[2] ?? '')
    else entry.extra.push(line)
  }
  if (!ID_RE.test(entry.id ?? '')) return { ok: false, reason: 'no valid id' }
  if (!KINDS.includes(entry.kind)) return { ok: false, reason: `unknown kind "${entry.kind ?? ''}"` }
  if (!STATUSES.includes(entry.status)) return { ok: false, reason: `unknown status "${entry.status ?? ''}"` }
  for (const key of KEYS) entry[key] ??= ''
  const rest = lines.slice(close + 1)
  const heading = rest.findIndex(isAnswerHeading)
  entry.body = trimBlankLines((heading < 0 ? rest : rest.slice(0, heading)).join('\n'))
  entry.answer = heading < 0 ? '' : trimBlankLines(rest.slice(heading + 1).join('\n'))
  return { ok: true, entry }
}

/** The file text of an entry. Keys with no value are left out; lines it did not understand are kept. */
export function serializeEntry(entry) {
  const head = KEYS.filter(key => (entry[key] ?? '') !== '').map(key => `${key}: ${writeValue(String(entry[key]))}`)
  const body = trimBlankLines(entry.body ?? '')
  const answer = trimBlankLines(entry.answer ?? '')
  return (
    ['---', ...head, ...(entry.extra ?? []), '---', '', ...(body === '' ? [] : [body, '']), '## Answer', '', ...(answer === '' ? [] : [answer])].join(
      '\n',
    ) + '\n'
  )
}
