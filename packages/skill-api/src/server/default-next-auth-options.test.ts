/** @jest-environment node */

import {mock} from 'jest-mock-extended'
import type {NextApiRequest, NextApiResponse} from 'next'
import {getToken} from 'next-auth/jwt'
import {NextRequest} from 'next/server'
import Discord from 'next-auth/providers/discord'
import {
  createOptions,
  runWithOAuthEmailLinkScope,
} from './default-next-auth-options'
import {PrismaAdapter} from './skill-next-auth-prisma-adapter'
import {sanityClient} from '../lib/sanity-client'

jest.mock('@skillrecordings/database', () => ({
  prisma: {user: {findUnique: async () => mockUser}},
  normalizeEmailIdentity: (email: string) => email.toLowerCase(),
}))
jest.mock('./skill-next-auth-prisma-adapter')
jest.mock('./send-verification-request', () => ({}))
jest.mock('../lib/sanity-client', () => ({sanityClient: {fetch: jest.fn()}}))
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

const mockUser = {
  id: 'member',
  roles: 'User',
  purchases: [{id: 'purchase', product: {id: 'product'}}],
}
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

describe('session', () => {
  const loadSession = async () => {
    const setHeader = jest.fn()
    const session = await createOptions({
      ...config,
      res: mock<NextApiResponse>({setHeader}),
    }).callbacks?.session?.({
      session: {expires: '2030-01-01', user: {email: 'member@example.test'}},
      token: {id: 'member'},
    } as any)
    return {session, setHeader}
  }

  it('sets the skill cookie from Sanity', async () => {
    jest.mocked(sanityClient.fetch).mockResolvedValue({
      hasContent: true,
      free: ['one'],
      paid: ['two'],
    } as never)
    const {setHeader} = await loadSession()
    expect(setHeader).toHaveBeenCalledWith(
      'Set-Cookie',
      expect.stringContaining('skill=one,two;'),
    )
  })

  it('keeps the skill cookie when the token can read nothing', async () => {
    jest
      .mocked(sanityClient.fetch)
      .mockResolvedValue({hasContent: false, free: [], paid: []} as never)
    const {session, setHeader} = await loadSession()
    expect(setHeader).not.toHaveBeenCalled()
    expect(session).toMatchObject({user: {purchases: mockUser.purchases}})
  })

  it('keeps people signed in when Sanity rejects the token', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    const rejected = Object.assign(new Error('Unauthorized'), {statusCode: 401})
    jest.mocked(sanityClient.fetch).mockRejectedValue(rejected as never)
    const {session, setHeader} = await loadSession()
    expect(session).toMatchObject({
      user: {
        email: 'member@example.test',
        role: 'User',
        purchases: mockUser.purchases,
      },
    })
    expect(setHeader).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.any(String), rejected)
    log.mockRestore()
  })
})
