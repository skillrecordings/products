import type {NextAuthOptions} from 'next-auth'
import type {ClientSafeProvider} from 'next-auth/react'

export function getLoginProviders({
  providers,
  authUrl = process.env.NEXTAUTH_URL ?? process.env.VERCEL_URL,
}: {
  providers?: NextAuthOptions['providers'] | null
  authUrl?: string
}): Record<string, ClientSafeProvider> {
  // Match the public NextAuth URL, using Vercel's trusted deployment host on
  // previews rather than constructing auth URLs from raw request headers.
  const url = new URL(
    authUrl && !/^https?:\/\//i.test(authUrl)
      ? `https://${authUrl}`
      : authUrl || 'http://localhost:3000',
  )
  const basePath =
    url.pathname === '/' ? '/api/auth' : url.pathname.replace(/\/$/, '')
  const baseUrl = `${url.origin}${basePath}`

  return Object.fromEntries(
    (providers ?? []).map((provider) => {
      const configuredId: unknown = provider.options?.id
      const configuredName: unknown = provider.options?.name
      const id = typeof configuredId === 'string' ? configuredId : provider.id
      const name =
        typeof configuredName === 'string' ? configuredName : provider.name
      return [
        id,
        {
          id,
          name,
          type: provider.type,
          signinUrl: `${baseUrl}/signin/${id}`,
          callbackUrl: `${baseUrl}/callback/${id}`,
        },
      ]
    }),
  )
}
