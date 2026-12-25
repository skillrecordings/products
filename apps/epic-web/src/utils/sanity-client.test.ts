/** @jest-environment node */
describe('Sanity client routing', () => {
  const originalEnv = {
    NEXT_PUBLIC_SANITY_PROJECT_ID: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID,
    NEXT_PUBLIC_SANITY_DATASET_ID: process.env.NEXT_PUBLIC_SANITY_DATASET_ID,
    NEXT_PUBLIC_SANITY_API_VERSION: process.env.NEXT_PUBLIC_SANITY_API_VERSION,
    SANITY_API_TOKEN: process.env.SANITY_API_TOKEN,
    SANITY_API_READ_TOKEN: process.env.SANITY_API_READ_TOKEN,
  }

  beforeEach(() => {
    jest.resetModules()
    process.env.NEXT_PUBLIC_SANITY_PROJECT_ID = 'testproject'
    process.env.NEXT_PUBLIC_SANITY_DATASET_ID = 'production'
    process.env.NEXT_PUBLIC_SANITY_API_VERSION = '2023-01-01'
    process.env.SANITY_API_TOKEN = 'test-write-token'
    delete process.env.SANITY_API_READ_TOKEN
  })

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = value
      }
    }
  })

  test('public reads use the API CDN without a token', () => {
    const {sanityClient} = require('./sanity-client')

    expect(sanityClient.config()).toMatchObject({
      projectId: 'testproject',
      dataset: 'production',
      useCdn: true,
    })
    expect(sanityClient.config().token).toBeUndefined()
    expect(sanityClient.config().perspective).toBeUndefined()
  })

  test('public reads send the read token, and only for published documents', () => {
    process.env.SANITY_API_READ_TOKEN = 'made-up-read-token'
    const {sanityClient} = require('./sanity-client')

    expect(sanityClient.config()).toMatchObject({
      useCdn: true,
      token: 'made-up-read-token',
      perspective: 'published',
    })
  })

  test('authenticated writes keep the live API and published perspective', () => {
    const {sanityWriteClient} = require('./sanity-server')

    expect(sanityWriteClient.config()).toMatchObject({
      useCdn: false,
      token: 'test-write-token',
      perspective: 'published',
    })
  })
})
