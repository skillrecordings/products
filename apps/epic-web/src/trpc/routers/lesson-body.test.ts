/** @jest-environment node */
import serializeMDX from '@skillrecordings/skill-lesson/markdown/serialize-mdx'
import {canViewLesson} from '@skillrecordings/skill-lesson/lib/video-access'
import {getViewer} from '@skillrecordings/skill-lesson/lib/viewer'
import {getExercise} from 'lib/exercises'
import {appRouter} from './_app'

jest.mock('lib/exercises', () => ({getExercise: jest.fn()}))
jest.mock('@skillrecordings/skill-lesson', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {
    router: t.router,
    publicProcedure: t.procedure,
    mergeRouters: t.mergeRouters,
    skillLessonRouter: t.router({}),
  }
})
// The rest of the API.
jest.mock('./tip-resources', () => ({tipResourcesRouter: {_def: {}}}))
jest.mock('./lesson-resources', () => ({lessonResourcesRouter: {_def: {}}}))
jest.mock('./tips', () => ({tipsRouter: {_def: {}}}))
jest.mock('./contributors', () => ({contributorsRouter: {_def: {}}}))
jest.mock('./abilities', () => ({abilitiesRouter: {_def: {}}}))
jest.mock('./module-resources', () => ({moduleResourcesRouter: {_def: {}}}))
jest.mock('./device-verification', () => ({
  deviceVerificationRouter: {_def: {}},
}))
jest.mock('./search', () => ({searchRouter: {_def: {}}}))
jest.mock('./unsubscribe', () => ({unsubscribeRouter: {_def: {}}}))
jest.mock('./bonuses', () => ({bonusesRouter: {_def: {}}}))
jest.mock('./conf', () => ({confRouter: {_def: {}}}))
jest.mock('./epic-products', () => ({epicProductsRouter: {_def: {}}}))
jest.mock('./cta', () => ({ctaRouter: {_def: {}}}))
jest.mock('@skillrecordings/skill-lesson/lib/video-access', () => ({
  canViewLesson: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/lib/viewer', () => ({
  getViewer: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () => ({
  __esModule: true,
  default: jest.fn(),
}))

const lessonText = 'the lesson '.repeat(100)
const solutionText = 'the solution '.repeat(100)
const lesson: any = {
  _id: 'lesson',
  body: lessonText,
  videoResourceId: 'video',
  solution: {_key: 'key', body: solutionText, videoResourceId: 'other-video'},
}
const setHeader = jest.fn()
const ask = (input: {id?: string; isSolution?: boolean} = {}) =>
  appRouter
    .createCaller({req: {}, res: {setHeader}} as any)
    .exercises.body({slug: 'lesson-slug', id: 'lesson', ...input})

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getExercise).mockResolvedValue(lesson)
  jest
    .mocked(serializeMDX)
    .mockImplementation(async (text) => ({compiledSource: text} as any))
  jest.mocked(canViewLesson).mockResolvedValue(true)
  jest.mocked(getViewer).mockResolvedValue('the viewer' as any)
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})

test('answers someone who may read it with all of it', async () => {
  expect(await ask()).toEqual({compiledSource: lessonText})
  expect(getExercise).toHaveBeenCalledWith('lesson-slug', false, 'lesson')
  expect(canViewLesson).toHaveBeenCalledWith('the viewer', {
    id: 'lesson',
    isSolution: false,
  })
  expect(serializeMDX).toHaveBeenCalledWith(lessonText, {
    syntaxHighlighterOptions: {
      theme: 'material-palenight',
      showCopyButton: true,
    },
  })
  expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store')
})

test("answers with the solution's text, by the rule for the solution", async () => {
  expect(await ask({isSolution: true})).toEqual({compiledSource: solutionText})
  expect(canViewLesson).toHaveBeenCalledWith('the viewer', {
    id: 'lesson',
    isSolution: true,
  })

  jest.mocked(canViewLesson).mockResolvedValue(false)
  expect(await ask({isSolution: true})).toBeNull()
})

test('asks about the lesson it found, not the one it was asked for', async () => {
  await ask({id: 'another'})
  expect(canViewLesson).toHaveBeenCalledWith('the viewer', {
    id: 'lesson',
    isSolution: false,
  })
})

test('answers without a video too, and logs it', async () => {
  await ask()
  expect(console.warn).not.toHaveBeenCalled()

  jest.mocked(getExercise).mockResolvedValue({...lesson, videoResourceId: null})
  expect(await ask()).toEqual({compiledSource: lessonText})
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
  jest.mocked(canViewLesson).mockResolvedValue(false)
  jest.mocked(getViewer).mockRejectedValueOnce(new Error('no viewer'))
  await expect(ask()).rejects.toThrow('no viewer')
})

test.each([
  ['no lesson', null],
  ['no text', {...lesson, body: null}],
])('answers null with %s', async (_name, found) => {
  jest.mocked(getExercise).mockResolvedValue(found)
  expect(await ask()).toBeNull()
  jest
    .mocked(getExercise)
    .mockResolvedValue(found && {...found, solution: {body: null}})
  expect(await ask({isSolution: true})).toBeNull()
  expect(canViewLesson).not.toHaveBeenCalled()
})
