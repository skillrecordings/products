/** @jest-environment node */
import serializeMDX from '@skillrecordings/skill-lesson/markdown/serialize-mdx'
import {canViewLesson} from '@skillrecordings/skill-lesson/lib/video-access'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {exercisesRouter} from './exercises'

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@skillrecordings/skill-lesson', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})
jest.mock('@skillrecordings/skill-lesson/lib/video-access', () => ({
  canViewLesson: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/lib/viewer', () => ({
  getViewer: async () => 'the viewer',
}))
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () => ({
  __esModule: true,
  default: jest.fn(),
}))
jest.mock('markdown-truncate', () => jest.fn())

const exercise = {
  _id: 'exercise',
  _type: 'exercise',
  title: 'Exercise',
  slug: 'exercise',
  body: 'the exercise',
  videoResourceId: 'exercise-video',
  solution: {
    _key: 'key',
    _type: 'solution',
    title: 'Solution',
    slug: 'solution',
    body: 'the solution',
    videoResourceId: 'solution-video',
  },
}
const setHeader = jest.fn()
const ask = (isSolution = false) =>
  exercisesRouter
    .createCaller({req: {}, res: {setHeader}} as any)
    .body({id: 'exercise', isSolution})

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(sanityClient.fetch as jest.Mock).mockResolvedValue(exercise)
  jest
    .mocked(serializeMDX)
    .mockImplementation(async (text) => ({compiledSource: text} as any))
  jest.mocked(canViewLesson).mockResolvedValue(true)
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})

test.each([
  [false, 'the exercise'],
  [true, 'the solution'],
])('checks the lesson the text belongs to, solution %s', async (...row) => {
  const [isSolution, text] = row
  expect(await ask(isSolution)).toEqual({compiledSource: text})
  expect(canViewLesson).toHaveBeenCalledTimes(1)
  expect(canViewLesson).toHaveBeenCalledWith('the viewer', {
    id: 'exercise',
    isSolution,
  })
  expect(serializeMDX).toHaveBeenCalledWith(text, {
    syntaxHighlighterOptions: {theme: 'dark-plus', showCopyButton: true},
  })
  expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store')
})

test('answers null for someone who may not watch', async () => {
  jest.mocked(canViewLesson).mockResolvedValue(false)
  expect(await ask()).toBeNull()
  expect(await ask(true)).toBeNull()
})

test('a lookup that fails is an error, not a no', async () => {
  jest.mocked(canViewLesson).mockRejectedValue(new Error('down'))
  await expect(ask()).rejects.toThrow('down')
})

test.each([
  [false, '[exercises.body] no video: exercise'],
  [true, '[exercises.body] no video: exercise solution'],
])('answers without a video too, solution %s', async (isSolution, line) => {
  await ask(isSolution)
  expect(console.warn).not.toHaveBeenCalled()

  jest.mocked(sanityClient.fetch as jest.Mock).mockResolvedValue({
    ...exercise,
    videoResourceId: null,
    solution: {...exercise.solution, videoResourceId: null},
  })
  expect(await ask(isSolution)).toBeTruthy()
  expect(console.warn).toHaveBeenCalledWith(line)

  // and only for someone who may read it
  jest.mocked(canViewLesson).mockResolvedValue(false)
  expect(await ask(isSolution)).toBeNull()
})

test.each([
  ['no lesson', null],
  ['no text', {...exercise, body: null}],
])('answers null with %s', async (_name, found) => {
  jest.mocked(sanityClient.fetch as jest.Mock).mockResolvedValue(found)
  expect(await ask()).toBeNull()
  expect(canViewLesson).not.toHaveBeenCalled()
})
