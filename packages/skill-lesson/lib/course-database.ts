import * as mysql from 'mysql2/promise'

const TIMEOUT_MS = 3000
/** Nobody waits on a build, and giving up fails all of it. */
const BUILD_TIMEOUT_MS = 30 * 1000

const getTimeout = () =>
  process.env.NEXT_PHASE === 'phase-production-build'
    ? BUILD_TIMEOUT_MS
    : TIMEOUT_MS

export type Execute = <Row>(sql: string, params: string[]) => Promise<Row[]>

/**
 * Run a lookup on one connection to the course database. It gives up after a
 * few seconds, so a slow database can't keep every video waiting.
 */
export const withCourseDatabase = async <T>(
  lookup: (execute: Execute) => Promise<T>,
): Promise<T> => {
  const timeout = getTimeout()
  const connecting = mysql.createConnection({
    uri: process.env.COURSE_BUILDER_DATABASE_URL,
    connectTimeout: timeout,
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooSlow = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error('The course database took too long')),
      timeout,
    )
  })
  const run = async () => {
    const connection = await connecting
    return await lookup(async (sql, params) => {
      const [rows] = await connection.execute(sql, params)
      return rows as any[]
    })
  }

  try {
    return await Promise.race([run(), tooSlow])
  } finally {
    clearTimeout(timer)
    // Don't wait: a connection that is slow to answer is slow to close.
    connecting.then(
      (connection) => connection.destroy(),
      () => {},
    )
  }
}

/**
 * Look in the course database, then in Sanity. When the database can't be
 * read and Sanity has nothing, that is an error: the content may well exist.
 */
export const findInCourseDatabaseOr = async <T>(
  findInDatabase: (execute: Execute) => Promise<T | null>,
  findInSanity: () => Promise<T | null>,
): Promise<T | null> => {
  let failure: unknown
  if (process.env.COURSE_BUILDER_DATABASE_URL) {
    try {
      const found = await withCourseDatabase(findInDatabase)
      if (found) return found
    } catch (error) {
      console.error('[course-database] lookup failed:', error)
      failure = error
    }
  }

  const found = await findInSanity()
  if (!found && failure) throw failure
  return found
}
