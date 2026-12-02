// The store: a directory of Markdown files, one per entry.
//
//   entries/<id>.md   open and answered entries        .sessions/  the mod's registry
//   done/<id>.md      finished entries                 .locks/     the server's locks
//   projects/<slug>.md  one per project                .tmp/       the server's temporary files
//   CLAUDE.md, AGENTS.md  tell a session opened here that it is the front desk
//
// Reading (scan and the views) needs only `read` and `list`, and is what the mod uses. Changing an
// entry is the server's alone: every change takes the entry's lock, reads the entry again, checks
// the state it starts from, writes a temporary file and renames it into place.

import { ID_RE, KINDS, hasAnswerHeading, isOneLine, needsUser, parseEntry, serializeEntry, trimBlankLines } from './entry.mjs'
import { basename, join, projectSlug } from './project.mjs'

export const STALE_LOCK_MS = 30_000
const LOCK_TRIES = 20
const LOCK_RETRY_MS = 50
const ID_DRAWS = 50

export function layout(dir) {
  return {
    dir,
    entries: join(dir, 'entries'),
    done: join(dir, 'done'),
    projects: join(dir, 'projects'),
    sessions: join(dir, '.sessions'),
    locks: join(dir, '.locks'),
    tmp: join(dir, '.tmp'),
  }
}

export const FRONT_DESK_NOTE = `# The inbox front desk

This directory is the inbox store. A session whose working directory is this directory is the front
desk: the one place where the user reads and answers what agent sessions in other projects posted.
This note is for that session only. A session working in a directory below this one is not the
front desk, and should ignore the rest of this note.

- Use the inbox tools, and pass this directory as \`cwd\` every time. \`mine\` lists every open entry by
  project, counts the answers still waiting for their session, and names files it could not read.
  \`wait\` blocks for up to five minutes until an entry appears or changes.
- When the user gives an answer, call \`answer\` with the entry's id and their words as \`text\`. When
  they say they typed it under \`## Answer\` in the entry's file, call \`answer\` with the id alone: it
  commits what they typed, as written, and returns it.
- An entry that only informs (a decision, a caveat, a report) is finished by calling \`answer\` on it
  once the user has seen it.
- Never edit a \`status\` line, and never move or delete a file here by hand. Only the tools change
  an entry's state.
`

/** Creates the store's folders and its two front desk notes, where they are missing. */
export async function ensureStore(fs, dir) {
  const at = layout(dir)
  for (const d of [at.entries, at.done, at.projects, at.sessions, at.locks, at.tmp]) await fs.mkdir(d)
  for (const name of ['CLAUDE.md', 'AGENTS.md']) await fs.create(join(dir, name), FRONT_DESK_NOTE)
}

/**
 * Reads every entry file. Each `.md` name in `entries/` comes back either as an entry (open or
 * answered) or as unreadable with the reason, a failed read included: none is passed over. A file
 * that is gone by the time it is read was moved by a tool in between, and is no longer there to
 * account for.
 * @returns {Promise<{ entries: object[], unreadable: { path: string, reason: string }[] }>}
 */
export async function scan(fs, dir) {
  const at = layout(dir)
  const entries = []
  const unreadable = []
  const names = (await fs.list(at.entries)).filter(f => f.name.endsWith('.md'))
  names.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const file of names) {
    const path = join(at.entries, file.name)
    if (file.kind !== 'file') {
      unreadable.push({ path, reason: 'not a regular file' })
      continue
    }
    let text
    try {
      text = await fs.read(path)
    } catch (err) {
      unreadable.push({ path, reason: `it could not be read (${err?.code ?? err?.message ?? err})` })
      continue
    }
    if (text === null) continue
    const parsed = parseEntry(text)
    if (!parsed.ok) unreadable.push({ path, reason: parsed.reason })
    else if (`${parsed.entry.id}.md` !== file.name) unreadable.push({ path, reason: 'its id is not its file name' })
    else if (parsed.entry.status === 'done') unreadable.push({ path, reason: 'status done, but the file is still in entries/' })
    else entries.push(parsed.entry)
  }
  return { entries, unreadable }
}

/** An entry as a tool returns it. The Answer section is given for an answered entry only. */
export function present(entry) {
  const out = { id: entry.id, kind: entry.kind, status: entry.status, title: entry.title }
  for (const key of ['item', 'ref']) if (entry[key] !== '') out[key] = entry[key]
  out.project = entry.project
  out.dir = entry.dir
  out.created = entry.created
  out.body = entry.body
  if (entry.status === 'answered') {
    out.answered = entry.answered
    out.answer = entry.answer
  }
  return out
}

