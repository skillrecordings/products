/** @jest-environment node */

import {mock} from 'jest-mock-extended'
import type {NextApiRequest} from 'next'
import {getToken} from 'next-auth/jwt'
import {NextRequest} from 'next/server'
import Discord from 'next-auth/providers/discord'
import {
  createOptions,
  runWithOAuthEmailLinkScope,
} from './default-next-auth-options'
import {PrismaAdapter} from './skill-next-auth-prisma-adapter'

jest.mock('@skillrecordings/database', () => ({
  prisma: {},
  normalizeEmailIdentity: (email: string) => email.toLowerCase(),
}))
jest.mock('./skill-next-auth-prisma-adapter')
jest.mock('./send-verification-request', () => ({}))
jest.mock('../lib/sanity-client', () => ({}))
jest.mock('inngest', () => ({}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('next/server', () => ({
  NextRequest: class {
    headers = new Map<string, string>()
    values = new Map<string, {value: string}>()
    cookies = {
      get: (name: string) => this.values.get(name),
      set: (name: string, value: string) => this.values.set(name, {value}),
    }
  },
}))

const staff = {
  id: 'staff',
  email: 'staff@example.test',
  emailVerified: null,
  image: null,
  name: null,
  roles: 'Admin',
  fields: null,
}
const signInArgs = {
  user: staff,
  account: {
    type: 'oauth' as const,
    provider: 'discord',
    providerAccountId: 'test-discord',
  },
  profile: {email: staff.email},
}
const config = {
  theme: {},
  cookies: {sessionToken: {name: 'test-session', options: {}}},
  providers: [
    Discord({
      clientId: 'test',
      clientSecret: 'test',
      allowDangerousEmailAccountLinking: true,
    }),
  ],
}

beforeEach(() => {
  jest.mocked(PrismaAdapter).mockReturnValue({
    getUser: async () => staff,
    getUserByAccount: async () => null,
    getUserByEmail: async () => staff,
  })
})

it('preserves static sign-in and warns once without logging callback data', async () => {
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const callback = createOptions(config).callbacks?.signIn
    await expect(callback?.(signInArgs)).resolves.toBe(true)
    await expect(callback?.(signInArgs)).resolves.toBe(true)
    expect(warning.mock.calls).toEqual([
      ['OAuth sign-in used NextAuth options without a request'],
    ])
  } finally {
    warning.mockRestore()
  }
})

it('uses the cookie when Authorization is present and never uses a bearer alone', async () => {
  const mockedGetToken = jest.mocked(getToken)
  mockedGetToken.mockImplementation(async ({req}) => {
    if (!(req instanceof NextRequest))
      throw new Error('Expected a cookie-only request')
    expect(req.headers.has('authorization')).toBe(false)
    return req.cookies.get('test-session')?.value === 'synthetic-token'
      ? {sub: staff.id}
      : null
  })
  const check = (cookies: NextApiRequest['cookies']) =>
    runWithOAuthEmailLinkScope(() =>
      createOptions({
        ...config,
        req: mock<NextApiRequest>({
          cookies,
          headers: {authorization: 'Bearer synthetic-token'},
        }),
      }).callbacks?.signIn?.(signInArgs),
    )
  await expect(check({'test-session': 'synthetic-token'})).resolves.toBe(true)
  await expect(check({})).resolves.toBe('/login?error=OAuthEmailNotVerified')
  expect(mockedGetToken).toHaveBeenCalledTimes(2)
})
