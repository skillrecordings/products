import {WebClient} from '@slack/web-api'
import {prisma} from '@skillrecordings/database'
import {sendPostmarkEmail} from '../../lib/postmark'
import {actionRouter} from '../../router'
import SkillRecordings from '../../next'
import type {NextApiRequest, NextApiResponse} from 'next'
import {getToken, type JWT} from 'next-auth/jwt'
import {parseBody} from 'next/dist/server/api-utils/node/parse-body'

jest.mock('@skillrecordings/database', () => ({
  prisma: {
    user: {findFirst: jest.fn()},
    comment: {create: jest.fn()},
    deviceAccessToken: {findFirst: jest.fn()},
  },
}))
jest.mock('../../lib/postmark', () => ({sendPostmarkEmail: jest.fn()}))
jest.mock('@slack/web-api', () => ({WebClient: jest.fn()}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('next/dist/server/api-utils/node/parse-body', () => ({
  parseBody: jest.fn(),
}))
// Unrelated actions initialize their providers when imported by the shared router.
jest.mock('./convertkit', () => ({}))
jest.mock('./aws', () => ({}))
jest.mock('./stripe-checkout', () => ({}))
jest.mock('./process-stripe-webhook', () => ({}))
jest.mock('./process-sanity-webhooks', () => ({}))
jest.mock('./redeem-golden-ticket', () => ({}))
jest.mock('./lookup-user', () => ({}))
jest.mock('./claimed-seats', () => ({}))
jest.mock('./update-name', () => ({}))
jest.mock('./transfer-purchase', () => ({}))
jest.mock('./process-refund', () => ({}))
jest.mock('./create-magic-link', () => ({}))

const postMessage = jest.fn()
let nextIp = 1
const submit = ({
  token = null,
  body = {email: 'guest@example.com', text: '<p>Hello</p>'},
  allowAnonymousFeedback = true,
  clientIp = `192.0.2.${nextIp++}`,
}: {
  token?: JWT | null
  body?: Record<string, unknown>
  allowAnonymousFeedback?: boolean
  clientIp?: string
} = {}) => {
  const req = {
    method: 'POST',
    headers: {},
    query: {},
    action: 'send-feedback' as const,
    body,
    clientIp,
  }
  const userOptions = {
    allowAnonymousFeedback,
    site: {title: 'Course', supportEmail: 'support@example.com'},
    slack: {token: 'fixture', feedback: {channelId: 'test-channel'}},
  }
  return actionRouter({
    method: 'POST',
    req,
    action: req.action,
    token,
    params: {req},
    userOptions,
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(prisma.user.findFirst).mockResolvedValue({
    id: 'existing-user',
    name: 'Existing User',
    email: 'guest@example.com',
  } as never)
  jest.mocked(sendPostmarkEmail).mockResolvedValue({messageId: 'fixture'})
  jest
    .mocked(WebClient)
    .mockImplementation(() => ({chat: {postMessage}} as never))
  postMessage.mockResolvedValue({ok: true})
})

it('uses only the signed-in session for reply-to and comment ownership', async () => {
  const result = await submit({
    token: {id: 'session-user', email: 'signed-in@example.com'},
  })
  expect(result.status).toBe(200)
  expect(sendPostmarkEmail).toHaveBeenCalledWith(
    expect.objectContaining({replyTo: 'signed-in@example.com'}),
  )
  expect(prisma.comment.create).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({userId: 'session-user'}),
    }),
  )
  expect(prisma.user.findFirst).not.toHaveBeenCalled()
})

it('does not use the submitted reply-to if a signed-in token has no email', async () => {
  expect((await submit({token: {id: 'session-user'}})).status).toBe(403)
  expect(sendPostmarkEmail).not.toHaveBeenCalled()
  expect(prisma.comment.create).not.toHaveBeenCalled()
})

async function submitThroughNext({
  headers = {},
  remoteAddress = '192.0.2.50',
  allowAnonymousFeedback = false,
}: {
  headers?: NextApiRequest['headers']
  remoteAddress?: string
  allowAnonymousFeedback?: boolean
}) {
  const req = {
    method: 'POST',
    query: {skillRecordings: ['send-feedback']},
    cookies: {},
    headers: {'content-type': 'application/json', ...headers},
    socket: {remoteAddress},
  } as unknown as NextApiRequest
  const status = jest.fn()
  const setHeader = jest.fn()
  const res = {
    status,
    setHeader,
    json: jest.fn(),
    end: jest.fn(),
  } as unknown as NextApiResponse
  jest.mocked(getToken).mockResolvedValue(null)
  jest
    .mocked(parseBody)
    .mockResolvedValue({email: 'guest@example.com', text: '<p>Hi</p>'})
  await SkillRecordings(req, res, {
    allowAnonymousFeedback,
    site: {title: 'Course', supportEmail: 'support@example.com'},
  })
  return {status, setHeader}
}

it('passes only session-cookie inputs to NextAuth, not bearer/device credentials', async () => {
  const cookie = '__Secure-next-auth.session-token=fixture-cookie'
  const {status} = await submitThroughNext({
    headers: {cookie, authorization: 'Bearer fixture-device-token'},
  })
  expect(status).toHaveBeenCalledWith(403)
  expect(getToken).toHaveBeenCalledWith(
    expect.objectContaining({req: {headers: {cookie}, cookies: {}}}),
  )
  expect(prisma.deviceAccessToken.findFirst).not.toHaveBeenCalled()
  expect(sendPostmarkEmail).not.toHaveBeenCalled()
})

