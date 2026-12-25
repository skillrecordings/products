import {createServer} from 'http'

const previousEnv = {...process.env}

let server, asked, prices, checkStatus
/** What Sanity's CDN still holds, when that is older than `prices`. */
let cached

beforeAll(async () => {
  server = createServer((req, res) => {
    const {pathname, searchParams} = new URL(req.url, 'http://sanity.test')
    const query = searchParams.get('query')
    const isCheck = query.startsWith('{"hasContent"')
    const isCdn = pathname.startsWith('/cdn/')
    asked.push(`${isCdn ? 'cdn' : 'api'} ${isCheck ? 'check' : 'read'}`)
    const found = ((isCdn && cached) || prices).filter(
      ({active}) => active || !query.includes('active == true'),
    )
    res.writeHead(isCheck ? checkStatus : 200, {
      'content-type': 'application/json',
    })
    res.end(
      JSON.stringify({
        result: isCheck ? {hasContent: true, result: found} : found,
      }),
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
})
afterAll(() => new Promise((resolve) => server.close(resolve)))

beforeEach(() => {
  asked = []
  cached = null
  checkStatus = 200
  jest.resetModules()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  Object.assign(process.env, {
    NEXT_PUBLIC_SANITY_PROJECT_ID: 'testproject',
    NEXT_PUBLIC_SANITY_DATASET_ID: 'production',
    NEXT_PUBLIC_SANITY_API_VERSION: '2021-10-19',
    SANITY_API_READ_TOKEN: 'made-up-read-token',
  })
  const sanity = jest.requireActual('@sanity/client')
  jest.doMock('@sanity/client', () => ({
    ...sanity,
    createClient: (config) =>
      sanity.createClient({
        ...config,
        maxRetries: 0,
        apiHost: `http://127.0.0.1:${server.address().port}/${
          config.useCdn ? 'cdn' : 'api'
        }`,
        useProjectHostname: false,
      }),
  }))
})
afterEach(() => {
  process.env = {...previousEnv}
  jest.restoreAllMocks()
})

const isPricingActive = () => require('./pricing').isPricingActive()

test('active prices are on sale, straight from the CDN', async () => {
  prices = [{_id: 'pricing', active: true}]
  await expect(isPricingActive()).resolves.toBe(true)
  expect(asked).toEqual(['cdn read'])
})

test('without a token too, active prices come from the CDN', async () => {
  delete process.env.SANITY_API_READ_TOKEN
  prices = [{_id: 'pricing', active: true}]
  await expect(isPricingActive()).resolves.toBe(true)
  expect(asked).toEqual(['cdn read'])
})

test.each([
  ['without prices', []],
  ['with prices that are not active', [{_id: 'pricing', active: false}]],
])('%s nothing is on sale', async (_name, found) => {
  prices = found
  await expect(isPricingActive()).resolves.toBe(false)
  expect(asked).toEqual(['cdn read', 'api check'])
})

test('a sale shows at once, even while the CDN is behind', async () => {
  prices = cached = []
  await expect(isPricingActive()).resolves.toBe(false)
  prices = [{_id: 'pricing', active: true}]
  await expect(isPricingActive()).resolves.toBe(true)
  await expect(isPricingActive()).resolves.toBe(true)
})

test('nothing is on sale, and nothing fails, while the API is down', async () => {
  prices = []
  checkStatus = 503
  await expect(isPricingActive()).resolves.toBe(false)
})
