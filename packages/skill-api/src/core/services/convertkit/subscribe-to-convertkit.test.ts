import {checkBotId} from 'botid/server'
import {
  fetchSubscriber,
  getConvertkitSubscriberCookie,
  setConvertkitSubscriberFields,
  subscribeToEndpoint,
} from '@skillrecordings/convertkit-sdk'
import {subscribeToConvertkit} from './subscribe-to-convertkit'
import {actionRouter} from '../../../router'
import {reservePublicSubscribe} from './subscribe-quota'

jest.mock('./subscribe-quota', () => ({reservePublicSubscribe: jest.fn()}))

// Stub unrelated integrations so this calls the real subscribe router offline.
jest.mock('./convertkit-load-subscriber', () => ({}))
jest.mock('./convertkit-answer-quiz-question', () => ({}))
jest.mock('./convertkit-tag-purchase', () => ({}))
jest.mock('@skillrecordings/database', () => ({prisma: {}}))
jest.mock('../aws', () => ({}))
jest.mock('../stripe-checkout', () => ({}))
jest.mock('../process-stripe-webhook', () => ({}))
jest.mock('../process-sanity-webhooks', () => ({}))
jest.mock('../redeem-golden-ticket', () => ({}))
jest.mock('../lookup-user', () => ({}))
jest.mock('../claimed-seats', () => ({}))
jest.mock('../update-name', () => ({}))
jest.mock('../transfer-purchase', () => ({}))
jest.mock('../process-refund', () => ({}))
jest.mock('../create-magic-link', () => ({}))
jest.mock('../send-feedback-from-user', () => ({}))

jest.mock('botid/server', () => ({checkBotId: jest.fn()}))
jest.mock('@skillrecordings/convertkit-sdk', () => ({
  fetchSubscriber: jest.fn(),
  getConvertkitSubscriberCookie: jest.fn(),
  setConvertkitSubscriberFields: jest.fn(),
  subscribeToEndpoint: jest.fn(),
}))

const human = {
  isHuman: true,
  isBot: false,
  isVerifiedBot: false,
  bypassed: false,
}
const headers = {host: 'example.test'}
const verify = checkBotId as jest.Mock
const subscribe = subscribeToEndpoint as jest.Mock
const fetch = fetchSubscriber as jest.Mock
const cookie = getConvertkitSubscriberCookie as jest.Mock

function submit(body: Record<string, unknown>, quota?: {clientIp?: string}) {
  return subscribeToConvertkit({
    params: {
      req: {
        headers,
        method: 'POST',
        action: 'subscribe',
        query: {},
        body,
        clientIp: quota?.clientIp,
      },
      options: {
        site: {title: 'Fixture', supportEmail: 'support@example.test'},
        limitPublicSubscribe: quota !== undefined,
      },
      token: null,
    },
  })
}

test.each(['convertkit', undefined] as const)(
  'the router gates the subscribe action with provider %s',
  async (providerId) => {
    verify.mockResolvedValue({...human, isBot: true})
    const req = {
      headers,
      method: 'POST',
      action: 'subscribe' as const,
      query: {},
      body: {email: 'reader@example.test'},
    }
    const options = {
      site: {title: 'Fixture', supportEmail: 'support@example.test'},
    }
    await expect(
      actionRouter({
        method: 'POST',
        req,
        action: 'subscribe',
        providerId,
        params: {req, options, token: null},
        userOptions: options,
        token: null,
      }),
    ).resolves.toMatchObject({status: 403})
    expect(warn.mock.calls).toEqual([
      ['subscribe_refused', {reason: 'not-verified'}],
    ])
    expect(subscribe).not.toHaveBeenCalled()
  },
)

let warn: jest.SpyInstance
beforeEach(() => {
  jest.resetAllMocks()
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  verify.mockResolvedValue(human)
  subscribe.mockResolvedValue({id: 1})
  fetch.mockResolvedValue({id: 1, first_name: null})
  cookie.mockReturnValue([])
  jest.mocked(reservePublicSubscribe).mockResolvedValue(0)
})
afterEach(() => warn.mockRestore())

async function withPreviewFlag(
  env: string,
  flag: string | undefined,
  run: () => Promise<void>,
) {
  const originalEnv = process.env.VERCEL_ENV
  const originalFlag = process.env.SUBSCRIBE_PREVIEW_NO_SEND
  process.env.VERCEL_ENV = env
  if (flag === undefined) delete process.env.SUBSCRIBE_PREVIEW_NO_SEND
  else process.env.SUBSCRIBE_PREVIEW_NO_SEND = flag
  try {
    await run()
  } finally {
    if (originalEnv === undefined) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV = originalEnv
    if (originalFlag === undefined) delete process.env.SUBSCRIBE_PREVIEW_NO_SEND
    else process.env.SUBSCRIBE_PREVIEW_NO_SEND = originalFlag
  }
}

