/** @jest-environment node */
import {getExercise, getListedExercise} from 'lib/exercises'
import * as tutorialLesson from 'pages/tutorials/[module]/[section]/[lesson]'
import * as tutorialExercise from 'pages/tutorials/[module]/[section]/[lesson]/exercise'
import * as tutorialEmbed from 'pages/tutorials/[module]/[section]/[lesson]/embed'
import * as tutorialSolution from 'pages/tutorials/[module]/[section]/[lesson]/solution'
import * as solutionEmbed from 'pages/tutorials/[module]/[section]/[lesson]/solution/embed'
import * as bonusLesson from 'pages/bonuses/[module]/[lesson]'
import * as workshopLesson from 'pages/workshops/[module]/[section]/[lesson]'
import * as workshopSolution from 'pages/workshops/[module]/[section]/[lesson]/solution'

jest.mock('lib/exercises', () => ({
  getExercise: jest.fn(),
  getListedExercise: jest.fn(),
}))
jest.mock('lib/tutorials', () => ({
  getTutorial: async () => ({slug: {current: 'module'}, sections: []}),
}))
jest.mock('lib/sections', () => ({getSection: async () => ({slug: 'section'})}))
jest.mock('lib/workshops', () => ({
  getWorkshop: async () => ({slug: {current: 'module'}, sections: []}),
}))
jest.mock('lib/bonuses', () => ({
  getBonus: async () => ({slug: {current: 'module'}, lessons: []}),
}))
jest.mock('next-mdx-remote/serialize', () => ({
  serialize: async (text: string) => ({compiledSource: text}),
}))
jest.mock('@kentcdodds/md-temp', () => ({}))
jest.mock('utils/mdx', () => ({}))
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
const solutionStart = 'The solution starts here. '.padEnd(300, '.')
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
    body: `${solutionStart}rest of the solution`,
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
const pageSolution = {
  _key: 'key',
  _type: 'solution',
  title: 'Solution',
  slug: 'solution',
}
const params = {module: 'module', section: 'section', lesson: 'exercise'}
const sent = (props: any) => {
  // what Next would refuse to send
  expect(JSON.parse(JSON.stringify(props))).toEqual(props)
  return props
}

beforeEach(() => {
  jest.mocked(getExercise).mockResolvedValue(exercise as any)
  jest.mocked(getListedExercise).mockResolvedValue(exercise as any)
})

test.each([
  ['tutorial', tutorialLesson],
  ['tutorial exercise', tutorialExercise],
])('a %s page gets the preview of its lesson', async (_name, page) => {
  const props = sent(((await page.getStaticProps({params})) as any).props)

  expect(props.lessonBodyPreviewSerialized).toEqual({compiledSource: start})
  expect(props.lesson).toEqual(pageLesson)
  expect(props.transcript).toBe('exercise transcript')
  expect(props.videoResourceId).toBe('exercise-video')
  expect(JSON.stringify(props)).not.toMatch(/rest of|solution/)
})

test('a tutorial solution page gets the preview of its solution', async () => {
  const props = sent(
    ((await tutorialSolution.getStaticProps({params})) as any).props,
  )
  expect(props.solutionBodyPreviewSerialized).toEqual({
    compiledSource: solutionStart,
  })
  expect(props.lesson).toEqual(pageLesson)
  expect(props.solution).toEqual(pageSolution)
  expect(props.transcript).toBe('solution transcript')
  expect(props.videoResourceId).toBe('solution-video')
  expect(JSON.stringify(props)).not.toMatch(/rest of|exercise transcript/)
})

test.each([
  ['workshop', workshopLesson],
  ['bonus', bonusLesson],
])('a %s page gets all of its text', async (_name, page) => {
  const {props} = (await page.getStaticProps({params})) as any
  const whole = {compiledSource: exercise.body}
  expect(props.lessonBodySerialized).toEqual(whole)
  expect(props.lessonBodyPreviewSerialized).toEqual(whole)
})

test('a workshop solution page gets all of its text', async () => {
  const {props} = (await workshopSolution.getStaticProps({params})) as any
  const whole = {compiledSource: exercise.solution.body}
  expect(props.solutionBodySerialized).toEqual(whole)
  expect(props.solutionBodyPreviewSerialized).toEqual(whole)
})

test('a lesson with no text or video still has its pages', async () => {
  const solution = {...exercise.solution, body: null, videoResourceId: null}
  jest
    .mocked(getListedExercise)
    .mockResolvedValue({...exercise, body: null, solution} as any)
  const lessonPage = (await tutorialLesson.getStaticProps({params})) as any
  expect(sent(lessonPage.props).lessonBodyPreviewSerialized).toBeNull()

  const solutionPage = (await tutorialSolution.getStaticProps({params})) as any
  expect(sent(solutionPage.props).solutionBodyPreviewSerialized).toBeNull()
})

test.each([
  ['tutorial', tutorialSolution],
  ['workshop', workshopSolution],
])('a %s exercise with no solution has no such page', async (_name, page) => {
  jest
    .mocked(getListedExercise)
    .mockResolvedValue({...exercise, solution: null} as any)
  expect(await page.getStaticProps({params})).toEqual({
    notFound: true,
    revalidate: 60,
  })
})

test('an embed has no text, since it shows none', async () => {
  const context: any = {params, query: {}, req: {headers: {}, cookies: {}}}

  const lesson: any = await tutorialEmbed.getServerSideProps(context)
  expect(lesson.props.lesson).toEqual(pageLesson)
  expect(lesson.props.videoResourceId).toBe('exercise-video')
  expect(JSON.stringify(lesson.props)).not.toMatch(/rest of|transcript/)

  const solution: any = await solutionEmbed.getServerSideProps(context)
  expect(solution.props.solution).toEqual(pageSolution)
  expect(solution.props.videoResourceId).toBe('solution-video')
  expect(JSON.stringify(solution.props)).not.toMatch(/rest of|transcript/)
})