it('rejects form-encoded requests before decoding a feedback session', async () => {
  const {status} = await submitThroughNext({
    headers: {'content-type': 'application/x-www-form-urlencoded'},
    allowAnonymousFeedback: true,
  })
  expect(status).toHaveBeenCalledWith(415)
  expect(getToken).not.toHaveBeenCalled()
  expect(sendPostmarkEmail).not.toHaveBeenCalled()
})

it.each([true, false])(
  'rate limits through the Next adapter (Vercel: %s)',
  async (vercel) => {
    const previousVercel = process.env.VERCEL
    if (vercel) process.env.VERCEL = '1'
    else delete process.env.VERCEL
    const clock = jest
      .spyOn(Date, 'now')
      .mockReturnValue(vercel ? 1_800_000_000_000 : 1_800_000_600_000)
    try {
      for (let attempt = 0; attempt < 9; attempt++) {
        const {status, setHeader} = await submitThroughNext({
          allowAnonymousFeedback: true,
          headers: {
            'x-forwarded-for': `198.51.100.${attempt + 1}, 198.51.100.99`,
            'x-vercel-forwarded-for': vercel
              ? '203.0.113.99'
              : `203.0.113.${attempt + 1}`,
          },
          remoteAddress: vercel ? `192.0.2.${attempt + 1}` : '192.0.2.99',
        })
        expect(status).toHaveBeenCalledWith(attempt < 8 ? 200 : 429)
        if (attempt === 8)
          expect(setHeader).toHaveBeenCalledWith('Retry-After', '600')
      }
      expect(sendPostmarkEmail).toHaveBeenCalledTimes(8)
    } finally {
      if (previousVercel === undefined) delete process.env.VERCEL
      else process.env.VERCEL = previousVercel
      clock.mockRestore()
    }
  },
)

it('keeps a guest address only as an unverified reply-to, even if it matches a user', async () => {
  const result = await submit()
  expect(result.status).toBe(200)
  expect(prisma.user.findFirst).not.toHaveBeenCalled()
  expect(prisma.comment.create).not.toHaveBeenCalled()
  expect(sendPostmarkEmail).toHaveBeenCalledWith(
    expect.objectContaining({replyTo: 'guest@example.com'}),
  )
  const {replyTo, ...outbound} = jest.mocked(sendPostmarkEmail).mock.calls[0][0]
  expect(JSON.stringify(outbound)).not.toContain('guest@example.com')
  expect(JSON.stringify(postMessage.mock.calls)).not.toContain(
    'guest@example.com',
  )
})

it('still accepts a public quote request with no additional message', async () => {
  const body = {
    email: 'guest@example.com',
    text: '',
    context: {location: 'bulk-form'},
    numberOfSeats: 5,
  }
  expect((await submit({body})).status).toBe(200)
  expect(sendPostmarkEmail).toHaveBeenCalledWith(
    expect.objectContaining({
      replyTo: 'guest@example.com',
      text: expect.stringContaining('for 5 seats'),
    }),
  )
  expect(prisma.comment.create).not.toHaveBeenCalled()
})

it('rejects guests on a site that has not opted in', async () => {
  expect((await submit({allowAnonymousFeedback: false})).status).toBe(403)
  expect(sendPostmarkEmail).not.toHaveBeenCalled()
})

it('escapes the context URL in HTML and uses plain text in Slack', async () => {
  const context = {
    url: 'https://example.com/contact?a=1&b=2',
    emotion: ':wave:',
    category: 'help',
  }
  const result = await submit({
    body: {email: 'guest@example.com', text: '<p>Hello</p>', context},
  })
  expect(result.status).toBe(200)
  expect(sendPostmarkEmail).toHaveBeenCalledWith(
    expect.objectContaining({
      html: expect.stringContaining('a=1&amp;b=2'),
    }),
  )
  expect(postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      blocks: expect.arrayContaining([
        expect.objectContaining({
          text: expect.objectContaining({
            type: 'plain_text',
            text: expect.stringContaining(context.url),
          }),
        }),
      ]),
    }),
  )
})

it('drops invalid context values and still accepts the message', async () => {
  const context = {
    url: {not: 'a URL'},
    emotion: '<emotion>',
    category: '<category>',
    location: '<location>',
  }
  const result = await submit({
    body: {email: 'guest@example.com', text: '<p>Hello</p>', context},
  })
  expect(result.status).toBe(200)
  expect(
    JSON.stringify(jest.mocked(sendPostmarkEmail).mock.calls),
  ).not.toContain('[object Object]')
  expect(JSON.stringify(postMessage.mock.calls)).not.toMatch(
    /<(emotion|category|location)>/,
  )
})

it('limits a burst by client IP before sending more mail and resets on the next window', async () => {
  const start = 1_800_000_000_000
  const clock = jest.spyOn(Date, 'now').mockReturnValue(start)
  const clientIp = '192.0.2.200'
  try {
    for (let attempt = 0; attempt < 8; attempt++) {
      expect((await submit({clientIp})).status).toBe(200)
    }
    expect(await submit({clientIp})).toMatchObject({
      status: 429,
      body: {error: true},
      headers: [{key: 'Retry-After', value: '600'}],
    })
    expect(sendPostmarkEmail).toHaveBeenCalledTimes(8)
    expect((await submit({clientIp: '192.0.2.201'})).status).toBe(200)
    clock.mockReturnValue(start + 600_000)
    expect((await submit({clientIp})).status).toBe(200)
  } finally {
    clock.mockRestore()
  }
})
