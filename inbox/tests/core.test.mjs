import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { locate, normalize, normalizeRemote, parkedFor, parseEntry, parsePrefs, projectSlug, serializeEntry } from '../core/index.mjs'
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

test('the preference file: off unless it says on, with a store path and per-project blocks', () => {
  assert.deepEqual(parsePrefs(null, '/h'), { on: false, store: '/h/.claude/lonic/inbox', parked: 'inbox', projects: {} })
  assert.equal(parsePrefs('inbox: off\n', '/h').on, false)
  assert.equal(parsePrefs('inbox: yes\n', '/h').on, false)
  const prefs = parsePrefs('# mine\ninbox: on\nstore: ~/notes/inbox/\nparked: queue\n\ngithub.com/acme/widgets:\n  parked: inbox\n/srv/local:\n  parked: nonsense\n', '/h')
  assert.equal(prefs.on, true)
  assert.equal(prefs.store, '/h/notes/inbox')
  assert.equal(parkedFor(prefs, 'github.com/acme/widgets'), 'inbox')
  assert.equal(parkedFor(prefs, '/srv/local'), 'queue')
  assert.equal(parkedFor(prefs, 'github.com/else/where'), 'queue')
  assert.equal(parsePrefs('inbox: on\nstore: relative/path\n', '/h').store, '/h/.claude/lonic/inbox')
  assert.equal(parsePrefs('inbox: on   # for now\n# inbox: off\n', '/h').on, true)
})

test("the README's example preference file means what the README says", () => {
  const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
  const example = /Create `~\/\.claude\/lonic\/inbox\.md`:\n\n```\n([\s\S]*?)```/.exec(readme)[1]
  assert.deepEqual(parsePrefs(example, '/h'), { on: true, store: '/h/.claude/lonic/inbox', parked: 'inbox', projects: { 'github.com/acme/widgets': { parked: 'queue' } } })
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

// The declarations are written by hand beside each module; this keeps their names from drifting.
test('each core module exports exactly the values its .d.mts declares', async () => {
  const here = new URL('../core/', import.meta.url)
  for (const name of ['entry', 'prefs', 'project', 'store']) {
    const declared = [...readFileSync(new URL(`${name}.d.mts`, here), 'utf8').matchAll(/^export (?:function|const) (\w+)/gm)].map(m => m[1])
    assert.deepEqual(Object.keys(await import(new URL(`${name}.mjs`, here))).sort(), declared.sort(), name)
  }
})
