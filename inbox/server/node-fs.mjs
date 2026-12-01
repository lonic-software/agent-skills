// The core library's file access, over node:fs.

import { mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'

const missing = err => err?.code === 'ENOENT' || err?.code === 'ENOTDIR'
const kindOf = d => (d.isFile() ? 'file' : d.isDirectory() ? 'dir' : 'other')

/** @type {import('../core/index.mjs').WriteAccess} */
export const nodeFs = {
  async read(path) {
    try {
      return await readFile(path, 'utf8')
    } catch (err) {
      if (missing(err) || err?.code === 'EISDIR') return null
      throw err
    }
  },
  async list(dir) {
    try {
      return (await readdir(dir, { withFileTypes: true })).map(d => ({ name: d.name, kind: kindOf(d) }))
    } catch (err) {
      if (missing(err)) return []
      throw err
    }
  },
  async stat(path) {
    try {
      const st = await stat(path)
      return { kind: kindOf(st), mtimeMs: st.mtimeMs }
    } catch (err) {
      if (missing(err)) return null
      throw err
    }
  },
  async realpath(path) {
    try {
      return await realpath(path)
    } catch (err) {
      if (missing(err)) return null
      throw err
    }
  },
  async mkdir(dir) {
    await mkdir(dir, { recursive: true })
  },
  async write(path, text) {
    await writeFile(path, text)
  },
  async create(path, text) {
    try {
      await writeFile(path, text, { flag: 'wx' })
      return true
    } catch (err) {
      if (err?.code === 'EEXIST') return false
      throw err
    }
  },
  async rename(from, to) {
    await rename(from, to)
  },
  async remove(path) {
    await rm(path, { force: true })
  },
}
