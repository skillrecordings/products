import {
  createOAuthEmailLinkGuard,
  runWithOAuthEmailLinkScope,
} from './oauth-email-link'

const email = 'student@example.test'
const known = {id: 'known-user'}
const refusal = (error: string, provider: string) =>
  `/login?error=${error}&provider=${provider}`

const github = {provider: 'github', access_token: 'test-token'}
const discord = {provider: 'discord'}

function setup({linked = false, signedIn = false, isKnown = true} = {}) {
  const adapter = {
    getUserByAccount: jest.fn(async () => (linked ? (known as any) : null)),
    getUserByEmail: jest.fn(async (_email: string) => (isKnown ? known : null)),
  }
  const hasSession = jest.fn(async () => signedIn)
  const fetchEmails = jest.fn(async (_url: string, _init: RequestInit) => ({
    ok: true,
    json: async (): Promise<unknown> => [
      {email, primary: true, verified: true},
      {email: 'old@example.test', primary: false, verified: false},
      {email: 'public@example.test', primary: false, verified: true},
    ],
  }))
  const guard = createOAuthEmailLinkGuard({
    adapter,
    hasSession,
    normalizeEmail: (value) => value.trim().toLowerCase(),
    fetchEmails,
  })
  const signIn = (
    account: Record<string, unknown>,
    profile: Record<string, unknown> = {email},
  ) =>
    guard.signIn({
      user: {id: 'provider-id', email: profile.email as string},
      account: {type: 'oauth', providerAccountId: 'provider-id', ...account},
      profile,
    } as any)
  return {adapter, hasSession, fetchEmails, guard, signIn}
}

describe.each([
  ['has an account', true],
  ['has none', false],
])('someone whose address %s with us', (_, isKnown) => {
  it.each([
    ['Discord says no', discord, {email, verified: false}],
    ['Discord says nothing', discord, {email}],
    ['Discord says it in words', discord, {email, verified: 'true'}],
    ['GitHub says no', github, {email: 'old@example.test'}],
    ["GitHub doesn't list it", github, {email: 'other@example.test'}],
  ])('is stopped when %s', async (_, account, profile) => {
    const {signIn, adapter} = setup({isKnown})
    await expect(signIn(account, profile)).resolves.toBe(
      refusal('OAuthEmailNotVerified', account.provider),
    )
    // or the answer could tell whether we know the address
    expect(adapter.getUserByEmail).not.toHaveBeenCalled()
  })

  it.each([
    ['Discord', discord, {email, verified: true}],
    [
      'Discord, in capitals',
      discord,
      {email: 'S' + email.slice(1), verified: true},
    ],
    ['GitHub', github, {email}],
    [
      'GitHub, with another public address',
      github,
      {email: 'public@example.test'},
    ],
  ])('gets in with a verified address on %s', async (_, account, profile) => {
    const {signIn, guard, adapter, fetchEmails} = setup({isKnown})
    await runWithOAuthEmailLinkScope(async () => {
      await expect(signIn(account, profile)).resolves.toBe(true)
      await expect(guard.getUserByEmail(profile.email)).resolves.toBe(
        isKnown ? known : null,
      )
    })
    expect(adapter.getUserByEmail).toHaveBeenCalledTimes(1)
    expect(fetchEmails).toHaveBeenCalledTimes(account === github ? 1 : 0)
  })
})

it.each([undefined, null, '', ' '])(
  'is stopped without an address (%p)',
  async (address) => {
    for (const account of [discord, github]) {
      await expect(
        setup().signIn(account, {email: address, verified: true}),
      ).resolves.toBe(refusal('OAuthNoEmail', account.provider))
    }
  },
)

it('is stopped when GitHub has no primary address, and NextAuth picks one', async () => {
  const {signIn, fetchEmails} = setup()
  fetchEmails.mockResolvedValueOnce({
    ok: true,
    json: async () => [{email, primary: false, verified: true}],
  })
  await expect(signIn(github)).resolves.toBe(
    refusal('OAuthEmailNotVerified', 'github'),
  )
})

