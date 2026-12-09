import GitHubProvider from 'next-auth/providers/github'
import {getLoginProviders} from './login-providers'

const github = GitHubProvider({
  clientId: 'example-client',
  clientSecret: 'example-only',
  name: 'GitHub for Products',
})

test('projects only public provider fields on the preview origin', () => {
  expect(
    getLoginProviders({providers: [github], authUrl: 'preview.vercel.app'}),
  ).toEqual({
    github: {
      id: 'github',
      name: 'GitHub for Products',
      type: 'oauth',
      signinUrl: 'https://preview.vercel.app/api/auth/signin/github',
      callbackUrl: 'https://preview.vercel.app/api/auth/callback/github',
    },
  })
})

test('keeps the configured production origin and custom auth base path', () => {
  const result = getLoginProviders({
    providers: [github],
    authUrl: 'https://example.com/custom/auth/',
  })
  expect(result.github.callbackUrl).toBe(
    'https://example.com/custom/auth/callback/github',
  )
})

test('allows a missing or null provider list', () => {
  expect(getLoginProviders({providers: null})).toEqual({})
  expect(getLoginProviders({})).toEqual({})
})
