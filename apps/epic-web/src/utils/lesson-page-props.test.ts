/** @jest-environment node */
import {getExercise} from 'lib/exercises'
import * as tutorialLesson from 'pages/tutorials/[module]/[section]/[lesson]'
import * as tutorialExercise from 'pages/tutorials/[module]/[section]/[lesson]/exercise'
import * as tutorialEmbed from 'pages/tutorials/[module]/[section]/[lesson]/embed'
import * as solutionEmbed from 'pages/tutorials/[module]/[section]/[lesson]/solution/embed'

jest.mock('lib/exercises', () => ({getExercise: jest.fn()}))
jest.mock('lib/tutorials', () => ({
  getTutorial: async () => ({slug: {current: 'module'}, sections: []}),
}))
jest.mock('lib/sections', () => ({getSection: async () => ({slug: 'section'})}))
jest.mock('lib/workshops', () => ({}))
jest.mock('lib/bonuses', () => ({}))
jest.mock('lib/talks', () => ({}))
jest.mock('lib/tips.server', () => ({}))
jest.mock('lib/products', () => ({}))
jest.mock('@sentry/nextjs', () => ({captureMessage: jest.fn()}))
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () => ({
  __esModule: true,
  default: async (text: string) => ({compiledSource: text}),
}))
jest.mock('templates/exercise-template', () => () => null)
jest.mock('templates/embed-template', () => () => null)
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({}))
jest.mock('@skillrecordings/skill-lesson/lib/products', () => ({}))
jest.mock('@skillrecordings/skill-lesson/lib/video-access', () => ({
  getVideoForViewer: async () => null,
}))
jest.mock('next-auth/jwt', () => ({getToken: async () => null}))
jest.mock('next-auth/react', () => ({
  getProviders: async () => ({}),
  getCsrfToken: async () => '',
}))

const start = 'The lesson starts here. '.padEnd(300, '.')
const exercise = {
  _id: 'exercise',
  _type: 'exercise',
  _updatedAt: '2024-01-01T00:00:00Z',
  title: 'Exercise',
  description: 'About it',
  slug: 'exercise',
  body: `${start}rest of the exercise`,
  transcript: 'exercise transcript',
  legacyTranscript: null,
  videoResourceId: 'exercise-video',
  solution: {
    _key: 'key',
    _type: 'solution',
    title: 'Solution',
    slug: 'solution',
    body: `rest of the solution`,
    transcript: 'solution transcript',
    videoResourceId: 'solution-video',
  },
}
const pageLesson = {
  _id: 'exercise',
  _type: 'exercise',
  _updatedAt: '2024-01-01T00:00:00Z',
  title: 'Exercise',
  description: 'About it',
  slug: 'exercise',
}
const params = {module: 'module', section: 'section', lesson: 'exercise'}
const sent = (props: any) => {
  // what Next would refuse to send
  expect(JSON.parse(JSON.stringify(props))).toEqual(props)
  return props
}

test.each([
  ['tutorial', tutorialLesson],
  ['tutorial exercise', tutorialExercise],
])('a %s page gets the preview of its lesson', async (_name, page) => {
  jest.mocked(getExercise).mockResolvedValue(exercise as any)
  const props = sent(((await page.getStaticProps({params})) as any).props)

  expect(props.lessonBodyPreviewSerialized).toEqual({compiledSource: start})
  expect(props.lesson).toEqual(pageLesson)
  expect(props.transcript).toBe('exercise transcript')
  expect(props.videoResourceId).toBe('exercise-video')
  expect(JSON.stringify(props)).not.toMatch(/rest of|solution/)
})

test('a lesson with no text has no preview', async () => {
  jest.mocked(getExercise).mockResolvedValue({...exercise, body: null} as any)
  const {props} = (await tutorialLesson.getStaticProps({params})) as any
  expect(sent(props).lessonBodyPreviewSerialized).toBeNull()
})

test('an embed has no text, since it shows none', async () => {
  jest.mocked(getExercise).mockResolvedValue(exercise as any)
  const context: any = {params, query: {}, req: {headers: {}, cookies: {}}}

  const lesson: any = await tutorialEmbed.getServerSideProps(context)
  expect(lesson.props.lesson).toEqual(pageLesson)
  expect(lesson.props.videoResourceId).toBe('exercise-video')
  expect(JSON.stringify(lesson.props)).not.toMatch(/rest of|transcript/)

  const solution: any = await solutionEmbed.getServerSideProps(context)
  expect(solution.props.solution).toEqual({
    _key: 'key',
    _type: 'solution',
    title: 'Solution',
    slug: 'solution',
  })
  expect(solution.props.videoResourceId).toBe('solution-video')
  expect(JSON.stringify(solution.props)).not.toMatch(/rest of|transcript/)
})
