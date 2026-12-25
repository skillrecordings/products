/** @jest-environment node */
import {getVideoResource} from '@/lib/videos'
import {sanityQuery} from './sanity.server'

jest.mock('next-axiom', () => ({
  Logger: class {
    error() {}
    flush() {}
  },
}))

const previousEnv = {...process.env}
const fetchMock = jest.fn()
const previousFetch = global.fetch

const answer = (...results: unknown[]) =>
  results.forEach((result) =>
    fetchMock.mockResolvedValueOnce({
      status: 200,
      json: async () => ({result}),
    }),
  )
const request = (index = 0) => {
  const [url, init] = fetchMock.mock.calls[index]
  return {
    params: new URL(url).searchParams,
    authorization: init.headers.Authorization,
  }
}

beforeEach(() => {
  process.env.SANITY_STUDIO_PROJECT_ID = 'testproject'
  process.env.SANITY_STUDIO_DATASET = 'production'
  process.env.SANITY_STUDIO_API_VERSION = '2021-10-19'
  process.env.SANITY_API_TOKEN = 'existing-token'
  delete process.env.SANITY_API_READ_TOKEN
  global.fetch = fetchMock as unknown as typeof fetch
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  process.env = {...previousEnv}
  global.fetch = previousFetch
})

it('keeps its current token and asks once when no read token is set', async () => {
  answer(null)
  await expect(sanityQuery('*[0]')).resolves.toBeNull()
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(request().authorization).toBe('Bearer existing-token')
})

it('prefers the read token and asks for published documents', async () => {
  process.env.SANITY_API_READ_TOKEN = 'made-up-read-token'
  answer({_id: 'lesson'})
  await expect(sanityQuery('*[0]')).resolves.toEqual({_id: 'lesson'})
  expect(request().authorization).toBe('Bearer made-up-read-token')
  expect(request().params.get('perspective')).toBe('published')
})

it('tells a missing document from a dataset it cannot read', async () => {
  process.env.SANITY_API_READ_TOKEN = 'made-up-read-token'
  answer(null, {hasContent: true, result: null})
  await expect(sanityQuery('*[0]')).resolves.toBeNull()
  answer(null, {hasContent: false, result: null})
  await expect(sanityQuery('*[0]')).rejects.toThrow('no documents at all')
})

it('looks past an empty answer the CDN kept from before', async () => {
  process.env.SANITY_API_READ_TOKEN = 'made-up-read-token'
  answer(null, {hasContent: true, result: {_id: 'lesson'}})
  await expect(sanityQuery('*[0]')).resolves.toEqual({_id: 'lesson'})
  const hosts = fetchMock.mock.calls.map(([url]) => new URL(url).host)
  expect(hosts).toEqual([
    'testproject.apicdn.sanity.io',
    'testproject.api.sanity.io',
  ])
})

it('keeps a video id inside its GROQ string', async () => {
  answer(null)
  const id = 'a "quoted" id'
  await getVideoResource(id)
  expect(request().params.get('query')).toContain(
    `_id == ${JSON.stringify(id)}]`,
  )
})
