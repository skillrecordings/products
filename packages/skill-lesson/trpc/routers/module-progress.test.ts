import {getToken} from 'next-auth/jwt'
import {prisma} from '@skillrecordings/database'
import {sanityClient} from '../../utils/sanity-client'
import {moduleProgressRouter} from './module-progress'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {lessonProgress: {findMany: jest.fn()}},
}))
jest.mock('../../utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('../../lib/course-database', () => ({}))
jest.mock('../trpc.server', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})

const lesson = {_id: 'l', _type: 'lesson', slug: 'lesson', title: 'Lesson'}
const workshop = {
  _id: 'm',
  slug: 'module',
  title: 'Module',
  moduleType: 'workshop',
  sections: [],
  lessons: [lesson],
  resources: [lesson],
}
const fetch = sanityClient.fetch as jest.Mock
const bySlug = () =>
  moduleProgressRouter.createCaller({req: {}} as any).bySlug({slug: 'module'})

beforeEach(() => {
  jest.mocked(getToken).mockResolvedValue({sub: 'user'} as any)
  jest.mocked(prisma.lessonProgress.findMany).mockResolvedValue([])
})

it('gives the progress in a module', async () => {
  fetch.mockResolvedValue(workshop)
  expect(await bySlug()).toMatchObject({moduleId: 'm', lessonCount: 1})
})

it('has no progress to give when the module does not exist', async () => {
  fetch.mockResolvedValue(null)
  expect(await bySlug()).toBeNull()
})

it('still fails when the module could not be read', async () => {
  fetch.mockRejectedValue(new Error('content is down'))
  await expect(bySlug()).rejects.toThrow('content is down')
  fetch.mockResolvedValue({_id: 'm'})
  await expect(bySlug()).rejects.toThrow()
})