/** What the front desk sees: every open entry by project, and how many answers wait for a session. */
export function frontDeskView(scanned) {
  const open = {}
  let waiting = 0
  for (const entry of scanned.entries) {
    if (entry.status === 'open') (open[entry.project] ??= []).push(present(entry))
    else waiting += 1
  }
  return { open, waiting, unreadable: scanned.unreadable }
}

/** What a work session sees: its own checkout's entries, and apart from them its project's others. */
export function workView(scanned, who) {
  const view = { answered: [], open: [], elsewhere: { answered: [], open: [] } }
  for (const entry of scanned.entries) {
    if (entry.project !== who.project) continue
    const side = entry.dir === who.dir ? view : view.elsewhere
    side[entry.status === 'answered' ? 'answered' : 'open'].push(present(entry))
  }
  return view
}

/**
 * The (id, status) pairs behind what `mine` returns to this caller. `wait` and the mod's scans
 * compare these and nothing else, so no edit of an entry's text is ever a change to them.
 * @returns {Map<string, string>}
 */
export function statusPairs(scanned, who) {
  const pairs = new Map()
  for (const entry of scanned.entries) {
    if (who.role === 'front-desk' || entry.project === who.project) pairs.set(entry.id, entry.status)
  }
  return pairs
}

/**
 * What changed since `before`, and the pairs to compare the next scan with. An id that is new, or
 * has another status, is a change; so is one whose file has left `entries/`, reported as done. An
 * id whose file is still there but cannot be read just now keeps the status it had: a file an
 * editor is halfway through saving is not a change.
 * @param {Map<string, string>} before
 */
export function pairChanges(before, scanned, who) {
  const pairs = statusPairs(scanned, who)
  const held = new Set(scanned.unreadable.map(u => basename(u.path).replace(/\.md$/, '')))
  const changes = []
  for (const [id, status] of pairs) if (before.get(id) !== status) changes.push({ id, status })
  for (const [id, status] of before) {
    if (pairs.has(id)) continue
    if (held.has(id)) pairs.set(id, status)
    else changes.push({ id, status: 'done' })
  }
  return { changes, pairs }
}

/**
 * The operations that change the store. Each answers `{ refused: reason }` and changes nothing,
 * or the result of the change.
 */
