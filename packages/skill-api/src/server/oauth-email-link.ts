import {AsyncLocalStorage} from 'node:async_hooks'
import type {Account, NextAuthOptions, Profile} from 'next-auth'
import type {Adapter} from 'next-auth/adapters'

type SignIn = NonNullable<NonNullable<NextAuthOptions['callbacks']>['signIn']>
type Lookup<User> = Required<Pick<Adapter, 'getUserByAccount'>> & {
  getUserByEmail(email: string): Promise<User | null>
}
type FetchEmails = (
  url: string,
  init: RequestInit,
) => Promise<{ok: boolean; json(): Promise<unknown>}>

/** What the provider says. The login page has a sentence for the other two. */
type Answer = 'verified' | 'OAuthEmailNotVerified' | 'OAuthEmailNotChecked'
type Check = (options: {
  account: Account
  profile?: Profile
  isSameEmail: (candidate: unknown) => boolean
  fetchEmails: FetchEmails
}) => Promise<Answer>

const checkDiscord: Check = async ({profile, isSameEmail}) =>
  profile &&
  'verified' in profile &&
  profile.verified === true &&
  isSameEmail(profile.email)
    ? 'verified'
    : 'OAuthEmailNotVerified'

const checkGitHub: Check = async ({account, isSameEmail, fetchEmails}) => {
  if (!account.access_token) return 'OAuthEmailNotChecked'
  // NextAuth fetches this list only when the profile has no public address,
  // and doesn't read which of them are verified.
  const response = await fetchEmails(
    'https://api.github.com/user/emails?per_page=100',
    {
      headers: {
        Authorization: `Bearer ${account.access_token}`,
        Accept: 'application/vnd.github+json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    },
  )
  const entries: unknown = response.ok ? await response.json() : undefined
  if (!Array.isArray(entries)) return 'OAuthEmailNotChecked'

  // Without a primary address, NextAuth takes any one of the list.
  return entries.some((entry) => entry?.primary === true) &&
    entries.some(
      (entry) => entry?.verified === true && isSameEmail(entry.email),
    )
    ? 'verified'
    : 'OAuthEmailNotVerified'
}

/** Nobody gets in for the first time with a provider that isn't here. */
const checks = new Map([
  ['discord', checkDiscord],
  ['github', checkGitHub],
])

// NextAuth v4 does not pass callback context to adapter methods. Keep proof
// in the handler invocation, not in reusable options or on the adapter.
const callbackScope = new AsyncLocalStorage<{
  emailProof?: (email: string) => Promise<boolean>
}>()

export function runWithOAuthEmailLinkScope<T>(callback: () => T): Promise<T> {
  const scope: NonNullable<ReturnType<typeof callbackScope.getStore>> = {}
  return callbackScope.run(scope, async () => {
    try {
      return await callback()
    } finally {
      scope.emailProof = undefined
    }
  })
}

/**
 * A provider's account we don't know yet signs in to the account with its
 * email address, or makes one. So the provider must say that the address is
 * verified. An account that is linked already doesn't need it, and neither does
 * someone who is signed in and connects one.
 */
export function createOAuthEmailLinkGuard<User>({
  adapter,
  hasSession,
  normalizeEmail,
  fetchEmails = (url, init) => fetch(url, init),
}: {
  adapter: Lookup<User>
  hasSession: () => Promise<boolean>
  normalizeEmail: (email: string) => string
  fetchEmails?: FetchEmails
}) {
  const signIn: SignIn = async ({user, account, profile}) => {
    const scope = callbackScope.getStore()
    if (scope) scope.emailProof = undefined
    if (account?.type === 'email') return true
    // NextAuth puts exceptions from signIn in a URL. Never throw raw errors here.
    if (!account) return '/login?error=Callback'

    const refuse = (error: string) =>
      `/login?${new URLSearchParams({error, provider: account.provider})}`

    try {
      const email =
        typeof user.email === 'string' ? normalizeEmail(user.email) : ''
      const isSameEmail = (candidate: unknown) =>
        typeof candidate === 'string' && normalizeEmail(candidate) === email

      let answer: Promise<Answer> | undefined
      const ask = () =>
        (answer ??= (async () => {
          try {
            const check = checks.get(account.provider)
            return check
              ? await check({account, profile, isSameEmail, fetchEmails})
              : 'OAuthEmailNotVerified'
          } catch {
            return 'OAuthEmailNotChecked'
          }
        })())
      if (scope) {
        scope.emailProof = async (candidate) =>
          isSameEmail(candidate) && (await ask()) === 'verified'
      }

      // Below the proof: the link can be gone at the lookup.
      const linked = await adapter.getUserByAccount({
        provider: account.provider,
        providerAccountId: account.providerAccountId,
      })
      if (linked) return true

      if (await hasSession()) return true
      // Nothing here depends on whether we have an account with this address.
      if (!email) return refuse('OAuthNoEmail')
      const said = await ask()
      return said === 'verified' || refuse(said)
    } catch {
      if (scope) scope.emailProof = undefined
      return '/login?error=Callback'
    }
  }

  const getUserByEmail = async (email: string) => {
    const scope = callbackScope.getStore()
    const emailProof = scope?.emailProof
    if (scope) scope.emailProof = undefined
    // Ask again at the lookup itself, in case the session or the link that let
    // them past signIn is gone.
    if (emailProof && !(await emailProof(email))) {
      throw new Error('OAuthEmailNotVerified')
    }
    return await adapter.getUserByEmail(email)
  }

  return {signIn, getUserByEmail}
}
