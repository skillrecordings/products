/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import handler from 'pages/api/progress'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('lib/users', () => ({loadUserForToken: async () => ({id: 'user'})}))
jest.mock('inngest/inngest.server', () => ({inngest: {send: jest.fn()}}), {
  virtual: true,
})
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@skillrecordings/skill-lesson/lib/lesson-resource', () => ({
  getLesson: async (_slug: string, id = 'a-outro') => ({_id: id}),
}))

// What this person has ticked, newest first.
let mockTicks: string[] = []
jest.mock('@skillrecordings/database', () => ({
  getSdk: () => ({
    getLessonProgressForUser: async () =>
      mockTicks.map((lessonId) => ({lessonId, completedAt: new Date()})),
    completeLessonProgressForUser: async ({lessonId}: {lessonId: string}) => {
      mockTicks = [lessonId, ...mockTicks.filter((id) => id !== lessonId)]
      return {lessonId}
    },
  }),
  prisma: {
    lessonProgress: {
      findFirst: async ({where}: {where: {lessonId: string}}) =>
        mockTicks.includes(where.lessonId) ? {id: where.lessonId} : null,
      delete: async ({where}: {where: {id: string}}) => {
        mockTicks = mockTicks.filter((id) => id !== where.id)
      },
    },
  },
}))

/** Two workshops that both have a lesson with the slug `outro`. */
const workshops = ['a', 'b'].map((name) => ({
  _id: `${name}-outro`,
  modules: [
    {
      lessonIds: ['section'],
      sectionLessonIds: [`${name}-1`, `${name}-outro`],
    },
  ],
}))
beforeEach(() => {
  ;(sanityClient.fetch as jest.Mock).mockResolvedValue(workshops)
})

const post = async (body: object = {}) => {
  const res: any = {json: () => {}, end: () => {}}
  res.status = jest.fn(() => res)
  const req = {
    method: 'POST',
    headers: {},
    body: {lessonSlug: 'outro', ...body},
  }
  await handler(req as any, res)
  return res.status.mock.calls[0][0]
}

test('a tick and its removal are about the same workshop', async () => {
  mockTicks = ['b-1', 'a-outro', 'a-1']
  expect(await post()).toBe(200)
  expect(mockTicks).toEqual(['b-outro', 'b-1', 'a-outro', 'a-1'])
  expect(await post({remove: true})).toBe(200)
  expect(mockTicks).toEqual(['b-1', 'a-outro', 'a-1'])
})

test('removing it again leaves the other workshop alone', async () => {
  mockTicks = ['b-1', 'b-outro', 'a-outro', 'a-1']
  expect(await post({remove: true})).toBe(200)
  expect(await post({remove: true})).toBe(404)
  expect(mockTicks).toEqual(['b-1', 'a-outro', 'a-1'])
})
