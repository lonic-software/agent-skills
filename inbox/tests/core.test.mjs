import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { configDir, defaultStore, homeDir, locate, normalize, normalizeRemote, parkedFor, parseEntry, parsePrefs, prefsPath, projectSlug, serializeEntry } from '../core/index.mjs'
import { nodeFs } from '../server/node-fs.mjs'

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'inbox-core-')))
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' }).trim()

// Clause 7: project keys take the tracker preference's form.
test('a remote is normalized to host/owner/repo', () => {
  const cases = [
    ['git@github.com:acme/widgets.git', 'github.com/acme/widgets'],
    ['https://u@github.com:443/acme/widgets.git', 'github.com/acme/widgets'],
    ['ssh://git@GitHub.com:22/acme/widgets', 'github.com/acme/widgets'],
    ['https://user:secret@gitlab.example.com/group/sub/repo.git/', 'gitlab.example.com/group/sub/repo'],
    ['/srv/git/widgets.git', null],
    ['file:///srv/git/widgets.git', null],
    ['C:\\repos\\widgets', null],
    ['', null],
  ]
  for (const [url, key] of cases) assert.equal(normalizeRemote(url), key, url)
})

test('paths normalize without node:path', () => {
  assert.equal(normalize('/a/b/../c/./d/'), '/a/c/d')
  assert.equal(normalize('/a/../..'), '/')
  assert.equal(normalize('C:\\a\\..\\b'), 'C:\\b')
})

test('distinct project keys get distinct file names', () => {
  assert.notEqual(projectSlug('github.com/a/b-c'), projectSlug('github.com/a-b/c'))
  assert.match(projectSlug('github.com/acme/widgets'), /^github\.com-acme-widgets-[0-9a-f]{8}$/)
})

test('a checkout is the git top level, and work trees of one repository share a project', async () => {
  const root = tmp()
  const main = join(root, 'main')
  mkdirSync(join(main, 'src', 'deep'), { recursive: true })
  git(main, 'init', '-q')
  git(main, 'commit', '-q', '--allow-empty', '-m', 'init')
  git(main, 'worktree', 'add', '-q', join(root, 'slot'))
  mkdirSync(join(root, 'slot', 'sub'))

  // No remote: the key is the main checkout's path, from either work tree.
  assert.deepEqual(await locate(nodeFs, join(main, 'src', 'deep')), { dir: git(join(main, 'src'), 'rev-parse', '--show-toplevel'), project: main })
  assert.deepEqual(await locate(nodeFs, join(root, 'slot', 'sub')), { dir: git(join(root, 'slot'), 'rev-parse', '--show-toplevel'), project: main })

  git(main, 'remote', 'add', 'upstream', 'git@github.com:other/fork.git')
  git(main, 'remote', 'add', 'origin', 'https://u@github.com:443/acme/widgets.git')
  assert.equal((await locate(nodeFs, main)).project, 'github.com/acme/widgets')
  assert.equal((await locate(nodeFs, join(root, 'slot'))).project, 'github.com/acme/widgets')

  // Work trees of a bare repository have no main checkout: they share the repository's directory.
  const bare = join(root, 'bare.git')
  git(root, 'init', '-q', '--bare', bare)
  git(root, 'clone', '-q', bare, join(root, 'seed'))
  git(join(root, 'seed'), 'commit', '-q', '--allow-empty', '-m', 'init')
  git(join(root, 'seed'), 'push', '-q', 'origin', 'HEAD:refs/heads/main')
  git(bare, 'worktree', 'add', '-q', join(root, 'a'), 'main')
  git(bare, 'worktree', 'add', '-q', '-b', 'b', join(root, 'b'), 'main')
  assert.deepEqual(await locate(nodeFs, join(root, 'a')), { dir: join(root, 'a'), project: bare })
  assert.deepEqual(await locate(nodeFs, join(root, 'b')), { dir: join(root, 'b'), project: bare })

  // Outside git, the directory is its own checkout and project.
  const plain = join(root, 'plain')
  mkdirSync(plain)
  assert.deepEqual(await locate(nodeFs, plain), { dir: plain, project: plain })
})

