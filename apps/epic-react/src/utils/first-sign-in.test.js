/** @jest-environment node */
import NextAuth from 'next-auth'
import {prisma} from '@skillrecordings/database'
import {findCheckedProviders} from '@skillrecordings/skill-lesson/testing/first-sign-in'
import endpoint from '@/pages/api/auth/[...nextauth]'

jest.mock('next-auth', () => ({__esModule: true, default: jest.fn()}))
jest.mock('next-auth/jwt', () => ({getToken: async () => null}))
jest.mock('next/server', () => ({NextRequest: class {}}))
jest.mock('@skillrecordings/skill-api', () =>
  jest.requireActual(
    '@skillrecordings/skill-api/src/server/default-next-auth-options',
  ),
)
jest.mock(
  '@skillrecordings/skill-api/src/server/send-verification-request',
  () => ({}),
)
jest.mock('@skillrecordings/skill-api/src/lib/sanity-client', () => ({}))
jest.mock('inngest', () => ({}))
jest.mock('@skillrecordings/database', () => ({
  normalizeEmailIdentity: (email) => email.toLowerCase(),
  prisma: {
    account: {findUnique: jest.fn(async () => null)},
    user: {findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn()},
  },
}))

it('asks every provider for a verified address before a first sign-in', async () => {
  await endpoint({headers: {}, cookies: {}, query: {}}, {})
  const [, , options] = NextAuth.mock.calls[0]

  const {all, checked} = await findCheckedProviders(options)
  expect(all).toEqual(['github', 'discord'])
  expect(checked).toEqual(all)
  for (const touch of Object.values(prisma.user)) {
    expect(touch).not.toHaveBeenCalled()
  }
})
