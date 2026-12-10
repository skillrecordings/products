import type {IncomingMessage} from 'node:http'

export function isSameOriginJsonPost({
  method,
  headers,
}: Pick<IncomingMessage, 'method' | 'headers'>): boolean {
  const contentType = headers['content-type']
  const fetchSite = headers['sec-fetch-site']
  const fetchMode = headers['sec-fetch-mode']

  if (
    method !== 'POST' ||
    contentType?.split(';', 1)[0].trim().toLowerCase() !== 'application/json' ||
    (fetchMode !== undefined &&
      fetchMode !== 'cors' &&
      fetchMode !== 'same-origin') ||
    (fetchSite !== undefined && fetchSite !== 'same-origin')
  ) {
    return false
  }

  const {origin, host} = headers
  if (origin === undefined) return fetchSite === 'same-origin'
  if (typeof origin !== 'string' || !host) return false

  // Vercel terminates HTTPS upstream. Match the HTTP request's authority,
  // not a client-supplied X-Forwarded-Host, so preview domains work too.
  const isLocalDev =
    process.env.NODE_ENV !== 'production' &&
    /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
  try {
    const expectedOrigin = new URL(`${isLocalDev ? 'http' : 'https'}://${host}`)
    return origin === expectedOrigin.origin
  } catch {
    return false
  }
}
