/** @jest-environment node */
const previousEnv = {...process.env}

const loadClients = () => {
  jest.resetModules()
  return Object.values(require('./sanity-client'))
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SANITY_PROJECT_ID = 'testproject'
  process.env.NEXT_PUBLIC_SANITY_DATASET_ID = 'production'
  process.env.NEXT_PUBLIC_SANITY_API_VERSION = '2021-10-19'
})

afterEach(() => {
  process.env = {...previousEnv}
})

test('reads without a token when none is set', () => {
  delete process.env.SANITY_API_READ_TOKEN
  const clients = loadClients()
  expect(clients).toHaveLength(2)
  for (const client of clients) {
    const {token, perspective} = client.config()
    expect(token).toBeUndefined()
    expect(perspective).toBeUndefined()
  }
})

test('reads published documents with the token when one is set', () => {
  process.env.SANITY_API_READ_TOKEN = 'made-up-read-token'
  for (const client of loadClients()) {
    expect(client.config()).toMatchObject({
      token: 'made-up-read-token',
      perspective: 'published',
    })
  }
})
