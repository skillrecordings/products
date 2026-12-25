/** @jest-environment node */
import {prisma} from '@skillrecordings/database'
import {getModuleProgress} from './module-progress'
import {getModuleStructure} from './modules'

jest.mock('@skillrecordings/database', () => ({
  prisma: {lessonProgress: {findMany: jest.fn()}},
}))
jest.mock('./modules', () => ({getModuleStructure: jest.fn()}))
jest.mock('../utils/trpc-skill-lessons', () => ({}))

beforeEach(() => {
  jest.clearAllMocks()
})

const lesson = (_id: string) => ({_id, _type: 'lesson', slug: _id, title: _id})
const section = (_id: string, ...ids: string[]) => ({
  _id,
  _type: 'section',
  slug: _id,
  title: _id,
  resources: ids.map(lesson),
})
const setProgress = (resources: unknown[], done: string[]) => {
  jest.mocked(getModuleStructure).mockResolvedValue({
    _id: 'module',
    moduleType: 'tutorial',
    resources,
  } as any)
  jest.mocked(prisma.lessonProgress.findMany).mockResolvedValue(
    done.map((lessonId) => ({
      lessonId,
      completedAt: new Date(),
      updatedAt: new Date(),
    })) as any,
  )
}
const progressIn = async (resources: unknown[], ...done: string[]) => {
  setProgress(resources, done)
  return await getModuleProgress({moduleSlug: 'module', userId: 'user'})
}

test.each([undefined, ''])(
  'someone with the id %p has completed nothing',
  async (userId) => {
    setProgress([section('section', 'a')], ['a'])
    expect(
      await getModuleProgress({moduleSlug: 'module', userId: userId as string}),
    ).toMatchObject({percentComplete: 0, moduleCompleted: false})
    expect(prisma.lessonProgress.findMany).not.toHaveBeenCalled()
  },
)

test.each([
  ['nothing at all', []],
  ['only empty sections', [section('empty')]],
])('a module with %s is at 0% and not completed', async (_name, resources) => {
  expect(await progressIn(resources)).toMatchObject({
    percentComplete: 0,
    lessonCount: 0,
    moduleCompleted: false,
    moduleCompletedAt: null,
  })
})

test('a module with lessons counts them', async () => {
  const resources = [section('section', 'a', 'b')]
  expect(await progressIn(resources, 'a')).toMatchObject({
    percentComplete: 50,
    moduleCompleted: false,
  })
  expect(await progressIn(resources, 'a', 'b')).toMatchObject({
    percentComplete: 100,
    moduleCompleted: true,
  })
})
