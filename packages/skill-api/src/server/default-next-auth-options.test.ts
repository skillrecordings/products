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
  prisma: {
    user: {findUnique: (...args: any[]) => mockFindUser(...args)},
    account: {findUnique: (...args: any[]) => mockFindLink(...args)},
  },
  normalizeEmailIdentity: (email: string) => email.toLowerCase(),
}))
jest.mock('./skill-next-auth-prisma-adapter')
jest.mock('./send-verification-request', () => ({}))
jest.mock('../lib/sanity-client', () => ({sanityClient: {fetch: jest.fn()}}))
jest.mock('inngest', () => ({
  Inngest: class {
    send = (...args: any[]) => mockSend(...args)
  },
}))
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
const mockFindUser = jest.fn()
const mockFindLink = jest.fn()
const mockSend = jest.fn()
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
  mockFindUser.mockReset().mockResolvedValue(mockUser)
  jest.mocked(PrismaAdapter).mockReturnValue({
    getUser: async () => staff,
    getUserByAccount: async () => null,
    getUserByEmail: async () => staff,
  })
})

it('checks the address with or without a request', async () => {
  await expect(
    createOptions(config).callbacks?.signIn?.(signInArgs),
  ).resolves.toBe('/login?error=OAuthEmailNotVerified&provider=discord')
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
  await expect(check({})).resolves.toBe(
    '/login?error=OAuthEmailNotVerified&provider=discord',
  )
  expect(mockedGetToken).toHaveBeenCalledTimes(2)
})

it('looks up nobody whose address was not checked', async () => {
  jest.mocked(getToken).mockResolvedValue({sub: staff.id})
  await runWithOAuthEmailLinkScope(async () => {
    const {callbacks, adapter} = createOptions({
      ...config,
      req: mock<NextApiRequest>({cookies: {}, headers: {}}),
    })
    // Signed in at first, and no longer when NextAuth looks.
    await expect(callbacks?.signIn?.(signInArgs)).resolves.toBe(true)
    await expect(adapter?.getUserByEmail?.(staff.email)).rejects.toThrow(
      'OAuthEmailNotVerified',
    )
    await expect(adapter?.getUserByEmail?.(staff.email)).resolves.toBe(staff)
  })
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

describe('when the database', () => {
  const old = [{id: 'old', productId: 'product'}]
  const cookie = () => ({
    id: 'member',
    name: 'Member',
    role: 'ADMIN',
    purchases: old,
  })
  const failures = {
    'has an error': async () => {
      throw Object.assign(new Error('member@example.test'), {code: 'P1001'})
    },
    'never answers': () => new Promise(() => {}),
  }
  let log: jest.SpyInstance

  beforeEach(() => {
    jest.useFakeTimers()
    log = jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    jest.useRealTimers()
    log.mockRestore()
  })

  const inTwoSeconds = async <T>(call?: PromiseLike<T> | T) => {
    const answer = Promise.resolve(call)
    jest.advanceTimersByTime(2000)
    return await answer
  }

  it.each(Object.entries(failures))(
    '%s, people stay signed in, with what their cookie has',
    async (_, fail) => {
      mockFindUser.mockImplementation(fail)
      const setHeader = jest.fn()
      const token = cookie()
      const session = await inTwoSeconds(
        createOptions({
          ...config,
          res: mock<NextApiResponse>({setHeader}),
        }).callbacks?.session?.({
          session: {expires: '2030-01-01', user: {name: 'Member'}},
          token,
        } as any),
      )
      expect(session).toEqual({
        expires: '2030-01-01',
        user: {name: 'Member', purchases: old},
      })
      expect(token).toEqual(cookie())
      expect(setHeader).not.toHaveBeenCalled()
      expect(log).toHaveBeenCalledTimes(1)
      expect(log.mock.calls[0][0]).toMatch(
        /^\[session] user not read, using the cookie: (P1001|timeout)$/,
      )
    },
  )

  it.each(Object.entries(failures))(
    '%s, a refresh leaves the cookie as it is',
    async (_, fail) => {
      mockFindUser.mockImplementation(fail)
      const req = mock<NextApiRequest>({url: '/api/auth/session?update'})
      for (const [options, more] of [
        [config, {trigger: 'update'}],
        [{...config, req}, {}],
      ] as const) {
        const {jwt} = createOptions(options).callbacks!
        expect(
          await inTwoSeconds(jwt?.({token: cookie(), ...more} as any)),
        ).toEqual(cookie())
      }
    },
  )
})

describe('events', () => {
  const account = {
    ...signInArgs.account,
    userId: staff.id,
    access_token: 'test-access-key',
    refresh_token: 'test-refresh-key',
    id_token: 'test-id-key',
  }
  const args = {user: staff, account, profile: {email: staff.email}}
  const printed = ['log', 'info', 'debug', 'warn', 'error'] as const

  beforeEach(() => {
    process.env.INNGEST_EVENT_KEY = 'test'
    mockSend.mockReset()
    mockFindLink.mockReset().mockResolvedValue({id: 'our-link'})
    for (const name of printed) {
      jest.spyOn(console, name).mockImplementation(() => {})
    }
  })
  afterEach(() => {
    delete process.env.INNGEST_EVENT_KEY
    jest.restoreAllMocks()
  })

  it('names the link by our own id', async () => {
    await createOptions(config).events?.linkAccount?.({...args, profile: staff})
    expect(mockFindLink).toHaveBeenCalledWith({
      where: {
        provider_providerAccountId: {
          provider: 'discord',
          providerAccountId: 'test-discord',
        },
      },
      select: {id: true},
    })
    expect(mockSend.mock.calls).toEqual([
      [
        {
          name: 'user/oauth-provider-account-linked',
          data: {account: {provider: 'discord', id: 'our-link'}},
          user: staff,
        },
      ],
    ])
  })

  it.each([
    ['cannot be read', () => Promise.reject(new Error('database is down'))],
    ['is not there', () => Promise.resolve(null)],
  ])(
    "names the link by the provider's number when our id %s",
    async (_, find) => {
      mockFindLink.mockReset().mockImplementation(find)
      await createOptions(config).events?.linkAccount?.({
        ...args,
        profile: staff,
      })
      expect(mockSend.mock.calls).toEqual([
        [
          {
            name: 'user/oauth-provider-account-linked',
            data: {
              account: {provider: 'discord', providerAccountId: 'test-discord'},
            },
            user: staff,
          },
        ],
      ])
    },
  )

  it('says only which provider somebody signed in with', async () => {
    await createOptions(config).events?.signIn?.(args)
    expect(mockSend.mock.calls).toEqual([
      [
        {
          name: 'user/login',
          data: {account: {provider: 'discord'}, user: staff},
          user: staff,
        },
      ],
    ])
  })

  it('prints nobody at sign-in', async () => {
    const {events} = createOptions(config)
    await events?.signIn?.(args)
    await events?.linkAccount?.({...args, profile: staff})
    await events?.createUser?.({user: staff})
    for (const name of printed) expect(console[name]).not.toHaveBeenCalled()
  })
})
