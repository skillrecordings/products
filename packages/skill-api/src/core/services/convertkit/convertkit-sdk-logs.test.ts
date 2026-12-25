import http from 'http'
import type {AddressInfo} from 'net'

type Sdk = typeof import('@skillrecordings/convertkit-sdk')

let sdk: Sdk
let server: http.Server
let answer: (req: http.IncomingMessage, res: http.ServerResponse) => void
let calls: string[]
let sent: {call: string; query: object; body: any}[]
const logged: unknown[][] = []

const person = {
  id: 42,
  email_address: 'person@example.test',
  first_name: 'Made Up',
  fields: {city: 'nowhere'},
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const {pathname, searchParams} = new URL(req.url ?? '', 'http://kit')
    const call = `${req.method} ${pathname}`
    calls.push(call)
    let text = ''
    req.on('data', (part) => (text += part))
    req.on('end', () => {
      const query = Object.fromEntries(searchParams)
      sent.push({call, query, body: text && JSON.parse(text)})
      answer(req, res)
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  process.env.CONVERTKIT_BASE_URL = `http://127.0.0.1:${
    (server.address() as AddressInfo).port
  }`
  process.env.CONVERTKIT_API_SECRET = 'made-up-secret'
  process.env.CONVERTKIT_PUBLIC_TOKEN = 'made-up-key'
  sdk = await import('@skillrecordings/convertkit-sdk')
})

afterAll(() => new Promise((done) => server.close(done)))

beforeEach(() => {
  calls = []
  sent = []
  logged.length = 0
  for (const level of ['log', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation((...args) => {
      logged.push(args)
    })
  }
})

afterEach(() => {
  // `inspect` prints an error's message, which JSON leaves out.
  const text = jest.requireActual('util').inspect(logged, {depth: 9})
  jest.restoreAllMocks()
  expect(text).not.toMatch(/made-up-secret|made-up-key|example\.test|Made Up/)
  expect(text).not.toMatch(/nowhere|api_secret/)
})

const json = (res: http.ServerResponse, body: unknown) =>
  res.end(JSON.stringify(body))

it('sets the same fields, and logs the subscriber by id', async () => {
  answer = (req, res) =>
    json(res, req.method === 'GET' ? {subscriber: person} : {ok: true})
  await expect(
    sdk.setConvertkitSubscriberFields(person, {town: 'nowhere'}),
  ).resolves.toEqual({ok: true})
  expect(calls).toEqual([
    'GET /subscribers/42',
    'GET /subscribers/42/tags',
    'POST /custom_fields',
    'PUT /subscribers/42',
  ])
  expect(logged).toContainEqual(['setConvertkitSubscriberFields', 42])
  expect(logged).toContainEqual(['create fields subscriber', 42])
})

it.each([
  ['a cut connection', (_: unknown, res: any) => res.destroy(), 'ECONNRESET'],
  [
    'a page that is not JSON',
    (_: unknown, res: any) => res.end('<html>'),
    'invalid-json',
  ],
  [
    'a rate limit',
    (_: unknown, res: any) => {
      res.statusCode = 429
      res.end('Retry Later')
    },
    'convertkit-rate-limited',
  ],
])('logs only the name and code after %s', async (_, reply, code) => {
  answer = reply
  await expect(sdk.fetchSubscriber(42)).resolves.toBeUndefined()
  expect(logged).toEqual([
    ['CONVERTKIT_FETCH_SUBSCRIBER_ERROR', {name: expect.any(String), code}],
  ])
})

it('logs only the name and code when a field is not created', async () => {
  answer = (req, res) =>
    req.url?.includes('/tags') ? res.destroy() : json(res, {subscriber: person})
  await sdk.createConvertkitCustomField('town', person)
  expect(logged).toContainEqual([{name: 'FetchError', code: 'ECONNRESET'}])
  expect(logged).toContainEqual(['convertkit field not created: town'])
})

describe('a failed read', () => {
  const reads: [string, () => Promise<unknown>][] = [
    ['by email', () => sdk.getSubscriberByEmail('person@example.test')],
    [
      'of the active state',
      () => sdk.hasActiveConvertkitSubscription('person@example.test'),
    ],
  ]
  const failure = async (read: () => Promise<unknown>) => {
    const error = await read().then(
      () => undefined,
      (e) => e,
    )
    expect(error).toBeInstanceOf(Error)
    const text = require('util').inspect(error, {depth: 9, showHidden: true})
    expect(text).not.toMatch(/made-up|person|127\.0\.0\.1|api_secret/)
    return error
  }

  it.each(reads)(
    '%s keeps the name and code, not the address',
    async (_, read) => {
      answer = (_, res) => res.destroy()
      expect(await failure(read)).toMatchObject({
        name: 'FetchError',
        code: 'ECONNRESET',
        message: 'Kit request failed: ECONNRESET',
      })
    },
  )

  it.each(reads)('%s keeps the status', async (_, read) => {
    answer = (_, res) => {
      res.statusCode = 429
      res.end('Retry Later')
    }
    expect((await failure(read)).status).toBe(429)
  })

  it.each(reads)('%s says when the answer is not JSON', async (_, read) => {
    answer = (_, res) => res.end('<html>')
    expect(await failure(read)).toMatchObject({
      name: 'FetchError',
      code: 'invalid-json',
      status: 200,
    })
  })

  it('of the tags keeps the key out too', async () => {
    answer = (req, res) =>
      req.url?.includes('/tags')
        ? res.destroy()
        : json(res, {subscriber: person})
    await failure(() => sdk.fetchSubscriber(42))
  })
})

it('still finds people as before', async () => {
  answer = (_, res) => json(res, {subscribers: [{...person, state: 'active'}]})
  await expect(
    sdk.getSubscriberByEmail('person@example.test'),
  ).resolves.toMatchObject({id: 42})
  await expect(
    sdk.hasActiveConvertkitSubscription('Person@example.test'),
  ).resolves.toBe(true)
  answer = (_, res) => json(res, {subscribers: []})
  await expect(
    sdk.getSubscriberByEmail('person@example.test'),
  ).resolves.toBeUndefined()
  await expect(
    sdk.hasActiveConvertkitSubscription('person@example.test'),
  ).resolves.toBe(false)
})

describe('what Kit is asked', () => {
  const email = 'person@example.test'
  const api_secret = 'made-up-secret'
  const api_key = 'made-up-key'
  const byEmail = {
    call: 'GET /subscribers',
    query: {email_address: email, api_secret},
    body: '',
  }

  it('looks people up by email with the secret', async () => {
    answer = (_, res) => json(res, {subscribers: []})
    await sdk.getSubscriberByEmail(email)
    await sdk.hasActiveConvertkitSubscription(email)
    await sdk.findSubscriberWithTag(email, '7')
    expect(sent).toEqual([byEmail, byEmail, byEmail])
  })

  it('reads one person with the secret, and their tags with the key', async () => {
    answer = (_, res) => json(res, {subscriber: person})
    await sdk.fetchSubscriber(42)
    expect(sent).toEqual([
      {call: 'GET /subscribers/42', query: {api_secret}, body: ''},
      {call: 'GET /subscribers/42/tags', query: {api_key}, body: ''},
    ])
  })

  it('saves the fields it was given', async () => {
    answer = (_, res) => json(res, {subscriber: person})
    await sdk.setConvertkitSubscriberFields(person, {town: 'nowhere'})
    expect(sent).toContainEqual({
      call: 'PUT /subscribers/42',
      query: {},
      body: {api_secret, fields: {town: 'nowhere'}},
    })
  })

  it('says whether the fields were saved', async () => {
    const save = () => sdk.saveSubscriberFields(person, {town: 'nowhere'})
    const saying = (status: number, body: unknown) => {
      answer = (req, res) => {
        if (req.method !== 'PUT') return json(res, {subscriber: person})
        res.statusCode = status
        json(res, body)
      }
    }
    saying(200, {subscriber: person})
    await expect(save()).resolves.toBe(true)
    expect(sent).toContainEqual({
      call: 'PUT /subscribers/42',
      query: {},
      body: {api_secret, fields: {town: 'nowhere'}},
    })
    for (const status of [400, 422]) {
      saying(status, {error: email})
      await expect(save()).resolves.toBe(false)
    }
    for (const status of [200, 401, 404, 429, 500]) {
      saying(status, {error: email})
      await expect(save()).rejects.toMatchObject({
        message: `Kit did not save: status ${status}`,
        status,
      })
    }
  })

  it('changes a name', async () => {
    answer = (_, res) => json(res, {subscriber: person})
    const change = {first_name: 'Made Up', email, fields: {town: 'nowhere'}}
    await expect(sdk.updateSubscriber({id: 42, ...change})).resolves.toEqual(
      person,
    )
    expect(sent).toEqual([
      {call: 'PUT /subscribers/42', query: {}, body: {api_secret, ...change}},
    ])
  })

  it.each([
    [
      'a sign-up',
      '/sequences/1/subscribe',
      () => sdk.subscribeToEndpoint('/sequences/1/subscribe', {email}),
    ],
    [
      'a form',
      '/forms/1/subscribe',
      () => sdk.subscribeToForm({email, formId: '1'}),
    ],
    [
      'a purchase tag',
      '/tags/7/subscribe',
      () => sdk.tagSubscriber(email, '7'),
    ],
    ['a tag', '/tags/7/subscribe', () => sdk.subscribeToTag(email, '7')],
  ])('sends the email and the key with %s', async (_, path, call) => {
    answer = (_, res) => json(res, {subscription: {subscriber: person}})
    await call()
    expect(sent).toEqual([
      {call: `POST ${path}`, query: {}, body: {email, api_key}},
    ])
  })
})

it('does not read a failing answer as someone with no active state', async () => {
  answer = (_, res) => {
    res.statusCode = 500
    json(res, {subscribers: []})
  }
  await expect(
    sdk.hasActiveConvertkitSubscription('person@example.test'),
  ).rejects.toMatchObject({status: 500})
})
