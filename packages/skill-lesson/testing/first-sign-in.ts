import type {NextAuthOptions} from 'next-auth'

const email = 'student@example.test'

/**
 * Signs in for the first time with every provider in these options, and
 * returns the ones that ask for a verified address: they stop an account
 * without one, and let in an account with one.
 */
export const findCheckedProviders = async (options: NextAuthOptions) => {
  const checked: string[] = []
  const all: string[] = []
  const realFetch = global.fetch
  try {
    for (const provider of options.providers) {
      if (provider.type === 'email') continue
      const id = String(provider.options?.id ?? provider.id)
      all.push(id)

      const signIn = async (verified: boolean) => {
        global.fetch = async () =>
          ({
            ok: true,
            json: async () => [{email, primary: true, verified}],
          } as Response)
        return await options.callbacks?.signIn?.({
          user: {id: 'theirs', email},
          account: {
            type: provider.type,
            provider: id,
            providerAccountId: 'theirs',
            access_token: 'test-token',
          },
          profile: {email, verified} as any,
        })
      }
      const isStopped =
        (await signIn(false)) ===
        `/login?error=OAuthEmailNotVerified&provider=${id}`
      if (isStopped && (await signIn(true)) === true) checked.push(id)
    }
  } finally {
    global.fetch = realFetch
  }
  return {all, checked}
}
