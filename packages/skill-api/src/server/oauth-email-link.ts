import type {NextAuthOptions} from 'next-auth'
import type {Adapter, AdapterUser} from 'next-auth/adapters'

const unverifiedEmail = 'OAuthEmailNotVerified'
const refusal = `/login?error=${unverifiedEmail}`

type SignIn = NonNullable<NonNullable<NextAuthOptions['callbacks']>['signIn']>
type Lookup = Required<Pick<Adapter, 'getUserByAccount'>> & {
  getUserByEmail(email: string): Promise<(AdapterUser & {roles: string}) | null>
}

function isNonCustomer(roles: string) {
  const role = roles.trim().toLowerCase()
  return role !== '' && role !== 'user' && role !== 'customer'
}

export function createOAuthEmailLinkGuard({
  adapter,
  emailLinkProviders,
  hasSession,
  normalizeEmail,
  fetchEmails = fetch,
}: {
  adapter: Lookup
  emailLinkProviders: ReadonlySet<string>
  hasSession: () => Promise<boolean>
  normalizeEmail: (email: string) => string
  fetchEmails?: (
    url: string,
    init: RequestInit,
  ) => Promise<{
    ok: boolean
    json(): Promise<unknown>
  }>
}) {
  // NextAuth calls signIn before deciding between an existing provider link,
  // session-based linking, and the email fallback. Keep proof request-local.
  let emailProof: ((email: string) => Promise<boolean>) | undefined

  const signIn: SignIn = async ({user, account, profile}) => {
    if (
      account?.type !== 'oauth' ||
      !emailLinkProviders.has(account.provider)
    ) {
      return true
    }

    const email = typeof user.email === 'string' && normalizeEmail(user.email)
    if (!email) return true // NextAuth cannot link by email without one.

    let verified: Promise<boolean> | undefined
    emailProof = async (candidate) => {
      if (normalizeEmail(candidate) !== email) return false
      return (verified ??= (async () => {
        if (account.provider === 'discord') {
          return Boolean(
            profile &&
              'verified' in profile &&
              profile.verified === true &&
              typeof profile.email === 'string' &&
              normalizeEmail(profile.email) === email,
          )
        }
        if (account.provider !== 'github' || !account.access_token) return false
        try {
          // The default provider fetches this list only when /user has no email
          // and discards the verification flags. Check the exact mapped email.
          const response = await fetchEmails(
            'https://api.github.com/user/emails',
            {
              headers: {
                Authorization: `Bearer ${account.access_token}`,
                Accept: 'application/vnd.github+json',
              },
              redirect: 'error',
              signal: AbortSignal.timeout(5000),
            },
          )
          if (!response.ok) return false
          const entries: unknown = await response.json()
          return (
            Array.isArray(entries) &&
            entries.some((entry: unknown) => {
              return (
                typeof entry === 'object' &&
                entry !== null &&
                'email' in entry &&
                typeof entry.email === 'string' &&
                normalizeEmail(entry.email) === email &&
                'verified' in entry &&
                entry.verified === true
              )
            })
          )
        } catch {
          return false
        }
      })())
    }

    try {
      const linked = await adapter.getUserByAccount({
        provider: account.provider,
        providerAccountId: account.providerAccountId,
      })
      if (linked) return true
      const existing = await adapter.getUserByEmail(email)
      if (!existing || !isNonCustomer(existing.roles) || (await hasSession())) {
        return true
      }
      return (await emailProof(email)) ? true : refusal
    } catch {
      // NextAuth reflects exceptions from signIn in a URL. Never throw raw errors here.
      return '/login?error=Callback'
    }
  }

  const getUserByEmail: Lookup['getUserByEmail'] = async (email) => {
    const user = await adapter.getUserByEmail(email)
    // Enforce the same requirement at the actual fallback lookup if the user
    // appeared since signIn checked, or the session/account link disappeared.
    if (
      user &&
      isNonCustomer(user.roles) &&
      emailProof &&
      !(await emailProof(email))
    ) {
      throw new Error(unverifiedEmail)
    }
    return user
  }

  return {signIn, getUserByEmail}
}
