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

it('has a client that skips the CDN and gives up quickly', () => {
  process.env.SANITY_API_READ_TOKEN = 'made-up-read-token'
  expect(loadClient('liveSanityClient').config()).toMatchObject({
    token: 'made-up-read-token',
    perspective: 'published',
    useCdn: false,
    timeout: 5_000,
    maxRetries: 0,
  })
})
