import NextAuth, {
  type CookiesOptions,
  type NextAuthOptions,
  type Theme,
} from 'next-auth'
import {
  createOptions,
  runWithOAuthEmailLinkScope,
} from '@skillrecordings/skill-api'
import {NextApiRequest, NextApiResponse} from 'next'
import GitHubProvider from 'next-auth/providers/github'
import DiscordProvider from 'next-auth/providers/discord'
import Discord from 'next-auth/providers/discord'

const VERCEL_DEPLOYMENT = !!process.env.VERCEL_URL

const productTheme: Theme = {
  colorScheme: 'light',
  brandColor: '#5277FF',
  logo: 'https://res.cloudinary.com/epic-web/image/upload/v1697357154/logo-email.png',
}

const providers = [
  GitHubProvider({
    clientId: process.env.GITHUB_ID,
    clientSecret: process.env.GITHUB_SECRET,
    // GitHub sends an RFC 9207 `iss` callback parameter. openid-client rejects
    // it unless the provider declares the issuer.
    issuer: 'https://github.com/login/oauth',
    allowDangerousEmailAccountLinking: true,
  }),
  Discord({
    clientId: process.env.DISCORD_CLIENT_ID,
    clientSecret: process.env.DISCORD_CLIENT_SECRET,
    allowDangerousEmailAccountLinking: true,
    authorization:
      'https://discord.com/api/oauth2/authorize?scope=identify+email+guilds.join+guilds',
  }),
]

const cookies: Partial<CookiesOptions> = {
  sessionToken: {
    name: `${VERCEL_DEPLOYMENT ? '__Secure-' : ''}next-auth.session-token`,
    options: {
      httpOnly: true,
      sameSite: 'none', // 'lax',
      path: '/',
      secure: true,
    },
  },
  callbackUrl: {
    name: `${VERCEL_DEPLOYMENT ? '__Secure-' : ''}next-auth.callback-url`,
    options: {
      sameSite: 'none', // 'lax',
      path: '/',
      secure: true,
    },
  },
  csrfToken: {
    name: `${VERCEL_DEPLOYMENT ? '__Host-' : ''}next-auth.csrf-token`,
    options: {
      httpOnly: true,
      sameSite: 'none', // 'lax',
      path: '/',
      secure: true,
    },
  },
}

export const nextAuthOptions: NextAuthOptions = createOptions({
  theme: productTheme,
  providers,
  cookies,
})

export default async function NextAuthEndpoint(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const options = createOptions({
    req,
    res,
    skillCookieDomain: process.env.NEXT_PUBLIC_COOKIE_DOMAIN,
    theme: productTheme,
    providers,
    cookies,
  })
  return runWithOAuthEmailLinkScope(() => NextAuth(req, res, options))
}
