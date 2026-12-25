import {getLesson} from '../../lib/lesson-resource'
import {getModule, getModuleWithResources} from '../../lib/modules'
import {lessonsRouter} from './lessons'

jest.mock('../../lib/lesson-resource', () => ({getLesson: jest.fn()}))
jest.mock('../../lib/sections', () => ({getSection: jest.fn()}))
jest.mock('../../lib/modules', () => ({
  getModule: jest.fn(),
  getModuleWithResources: jest.fn(),
}))
jest.mock('../../lib/overlay-cta', () => ({
  getOverlayCtaBody: jest.fn(),
  OverlayCtaSlugSchema: jest.requireActual('zod').z.string(),
}))
jest.mock('../trpc.server', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})

const solution = {
  _key: 'solution-key',
  _type: 'solution',
  _updatedAt: '2024-01-01',
  title: 'Solution',
  slug: 'solution',
  description: 'what it teaches',
  body: 'the whole answer',
  videoResourceId: 'v-solution',
  transcript: 'every word',
  visibility: null,
}
const exercise = {
  _id: 'exercise',
  _type: 'exercise',
  title: 'Exercise',
  slug: 'exercise',
  body: 'the whole question',
  solution,
}
const next = {...exercise, _id: 'next', title: 'Next', slug: 'next'}

beforeEach(() => {
  jest.mocked(getLesson).mockResolvedValue(exercise as any)
  jest.mocked(getModule).mockResolvedValue({lessons: [exercise, next]} as any)
  jest.mocked(getModuleWithResources).mockResolvedValue({resources: []} as any)
})

const {getNextLesson} = lessonsRouter.createCaller({} as any)

test('after an exercise, gives only what a link to its solution needs', async () => {
  await expect(
    getNextLesson({type: 'exercise', slug: 'exercise', module: 'module'}),
  ).resolves.toEqual({
    _key: 'solution-key',
    _type: 'solution',
    title: 'Solution',
    slug: 'solution',
  })
})

test('after a solution, gives only what a link to the next lesson needs', async () => {
  await expect(
    getNextLesson({type: 'solution', slug: 'exercise', module: 'module'}),
  ).resolves.toEqual({
    _id: 'next',
    _type: 'exercise',
    title: 'Next',
    slug: 'next',
  })
})
