// The enforcer of the mod's failure table (design memo, C35 clause 22): every call the mod's source
// makes into the engine has a row in `FAILURES` in mod.test.ts, and the table has no other row.
// The mod's own tests run where no file can be read, so this one runs under Node.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

test('every call the mod makes into the engine has a row in the failure table', () => {
  // Every source under hooks/, with white space allowed inside a call's spelling.
  const sources = readdirSync(new URL('../hooks/', import.meta.url)).filter(name => /\.tsx?$/.test(name))
  assert.ok(sources.includes('register.ts'))
  const made = new Set(
    sources.flatMap(name => [...read(`../hooks/${name}`).matchAll(/\$\s*\??\.\s*([a-z]+)\s*\??\.\s*([A-Za-z]+)\s*(?:\?\.)?\(/g)].map(match => `${match[1]}.${match[2]}`)),
  )
  const tests = read('./mod.test.ts')
  const table = tests.slice(tests.indexOf('const FAILURES: Record<Call, Outcome> = {'), tests.indexOf('\n}\n', tests.indexOf('const FAILURES')))
  const rows = [...table.matchAll(/^  '([a-z]+\.[A-Za-z]+)':/gm)].map(match => match[1])
  assert.ok(rows.length > 0)
  assert.deepEqual([...made].sort(), rows.sort())
})

test('the library is handed its file access and calls no engine', () => {
  const sources = readdirSync(new URL('../core/', import.meta.url)).filter(name => name.endsWith('.mjs'))
  assert.ok(sources.length > 0)
  for (const name of sources) assert.equal(read(`../core/${name}`).includes('$.'), false, name)
})
