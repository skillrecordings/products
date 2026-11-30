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

it('does not consult device credentials on the browser feedback route', async () => {
  const req = {
    method: 'POST',
    query: {skillRecordings: ['send-feedback']},
    headers: {authorization: 'Bearer fixture-device-token'},
    socket: {remoteAddress: '192.0.2.50'},
  } as unknown as NextApiRequest
  const status = jest.fn()
  const res = {
    status,
    json: jest.fn(),
    end: jest.fn(),
  } as unknown as NextApiResponse
  jest.mocked(getToken).mockResolvedValue(null)
  jest
    .mocked(parseBody)
    .mockResolvedValue({email: 'guest@example.com', text: '<p>Hi</p>'})

  await SkillRecordings(req, res, {
    site: {title: 'Course', supportEmail: 'support@example.com'},
  })

  expect(status).toHaveBeenCalledWith(403)
  expect(prisma.deviceAccessToken.findFirst).not.toHaveBeenCalled()
  expect(sendPostmarkEmail).not.toHaveBeenCalled()
})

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
    })
    expect(sendPostmarkEmail).toHaveBeenCalledTimes(8)
    expect((await submit({clientIp: '192.0.2.201'})).status).toBe(200)
    clock.mockReturnValue(start + 600_000)
    expect((await submit({clientIp})).status).toBe(200)
  } finally {
    clock.mockRestore()
  }
})
