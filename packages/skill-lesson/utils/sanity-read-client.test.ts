import {createServer, type Server} from 'http'
import {type AddressInfo} from 'net'
import {createClient, type ClientConfig} from '@sanity/client'
import {z} from 'zod'
import {
  createDatasetCheck,
  createSanityReadClient,
  rethrowIfReadFailed,
  SanityBadAnswerError,
  SanityDatasetUnreadableError,
  withContentProof,
} from './sanity-read-client'

type SeenRequest = {
  method?: string
  authorization?: string
  perspective: string | null
  query: string | null
}

const TOKEN = 'made-up-read-token'
const previousToken = process.env.SANITY_API_READ_TOKEN
const documents = [{_id: 'lesson'}, {_id: 'drafts.lesson'}, {_id: 'drafts.new'}]

let server: Server
let config: ClientConfig
let seen: SeenRequest[]
/** Which tokens this private dataset lets in. */
let readers: string[]
let checkStatus: number
let checkDelay: number
/** The whole body of every answer, or of only the check's. */
let garbage: {body: string; onlyCheck?: boolean} | null
/** Sends half an answer, then drops the connection. */
let drops: 'read' | 'check' | null
/** Answers Sanity's CDN still holds. Only the check goes past them. */
let cached: Record<string, unknown>

/** Answers like Sanity's query API does before version 2025-02-19. */
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const params = new URL(req.url || '', 'http://sanity.test').searchParams
      const query = params.get('query') ?? JSON.parse(body).query
      const perspective = params.get('perspective')
      const {authorization} = req.headers
      seen.push({method: req.method, authorization, perspective, query})

      const canRead = readers.some(
        (token) => authorization === `Bearer ${token}`,
      )
      const visible = canRead
        ? documents.filter(
            ({_id}) =>
              perspective !== 'published' || !_id.startsWith('drafts.'),
          )
        : []
      const answer = (asked: string) =>
        asked.startsWith('*[_id == "missing"]')
          ? null
          : asked === '*[_id in $ids]'
          ? []
          : visible
      const isCheck = checks([{query}]).length > 0
      const result = isCheck
        ? {
            hasContent: visible.length > 0,
            result: answer(query.split('"result": ')[1].trimEnd().slice(0, -2)),
          }
        : query in cached
        ? cached[query]
        : answer(query)
      const respond = () => {
        if (drops === (isCheck ? 'check' : 'read')) {
          res.writeHead(200, {'content-type': 'application/json'})
          res.write('{"result": [')
          setTimeout(() => res.destroy(), 20)
          return
        }
        if (garbage && (isCheck || !garbage.onlyCheck)) {
          res.end(garbage.body)
          return
        }
        res.writeHead(isCheck ? checkStatus : 200, {
          'content-type': 'application/json',
        })
        res.end(JSON.stringify({result}))
      }
      if (isCheck && checkDelay) setTimeout(respond, checkDelay)
      else respond()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const {port} = server.address() as AddressInfo
  config = {
    projectId: 'testproject',
    dataset: 'production',
    apiVersion: '2021-10-19',
    useCdn: true,
    maxRetries: 0,
    apiHost: `http://127.0.0.1:${port}`,
    useProjectHostname: false,
  }
})

beforeEach(() => {
  seen = []
  readers = [TOKEN]
  checkStatus = 200
  checkDelay = 0
  garbage = null
  drops = null
  cached = {}
  process.env.SANITY_API_READ_TOKEN = TOKEN
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  jest.restoreAllMocks()
  delete (globalThis as {window?: unknown}).window
})

afterAll(async () => {
  if (previousToken === undefined) delete process.env.SANITY_API_READ_TOKEN
  else process.env.SANITY_API_READ_TOKEN = previousToken
  await new Promise((resolve) => server.close(resolve))
})

const checks = (requests: {query: string | null}[] = seen) =>
  requests.filter(({query}) => query?.startsWith('{"hasContent":'))

const longQuery = `* // ${'x'.repeat(12000)}`

it.each([undefined, ''])(
  'sends no token and changes nothing when the variable is %p',
  async (value) => {
    if (value === undefined) delete process.env.SANITY_API_READ_TOKEN
    else process.env.SANITY_API_READ_TOKEN = value

    await expect(createSanityReadClient(config).fetch('*')).resolves.toEqual([])
    expect(seen).toEqual([
      {method: 'GET', authorization: undefined, perspective: null, query: '*'},
    ])
  },
)

