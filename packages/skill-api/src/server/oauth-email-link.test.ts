import {createOAuthEmailLinkGuard} from './oauth-email-link'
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
  const fetchEmails = jest.fn(async () => ({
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

  const discord = (verified: unknown) =>
    guarded.signIn({
      user,
      account: {
        provider: 'discord',
        providerAccountId: 'test-discord',
        type: 'oauth',
      },
      profile: {...{email: user.email, verified}},
    })
  const github = () =>
    guarded.signIn({
      user,
      account: {
        provider: 'github',
        providerAccountId: 'test-github',
        type: 'oauth',
        access_token: 'test-token',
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

it.each(['User', 'user', 'Customer'])(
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
  await expect(github()).resolves.toBe(true)
  await expect(guarded.getUserByEmail(user.email)).resolves.toBe(user)
  expect(fetchEmails).toHaveBeenCalledTimes(1)
})

it('refuses automatic linking if the matching user appears after the initial check', async () => {
  const {discord, guarded, adapter} = setup()
  adapter.getUserByEmail.mockResolvedValueOnce(null)
  await expect(discord(false)).resolves.toBe(true)
  await expect(guarded.getUserByEmail(user.email)).rejects.toThrow(
    'OAuthEmailNotVerified',
  )
})
