import {hasSignedSubscriberCookie} from '@skillrecordings/convertkit-sdk'
import axios from 'axios'
import {checkBotId} from 'botid/server'
import handler from '@/pages/api/subscribe-email-course'

jest.mock(
  'botid/server',
  () => ({
    checkBotId: jest.fn(),
  }),
  {virtual: true},
)

jest.mock('@skillrecordings/skill-api', () => ({
  ...jest.requireActual(
    '../../../../packages/skill-api/src/core/services/convertkit/verify-public-subscribe',
  ),
  getSubscribeClientIp: () => '192.0.2.1',
}))
jest.mock(
  '../../../../packages/skill-api/src/core/services/convertkit/subscribe-quota',
  () => ({reservePublicSubscribe: jest.fn()}),
)

jest.mock('axios', () => {
  const client = {post: jest.fn()}
  return {...client, create: () => client}
})

const {reservePublicSubscribe} = jest.requireMock(
  '../../../../packages/skill-api/src/core/services/convertkit/subscribe-quota',
)
const secret = 'synthetic-test-secret'
const human = {
  isHuman: true,
  isBot: false,
  isVerifiedBot: false,
  bypassed: false,
}
const observed = [
  'BOTID_SUBSCRIBE_MODE',
  'VERCEL_ENV',
  'SUBSCRIBE_PREVIEW_NO_SEND',
]
const originalEnv = Object.fromEntries(
  observed.map((key) => [key, process.env[key]]),
)
let info
beforeEach(() => {
  process.env.BOTID_SUBSCRIBE_MODE = 'observe'
  delete process.env.SUBSCRIBE_PREVIEW_NO_SEND
  checkBotId.mockResolvedValue(human)
  info = jest.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  info.mockRestore()
  for (const key of observed) {
    if (originalEnv[key] === undefined) delete process.env[key]
    else process.env[key] = originalEnv[key]
  }
})

function observation() {
  expect(info).toHaveBeenCalledTimes(1)
  const line = info.mock.calls[0][0]
  expect(line).toMatch(/^botid\.subscribe /)
  return JSON.parse(line.slice('botid.subscribe '.length))
}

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

it('enforce applies the shared quota to the bridge before Kit', async () => {
  process.env.BOTID_SUBSCRIBE_MODE = 'enforce'
  reservePublicSubscribe.mockResolvedValueOnce(90)
  const res = response()
  await handler(req, res)
  expect(res.status).toHaveBeenCalledWith(429)
  expect(res.setHeader).toHaveBeenCalledWith('Retry-After', '90')
  expect(res.json).toHaveBeenCalledWith(
    expect.objectContaining({code: 'rate-limited'}),
  )
  expect(reservePublicSubscribe).toHaveBeenCalledWith(
    '192.0.2.1',
    'reader@example.test',
  )
  expect(axios.post).not.toHaveBeenCalled()
})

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

it.each(['bot', 'verifier error'])(
  'observe sends to mocked Kit despite a %s',
  async (decision) => {
    if (decision === 'bot')
      checkBotId.mockResolvedValue({...human, isBot: true, isHuman: false})
    else checkBotId.mockRejectedValue(new Error('provider context'))
    axios.post.mockResolvedValueOnce({
      data: {subscription: {subscriber: {id: 42}}},
    })
    const res = response()
    await handler(req, res)
    expect(axios.post).toHaveBeenCalledTimes(1)
    expect(res.status).toHaveBeenCalledWith(200)
    expect(observation()).toMatchObject({
      site: 'epic-react-v1',
      route: '/api/subscribe-email-course',
      verdict: decision === 'bot' ? 'bot' : 'error',
      outcome: 'kit_2xx',
    })
  },
)