// The preference file's grammar (the design memo's claim C16), one row or more for each rule.
// Expected results are literals, compared with their prototypes: a block list is an object with none.
const blocks = (entries = []) => {
  const out = Object.create(null)
  for (const [key, value] of entries) out[key] = value
  return out
}
const DEFAULTS = { on: false, store: '/h/.claude/lonic/inbox', parked: 'inbox' }
const README_EXAMPLE = /Create `~\/\.claude\/lonic\/inbox\.md`:\n\n```\n([\s\S]*?)```/.exec(readFileSync(new URL('../../README.md', import.meta.url), 'utf8'))[1]
const PREFS = [
  // rule, file text, what differs from the defaults, the blocks
  ['no file', null, {}, []],
  ['README example', README_EXAMPLE, { on: true }, [['github.com/acme/widgets', { parked: 'queue' }]]],
  ['a: CRLF and a byte-order mark', '\uFEFFinbox: on\r\nparked: queue\r\n', { on: true, parked: 'queue' }, []],
  ['b: a comment line, and a comment after a value', '# inbox: off\ninbox: on   # for now\n\t# indented comment\n', { on: true }, []],
  ['b: a # with no space before it is part of the value', 'inbox: on\nstore: /notes/in#box\n', { on: true, store: '/notes/in#box' }, []],
  ['b: a comment cuts a value at the white space before it', 'inbox: on\nstore: /notes/inbox #1\n', { on: true, store: '/notes/inbox' }, []],
  ['c: a blank line leaves a block open', 'k:\n\n  # note\n  parked: queue\n', {}, [['k', { parked: 'queue' }]]],
  ['c: a tab indents', 'k:\n\tparked: queue\n', {}, [['k', { parked: 'queue' }]]],
  ['d: a known key with only a comment is a field, not a block', 'inbox: # on\n', {}, []],
  ['d: a bare known key is a field, not a block', 'inbox:\nstore:\nparked:\n', {}, []],
  ['d: a value ending in a colon opens no block', 'inbox: on\nstore: C:\n', { on: true }, []],
  ['d: no space after the colon', 'inbox:on\nparked:queue\nstore:/s\n', { on: true, parked: 'queue', store: '/s' }, []],
  ['d: a value is read as written, without quoting', 'inbox: "on"\nstore: "/quoted"\n', {}, []],
  ['d: another key that starts the same is not the field', 'inboxes: on\n', {}, []],
  ['e: a block key is the text before the last colon, trimmed', 'C:\\repo :\n  parked: queue\nhost:22/x:\n', {}, [['C:\\repo', { parked: 'queue' }], ['host:22/x', {}]]],
  ['f: only parked is read in a block, with a known value', 'k:\n  parked: nonsense\n  inbox: on\n  store: /x\nj:\n  parked:queue\n', {}, [['k', {}], ['j', { parked: 'queue' }]]],
  ['f: an indented line with no block open is ignored', '  inbox: on\n  parked: queue\n', {}, []],
  ['g: any other line is ignored and closes the block', 'k:\nstray words\n  parked: queue\n', {}, [['k', {}]]],
  ['g: a top-level field closes the block', 'k:\ninbox: on\n  parked: queue\n', { on: true }, [['k', {}]]],
  ['h: on in any letter case', 'inbox: ON\n', { on: true }, []],
  ['h: any other value is off', 'inbox: yes\n', {}, []],
  ['h: a later line with another value turns it off', 'inbox: on\ninbox: disabled\n', {}, []],
  ['h: a later bare line turns it off', 'inbox: on\ninbox:\n', {}, []],
  ['h: the last inbox line decides', 'inbox: off\ninbox: on\n', { on: true }, []],
  ['h: an unrecognised store is ignored, the last recognised one wins', 'store: /first\nstore: /second\nstore: relative\n', { store: '/second' }, []],
  ['h: an unrecognised parked is ignored', 'parked: queue\nparked: both\n', { parked: 'queue' }, []],
  ['h: the home directory, and a path under it', 'store: ~\n', { store: '/h' }, []],
  ['h: a path under the home directory is normalized', 'store: ~/notes/inbox/\n', { store: '/h/notes/inbox' }, []],
  ['i: a block named __proto__ is a project like any other', '__proto__:\n  parked: queue\nconstructor:\n  parked: queue\n', {}, [['__proto__', { parked: 'queue' }], ['constructor', { parked: 'queue' }]]],
]

