import {IncomingMessage, ServerResponse} from 'node:http'
import {Socket} from 'node:net'
import GitHubProvider from 'next-auth/providers/github'
import {getLoginPageProps} from './login-page-props'

const origin = 'https://example.com'
const csrfCookieName = '__Host-next-auth.csrf-token'
const options = {
  secret: 'test-only-login-options',
  providers: [GitHubProvider({clientId: 'example', clientSecret: 'test-only'})],
}

function context(cookies: Record<string, string> = {}) {
  const req = Object.assign(new IncomingMessage(new Socket()), {cookies})
  const res = new ServerResponse(req)
  return {req, res, query: {}, resolvedUrl: '/login'}
}

test('SSR runs NextAuth in-process and returns a cookie-bound token for native forms', async () => {
  const originalAuthUrl = process.env.NEXTAUTH_URL
  process.env.NEXTAUTH_URL = origin
  try {
    const first = context()
    first.res.setHeader('Set-Cookie', 'existing=1; Path=/')
    const props = await getLoginPageProps(first, options)
    const cookies = first.res.getHeader('Set-Cookie')
    if (!Array.isArray(cookies)) throw new Error('Expected Set-Cookie headers')
    expect(cookies).toContain('existing=1; Path=/')
    const csrfCookie = cookies.find((cookie) =>
      cookie.startsWith(`${csrfCookieName}=`),
    )
    if (!csrfCookie) throw new Error('Expected a CSRF cookie')
    const csrfCookieValue = decodeURIComponent(
      csrfCookie.split(';')[0].slice(csrfCookieName.length + 1),
    )
    expect(props.csrfToken).toBeTruthy()
    expect(csrfCookieValue.split('|')[0]).toBe(props.csrfToken)
    expect(csrfCookie).toContain('HttpOnly')
    expect(csrfCookie).toContain('Secure')
    expect(csrfCookie).not.toMatch(/;\s*Domain=/i)
    expect(first.res.getHeader('Cache-Control')).toBe('private, no-store')
    expect(first.res.writableEnded).toBe(false)

    const returning = context({[csrfCookieName]: csrfCookieValue})
    expect((await getLoginPageProps(returning, options)).csrfToken).toBe(
      props.csrfToken,
    )
    expect(returning.res.getHeader('Set-Cookie')).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^__Host-next-auth\.csrf-token=/),
      ]),
    )
  } finally {
    if (originalAuthUrl === undefined) delete process.env.NEXTAUTH_URL
    else process.env.NEXTAUTH_URL = originalAuthUrl
  }
})