it.each([
  ['GET', '*'],
  ['POST', longQuery],
])('sends the token and hides drafts on a %s read', async (method, query) => {
  const client = createSanityReadClient(config)
  await expect(client.fetch(query)).resolves.toEqual([{_id: 'lesson'}])
  expect(seen).toEqual([
    {
      method,
      authorization: `Bearer ${TOKEN}`,
      perspective: 'published',
      query,
    },
  ])
})

it('would show drafts if the token went without the perspective', async () => {
  const client = createClient({...config, token: TOKEN})
  await expect(client.fetch('*')).resolves.toEqual(documents)
})

it('throws when the token can read nothing in the dataset', async () => {
  readers = []
  const client = createSanityReadClient(config)
  await expect(client.fetch('*')).rejects.toThrow(SanityDatasetUnreadableError)
  await expect(client.fetch('*[_id == "missing"][0]')).rejects.toThrow(
    SanityDatasetUnreadableError,
  )
  expect(console.error).toHaveBeenCalledWith(
    expect.any(SanityDatasetUnreadableError),
  )
})

it('still answers "not found" when only that document is missing', async () => {
  const client = createSanityReadClient(config)
  await expect(client.fetch('*[_id == "missing"][0]')).resolves.toBeNull()
  expect(seen.map(({query}) => query)).toEqual([
    '*[_id == "missing"][0]',
    withContentProof('*[_id == "missing"][0]'),
  ])
  expect(seen[1]).toMatchObject({
    authorization: `Bearer ${TOKEN}`,
    perspective: 'published',
  })
})

it('looks past an empty answer the CDN kept from before', async () => {
  cached = {'*': [], '*[0]': null}
  const client = createSanityReadClient(config)
  await expect(client.fetch('*')).resolves.toEqual([{_id: 'lesson'}])
  await expect(client.fetch('*[0]')).resolves.toEqual([{_id: 'lesson'}])
})

const good = (result: unknown) => ({hasContent: true, result})
const blind = {hasContent: false, result: null}

it.each([
  null,
  [],
  false,
  0,
  {},
  {free: [], paid: []},
  {readable: false, product: null, count: 0},
])('asks again every time a read answers %j', async (empty) => {
  const askAgain = jest.fn().mockResolvedValue(good(empty))
  const check = createDatasetCheck()
  await expect(check(empty, askAgain)).resolves.toEqual(empty)
  askAgain.mockResolvedValue(blind)
  await expect(check(empty, askAgain)).rejects.toThrow(
    SanityDatasetUnreadableError,
  )
})

it.each([true, 1, '', {free: ['one'], paid: []}, [null]])(
  'takes %j as an answer',
  async (answer) => {
    const askAgain = jest.fn()
    await expect(createDatasetCheck()(answer, askAgain)).resolves.toEqual(
      answer,
    )
    expect(askAgain).not.toHaveBeenCalled()
  },
)

it('trusts a good check for a minute when a lookup finds nothing', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(0)
  const askAgain = jest.fn().mockResolvedValue(good([]))
  const check = createDatasetCheck()
  await check([], askAgain, true)
  now.mockReturnValue(59_999)
  await check([], askAgain, true)
  expect(askAgain).toHaveBeenCalledTimes(1)
  now.mockReturnValue(60_000)
  await check([], askAgain, true)
  expect(askAgain).toHaveBeenCalledTimes(2)
})

it('treats only queries with parameters as lookups', async () => {
  const client = createSanityReadClient(config)
  await client.fetch('*[_id == "missing"][0]')
  expect(checks()).toHaveLength(1)
  await client.fetch('*[_id in $ids]', {ids: []})
  expect(checks()).toHaveLength(1)
  readers = []
  await expect(client.fetch('*')).rejects.toThrow(SanityDatasetUnreadableError)
  await expect(client.fetch('*[_id in $ids]', {ids: []})).rejects.toThrow(
    SanityDatasetUnreadableError,
  )
})

it('forgets a good check as soon as one finds nothing', async () => {
  const askAgain = jest.fn().mockResolvedValue(good([]))
  const check = createDatasetCheck()
  await check([], askAgain)
  askAgain.mockResolvedValue(blind)
  await expect(check(null, askAgain)).rejects.toThrow(
    SanityDatasetUnreadableError,
  )
  await expect(check([], askAgain, true)).rejects.toThrow(
    SanityDatasetUnreadableError,
  )
})

it('checks once, without retries, when Sanity is busy', async () => {
  checkStatus = 503
  const client = createSanityReadClient({...config, maxRetries: 5})
  await expect(client.fetch('*[_id == "missing"][0]')).rejects.toThrow()
  expect(seen).toHaveLength(2)
})

