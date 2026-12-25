/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import * as bonusLesson from '@/pages/bonuses/[module]/[lesson]'
import * as tutorialLesson from '@/pages/tutorials/[module]/[section]/[lesson]'
import * as tutorialExercise from '@/pages/tutorials/[module]/[section]/[lesson]/exercise'
import * as tutorialSolution from '@/pages/tutorials/[module]/[section]/[lesson]/solution'
import * as workshopLesson from '@/pages/workshops/[module]/[section]/[lesson]'
import * as workshopExercise from '@/pages/workshops/[module]/[section]/[lesson]/exercise'
import * as workshopSolution from '@/pages/workshops/[module]/[section]/[lesson]/solution'

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () => ({
  __esModule: true,
  default: async (text: string) => ({compiledSource: text}),
}))
jest.mock('markdown-truncate', () => ({
  __esModule: true,
  default: (text: string, {limit}: {limit: number}) => text.slice(0, limit),
}))
jest.mock('@/templates/exercise-template', () => () => null)
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({}))

const text = (name: string) => `${name} starts here. `.padEnd(300, '.')
const exercise = {
  _id: 'exercise',
  _type: 'exercise',
  _updatedAt: '2024-01-01T00:00:00Z',
  title: 'Exercise',
  description: 'About it',
  slug: 'exercise',
  body: `${text('exercise')}rest of the exercise`,
  transcript: 'exercise transcript',
  videoResourceId: 'exercise-video',
  solution: {
    _key: 'key',
    _type: 'solution',
    title: 'Solution',
    description: 'About the solution',
    slug: 'solution',
    body: `${text('solution')}rest of the solution`,
    transcript: 'solution transcript',
    videoResourceId: 'solution-video',
  },
}
const propsOf = async (page: any, lesson: unknown = exercise) => {
  jest
    .mocked(sanityClient.fetch as jest.Mock)
    .mockImplementation(async (query: string) =>
      query.includes("'explainer', 'interview'] && slug.current") ? lesson : {},
    )
  const params = {module: 'module', section: 'section', lesson: 'exercise'}
  const {props} = await page.getStaticProps({params})
  // what Next would refuse to send
  expect(JSON.parse(JSON.stringify(props))).toEqual(props)
  return props
}

test.each([
  ['workshop', workshopLesson],
  ['workshop exercise', workshopExercise],
  ['tutorial', tutorialLesson],
  ['tutorial exercise', tutorialExercise],
  ['bonus', bonusLesson],
])('a %s page gets the preview of its lesson', async (_name, page) => {
  const props = await propsOf(page)
  expect(props.lessonBodyPreview).toEqual({compiledSource: text('exercise')})
  expect(props.lesson).toEqual({
    _id: 'exercise',
    _type: 'exercise',
    _updatedAt: '2024-01-01T00:00:00Z',
    title: 'Exercise',
    description: 'About it',
    slug: 'exercise',
  })
  expect(props.transcript).toBe('exercise transcript')
  expect(props.videoResourceId).toBe('exercise-video')
  expect(JSON.stringify(props)).not.toMatch(/rest of|solution/)
})

test.each([
  ['workshop', workshopSolution],
  ['tutorial', tutorialSolution],
])('a %s solution page gets the preview of its solution', async (...row) => {
  const props = await propsOf(row[1])
  expect(props.solutionBodyPreview).toEqual({compiledSource: text('solution')})
  expect(props.exerciseId).toBe('exercise')
  expect(props.solution).toEqual({
    _key: 'key',
    _type: 'solution',
    title: 'Solution',
    description: 'About the solution',
    slug: 'solution',
  })
  expect(props.transcript).toBe('solution transcript')
  expect(props.videoResourceId).toBe('solution-video')
  expect(JSON.stringify(props)).not.toMatch(/rest of|exercise starts/)
})

test.each([
  ['lesson', workshopLesson, {...exercise, body: null}, 'lessonBodyPreview'],
  [
    'solution',
    workshopSolution,
    {...exercise, solution: {...exercise.solution, body: null}},
    'solutionBodyPreview',
  ],
])('a %s with no text has no preview', async (_name, page, lesson, key) => {
  expect((await propsOf(page, lesson))[key]).toBeNull()
})
