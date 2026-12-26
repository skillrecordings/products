import {checkBotId} from 'botid/server'
import {
  fetchSubscriber,
  createSubscriberCookie,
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
  createSubscriberCookie: jest.fn(),
  setConvertkitSubscriberFields: jest.fn(),
  subscribeToEndpoint: jest.fn(),
}))

const human = {
  isHuman: true,
  isBot: false,
  isVerifiedBot: false,
  bypassed: false,
}
const headers = {
  host: 'example.test',
  'x-vercel-forwarded-for': '192.0.2.19',
  'user-agent': 'Mozilla/5.0 (fixture) Chrome/123.0 RawAgentValue',
}
const verify = checkBotId as jest.Mock
const subscribe = subscribeToEndpoint as jest.Mock
const fetch = fetchSubscriber as jest.Mock
const cookie = createSubscriberCookie as jest.Mock

const reserve = reservePublicSubscribe as jest.Mock

function submit(
  body: Record<string, unknown>,
  providerId?: 'convertkit',
  quota?: {clientIp?: string},
) {
  return subscribeToConvertkit({
    params: {
      req: {
        headers,
        method: 'POST',
        action: 'subscribe',
        query: {},
        body,
        providerId,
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
let info: jest.SpyInstance
function observation() {
  const line = info.mock.calls[0][0]
  expect(line).toMatch(/^botid\.subscribe \{[^\n]+\}$/)
  return JSON.parse(line.slice('botid.subscribe '.length))
}
const originalMode = process.env.BOTID_SUBSCRIBE_MODE
beforeEach(() => {
  process.env.BOTID_SUBSCRIBE_MODE = 'enforce'
  info = jest.spyOn(console, 'info').mockImplementation(() => {})
  jest.resetAllMocks()
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  verify.mockResolvedValue(human)
  subscribe.mockResolvedValue({id: 1})
  fetch.mockResolvedValue({id: 1, first_name: null})
  cookie.mockReturnValue({
    name: 'ck-signup',
    value: 'signed-fixture',
    options: {httpOnly: true},
  })
})
afterEach(() => {
  warn.mockRestore()
  info.mockRestore()
  if (originalMode === undefined) delete process.env.BOTID_SUBSCRIBE_MODE
  else process.env.BOTID_SUBSCRIBE_MODE = originalMode
})

test.each(['observe', undefined, 'invalid'])(
  'mode %s records a bot but leaves Kit behavior unchanged',
  async (mode) => {
    if (mode === undefined) delete process.env.BOTID_SUBSCRIBE_MODE
    else process.env.BOTID_SUBSCRIBE_MODE = mode
    verify.mockResolvedValue({...human, isBot: true, isHuman: false})
    await expect(
      submit({email: 'private@example.test'}),
    ).resolves.toMatchObject({status: 200})
    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledTimes(1)
    const line = info.mock.calls[0][0]
    for (const privateValue of [
      'private@example.test',
      headers['x-vercel-forwarded-for'],
      headers['user-agent'],
      'RawAgentValue',
    ]) {
      expect(line).not.toContain(privateValue)
    }
    expect(observation()).toStrictEqual({
      event: 'subscribe_botid_observed',
      site: 'unconfigured',
      route: '/api/skill/subscribe',
      isBot: true,
      isHuman: false,
      isVerifiedBot: false,
      bypassed: false,
      check: 'ok',
      verdict: 'bot',
      outcome: 'kit_2xx',
      country: null,
      browserLike: true,
    })
  },
)

test('observe records a verifier error without blocking Kit', async () => {
  process.env.BOTID_SUBSCRIBE_MODE = 'observe'
  verify.mockRejectedValue(new Error('private context'))
  await expect(submit({email: 'fixture@example.test'})).resolves.toMatchObject({
    status: 200,
  })
  expect(observation()).toMatchObject({
    check: 'error',
    isBot: null,
    outcome: 'kit_2xx',
  })
})

test.each(['observe', 'enforce'])(
  'a never-settling verifier is bounded in %s',
  async (mode) => {
    process.env.BOTID_SUBSCRIBE_MODE = mode
    jest.useFakeTimers()
    verify.mockImplementation(() => new Promise(() => {}))
    try {
      const result = submit({email: 'fixture@example.test'})
      jest.advanceTimersByTime(1499)
      expect(subscribe).not.toHaveBeenCalled()
      jest.advanceTimersByTime(1)
      if (mode === 'observe') {
        await expect(result).resolves.toMatchObject({status: 200})
        expect(subscribe).toHaveBeenCalledTimes(1)
        expect(info).toHaveBeenCalledTimes(1)
        expect(observation()).toMatchObject({
          check: 'timeout',
          verdict: 'timeout',
          isBot: null,
          outcome: 'kit_2xx',
        })
      } else {
        await expect(result).resolves.toStrictEqual({
          status: 403,
          headers: [{key: 'Cache-Control', value: 'private, no-store'}],
          body: {
            code: 'verification-failed',
            message: 'We couldn’t verify your signup. Try again.',
          },
        })
        expect(subscribe).not.toHaveBeenCalled()
      }
      expect(jest.getTimerCount()).toBe(0)
    } finally {
      jest.useRealTimers()
    }
  },
)

const parityModes = [
  'observe',
  'unset',
  'invalid',
  'verifier error',
  'verifier timeout',
] as const
const parityInputs = [
  ['missing', {}],
  ['malformed', {email: 'not-an-email'}],
] as const
const parityOutcomes = ['success', 'missing ID', 'exception'] as const

describe.each([
  ['/api/skill/subscribe', undefined],
  ['/api/skill/subscribe/convertkit', 'convertkit'],
] as const)('main response parity on %s', (route, providerId) => {
  test.each(
    parityModes.flatMap((mode) =>
      parityInputs.flatMap(([input, body]) =>
        parityOutcomes.map((outcome) => ({mode, input, body, outcome})),
      ),
    ),
  )('$mode, $input email, Kit $outcome', async ({mode, body, outcome}) => {
    process.env.BOTID_SUBSCRIBE_MODE = 'observe'
    if (mode === 'unset') delete process.env.BOTID_SUBSCRIBE_MODE
    if (mode === 'invalid') process.env.BOTID_SUBSCRIBE_MODE = 'invalid'
    if (mode === 'verifier error')
      verify.mockRejectedValue(new Error('synthetic verifier error'))
    if (mode === 'verifier timeout') {
      jest.useFakeTimers()
      verify.mockImplementation(() => new Promise(() => {}))
    }
    if (outcome === 'missing ID') subscribe.mockResolvedValueOnce({})
    if (outcome === 'exception')
      subscribe.mockRejectedValueOnce(new Error('synthetic Kit error'))
    const email = 'email' in body ? body.email : undefined
    const first_name = 'Fixture'
    try {
      const result = submit(
        {...body, first_name, form: 'fixture-form'},
        providerId,
        {clientIp: '192.0.2.1'},
      )
      if (mode === 'verifier timeout') jest.advanceTimersByTime(1500)
      const response = await result
      expect(reserve).not.toHaveBeenCalled()
      expect(response).toStrictEqual(
        outcome === 'success'
          ? {
              status: 200,
              body: {id: 1, email_address: email, first_name},
              cookies: [
                {
                  name: 'ck-signup',
                  value: 'signed-fixture',
                  options: {httpOnly: true},
                },
              ],
            }
          : {status: 200},
      )
      expect(subscribe.mock.calls).toStrictEqual([
        [
          '/forms/fixture-form/subscribe',
          {email, first_name, fields: undefined},
        ],
      ])
      expect(observation()).toMatchObject({
        route,
        check:
          mode === 'verifier timeout'
            ? 'timeout'
            : mode === 'verifier error'
            ? 'error'
            : 'ok',
        outcome: outcome === 'success' ? 'kit_2xx' : 'kit_error',
      })
    } finally {
      if (mode === 'verifier timeout') jest.useRealTimers()
    }
  })
})

test('enforce returns 429 before Kit if a quota is exhausted', async () => {
  reserve.mockResolvedValueOnce(90)
  await expect(
    submit({email: ' fixture@example.test '}, 'convertkit', {
      clientIp: '192.0.2.1',
    }),
  ).resolves.toStrictEqual({
    status: 429,
    headers: [
      {key: 'Cache-Control', value: 'private, no-store'},
      {key: 'Retry-After', value: '90'},
    ],
    body: {
      code: 'rate-limited',
      message: 'Too many signup requests. Try again later.',
    },
  })
  expect(reserve).toHaveBeenCalledWith('192.0.2.1', 'fixture@example.test')
  expect(subscribe).not.toHaveBeenCalled()
  expect(cookie).not.toHaveBeenCalled()
})

test.each([{}, {clientIp: '192.0.2.1'}])(
  'enforce fails closed if ingress IP or quota storage is unavailable (%j)',
  async (quota) => {
    reserve.mockRejectedValueOnce(new Error('synthetic quota failure'))
    await expect(
      submit({email: 'fixture@example.test'}, undefined, quota),
    ).resolves.toMatchObject({status: 503, body: {code: 'verification-failed'}})
    expect(subscribe).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith('subscribe_refused', {
      reason: 'quota-unavailable',
    })
  },
)

test('enforce preview no-send skips quota storage', async () => {
  await withPreviewFlag('preview', '1', async () => {
    await expect(
      submit({email: 'fixture@example.test'}, 'convertkit', {
        clientIp: '192.0.2.1',
      }),
    ).resolves.toMatchObject({status: 409})
    expect(reserve).not.toHaveBeenCalled()
    expect(subscribe).not.toHaveBeenCalled()
  })
})

test('observe preview stops after a bot verdict, before every Kit call', async () => {
  process.env.BOTID_SUBSCRIBE_MODE = 'observe'
  verify.mockResolvedValue({...human, isBot: true, isHuman: false})
  await withPreviewFlag('preview', '1', async () => {
    await expect(
      submit({email: 'fixture@example.test'}),
    ).resolves.toMatchObject({status: 409, body: {code: 'preview-no-send'}})
    expect(info).toHaveBeenCalledTimes(1)
    expect(observation()).toMatchObject({
      isBot: true,
      isHuman: false,
      outcome: 'preview_no_send',
    })
    expect(subscribe).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(cookie).not.toHaveBeenCalled()
  })
})

test('observe captures Kit failure with no provider detail', async () => {
  process.env.BOTID_SUBSCRIBE_MODE = 'observe'
  subscribe.mockRejectedValue(new Error('provider data'))
  await expect(submit({email: 'fixture@example.test'})).resolves.toStrictEqual({
    status: 200,
  })
  expect(info).toHaveBeenCalledTimes(1)
  expect(observation()).toMatchObject({
    isBot: false,
    outcome: 'kit_error',
  })
  expect(info.mock.calls[0][0]).not.toContain('provider data')
})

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
    {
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
    }
  })
})

test.each([
  ['enforce', 'production', '1'],
  ['observe', 'production', '1'],
  ['enforce', 'preview', undefined],
] as const)(
  'the no-send stop is inert in %s on %s with flag %s',
  async (mode, env, flag) => {
    process.env.BOTID_SUBSCRIBE_MODE = mode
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

test('a failed optional Kit field update keeps the signed signup marker', async () => {
  process.env.BOTID_SUBSCRIBE_MODE = 'observe'
  fetch.mockRejectedValue(new Error('provider private context'))
  await expect(
    submit({email: 'fixture@example.test', fields: {source: 'fixture'}}),
  ).resolves.toMatchObject({
    status: 200,
    body: {id: 1, email_address: 'fixture@example.test'},
    cookies: [{name: 'ck-signup', value: 'signed-fixture'}],
  })
  expect(observation()).toMatchObject({outcome: 'kit_2xx'})
})

test('an unsuccessful Kit response never creates a signup marker', async () => {
  process.env.BOTID_SUBSCRIBE_MODE = 'observe'
  subscribe.mockResolvedValue({id: null})
  await expect(submit({email: 'fixture@example.test'})).resolves.toStrictEqual({
    status: 200,
  })
  expect(cookie).not.toHaveBeenCalled()
  expect(observation()).toMatchObject({outcome: 'kit_error'})
})

test('observe preserves main’s success JSON byte for byte and the signed-cookie path', async () => {
  process.env.BOTID_SUBSCRIBE_MODE = 'observe'
  const fields = {source: 'fixture'}
  const submitted = {
    email: ' Reader@example.test ',
    first_name: 'Reader',
    form: 'fixture-form',
    fields,
  }
  // main's 200 body is {id: subscriber.id, email_address: email, first_name}.
  const mainBody = {
    id: 1,
    email_address: submitted.email,
    first_name: submitted.first_name,
  }
  const response = await submit(submitted)
  expect(JSON.stringify(response.body)).toBe(JSON.stringify(mainBody))
  expect(response).toStrictEqual({
    status: 200,
    body: mainBody,
    cookies: [
      {name: 'ck-signup', value: 'signed-fixture', options: {httpOnly: true}},
    ],
  })
  expect(verify).toHaveBeenCalledWith({
    advancedOptions: {headers, checkLevel: 'basic'},
  })
  expect(verify.mock.invocationCallOrder[0]).toBeLessThan(
    subscribe.mock.invocationCallOrder[0],
  )
  expect(subscribe).toHaveBeenCalledWith('/forms/fixture-form/subscribe', {
    email: submitted.email,
    first_name: submitted.first_name,
    fields,
  })
  expect(setConvertkitSubscriberFields).toHaveBeenCalledWith(
    {id: 1, first_name: null},
    fields,
  )
  expect(fetch).toHaveBeenCalledWith(1)
  expect(cookie).toHaveBeenCalledWith()
  expect(warn).not.toHaveBeenCalled()
})