it.each([
  ['refuses', async () => ({ok: false, json: async () => []})],
  [
    'sends something else',
    async () => ({ok: true, json: async () => ({email})}),
  ],
  [
    'is down',
    async () => {
      throw new Error('network')
    },
  ],
])('is stopped, and told to try again, when GitHub %s', async (_, answer) => {
  const {signIn, fetchEmails} = setup()
  fetchEmails.mockImplementationOnce(answer as any)
  await expect(signIn(github)).resolves.toBe(
    refusal('OAuthEmailNotChecked', 'github'),
  )
})

it('asks GitHub with the token, and waits five seconds at most', async () => {
  const timeout = jest.spyOn(AbortSignal, 'timeout')
  const {signIn, fetchEmails} = setup()
  await signIn(github)
  expect(timeout).toHaveBeenCalledWith(5000)
  expect(fetchEmails.mock.calls[0]).toEqual([
    'https://api.github.com/user/emails?per_page=100',
    expect.objectContaining({
      headers: expect.objectContaining({Authorization: 'Bearer test-token'}),
    }),
  ])
  timeout.mockRestore()
  await expect(signIn({...github, access_token: undefined})).resolves.toBe(
    refusal('OAuthEmailNotChecked', 'github'),
  )
})

it('stops a provider nobody wrote a check for', async () => {
  for (const type of ['oauth', 'credentials']) {
    await expect(
      setup().signIn({provider: 'other', type}, {email, verified: true}),
    ).resolves.toBe(refusal('OAuthEmailNotVerified', 'other'))
  }
})

it.each([
  ['an account that is linked already', {linked: true}],
  ['someone signed in who connects one', {signedIn: true}],
])('lets in %s, whatever the address', async (_, who) => {
  for (const account of [discord, github]) {
    for (const profile of [{email, verified: false}, {email: null}]) {
      const {signIn, adapter, fetchEmails} = setup(who)
      await expect(signIn(account, profile)).resolves.toBe(true)
      expect(adapter.getUserByEmail).not.toHaveBeenCalled()
      expect(fetchEmails).not.toHaveBeenCalled()
    }
  }
})

it.each([
  ['session', {signedIn: true}],
  ['link', {linked: true}],
])('asks again when the %s that let them in is gone', async (_, state) => {
  const {signIn, guard, adapter} = setup(state)
  await runWithOAuthEmailLinkScope(async () => {
    await expect(signIn(discord, {email, verified: false})).resolves.toBe(true)
    await expect(guard.getUserByEmail(email)).rejects.toThrow(
      'OAuthEmailNotVerified',
    )
  })
  expect(adapter.getUserByEmail).not.toHaveBeenCalled()
})

it('looks up only the address that was checked', async () => {
  const {signIn, guard} = setup()
  await runWithOAuthEmailLinkScope(async () => {
    await expect(signIn(discord, {email, verified: true})).resolves.toBe(true)
    await expect(guard.getUserByEmail('other@example.test')).rejects.toThrow(
      'OAuthEmailNotVerified',
    )
  })
})

it('leaves signing in by email alone', async () => {
  const {signIn, guard, adapter} = setup()
  await runWithOAuthEmailLinkScope(async () => {
    await expect(signIn({provider: 'email', type: 'email'})).resolves.toBe(true)
    expect(adapter.getUserByAccount).not.toHaveBeenCalled()
    await expect(guard.getUserByEmail(email)).resolves.toBe(known)
  })
})

it('keeps the answers of two sign-ins at once apart', async () => {
  const {signIn, guard} = setup({signedIn: true})
  await runWithOAuthEmailLinkScope(async () => {
    await signIn(discord, {email, verified: false})
    await runWithOAuthEmailLinkScope(async () => {
      await signIn(discord, {email, verified: true})
      await expect(guard.getUserByEmail(email)).resolves.toBe(known)
    })
    await expect(guard.getUserByEmail(email)).rejects.toThrow()
  })
  await expect(guard.getUserByEmail(email)).resolves.toBe(known)
})

it('puts no error text in the address when the database fails', async () => {
  const {signIn, adapter} = setup()
  adapter.getUserByAccount.mockRejectedValueOnce(new Error('secret'))
  await expect(signIn(discord, {email, verified: true})).resolves.toBe(
    '/login?error=Callback',
  )
})
