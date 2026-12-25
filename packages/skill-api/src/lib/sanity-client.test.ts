import {createServer, type Server} from 'http'
import {type AddressInfo} from 'net'

const previousEnv = {...process.env}

const loadClient = (name = 'sanityClient') => {
  jest.resetModules()
  return require('./sanity-client')[name]
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SANITY_PROJECT_ID = 'testproject'
  process.env.NEXT_PUBLIC_SANITY_DATASET_ID = 'production'
  process.env.NEXT_PUBLIC_SANITY_API_VERSION = '2021-10-19'
})

afterEach(() => {
  process.env = {...previousEnv}
})

it('reads without a token when none is set', () => {
  delete process.env.SANITY_API_READ_TOKEN
  const {token, perspective} = loadClient().config()
  expect(token).toBeUndefined()
  expect(perspective).toBeUndefined()
})

it('reads published documents with the token when one is set', () => {
  process.env.SANITY_API_READ_TOKEN = 'made-up-read-token'
  expect(loadClient().config()).toMatchObject({
    token: 'made-up-read-token',
    perspective: 'published',
    useCdn: true,
  })
})

it('has a client that skips the CDN and never retries', () => {
  process.env.SANITY_API_READ_TOKEN = 'made-up-read-token'
  expect(loadClient('liveSanityClient').config()).toMatchObject({
    token: 'made-up-read-token',
    perspective: 'published',
    useCdn: false,
    maxRetries: 0,
  })
})

describe('when Sanity sends half an answer and drops the connection', () => {
  let server: Server
  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.writeHead(200, {'content-type': 'application/json'})
      res.write('{"result": [')
      setTimeout(() => res.destroy(), 20)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  })
  afterAll(() => new Promise((resolve) => server.close(resolve)))
  afterEach(() => jest.restoreAllMocks())

  it.each([
    ['sanityClient', 'made-up-read-token'],
    ['sanityClient', undefined],
    ['liveSanityClient', 'made-up-read-token'],
    ['liveSanityClient', undefined],
  ])('%s gives up after 5 seconds (token: %s)', async (name, token) => {
    delete process.env.SANITY_API_READ_TOKEN
    if (token) process.env.SANITY_API_READ_TOKEN = token
    const start = AbortSignal.timeout.bind(AbortSignal)
    const timeout = jest
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => start(200))
    const client = loadClient(name)
    const {port} = server.address() as AddressInfo
    client.config({
      apiHost: `http://127.0.0.1:${port}`,
      useProjectHostname: false,
    })
    await expect(client.fetch('*')).rejects.toThrow(/timeout|aborted/)
    expect(timeout).toHaveBeenCalledWith(5_000)
  })
})