it('lets only an empty lookup stand when the check itself fails', async () => {
  checkStatus = 400
  cached = {'*': []}
  const client = createSanityReadClient(config)
  await expect(client.fetch('*')).rejects.toThrow()
  await expect(client.fetch('*[_id == "missing"][0]')).rejects.toThrow()
  await expect(
    client.fetch('*[_id == "missing"][0]', {id: 'missing'}),
  ).rejects.toThrow()
  await expect(client.fetch('*[_id in $ids]', {ids: []})).resolves.toEqual([])
})

it('waits for a slow check, but not for long on an empty lookup', async () => {
  checkDelay = 2_500
  cached = {'*': []}
  const client = createSanityReadClient(config)
  const started = Date.now()
  const lookup = client
    .fetch('*[_id in $ids]', {ids: []})
    .then((result) => ({result, waited: Date.now() - started}))
  await expect(client.fetch('*')).resolves.toEqual([{_id: 'lesson'}])
  const {result, waited} = await lookup
  expect(result).toEqual([])
  expect(waited).toBeLessThan(2_400)
})

/** Makes every limit pass in a moment, and says which ones were asked for. */
const hurryLimits = () => {
  const start = AbortSignal.timeout.bind(AbortSignal)
  return jest.spyOn(AbortSignal, 'timeout').mockImplementation(() => start(200))
}

it.each([
  ['read', '*[0]', undefined, [30_000]],
  ['check', '*[_id == "missing"][0]', undefined, [30_000, 10_000]],
] as const)(
  'gives up on a %s whose connection drops halfway',
  async (dropped, query, params, limits) => {
    drops = dropped
    const timeout = hurryLimits()
    const error = await createSanityReadClient(config)
      .fetch(query, params)
      .catch((error: unknown) => error)
    expect(error).toBeInstanceOf(SanityBadAnswerError)
    expect(() => rethrowIfReadFailed(error)).toThrow(error as Error)
    expect(timeout.mock.calls.map(([limit]) => limit)).toEqual(limits)
  },
)

it('lets an empty lookup stand when its check drops halfway', async () => {
  drops = 'check'
  const timeout = hurryLimits()
  await expect(
    createSanityReadClient(config).fetch('*[_id in $ids]', {ids: []}),
  ).resolves.toEqual([])
  expect(timeout).toHaveBeenLastCalledWith(2_000)
})

it.each([
  '<html>Busy</html>',
  '{"result": [{"_id"',
  '',
  '{}',
  'null',
  '"busy"',
])('fails on the answer %j instead of finding nothing', async (body) => {
  for (const onlyCheck of [false, true]) {
    garbage = {body, onlyCheck}
    const error = await createSanityReadClient(config)
      .fetch('*[_id == "missing"][0]')
      .catch((error: unknown) => error)
    expect(error).toBeInstanceOf(SanityBadAnswerError)
    expect(() => rethrowIfReadFailed(error)).toThrow(error as Error)
  }
})

it('never uses the token in a browser', async () => {
  ;(globalThis as {window?: unknown}).window = {}
  const client = createSanityReadClient(config)
  delete (globalThis as {window?: unknown}).window
  await client.fetch('*')
  expect(seen).toHaveLength(1)
  expect(seen[0].authorization).toBeUndefined()
})

it.each([401, 402, 403, 429, 500, 503])(
  'passes on the error the client throws for a %i',
  async (status) => {
    checkStatus = status
    const failed = await createSanityReadClient(config)
      .fetch(withContentProof('*'))
      .catch((error: unknown) => error)
    expect(() => rethrowIfReadFailed(failed)).toThrow(failed as Error)
  },
)

it('passes on failed connections, but not a missing document', async () => {
  const offline = await createSanityReadClient({
    ...config,
    apiHost: 'http://127.0.0.1:1',
  })
    .fetch('*')
    .catch((error: unknown) => error)
  const failed = [
    offline as Error,
    new SanityDatasetUnreadableError(),
    Object.assign(new Error(), {code: 'ETIMEDOUT'}),
  ]
  for (const error of failed) {
    expect(() => rethrowIfReadFailed(error)).toThrow(error)
  }
  const missing = z.object({title: z.string()}).safeParse(null).error
  for (const error of [missing, new Error('no such tip'), null, undefined]) {
    expect(() => rethrowIfReadFailed(error)).not.toThrow()
  }
})