test('the explicit preview stop is reachable only after a human verdict and never calls Kit', async () => {
  await withPreviewFlag('preview', '1', async () => {
    const info = jest.spyOn(console, 'info').mockImplementation(() => {})
    try {
      verify.mockResolvedValueOnce({...human, isBot: true})
      await expect(
        submit({email: 'fixture@example.test'}),
      ).resolves.toMatchObject({status: 403})
      expect(info).not.toHaveBeenCalled()

      await expect(
        submit({email: 'fixture@example.test'}),
      ).resolves.toStrictEqual({
        status: 409,
        headers: [{key: 'Cache-Control', value: 'private, no-store'}],
        body: {
          code: 'preview-no-send',
          message: 'Signup stopped in this preview.',
        },
      })
      expect(info.mock.calls).toEqual([
        ['subscribe_preview_stopped', {reason: 'verified-human'}],
      ])
      expect(subscribe).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
      expect(cookie).not.toHaveBeenCalled()
    } finally {
      info.mockRestore()
    }
  })
})

test.each([
  ['production', '1'],
  ['preview', undefined],
] as const)(
  'the no-send stop is inert in %s with flag %s',
  async (env, flag) => {
    await withPreviewFlag(env, flag, async () => {
      await expect(
        submit({email: 'fixture@example.test'}),
      ).resolves.toMatchObject({status: 200})
      expect(subscribe).toHaveBeenCalledTimes(1)
    })
  },
)

test.each([{}, {email: 'nope'}, {email: ['reader@example.test']}])(
  'invalid input fails before BotID or Kit (%j)',
  async (body) => {
    const result = await submit(body)
    expect(result.status).toBe(400)
    expect(result.body.code).toBe('invalid-input')
    expect(warn.mock.calls).toEqual([
      ['subscribe_refused', {reason: 'invalid-input'}],
    ])
    expect(verify).not.toHaveBeenCalled()
    expect(subscribe).not.toHaveBeenCalled()
  },
)

test.each([
  {isBot: true},
  {isVerifiedBot: true},
  {isHuman: false},
  {bypassed: true},
])('refuses non-human or bypassed decisions (%j)', async (result) => {
  verify.mockResolvedValue({...human, ...result})
  await expect(submit({email: 'reader@example.test'})).resolves.toStrictEqual({
    status: 403,
    headers: [{key: 'Cache-Control', value: 'private, no-store'}],
    body: {
      code: 'verification-failed',
      message: 'We couldn’t verify your signup. Try again.',
    },
  })
  expect(warn.mock.calls).toEqual([
    ['subscribe_refused', {reason: 'not-verified'}],
  ])
  expect(subscribe).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
  expect(cookie).not.toHaveBeenCalled()
})

test('a verified human still needs a quota reservation on DB-backed sites', async () => {
  const reserve = jest.mocked(reservePublicSubscribe)
  reserve.mockResolvedValue(90)
  await expect(
    submit({email: 'fixture@example.test'}, {clientIp: '192.0.2.1'}),
  ).resolves.toMatchObject({
    status: 429,
    headers: [
      {key: 'Cache-Control', value: 'private, no-store'},
      {key: 'Retry-After', value: '90'},
    ],
    body: {code: 'rate-limited'},
  })
  expect(reserve).toHaveBeenCalledWith('192.0.2.1', 'fixture@example.test')
  expect(warn.mock.calls).toEqual([
    ['subscribe_refused', {reason: 'rate-limited'}],
  ])
  expect(subscribe).not.toHaveBeenCalled()
})

test.each([{}, {clientIp: '192.0.2.1'}])(
  'missing ingress IP or store failure cannot send (%j)',
  async (quota) => {
    jest
      .mocked(reservePublicSubscribe)
      .mockRejectedValue(new Error('private cause'))
    await expect(
      submit({email: 'fixture@example.test'}, quota),
    ).resolves.toMatchObject({status: 503})
    expect(warn.mock.calls).toEqual([
      ['subscribe_refused', {reason: 'quota-unavailable'}],
    ])
    expect(subscribe).not.toHaveBeenCalled()
  },
)

test('a verifier failure is a retryable refusal, never a Kit call', async () => {
  verify.mockRejectedValue(new Error('fixture private context'))
  await expect(submit({email: 'reader@example.test'})).resolves.toMatchObject({
    status: 503,
    body: {code: 'verification-failed'},
  })
  expect(warn.mock.calls).toEqual([
    ['subscribe_refused', {reason: 'verification-unavailable'}],
  ])
  expect(subscribe).not.toHaveBeenCalled()
})

test('a verified human keeps the existing Kit form data and cookie path', async () => {
  const fields = {source: 'fixture'}
  await expect(
    submit({
      email: ' Reader@example.test ',
      first_name: 'Reader',
      form: 'fixture-form',
      fields,
    }),
  ).resolves.toStrictEqual({
    status: 200,
    body: {id: 1},
    cookies: [],
  })
  expect(verify).toHaveBeenCalledWith({
    advancedOptions: {headers, checkLevel: 'basic'},
  })
  expect(verify.mock.invocationCallOrder[0]).toBeLessThan(
    subscribe.mock.invocationCallOrder[0],
  )
  expect(subscribe).toHaveBeenCalledWith('/forms/fixture-form/subscribe', {
    email: 'Reader@example.test',
    first_name: 'Reader',
    fields,
  })
  expect(setConvertkitSubscriberFields).toHaveBeenCalledWith(
    {id: 1, first_name: null},
    fields,
  )
  expect(cookie).toHaveBeenCalledWith({id: 1})
  expect(warn).not.toHaveBeenCalled()
})
