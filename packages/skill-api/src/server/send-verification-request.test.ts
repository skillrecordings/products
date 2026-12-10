import {sendVerificationRequest} from './send-verification-request'

jest.mock('@skillrecordings/database', () => ({
  getSdk: () => ({getUserByEmail: async () => ({id: 'user_1'})}),
}))

const originalEnv = process.env
const originalFetch = global.fetch
const email = 'learner@example.test'
const url = 'https://example.test/api/auth/callback/email?token=test-token'

beforeEach(() => {
  process.env = {...originalEnv}
  process.env.POSTMARK_API_TOKEN = 'test-key'
  delete process.env.CREATE_USER_ON_LOGIN
  delete process.env.SKIP_EMAIL
  global.fetch = jest.fn().mockResolvedValue({ok: true, status: 200})
})

afterEach(() => {
  process.env = originalEnv
  global.fetch = originalFetch
  jest.restoreAllMocks()
})

test.each([undefined, '', 'false', 'true'])(
  'does not log credentials with LOG_VERIFICATION_URL=%p',
  async (flag) => {
    if (flag === undefined) delete process.env.LOG_VERIFICATION_URL
    else process.env.LOG_VERIFICATION_URL = flag

    const logs = (['log', 'debug', 'info', 'warn', 'error'] as const).map(
      (level) => jest.spyOn(console, level).mockImplementation(() => {}),
    )

    await sendVerificationRequest({
      identifier: email,
      url,
      provider: {
        id: 'email',
        name: 'Email',
        type: 'email',
        from: 'signin@example.test',
        server: {
          host: 'smtp.example.test',
          port: 587,
          auth: {user: 'test', pass: 'test'},
        },
        maxAge: 60,
        options: {},
        sendVerificationRequest,
      },
      expires: new Date(0),
      token: 'test-token',
      theme: {},
      html: () => '<p>Sign in</p>',
    })

    const output = JSON.stringify(logs.flatMap((log) => log.mock.calls))
    expect(output).not.toContain(url)
    expect(output).not.toContain('test-token')
    expect(output).not.toContain(email)
    expect(output).not.toContain('MAGIC LINK URL')
    expect(output).toContain('Email sent')
    if (flag === 'true') expect(output).toContain('via Postmark')
    else expect(output).not.toContain('via Postmark')
  },
)
