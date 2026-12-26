import {type CookiesOptions, type NextAuthOptions, type Theme} from 'next-auth'
import {PrismaAdapter} from './skill-next-auth-prisma-adapter'
import {sendVerificationRequest} from './send-verification-request'
import {normalizeEmailIdentity, prisma} from '@skillrecordings/database'
import {getToken} from 'next-auth/jwt'
import {createOAuthEmailLinkGuard} from './oauth-email-link'
import EmailProvider from 'next-auth/providers/email'
import {NextApiRequest, NextApiResponse} from 'next'
import {NextRequest} from 'next/server'
import {Inngest} from 'inngest'
import {sanityClient} from '../lib/sanity-client'
import {z} from 'zod'

export {runWithOAuthEmailLinkScope} from './oauth-email-link'

let warnedAboutMissingOAuthRequest = false

async function getUser(userId: string) {
  return prisma.user.findUnique({
    where: {id: userId},
    select: {
      roles: true,
      id: true,
      name: true,
      purchases: {
        select: {
          id: true,
          status: true,
          country: true,
          merchantChargeId: true,
          productId: true,
          createdAt: true,
          totalAmount: true,
          bulkCouponId: true,
          bulkCoupon: {
            select: {
              maxUses: true,
              usedCount: true,
            },
          },
          product: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      },
    },
  })
}

/** A slow database must not keep a page waiting. */
const TIMEOUT_IN_MS = 2000

/** Undefined when the database doesn't answer, null when nobody has this id. */
async function getUserInTime(userId: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      getUser(userId),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error(), {code: 'timeout'})),
          TIMEOUT_IN_MS,
        )
      }),
    ])
  } catch (error: any) {
    // Not the message: it can hold what was asked for.
    const reason = error?.code || error?.name || 'unknown'
    console.error(`[session] user not read, using the cookie: ${reason}`)
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

export const createOptions = (config: {
  req?: NextApiRequest
  res?: NextApiResponse
  theme: Theme
  providers?: NextAuthOptions['providers']
  debug?: boolean
  cookies?: Partial<CookiesOptions>
  skillCookieDomain?: string
}) => {
  return defaultNextAuthOptions(config)
}

export function defaultNextAuthOptions(options: {
  theme: Theme
  debug?: boolean
  req?: NextApiRequest
  res?: NextApiResponse
  providers?: NextAuthOptions['providers']
  cookies?: Partial<CookiesOptions>
  skillCookieDomain?: string
}): NextAuthOptions {
  const {
    theme,
    debug,
    req,
    res,
    cookies,
    providers = [],
    skillCookieDomain,
  } = options
  const adapter = PrismaAdapter(prisma)
  const emailLinkProviders = new Set(
    providers.flatMap((provider) =>
      provider.type === 'oauth' &&
      (provider.options?.allowDangerousEmailAccountLinking ??
        provider.allowDangerousEmailAccountLinking)
        ? [provider.options?.id ?? provider.id]
        : [],
    ),
  )
  const emailLinkGuard = createOAuthEmailLinkGuard({
    adapter,
    emailLinkProviders,
    normalizeEmail: normalizeEmailIdentity,
    hasSession: async () => {
      if (!req) return false
      // Match the OAuth callback: only the session cookie, never the bearer token.
      const cookieRequest = new NextRequest('http://localhost')
      for (const [name, value] of Object.entries(req.cookies)) {
        if (value !== undefined) cookieRequest.cookies.set(name, value)
      }
      const token = await getToken({
        req: cookieRequest,
        cookieName: cookies?.sessionToken?.name,
        secureCookie: process.env.NEXTAUTH_URL
          ? !process.env.NEXTAUTH_URL.startsWith('http:')
          : Boolean(process.env.VERCEL ?? process.env.AUTH_TRUST_HOST) &&
            req.headers['x-forwarded-proto'] !== 'http',
        secret: process.env.NEXTAUTH_SECRET,
      })
      return (
        typeof token?.sub === 'string' &&
        Boolean(await adapter.getUser(token.sub))
      )
    },
  })
  return {
    secret: process.env.NEXTAUTH_SECRET,
    events: {
      signIn: async ({user, account, profile}) => {
        if (process.env.INNGEST_EVENT_KEY) {
          const inngest = new Inngest({
            id:
              process.env.INNGEST_APP_NAME ||
              process.env.NEXT_PUBLIC_SITE_TITLE ||
              'Sanity Products Webhook',
            eventKey: process.env.INNGEST_EVENT_KEY,
          })

          console.log('user', user)

          await inngest.send({
            name: 'user/login',
            data: {account, profile, user},
            user,
          })
        }
      },
      signOut: async () => {
        if (res) {
          res.setHeader(
            'Set-Cookie',
            `skill=0; Path=/; SameSite=Lax; Expires=Thu, 01 Jan 1970 00:00:00 GMT${
              skillCookieDomain ? `; Domain=${skillCookieDomain}` : ''
            }`,
          )
        }
      },
      createUser: async ({user}) => {
        if (process.env.INNGEST_EVENT_KEY) {
          const inngest = new Inngest({
            id:
              process.env.INNGEST_APP_NAME ||
              process.env.NEXT_PUBLIC_SITE_TITLE ||
              'Sanity Products Webhook',
            eventKey: process.env.INNGEST_EVENT_KEY,
          })

          await inngest.send({
            name: 'user/created',
            data: {user},
            user,
          })
        }
      },
      linkAccount: async ({user, account, profile}) => {
        if (process.env.INNGEST_EVENT_KEY) {
          const inngest = new Inngest({
            id:
              process.env.INNGEST_APP_NAME ||
              process.env.NEXT_PUBLIC_SITE_TITLE ||
              'Skill Recordings Product',
            eventKey: process.env.INNGEST_EVENT_KEY,
          })

          await inngest.send({
            name: 'user/oauth-provider-account-linked',
            data: {account, profile},
            user,
          })
        }
      },
    },
    session: {
      strategy: 'jwt',
    },
    cookies,
    theme,
    debug,
    adapter: req
      ? {...adapter, getUserByEmail: emailLinkGuard.getUserByEmail}
      : adapter,
    jwt: {
      secret: process.env.NEXTAUTH_SECRET,
    },
    providers: [
      EmailProvider({
        server: {
          host: process.env.EMAIL_SERVER_HOST,
          port: process.env.EMAIL_SERVER_PORT,
          auth: {
            user: process.env.POSTMARK_KEY,
            pass: process.env.POSTMARK_KEY,
          },
        },
        from: process.env.NEXT_PUBLIC_SUPPORT_EMAIL,
        sendVerificationRequest,
      }),
      ...providers,
    ],
    callbacks: {
      signIn: req
        ? emailLinkGuard.signIn
        : async ({account}) => {
            if (account?.type === 'oauth' && !warnedAboutMissingOAuthRequest) {
              warnedAboutMissingOAuthRequest = true
              console.warn(
                'OAuth sign-in used NextAuth options without a request',
              )
            }
            return true
          },
      async session({session, token}) {
        if (token?.id) {
          const user = await getUserInTime(token.id as string)

          if (user === undefined) {
            // next-auth signs people out if this callback throws. They keep
            // what the cookie says they bought, but no staff role.
            if (session.user) {
              session.user.purchases = token.purchases as any[] | undefined
            }
            return session
          }

          const dbProducts =
            user?.purchases.map((purchase) => purchase.product) || []

          const parsedModules = z
            .object({
              // A token that may not read the dataset gets empty lists, not an
              // error. Keep the cookie the person has instead of emptying it.
              hasContent: z.literal(true),
              free: z.array(z.string()).default([]),
              paid: z.array(z.string()).default([]),
            })
            .safeParse(
              await sanityClient
                .fetch(
                  `{
              "hasContent": count(*[!(_id in path("_.**"))][0...1]) > 0,
              "free": *[_type == 'module' && moduleType == 'tutorial'].slug.current,
              "paid": array::unique(*[_type == 'product' && productId in $productIds].modules[]->slug.current)
            }`,
                  {
                    productIds: dbProducts.map((product) => product.id),
                  },
                )
                .catch((error) => {
                  // next-auth signs people out if this callback throws. Without
                  // an answer from Sanity, only the `skill` cookie is skipped.
                  console.error('Could not load modules for the session', error)
                }),
            )

          if (res && parsedModules.success) {
            const {free, paid} = parsedModules.data
            res.setHeader(
              'Set-Cookie',
              `skill=${[...free, ...paid].join(',')}; Path=/; SameSite=Lax ${
                skillCookieDomain ? `; Domain=${skillCookieDomain}` : ''
              }`,
            )
          }

          if (user && session.user) {
            const {roles, purchases} = user
            session.user.purchases = purchases
            session.user.role = roles
            // session.purchases = purchases
            // session.role = roles
            token.purchases = purchases
            token.role = roles
          }
        } else {
          token.purchases = []
          // session.user.purchases = []
        }

        return session
      },
      async jwt({token, user: authUser, trigger, session}) {
        if (trigger === 'update' && token?.id) {
          const user = await getUserInTime(token.id as string)
          if (user) token.name = user.name
        }
        if (authUser) {
          const user = await getUser(authUser.id)
          if (user) {
            const {roles, id, purchases} = user
            token.id = id
            token.purchases = purchases
            token.role = roles || 'user'
          }
        } else if (req?.url === '/api/auth/session?update' && token?.id) {
          const user = await getUserInTime(token.id as string)
          if (user) {
            const {roles, id, purchases} = user
            token.id = id
            token.purchases = purchases
            token.role = roles || 'user'
          }
        }
        return token
      },
    },
    pages: {
      signIn: '/login',
      error: '/error',
      verifyRequest: '/check-your-email',
    },
  }
}
