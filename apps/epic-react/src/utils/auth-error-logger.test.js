import NextAuth from 'next-auth'
import handler from '@/pages/api/auth/[...nextauth]'

jest.mock('next-auth', () => ({__esModule: true, default: jest.fn()}))
jest.mock(
  '@skillrecordings/skill-api',
  () => ({
    createOptions: () => ({}),
    runWithOAuthEmailLinkScope: (callback) => callback(),
  }),
  {virtual: true},
)

it('logs only the callback code and error class, never the raw error', async () => {
  await handler({query: {nextauth: ['callback', 'github']}}, {})
  const {logger} = NextAuth.mock.calls[0][2]
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const error = new Error('test-user@example.test')
    error.name = 'OAuthCallbackError'
    logger.error('OAUTH_CALLBACK_ERROR', {error, profile: {id: 'test-id'}})
    expect(log).toHaveBeenCalledWith('[next-auth][error]', {
      code: 'OAUTH_CALLBACK_ERROR',
      name: 'OAuthCallbackError',
    })
  } finally {
    log.mockRestore()
  }
})

it('does not enable the client log endpoint', async () => {
  await handler({query: {nextauth: ['_log']}}, {})
  expect(NextAuth.mock.calls[0][2].logger).toBeUndefined()
})