export function createStore({ fs, dir, now = () => new Date(), randomHex = defaultHex, sleep = defaultSleep }) {
  const at = layout(dir)
  const entryPath = id => join(at.entries, `${id}.md`)
  const donePath = id => join(at.done, `${id}.md`)

  // An exclusively created file is the lock. One older than STALE_LOCK_MS was left by a holder
  // that died, and is broken. Two writers breaking the same stale lock at the same instant may
  // both go on; the later rename wins. That race is accepted.
  async function withLock(name, fn) {
    const path = join(at.locks, `${name}.lock`)
    for (let attempt = 0; attempt < LOCK_TRIES; attempt++) {
      if (await fs.create(path, `${now().toISOString()}\n`)) {
        try {
          return { held: true, value: await fn() }
        } finally {
          await fs.remove(path)
        }
      }
      const st = await fs.stat(path)
      if (st !== null && now().getTime() - st.mtimeMs > STALE_LOCK_MS) await fs.remove(path)
      else await sleep(LOCK_RETRY_MS)
    }
    return { held: false }
  }

  async function replace(tmpName, text, target) {
    const tmp = join(at.tmp, tmpName)
    await fs.write(tmp, text)
    try {
      await fs.rename(tmp, target)
    } catch (err) {
      await fs.remove(tmp).catch(() => {})
      throw err
    }
  }

  // `change` gets the entry as it stands under the lock and answers { refused } or the new entry.
  async function update(id, change) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return { refused: 'id must be an entry id, such as 2026-12-01-a3f9' }
    const locked = await withLock(id, async () => {
      const text = await fs.read(entryPath(id))
      if (text === null) {
        const finished = (await fs.read(donePath(id))) !== null
        return { refused: finished ? `entry ${id} is done; nothing changed` : `there is no entry ${id}` }
      }
      const parsed = parseEntry(text)
      if (!parsed.ok || parsed.entry.id !== id) return { refused: `entry ${id} cannot be read (${parsed.ok ? 'its id is not its file name' : parsed.reason}); nothing changed` }
      const next = change(parsed.entry)
      if (next.refused) return next
      const finished = next.status === 'done'
      await replace(`${id}.${randomHex()}.md`, serializeEntry(next), finished ? donePath(id) : entryPath(id))
      if (finished) await fs.remove(entryPath(id))
      return { entry: next }
    })
    return locked.held ? locked.value : { refused: `entry ${id} is being changed by another call; nothing changed, try again` }
  }

  const stateRefusal = (entry, wanted) => ({ refused: `entry ${entry.id} is ${entry.status}, not ${wanted}; nothing changed` })

  return {
    /** Creates an open entry and answers `{ entry }`. */
    async post({ who, kind, title, body = '', item = '', ref = '' }) {
      if (!KINDS.includes(kind)) return { refused: `kind must be one of ${KINDS.join(', ')}` }
      if (!isOneLine(title) || title.trim() === '') return { refused: 'title must be one line of text' }
      if (typeof body !== 'string') return { refused: 'body must be text' }
      if (!isOneLine(who.project) || !isOneLine(who.dir)) return { refused: 'the caller\'s directory and project must each be one line: a path with a line break cannot post' }
      body = body.replace(/\r\n?/g, '\n')
      if (hasAnswerHeading(body)) return { refused: 'the body has a line "## Answer": that section holds only the user\'s answer, so a body may not carry one' }
      if (!isOneLine(item) || !isOneLine(ref)) return { refused: 'item and ref must each be one line' }
      const created = now().toISOString()
      for (let draw = 0; draw < ID_DRAWS; draw++) {
        const id = `${created.slice(0, 10)}-${randomHex()}`
        if (!ID_RE.test(id)) throw new Error(`the id source gave "${id}"`)
        const entry = { id, kind, status: 'open', project: who.project, dir: who.dir, item: item.trim(), title: title.trim(), created, answered: '', ref: ref.trim(), extra: [], body: trimBlankLines(body), answer: '' }
        if ((await fs.read(donePath(id))) !== null) continue
        if (await fs.create(entryPath(id), serializeEntry(entry))) return { entry }
      }
      throw new Error('no free entry id after many draws')
    },

    /**
     * The front desk's move on an open entry. With `text` that is the answer; without it, the
     * text under `## Answer` is committed as written. A question or owed entry becomes answered
     * and must have answer text; an informing entry becomes done.
     */
    answer({ id, text }) {
      return update(id, entry => {
        if (entry.status !== 'open') return stateRefusal(entry, 'open')
        const given = typeof text === 'string' ? trimBlankLines(text) : ''
        const answer = given !== '' ? given : entry.answer
        if (needsUser(entry.kind) && answer === '') {
          return { refused: `entry ${id} is open and has no answer text: pass text, or have the user type under "## Answer" in its file; nothing changed` }
        }
        return { ...entry, answer, answered: now().toISOString(), status: needsUser(entry.kind) ? 'answered' : 'done' }
      })
    },

    /**
     * A work session's acknowledgement of an answer: answered to done. Only from the entry's own
     * project; from another checkout only with `take`; and for an entry posted with an item, only
     * when the same item is passed.
     */
    ack({ id, who, item = '', take = false }) {
      return update(id, entry => {
        if (entry.project !== who.project) return { refused: `entry ${id} belongs to another project (${entry.project}); nothing changed` }
        if (entry.status !== 'answered') return stateRefusal(entry, 'answered')
        if (entry.dir !== who.dir && take !== true) {
          return { refused: `entry ${id} is answered, and was posted from another checkout (${entry.dir}); nothing changed. Pass take: true to pick up an answer whose own session is gone, or the answer to a queue run's parked question` }
        }
        if (entry.item !== '' && entry.item !== item) {
          return { refused: `entry ${id} is answered, and was posted for item "${entry.item}"; nothing changed. Acknowledge it only if that is the item you are working on, by passing the same item` }
        }
        return { ...entry, status: 'done' }
      })
    },

    /**
     * Adds a checkout to its project's file and stamps when it was last seen. Answers false, and
     * writes nothing, while another call holds the file's lock, and for a path that is not one line.
     */
    async touchProject({ project, dir: checkout }) {
      if (!isOneLine(project) || !isOneLine(checkout)) return false
      const slug = projectSlug(project)
      const path = join(at.projects, `${slug}.md`)
      const locked = await withLock(`project-${slug}`, async () => {
        const old = (await fs.read(path)) ?? ''
        const checkouts = old.split(/\r?\n/).flatMap(line => /^- (.+)$/.exec(line)?.[1] ?? [])
        if (!checkouts.includes(checkout)) checkouts.push(checkout)
        const text = ['---', `key: ${project}`, `seen: ${now().toISOString()}`, '---', '', `# ${project}`, '', 'Checkouts:', '', ...checkouts.map(c => `- ${c}`)].join('\n') + '\n'
        await replace(`project-${slug}.${randomHex()}.md`, text, path)
      })
      return locked.held
    },
  }
}

function defaultHex() {
  return Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0')
}

function defaultSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}
