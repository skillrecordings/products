import {
  createOAuthEmailLinkGuard,
  runWithOAuthEmailLinkScope,
} from './oauth-email-link'
import type {AdapterUser} from 'next-auth/adapters'

const user: AdapterUser & {roles: string} = {
  id: 'test-user',
  email: 'student@example.test',
  emailVerified: null,
  roles: 'ADMIN',
}
const refusal = '/login?error=OAuthEmailNotVerified'

function setup({linked = false, signedIn = false, roles = user.roles} = {}) {
  const existingUser = roles === user.roles ? user : {...user, roles}
  const adapter = {
    getUserByAccount: jest.fn(async () => (linked ? existingUser : null)),
    getUserByEmail: jest.fn<Promise<typeof user | null>, [string]>(
      async () => existingUser,
    ),
  }
  const fetchEmails = jest.fn(async (_url: string, _init: RequestInit) => ({
    ok: true,
    json: async () =>
      [
        {email: user.email, primary: true, verified: false},
        {email: 'alt@example.test', primary: false, verified: true},
      ] as unknown,
  }))
  const guarded = createOAuthEmailLinkGuard({
    adapter,
    emailLinkProviders: new Set(['discord', 'github']),
    hasSession: async () => signedIn,
    normalizeEmail: (email) => email.trim().normalize('NFC').toLowerCase(),
    fetchEmails,
  })

  const discord = (verified: unknown, identity = user) =>
    guarded.signIn({
      user: identity,
      account: {
        provider: 'discord',
        providerAccountId: `discord-${identity.id}`,
        type: 'oauth',
      },
      profile: {...{email: identity.email, verified}},
    })
  const github = (accessToken: string | null = 'test-token') =>
    guarded.signIn({
      user,
      account: {
        provider: 'github',
        providerAccountId: 'test-github',
        type: 'oauth',
        access_token: accessToken ?? undefined,
      },
      profile: {email: user.email},
    })
  return {discord, github, guarded, adapter, fetchEmails}
}

it.each([false, undefined, 'true'])(
  'refuses staff Discord email linking without verified=true (%p)',
  async (verified) => {
    await expect(setup().discord(verified)).resolves.toBe(refusal)
  },
)

it.each(['User', 'user', 'Customer', '', ' \t'])(
  'preserves existing customer linking for the %s role',
  async (roles) => {
    const discordRequest = setup({roles})
    await expect(discordRequest.discord(false)).resolves.toBe(true)
    await expect(
      discordRequest.guarded.getUserByEmail(user.email),
    ).resolves.toMatchObject({roles})
    const githubRequest = setup({roles})
    await expect(githubRequest.github()).resolves.toBe(true)
    expect(githubRequest.fetchEmails).not.toHaveBeenCalled()
  },
)

it('allows verified Discord email linking for staff', async () => {
  const {discord, guarded} = setup()
  await expect(discord(true)).resolves.toBe(true)
  await expect(guarded.getUserByEmail(user.email)).resolves.toBe(user)
})

it('keeps an already linked staff account working without checking email verification', async () => {
  const {discord, adapter} = setup({linked: true})
  await expect(discord(false)).resolves.toBe(true)
  expect(adapter.getUserByEmail).not.toHaveBeenCalled()
})

it('keeps explicit linking from an authenticated session working', async () => {
  const {discord} = setup({signedIn: true})
  await expect(discord(false)).resolves.toBe(true)
})

it('does not change email magic sign-in', async () => {
  const {guarded, adapter} = setup()
  await expect(
    guarded.signIn({
      user,
      account: {
        provider: 'email',
        providerAccountId: user.email,
        type: 'email',
      },
    }),
  ).resolves.toBe(true)
  expect(adapter.getUserByEmail).not.toHaveBeenCalled()
  await expect(guarded.getUserByEmail(user.email)).resolves.toBe(user)
})

it('refuses GitHub when the exact email is unverified, even if another email is verified', async () => {
  await expect(setup().github()).resolves.toBe(refusal)
})

it('accepts a verified GitHub email and reuses the proof at the identity lookup', async () => {
  const {github, guarded, fetchEmails} = setup()
  fetchEmails.mockResolvedValueOnce({
    ok: true,
    json: async () => [{email: 'Student@example.test', verified: true}],
  })
  await runWithOAuthEmailLinkScope(async () => {
    await expect(github()).resolves.toBe(true)
    await expect(guarded.getUserByEmail(user.email)).resolves.toBe(user)
  })
  expect(fetchEmails).toHaveBeenCalledTimes(1)
})

