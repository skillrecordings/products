import {createServer, type Server} from 'http'
import {type AddressInfo} from 'net'
import {createClient, type ClientConfig} from '@sanity/client'
import {
  createDatasetCheck,
  createSanityReadClient,
  rethrowIfSanityRefused,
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
      res.writeHead(isCheck ? checkStatus : 200, {
        'content-type': 'application/json',
      })
      res.end(JSON.stringify({result}))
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
  await expect(client.fetch('*[_id == "missing"][0]')).resolves.toBeNull()
  expect(seen).toHaveLength(2)
})

it('lets the read stand when the check itself fails', async () => {
  checkStatus = 400
  const client = createSanityReadClient(config)
  await expect(client.fetch('*[_id == "missing"][0]')).resolves.toBeNull()
})

it('never uses the token in a browser', async () => {
  ;(globalThis as {window?: unknown}).window = {}
  const client = createSanityReadClient(config)
  delete (globalThis as {window?: unknown}).window
  await client.fetch('*')
  expect(seen).toHaveLength(1)
  expect(seen[0].authorization).toBeUndefined()
})

it('passes on only the errors that mean the token was refused', () => {
  const refused = [
    new SanityDatasetUnreadableError(),
    Object.assign(new Error(), {statusCode: 401}),
    Object.assign(new Error(), {statusCode: 403}),
  ]
  for (const error of refused) {
    expect(() => rethrowIfSanityRefused(error)).toThrow(error)
  }
  for (const error of [new Error('no such tip'), null, undefined]) {
    expect(() => rethrowIfSanityRefused(error)).not.toThrow()
  }
})