test('the preference file reads by its grammar', () => {
  for (const [rule, text, differs, entries] of PREFS) {
    assert.deepStrictEqual(parsePrefs(text, '/h'), { ...DEFAULTS, ...differs, projects: blocks(entries) }, rule)
  }
  // A block's key touches nothing but the result.
  const prefs = parsePrefs('parked: inbox\n__proto__:\n  parked: queue\nk:\n', '/h')
  assert.equal(Object.hasOwn(prefs.projects, '__proto__'), true)
  assert.equal({}.parked, undefined)
  assert.equal(parkedFor(prefs, '__proto__'), 'queue')
  assert.equal(parkedFor(prefs, 'k'), 'inbox')
  assert.equal(parkedFor(prefs, 'github.com/else/where'), 'inbox')
  assert.equal(parkedFor(parsePrefs('parked: queue\nk:\n  parked: inbox\n', '/h'), 'k'), 'inbox')
})

test('an entry keeps its text, its unknown lines and awkward values through a rewrite', () => {
  const text = [
    '---',
    'id: 2026-12-01-0a1b',
    'kind: question',
    'status: open',
    'project: github.com/acme/widgets',
    'dir: /work/widgets',
    'title: "Deploy: which region?"',
    'created: 2026-12-01T10:00:00.000Z',
    'tags:',
    '  - mine',
    '---',
    '',
    'Body line.',
    '',
    '    indented',
    '',
    '## Answer',
    '',
    'eu-west ',
    '',
    '## Answer',
    'again',
    '',
  ].join('\n')
  const parsed = parseEntry(text)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.entry.title, 'Deploy: which region?')
  assert.equal(parsed.entry.body, 'Body line.\n\n    indented')
  // Everything after the first heading is the answer, later headings included.
  assert.equal(parsed.entry.answer, 'eu-west \n\n## Answer\nagain')
  assert.deepEqual(parsed.entry.extra, ['tags:', '  - mine'])
  const again = parseEntry(serializeEntry(parsed.entry))
  assert.deepEqual(again.entry, parsed.entry)
  assert.match(serializeEntry(parsed.entry), /^title: "Deploy: which region\?"$/m)

  assert.deepEqual(parseEntry('no frontmatter'), { ok: false, reason: 'no frontmatter' })
  assert.equal(parseEntry('---\nid: 2026-12-01-0a1b\nkind: question\nstatus: pending\n---\n').ok, false)
  assert.equal(parseEntry(text.replace('dir: /work/widgets', 'dir: /work/wid\rgets')).reason, 'a frontmatter value has a control character')
  assert.equal(parseEntry(text.replace('dir: /work/widgets', 'dir: /work/wid\tgets')).entry.dir, '/work/wid\tgets')
})

test('the file layer answers null, false and [] where a file is not there', async () => {
  const dir = tmp()
  assert.equal(await nodeFs.read(join(dir, 'none')), null)
  assert.equal(await nodeFs.stat(join(dir, 'none')), null)
  assert.deepEqual(await nodeFs.list(join(dir, 'none')), [])
  writeFileSync(join(dir, 'a'), 'x')
  assert.equal(await nodeFs.create(join(dir, 'a'), 'y'), false)
  assert.equal(await nodeFs.read(join(dir, 'a')), 'x')
  await nodeFs.remove(join(dir, 'none'))
})

