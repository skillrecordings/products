/** @jest-environment node */
// Lessons and sections can share a slug. Every page and lookup that knows its
// module must load the ones that module lists.
import {createRequire} from 'module'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import * as bonusLesson from '@/pages/bonuses/[module]/[lesson]'
import * as tutorialLesson from '@/pages/tutorials/[module]/[section]/[lesson]'
import * as tutorialSolution from '@/pages/tutorials/[module]/[section]/[lesson]/solution'
import * as workshopLesson from '@/pages/workshops/[module]/[section]/[lesson]'
import * as workshopSolution from '@/pages/workshops/[module]/[section]/[lesson]/solution'
import {stackblitzResourceRouter} from '@/trpc/routers/stackblitz-resources'

const {evaluate, parse} = createRequire(
  require.resolve('@skillrecordings/skill-lesson/utils/sanity-client'),
)('groq-js')

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@skillrecordings/skill-lesson', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})
jest.mock('mysql2/promise', () => ({}))
jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () =>
  jest.fn(),
)
jest.mock('markdown-truncate', () => jest.fn())
jest.mock('@/templates/exercise-template', () => () => null)
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({}))

const ref = (_ref: string) => ({_type: 'reference', _ref})
const lesson = (_id: string, _type = 'exercise') => [
  {_id: `video-${_id}`, _type: 'videoResource'},
  {_id: `video-${_id}-solution`, _type: 'videoResource'},
  {
    _id,
    _type,
    _updatedAt: '2024-01-01T00:00:00Z',
    title: _id,
    slug: {current: 'overview'},
    resources: [
      ref(`video-${_id}`),
      {_type: 'stackblitz', openFile: `${_id}.ts`},
      {
        _type: 'solution',
        _key: `${_id}-solution`,
        title: _id,
        slug: {current: 'solution'},
        resources: [
          ref(`video-${_id}-solution`),
          {_type: 'stackblitz', openFile: `${_id}-solution.ts`},
        ],
      },
    ],
  },
]
const section = (_id: string, lessons: string[]) => ({
  _id,
  _type: 'section',
  title: _id,
  slug: {current: 'parts'},
  resources: lessons.map(ref),
})
const moduleDoc = (_id: string, moduleType: string, resources: string[]) => ({
  _id,
  _type: 'module',
  moduleType,
  title: _id,
  slug: {current: _id},
  resources: resources.map(ref),
})
// What comes first in the dataset is in no module.
const dataset = [
  ...lesson('stray'),
  section('stray-parts', ['stray']),
  ...lesson('in-workshop'),
  ...lesson('in-tutorial'),
  ...lesson('in-bonus', 'interview'),
  section('workshop-parts', ['in-workshop']),
  section('tutorial-parts', ['in-tutorial']),
  moduleDoc('workshop', 'workshop', ['workshop-parts']),
  moduleDoc('tutorial', 'tutorial', ['tutorial-parts']),
  moduleDoc('bonus', 'bonus', ['in-bonus']),
]

beforeEach(() => {
  jest
    .mocked(sanityClient.fetch as jest.Mock)
    .mockImplementation(async (query, params = {}) =>
      (await evaluate(parse(query, {params}), {dataset, params})).get(),
    )
})

const propsOf = async (page: any, module: string) => {
  const params = {module, section: 'parts', lesson: 'overview'}
  return (await page.getStaticProps({params})).props
}

test.each([
  ['workshop', workshopLesson, workshopSolution],
  ['tutorial', tutorialLesson, tutorialSolution],
])('a %s shows the lesson it lists', async (type, page, solutionPage) => {
  const props = await propsOf(page, type)
  expect(props.lesson._id).toBe(`in-${type}`)
  expect(props.section._id).toBe(`${type}-parts`)
  expect(props.videoResourceId).toBe(`video-in-${type}`)

  const solution = await propsOf(solutionPage, type)
  expect(solution.solution._key).toBe(`in-${type}-solution`)
  expect(solution.section._id).toBe(`${type}-parts`)
  expect(solution.videoResourceId).toBe(`video-in-${type}-solution`)
})

test('a bonus shows the lesson it lists', async () => {
  const props = await propsOf(bonusLesson, 'bonus')
  expect(props.lesson._id).toBe('in-bonus')
  expect(props.videoResourceId).toBe('video-in-bonus')
})

test('a lesson that left its module still opens at its old address', async () => {
  dataset.push(moduleDoc('emptied', 'workshop', []))
  const props = await propsOf(workshopLesson, 'emptied')
  expect(props.lesson._id).toBe('stray')
  expect(props.section._id).toBe('stray-parts')
})

test('the code editor opens the file of the lesson the module lists', async () => {
  const {byExerciseSlug} = stackblitzResourceRouter.createCaller({} as any)
  const slug = 'overview'
  const moduleSlug = 'tutorial'
  expect(await byExerciseSlug({type: 'exercise', slug, moduleSlug})).toBe(
    'in-tutorial.ts',
  )
  expect(await byExerciseSlug({type: 'solution', slug, moduleSlug})).toBe(
    'in-tutorial-solution.ts',
  )
  // a page loaded before this change sends no module
  expect(await byExerciseSlug({type: 'exercise', slug})).toBe('stray.ts')
})
