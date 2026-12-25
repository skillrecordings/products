import * as mysql from 'mysql2/promise'

const TIMEOUT_MS = 3000

export type Execute = <Row>(sql: string, params: string[]) => Promise<Row[]>

/**
 * Run a lookup on one connection to the course database. It gives up after a
 * few seconds, so a slow database can't keep every video waiting.
 */
export const withCourseDatabase = async <T>(
  lookup: (execute: Execute) => Promise<T>,
): Promise<T> => {
  const connecting = mysql.createConnection({
    uri: process.env.COURSE_BUILDER_DATABASE_URL,
    connectTimeout: TIMEOUT_MS,
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooSlow = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error('The course database took too long')),
      TIMEOUT_MS,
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
