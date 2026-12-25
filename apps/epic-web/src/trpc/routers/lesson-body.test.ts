/** @jest-environment node */
import serializeMDX from '@skillrecordings/skill-lesson/markdown/serialize-mdx'
import {canViewLesson} from '@skillrecordings/skill-lesson/lib/video-access'
import {getExercise} from 'lib/exercises'
import {exercisesRouter} from './exercises'

jest.mock('lib/exercises', () => ({getExercise: jest.fn()}))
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

const lesson: any = {
  _id: 'lesson',
  body: 'the lesson',
  videoResourceId: 'video',
}
const setHeader = jest.fn()
const ask = (id = 'lesson') =>
  exercisesRouter
    .createCaller({req: {}, res: {setHeader}} as any)
    .body({slug: 'lesson-slug', id})

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getExercise).mockResolvedValue(lesson)
  jest
    .mocked(serializeMDX)
    .mockImplementation(async (text) => ({compiledSource: text} as any))
  jest.mocked(canViewLesson).mockResolvedValue(true)
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})

test('answers someone who may read it', async () => {
  expect(await ask()).toEqual({compiledSource: 'the lesson'})
  expect(getExercise).toHaveBeenCalledWith('lesson-slug', false, 'lesson')
  expect(canViewLesson).toHaveBeenCalledWith('the viewer', {id: 'lesson'})
  expect(serializeMDX).toHaveBeenCalledWith('the lesson', {
    syntaxHighlighterOptions: {
      theme: 'material-palenight',
      showCopyButton: true,
    },
  })
  expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store')
})

test('asks about the lesson it found, not the one it was asked for', async () => {
  await ask('another')
  expect(canViewLesson).toHaveBeenCalledWith('the viewer', {id: 'lesson'})
})

test('answers without a video too, and logs it', async () => {
  await ask()
  expect(console.warn).not.toHaveBeenCalled()

  jest.mocked(getExercise).mockResolvedValue({...lesson, videoResourceId: null})
  expect(await ask()).toEqual({compiledSource: 'the lesson'})
  expect(console.warn).toHaveBeenCalledWith('[exercises.body] no video: lesson')

  // and only for someone who may read it
  jest.mocked(canViewLesson).mockResolvedValue(false)
  expect(await ask()).toBeNull()
})

test('answers null for someone who may not', async () => {
  jest.mocked(canViewLesson).mockResolvedValue(false)
  expect(await ask()).toBeNull()
})

test('a lookup that fails is an error, not a no', async () => {
  jest.mocked(canViewLesson).mockRejectedValue(new Error('down'))
  await expect(ask()).rejects.toThrow('down')
  jest.mocked(getExercise).mockRejectedValueOnce(new Error('no database'))
  await expect(ask()).rejects.toThrow('no database')
})

test.each([
  ['no lesson', null],
  ['no text', {...lesson, body: null}],
])('answers null with %s', async (_name, found) => {
  jest.mocked(getExercise).mockResolvedValue(found)
  expect(await ask()).toBeNull()
  expect(canViewLesson).not.toHaveBeenCalled()
})