// C34 (20). The mod and the server find the preference file's directory with this one function.
test('the home directory is USERPROFILE on Windows, HOME elsewhere, and unknown platforms answer only where the two agree', () => {
  const rows = [
    [{ HOME: '/h' }, 'posix', '/h'],
    [{ HOME: '/h' }, undefined, '/h'],
    [{ HOME: '/h', USERPROFILE: 'C:\\u' }, 'windows', 'C:\\u'],
    [{ HOME: '/h', USERPROFILE: 'C:\\u' }, 'posix', '/h'],
    [{ HOME: '/h', USERPROFILE: 'C:\\u' }, undefined, null],
    [{ HOME: '/same', USERPROFILE: '/same' }, undefined, '/same'],
    [{ USERPROFILE: 'C:\\u' }, undefined, 'C:\\u'],
    [{ USERPROFILE: 'C:\\u' }, 'posix', null],
    [{ HOME: '/h' }, 'windows', null],
    [{ HOME: '', USERPROFILE: 'C:\\u' }, 'posix', null],
    [{ HOME: '/h', USERPROFILE: '' }, 'windows', null],
    [{ HOME: '', USERPROFILE: 'C:\\u' }, undefined, 'C:\\u'],
    [{ HOME: null, USERPROFILE: null }, undefined, null],
    [{}, 'posix', null],
  ]
  for (const [env, platform, expected] of rows) assert.equal(homeDir(env, platform), expected, JSON.stringify([env, platform]))
})

// The declarations are written by hand beside each module; this keeps their names from drifting.
test('each core module exports exactly the values its .d.mts declares', async () => {
  const here = new URL('../core/', import.meta.url)
  for (const name of ['entry', 'prefs', 'project', 'store']) {
    const declared = [...readFileSync(new URL(`${name}.d.mts`, here), 'utf8').matchAll(/^export (?:function|const) (\w+)/gm)].map(m => m[1])
    assert.deepEqual(Object.keys(await import(new URL(`${name}.mjs`, here))).sort(), declared.sort(), name)
  }
})

test('the configuration directory is CLAUDE_CONFIG_DIR, else .claude under home, and null where it is set and not absolute', () => {
  const rows = [
    [{}, '/h/.claude'],
    [{ CLAUDE_CONFIG_DIR: null }, '/h/.claude'],
    [{ CLAUDE_CONFIG_DIR: '' }, '/h/.claude'],
    [{ CLAUDE_CONFIG_DIR: 'relative/dir' }, null],
    [{ CLAUDE_CONFIG_DIR: '~/.claude-work' }, null],
    [{ CLAUDE_CONFIG_DIR: 'C:\\Users\\u\\.claude-work' }, 'C:\\Users\\u\\.claude-work'],
    [{ CLAUDE_CONFIG_DIR: '/h/.claude-work' }, '/h/.claude-work'],
    [{ CLAUDE_CONFIG_DIR: '/h/.claude-work/' }, '/h/.claude-work'],
    [{ CLAUDE_CONFIG_DIR: '/elsewhere/x/../cfg' }, '/elsewhere/cfg'],
  ]
  for (const [env, expected] of rows) assert.equal(configDir(env, '/h'), expected, JSON.stringify(env))
  assert.equal(prefsPath('/h/.claude-work'), '/h/.claude-work/lonic/inbox.md')
  assert.equal(defaultStore('/h/.claude-work'), '/h/.claude-work/lonic/inbox')
})

test('the default store is in the configuration directory, and ~/ in a store line is still the home directory', () => {
  assert.equal(parsePrefs('inbox: on\n', '/h', '/h/.claude-work').store, '/h/.claude-work/lonic/inbox')
  assert.equal(parsePrefs('store: ~/inbox\n', '/h', '/h/.claude-work').store, '/h/inbox')
  assert.equal(parsePrefs(null, '/h').store, '/h/.claude/lonic/inbox')
})
