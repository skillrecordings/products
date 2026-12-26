import {readdirSync, readFileSync} from 'fs'
import path from 'path'

/** Ways to read the staff role from the session. */
const SESSION_ROLE = [
  /\bUserSchema\s*\.(parse|safeParse)\(/,
  /(getCurrentAbility|defineRulesForPurchases)\(\s*\{[^}]*\buser:\s*\w*[tT]oken\b/,
  /isStaff\(\s*\w*[tT]oken\b/,
  /[tT]oken(\s+as\s+\w+\))?\s*[?!]?\s*\.\s*roles?\b/,
  /[tT]oken\s*(\?\.)?\[\s*['"`]roles?\b/,
  /\{[^{}]*\broles?\b[^{}]*\}\s*=\s*(await\s+getToken|\w*[tT]oken\b)/,
]

const isSource = (name: string) =>
  /\.(ts|tsx|js|jsx)$/.test(name) && !/\.(test|spec|d)\.\w+$/.test(name)

const sourceFiles = (folder: string): string[] =>
  readdirSync(folder, {withFileTypes: true}).flatMap((entry) => {
    const file = path.join(folder, entry.name)
    if (entry.isDirectory()) {
      const isOurs = !['node_modules', 'dist', '.turbo'].includes(entry.name)
      return isOurs ? sourceFiles(file) : []
    }
    return isSource(entry.name) ? [file] : []
  })

export const readsSessionRole = (source: string) =>
  SESSION_ROLE.some((pattern) => pattern.test(source))

/** Files under `folder` that do. `getSignedInUser` has the current role. */
export const findSessionRoles = (folder: string) =>
  sourceFiles(folder)
    .filter((file) => readsSessionRole(readFileSync(file, 'utf8')))
    .map((file) => path.relative(folder, file).split(path.sep).join('/'))
    .sort()
