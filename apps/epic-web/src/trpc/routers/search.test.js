/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {searchRouter} from './search'

jest.mock('@skillrecordings/skill-lesson', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('lib/tutorials', () => ({getAllTutorials: jest.fn()}))

const outside = 'the "satisfies" operator'

beforeEach(() => {
  sanityClient.fetch.mockResolvedValue([])
})

test('search text from the request never becomes part of the query', async () => {
  await searchRouter.createCaller({}).resultsForQuery({
    query: outside,
    resourceType: 'module',
    moduleTypes: [outside],
    contributor: outside,
  })
  const [query, params] = sanityClient.fetch.mock.calls[0]
  expect(query).not.toContain(outside)
  expect(params).toEqual({
    searchQuery: outside,
    types: ['module'],
    moduleTypes: [outside],
    contributor: outside,
  })
})

test('searches the usual types by default', async () => {
  await searchRouter.createCaller({}).resultsForQuery({query: 'hooks'})
  const [query, params] = sanityClient.fetch.mock.calls[0]
  expect(query).toContain('_type in $types')
  expect(params).toEqual({
    searchQuery: 'hooks',
    types: ['article', 'tip', 'module', 'talk'],
  })
  expect(query).not.toContain('transcript')
})

test.each(['lesson', 'exercise', 'explainer', 'videoResource', outside])(
  'does not search %s',
  async (resourceType) => {
    sanityClient.fetch.mockClear()
    await expect(
      searchRouter.createCaller({}).resultsForQuery({query: 'a', resourceType}),
    ).rejects.toMatchObject({code: 'BAD_REQUEST'})
    expect(sanityClient.fetch).not.toHaveBeenCalled()
  },
)