it('observe verifies the request but the flagged preview never calls Kit', async () => {
  process.env.VERCEL_ENV = 'preview'
  process.env.SUBSCRIBE_PREVIEW_NO_SEND = '1'
  checkBotId.mockResolvedValue({...human, isBot: true, isHuman: false})
  const res = response()
  await handler(req, res)
  expect(checkBotId).toHaveBeenCalledTimes(1)
  expect(axios.post).not.toHaveBeenCalled()
  expect(res.status).toHaveBeenCalledWith(409)
  expect(res.json).toHaveBeenCalledWith({
    code: 'preview-no-send',
    message: 'Signup stopped in this preview.',
  })
  expect(res.setHeader.mock.calls).toEqual([
    ['Cache-Control', 'private, no-store'],
  ])
  expect(observation()).toMatchObject({
    route: '/api/subscribe-email-course',
    verdict: 'bot',
    outcome: 'preview_no_send',
  })
})

const parityModes = [
  'observe',
  'unset',
  'invalid',
  'verifier error',
  'verifier timeout',
]
const parityInputs = [
  ['valid', {email_address: ' Reader@example.test '}],
  ['missing', {}],
  ['malformed', {email_address: 'not-an-email'}],
]
const parityOutcomes = [
  ['success', 200, {message: 'subscribed to newsletter'}],
  ['unconfirmed', 502, {message: 'Could not subscribe'}],
  ['exception', 500, {message: 'synthetic upstream exception'}],
]

it.each(
  parityModes.flatMap((mode) =>
    parityInputs.flatMap(([input, body]) =>
      parityOutcomes.map(([outcome, status, responseBody]) => [
        mode,
        input,
        outcome,
        body,
        status,
        responseBody,
      ]),
    ),
  ),
)(
  'main parity: %s mode, %s email, Kit %s',
  async (mode, _input, outcome, body, status, responseBody) => {
    if (mode === 'unset') delete process.env.BOTID_SUBSCRIBE_MODE
    if (mode === 'invalid') process.env.BOTID_SUBSCRIBE_MODE = 'invalid'
    if (mode === 'verifier error')
      checkBotId.mockRejectedValue(new Error('synthetic verifier exception'))
    if (mode === 'verifier timeout') {
      jest.useFakeTimers()
      checkBotId.mockImplementation(() => new Promise(() => {}))
    }
    if (outcome === 'success')
      axios.post.mockResolvedValueOnce({
        data: {subscription: {subscriber: {id: 42}}},
      })
    if (outcome === 'unconfirmed') axios.post.mockResolvedValueOnce({data: {}})
    if (outcome === 'exception')
      axios.post.mockRejectedValueOnce(
        new Error('synthetic upstream exception'),
      )
    try {
      const res = response()
      const result = handler({...req, body}, res)
      if (mode === 'verifier timeout') jest.advanceTimersByTime(1500)
      await result
      expect(axios.post).toHaveBeenCalledTimes(1)
      expect(axios.post.mock.calls[0][1].email).toBe(body.email_address)
      expect(res.status.mock.calls).toEqual([[status]])
      expect(res.json.mock.calls).toEqual([[responseBody]])
      expect(observation()).toMatchObject({
        verdict:
          mode === 'verifier timeout'
            ? 'timeout'
            : mode === 'verifier error'
            ? 'error'
            : 'human',
        outcome: outcome === 'success' ? 'kit_2xx' : 'kit_error',
      })
    } finally {
      if (mode === 'verifier timeout') jest.useRealTimers()
    }
  },
)

it('enforce retains input validation and a private no-store refusal on the bridge', async () => {
  process.env.BOTID_SUBSCRIBE_MODE = 'enforce'
  const res = response()
  await handler({...req, body: {}}, res)
  expect(checkBotId).not.toHaveBeenCalled()
  expect(axios.post).not.toHaveBeenCalled()
  expect(res.status).toHaveBeenCalledWith(400)
  expect(res.json).toHaveBeenCalledWith({
    code: 'invalid-input',
    message: 'Enter a valid email address.',
  })
  expect(res.setHeader.mock.calls).toEqual([
    ['Cache-Control', 'private, no-store'],
  ])
})

it('does not issue signed state when Kit does not confirm signup', async () => {
  axios.post.mockResolvedValueOnce({data: {}})
  const res = response()
  await handler(req, res)
  expect(res.status).toHaveBeenCalledWith(502)
  expect(res.setHeader).not.toHaveBeenCalled()
})
