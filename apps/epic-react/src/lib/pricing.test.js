import {createServer} from 'http'

const previousEnv = {...process.env}

let server, asked, prices, checkStatus

beforeAll(async () => {
  server = createServer((req, res) => {
    const query = new URL(req.url, 'http://sanity.test').searchParams.get(
      'query',
    )
    const isCheck = query.startsWith('{"hasContent"')
    asked.push(isCheck ? 'check' : 'read')
    res.writeHead(isCheck ? checkStatus : 200, {
      'content-type': 'application/json',
    })
    res.end(
      JSON.stringify({
        result: isCheck ? {hasContent: true, result: prices} : prices,
      }),
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
})
afterAll(() => new Promise((resolve) => server.close(resolve)))

beforeEach(() => {
  asked = []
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
        apiHost: `http://127.0.0.1:${server.address().port}`,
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
  prices = [{_id: 'pricing'}]
  await expect(isPricingActive()).resolves.toBe(true)
  expect(asked).toEqual(['read'])
})

test('without active prices nothing is on sale', async () => {
  prices = []
  await expect(isPricingActive()).resolves.toBe(false)
  expect(asked).toEqual(['read', 'check'])
})

test('nothing is on sale, and nothing fails, while the API is down', async () => {
  prices = []
  checkStatus = 503
  await expect(isPricingActive()).resolves.toBe(false)
})
