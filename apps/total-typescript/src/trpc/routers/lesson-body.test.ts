/** @jest-environment node */
import {canViewVideo} from '@skillrecordings/skill-lesson/lib/video-access'
import {getVideoResource} from '@skillrecordings/skill-lesson/lib/video-resources'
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
  canViewVideo: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/lib/video-resources', () => ({
  getVideoResource: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/lib/viewer', () => ({
  getViewer: async () => 'the viewer',
}))
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () => ({
  __esModule: true,
  default: async (text: string) => ({compiledSource: text}),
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
    .mocked(getVideoResource)
    .mockImplementation(async (_id) => ({_id} as any))
  jest.mocked(canViewVideo).mockResolvedValue(true)
})

test.each([
  [false, 'the exercise', 'exercise-video'],
  [true, 'the solution', 'solution-video'],
])('checks the video next to the text, solution %s', async (...row) => {
  const [isSolution, text, videoId] = row
  expect(await ask(isSolution)).toEqual({compiledSource: text})
  expect(canViewVideo).toHaveBeenCalledTimes(1)
  expect(canViewVideo).toHaveBeenCalledWith('the viewer', {_id: videoId})
  expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store')
})

test('answers null for someone who may not watch', async () => {
  jest.mocked(canViewVideo).mockResolvedValue(false)
  expect(await ask()).toBeNull()
  expect(await ask(true)).toBeNull()
})

test('a lookup that fails is an error, not a no', async () => {
  jest.mocked(canViewVideo).mockRejectedValue(new Error('down'))
  await expect(ask()).rejects.toThrow('down')
  jest.mocked(getVideoResource).mockRejectedValueOnce(new Error('missing'))
  await expect(ask()).rejects.toThrow('missing')
})

test.each([
  ['no lesson', null],
  ['no text', {...exercise, body: null}],
  ['no video to go by', {...exercise, videoResourceId: null}],
])('answers null with %s', async (_name, found) => {
  jest.mocked(sanityClient.fetch as jest.Mock).mockResolvedValue(found)
  expect(await ask()).toBeNull()
  expect(canViewVideo).not.toHaveBeenCalled()
})
