/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {exercisesRouter} from './exercises'
import {searchRouter} from './search'

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@skillrecordings/skill-lesson', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})

jest.mock('@skillrecordings/skill-lesson/lib/video-access', () => ({}))
jest.mock('@skillrecordings/skill-lesson/lib/video-resources', () => ({}))
jest.mock('@skillrecordings/skill-lesson/lib/viewer', () => ({}))
jest.mock('../../lib/lesson-body', () => ({}))

const fetchContent = jest.mocked(sanityClient.fetch as jest.Mock)

test('the book asks only for what its exercise card shows', async () => {
  await exercisesRouter
    .createCaller({} as any)
    .getExerciseForBook({resourceId: 'exercise'})
  const [query, params] = fetchContent.mock.calls[0]
  expect(params).toEqual({slugOrId: 'exercise'})
  for (const field of ['title', '"slug"', '"videoResourceId"', '"workshop"']) {
    expect(query).toContain(field)
  }
  for (const field of ['body', 'ranscript', 'solution', 'stackblitz']) {
    expect(query).not.toContain(field)
  }
})

test('search text never becomes part of the query', async () => {
  fetchContent.mockResolvedValue([])
  const resourceType = 'x"]]{"title": transcript.text}//'
  await searchRouter
    .createCaller({} as any)
    .resultsForQuery({query: 'generics', resourceType})
  const [query, params] = fetchContent.mock.calls[0]
  expect(query).not.toContain('transcript.text')
  expect(params).toEqual({searchQuery: 'generics', types: [resourceType]})
})