it('refuses automatic linking if the matching user appears after the initial check', async () => {
  const {discord, guarded, adapter} = setup()
  adapter.getUserByEmail.mockResolvedValueOnce(null)
  await runWithOAuthEmailLinkScope(async () => {
    await expect(discord(false)).resolves.toBe(true)
    await expect(guarded.getUserByEmail(user.email)).rejects.toThrow(
      'OAuthEmailNotVerified',
    )
  })
})

it('does not carry OAuth proof into a later non-OAuth lookup on reused options', async () => {
  const {discord, guarded, adapter} = setup()
  adapter.getUserByEmail.mockResolvedValueOnce(null)
  await runWithOAuthEmailLinkScope(() =>
    expect(discord(false)).resolves.toBe(true),
  )
  await expect(guarded.getUserByEmail(user.email)).resolves.toBe(user)
})

it('isolates overlapping callback scopes on reused options', async () => {
  const {discord, guarded, adapter} = setup()
  adapter.getUserByEmail.mockResolvedValueOnce(null)
  await runWithOAuthEmailLinkScope(async () => {
    await expect(discord(false)).resolves.toBe(true)
    await runWithOAuthEmailLinkScope(async () => {
      await expect(discord(true)).resolves.toBe(true)
      await expect(guarded.getUserByEmail(user.email)).resolves.toBe(user)
    })
    await expect(guarded.getUserByEmail(user.email)).rejects.toThrow(
      'OAuthEmailNotVerified',
    )
  })
})

it('keeps independent, interleaved staff and customer callbacks separate', async () => {
  const {discord, guarded, adapter} = setup()
  const customer = {
    ...user,
    id: 'customer',
    email: 'customer@example.test',
    roles: 'User',
  }
  let releaseStaff = () => {}
  let markStaffWaiting = () => {}
  const staffWaiting = new Promise<void>((resolve) => {
    markStaffWaiting = resolve
  })
  const customerFinished = new Promise<void>((resolve) => {
    releaseStaff = resolve
  })
  adapter.getUserByEmail.mockImplementation(async (email) => {
    if (email === customer.email) return customer
    markStaffWaiting()
    await customerFinished
    return user
  })

  const staffCallback = runWithOAuthEmailLinkScope(() => discord(false))
  const customerCallback = runWithOAuthEmailLinkScope(async () => {
    try {
      await staffWaiting
      const result = await discord(false, customer)
      const linkedUser = await guarded.getUserByEmail(customer.email)
      return {result, linkedUser}
    } finally {
      releaseStaff()
    }
  })

  await expect(Promise.all([staffCallback, customerCallback])).resolves.toEqual(
    [refusal, {result: true, linkedUser: customer}],
  )
})

it.each([
  'missing token',
  'HTTP error',
  'malformed body',
  'rejected fetch',
  'timeout',
] as const)(
  'fails closed for staff on GitHub %s without changing customer sign-in',
  async (failure) => {
    const staff = setup()
    const customer = setup({roles: 'User'})
    const token = failure === 'missing token' ? null : 'test-token'
    const controller = new AbortController()
    const timeout =
      failure === 'timeout'
        ? jest.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal)
        : undefined
    for (const {fetchEmails} of [staff, customer]) {
      if (failure === 'HTTP error')
        fetchEmails.mockResolvedValueOnce({ok: false, json: async () => []})
      if (failure === 'malformed body')
        fetchEmails.mockResolvedValueOnce({
          ok: true,
          json: async () => ({email: user.email, verified: true}),
        })
      if (failure === 'rejected fetch')
        fetchEmails.mockRejectedValueOnce(new Error('network error'))
      if (failure === 'timeout')
        fetchEmails.mockImplementationOnce(async (_url, init) => {
          expect(init.signal).toBe(controller.signal)
          controller.abort(new DOMException('Timed out', 'TimeoutError'))
          throw controller.signal.reason
        })
    }
    try {
      await expect(staff.github(token)).resolves.toBe(refusal)
      await expect(customer.github(token)).resolves.toBe(true)
      expect(customer.fetchEmails).not.toHaveBeenCalled()
      expect(staff.fetchEmails).toHaveBeenCalledTimes(token ? 1 : 0)
      if (timeout) expect(timeout).toHaveBeenCalledWith(5000)
    } finally {
      timeout?.mockRestore()
    }
  },
)
