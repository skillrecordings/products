import type {GetServerSidePropsContext, NextApiRequest, NextApiResponse} from 'next'
import NextAuth, {type NextAuthOptions} from 'next-auth'
import {getLoginProviders} from './login-providers'

type CsrfRequest = Pick<NextApiRequest, 'method' | 'headers' | 'cookies' | 'query'>
type HeaderValue = ReturnType<NextApiResponse['getHeader']>
type CsrfResponse = {
  getHeader(name: string): HeaderValue
  setHeader(name: string, value: Exclude<HeaderValue, undefined>): CsrfResponse
  status(code: number): CsrfResponse
  send(body: unknown): void
  json(body: unknown): void
  end(): void
}

export async function getLoginPageProps(
  {req, res}: GetServerSidePropsContext,
  options: NextAuthOptions,
) {
  // Run NextAuth's Pages GET handler in-process. Buffer its response so it
  // cannot end the page response; copy cookies only after a valid CSRF reply.
  const handle: (req: CsrfRequest, res: CsrfResponse) => Promise<void> = NextAuth({
    ...options,
  })
  const headers = new Map<string, HeaderValue>()
  const response: {status: number; body?: unknown} = {status: 0}
  const capture: CsrfResponse = {
    getHeader: (name: string) => headers.get(name.toLowerCase()),
    setHeader(name, value) {
      headers.set(name.toLowerCase(), value)
      return this
    },
    status(code) {
      response.status = code
      return this
    },
    send(body: unknown) {
      response.body = body
    },
    json(body: unknown) {
      response.body = body
    },
    end() {},
  }
  await handle(
    {
      method: 'GET',
      query: {nextauth: ['csrf']},
      headers: req.headers,
      cookies: req.cookies,
    },
    capture,
  )

  const {body} = response
  let csrfToken: string | null = null
  if (
    response.status === 200 &&
    body &&
    typeof body === 'object' &&
    'csrfToken' in body &&
    typeof body.csrfToken === 'string' &&
    body.csrfToken
  ) {
    csrfToken = body.csrfToken
    const cookies = headers.get('set-cookie')
    if (Array.isArray(cookies)) {
      const existing = res.getHeader('Set-Cookie')
      res.setHeader('Set-Cookie', [
        ...(Array.isArray(existing) ? existing : existing ? [String(existing)] : []),
        ...cookies,
      ])
    }
  }
  res.setHeader('Cache-Control', 'private, no-store')

  return {providers: getLoginProviders({providers: options.providers}), csrfToken}
}
