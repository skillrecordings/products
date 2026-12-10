import {hasSignedSubscriberCookie} from '@skillrecordings/convertkit-sdk'
import axios from 'axios'
import handler from '@/pages/api/subscribe-email-course'

jest.mock(
  'botid/server',
  () => ({
    checkBotId: async () => ({
      isHuman: true,
      isBot: false,
      isVerifiedBot: false,
      bypassed: false,
    }),
  }),
  {virtual: true},
)

jest.mock('@skillrecordings/skill-api', () =>
  jest.requireActual(
    '../../../../packages/skill-api/src/core/services/convertkit/verify-public-subscribe',
  ),
)

jest.mock('axios', () => {
  const client = {post: jest.fn()}
  return {...client, create: () => client}
})

const secret = 'synthetic-test-secret'

function response() {
  return {
    setHeader: jest.fn(),
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  }
}

const req = {
  method: 'POST',
  headers: {},
  body: {email_address: 'reader@example.test'},
}

it('issues signed state after the email-course signup succeeds', async () => {
  const originalSecret = process.env.NEXTAUTH_SECRET
  process.env.NEXTAUTH_SECRET = secret
  axios.post.mockResolvedValueOnce({
    data: {subscription: {subscriber: {id: 42}}},
  })
  try {
    const res = response()
    await handler(req, res)
    expect(res.status).toHaveBeenCalledWith(200)
    const [name, cookie] = res.setHeader.mock.calls[0]
    expect(name).toBe('Set-Cookie')
    expect(cookie).toMatch(/^ck_subscriber=v1\./)
    expect(
      hasSignedSubscriberCookie(
        cookie.split(';')[0].slice('ck_subscriber='.length),
        secret,
      ),
    ).toBe(true)
  } finally {
    if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = originalSecret
  }
})

it('does not issue signed state when Kit does not confirm signup', async () => {
  axios.post.mockResolvedValueOnce({data: {}})
  const res = response()
  await handler(req, res)
  expect(res.status).toHaveBeenCalledWith(502)
  expect(res.setHeader).not.toHaveBeenCalled()
})
