// Who a caller is: its checkout and its project key, read from the files of the git work tree
// around its directory. Paths are handled here and not with node:path, because this library also
// runs inside a mod, with only the file access it is given.

/** @param {string} p */
export function isAbsolute(p) {
  return p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)
}

const sepOf = p => (p.includes('\\') && !p.includes('/') ? '\\' : '/')

/** Resolves `.` and `..` segments and drops trailing separators. */
export function normalize(p) {
  const sep = sepOf(p)
  const drive = /^[A-Za-z]:/.exec(p)?.[0] ?? ''
  const rooted = /^[\\/]/.test(p.slice(drive.length))
  const out = []
  for (const part of p.slice(drive.length).split(/[\\/]+/)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop()
      else if (!rooted) out.push('..')
    } else out.push(part)
  }
  return drive + (rooted ? sep : '') + out.join(sep)
}

export function join(dir, ...names) {
  const sep = sepOf(dir)
  let out = dir
  for (const name of names) out = out.endsWith('/') || out.endsWith('\\') ? out + name : out + sep + name
  return out
}

export function dirname(p) {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  if (i < 0) return p
  if (i === 0 || /^[A-Za-z]:$/.test(p.slice(0, i))) return p.slice(0, i + 1)
  return p.slice(0, i)
}

export function basename(p) {
  return p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1)
}

/** Whether `p` is `dir` or lies below it. Both are expected normalized. */
export function isWithin(dir, p) {
  if (p === dir) return true
  const base = dir.endsWith('/') || dir.endsWith('\\') ? dir : dir + sepOf(dir)
  return p.startsWith(base)
}

/** The path a directory really has, where the file access can tell; else its normalized spelling. */
export async function realDir(fs, p) {
  const spelled = normalize(p)
  if (typeof fs.realpath !== 'function') return spelled
  return (await fs.realpath(spelled)) ?? spelled
}

/**
 * A remote URL in the tracker preference's form, `host/owner/repo`: no scheme, user, port or
 * `.git`. Null for a remote that names no host (a path on this machine).
 * @param {string | null | undefined} url
 * @returns {string | null}
 */
export function normalizeRemote(url) {
  if (typeof url !== 'string') return null
  const text = url.trim()
  let host
  let path
  const withScheme = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/]*)(\/.*)?$/.exec(text)
  if (withScheme) {
    if (/^file:/i.test(text)) return null
    host = withScheme[1].slice(withScheme[1].lastIndexOf('@') + 1).replace(/:\d*$/, '')
    path = withScheme[2] ?? ''
  } else {
    // The scp form, `user@host:path`. A drive letter is not a host.
    const scp = /^(?:[^@/\\]+@)?([^:/\\@]+):(.+)$/.exec(text)
    if (!scp || /^[A-Za-z]$/.test(scp[1])) return null
    host = scp[1]
    path = scp[2]
  }
  path = path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '').replace(/\/+$/, '')
  if (host === '' || path === '') return null
  return `${host.toLowerCase()}/${path}`
}

/** The `url` of `[remote "origin"]` in a git config file's text, or null. */
export function originUrl(configText) {
  if (typeof configText !== 'string') return null
  let inOrigin = false
  for (const line of configText.split(/\r?\n/)) {
    const section = /^\s*\[(.*)\]\s*$/.exec(line)
    if (section) {
      inOrigin = /^remote\s+"origin"$/.test(section[1].trim())
      continue
    }
    const url = inOrigin ? /^\s*url\s*=\s*(.*?)\s*$/.exec(line) : null
    if (url) return url[1]
  }
  return null
}

/** A file name for a project key: readable, and distinct for distinct keys. */
export function projectSlug(key) {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  const readable = key.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
  return `${readable || 'project'}-${h.toString(16).padStart(8, '0')}`
}

/**
 * The checkout and project of a directory. The checkout is the top level of the git work tree
 * that contains it, found as git finds it (the nearest `.git` going up), or the directory itself
 * outside git. The project is the origin remote as `host/owner/repo`, or with no usable remote
 * the main checkout's path, so every work tree of one repository has one key. Work trees of a
 * bare repository have no main checkout; their key is the repository's own directory.
 *
 * It reads `.git` and the repository's `config` only: `insteadOf` rewrites, included config
 * files and `GIT_DIR` are not followed.
 * @returns {Promise<{ dir: string, project: string }>}
 */
export async function locate(fs, cwd) {
  const start = await realDir(fs, cwd)
  for (let d = start; ; d = dirname(d)) {
    const dot = join(d, '.git')
    const st = await fs.stat(dot)
    let common = null
    let linked = false
    if (st?.kind === 'dir') common = dot
    else if (st?.kind === 'file') {
      const gitdir = /^gitdir:\s*(.+?)\s*$/m.exec((await fs.read(dot)) ?? '')
      if (gitdir) {
        const gitDir = normalize(isAbsolute(gitdir[1]) ? gitdir[1] : join(d, gitdir[1]))
        const shared = ((await fs.read(join(gitDir, 'commondir'))) ?? '').trim()
        linked = shared !== ''
        common = linked ? normalize(isAbsolute(shared) ? shared : join(gitDir, shared)) : gitDir
      }
    }
    if (common !== null) {
      const remote = normalizeRemote(originUrl(await fs.read(join(common, 'config'))))
      return { dir: d, project: remote ?? (basename(common) === '.git' ? dirname(common) : linked ? common : d) }
    }
    if (dirname(d) === d) break
  }
  return { dir: start, project: start }
}
