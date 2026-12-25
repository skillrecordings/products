/** @jest-environment node */
// Two workshops and a tutorial hold lessons with the same slug. Every way into
// a lesson must load the one its own module lists.
import {createRequire} from 'module'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {canViewVideo} from '@skillrecordings/skill-lesson/lib/video-access'
import {getExercise} from 'lib/exercises'
import {getLessonVideoForDevice} from 'lib/lessons'
import {getAllTutorials} from 'lib/tutorials'
import {getPropsForEmbed} from 'utils/get-props-for-embeds'
import * as mysql from 'mysql2/promise'
import * as bonusLesson from 'pages/bonuses/[module]/[lesson]'
import * as tutorialLesson from 'pages/tutorials/[module]/[section]/[lesson]'
import * as tutorialSolution from 'pages/tutorials/[module]/[section]/[lesson]/solution'
import * as workshopLesson from 'pages/workshops/[module]/[section]/[lesson]'
import * as workshopSolution from 'pages/workshops/[module]/[section]/[lesson]/solution'

const {evaluate, parse} = createRequire(
  require.resolve('@skillrecordings/skill-lesson/utils/sanity-client'),
)('groq-js')

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@skillrecordings/skill-lesson/lib/video-access', () => ({
  ...jest.requireActual('@skillrecordings/skill-lesson/lib/video-access'),
  canViewVideo: jest.fn(),
  getVideoForViewer: async () => null,
}))
jest.mock('@skillrecordings/skill-lesson/lib/products', () => ({
  getProducts: async () => [],
}))
jest.mock('@skillrecordings/skill-lesson', () =>
  jest.requireActual('@skillrecordings/skill-lesson/utils/ability'),
)
jest.mock('mysql2/promise', () => ({createConnection: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({prisma: {}}))
jest.mock('@sentry/nextjs', () => ({captureMessage: jest.fn()}))
jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('next-mdx-remote/serialize', () => ({serialize: jest.fn()}))
jest.mock('@kentcdodds/md-temp', () => ({}))
jest.mock('utils/mdx', () => ({}))
jest.mock('@skillrecordings/skill-lesson/markdown/serialize-mdx', () =>
  jest.fn(),
)
jest.mock('templates/exercise-template', () => () => null)
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({}))
jest.mock('lib/tips.server', () => ({}))
jest.mock('lib/talks', () => ({}))
jest.mock('lib/products', () => ({
  ProductSchema: jest.requireActual('zod').z.any(),
  getProduct: async () => null,
}))
jest.mock('next-auth/jwt', () => ({getToken: async () => null}))
jest.mock('next-auth/react', () => ({
  getProviders: async () => ({}),
  getCsrfToken: async () => '',
}))

const ref = (_ref: string) => ({_type: 'reference', _ref})
const lesson = (_id: string, slug: string) => [
  {
    _id: `video-${_id}`,
    _type: 'videoResource',
    transcript: {text: _id},
    muxAsset: {muxPlaybackId: `playback-${_id}`},
  },
  {
    _id: `video-${_id}-solution`,
    _type: 'videoResource',
    transcript: {text: _id},
    muxAsset: {muxPlaybackId: `playback-${_id}-solution`},
  },
  {
    _id,
    _type: 'exercise',
    _updatedAt: '2024-01-01T00:00:00Z',
    title: _id,
    slug: {current: slug},
    visibility: 'public',
    resources: [
      ref(`video-${_id}`),
      {
        _type: 'solution',
        _key: `${_id}-solution`,
        title: _id,
        slug: {current: 'solution'},
        visibility: 'public',
        resources: [ref(`video-${_id}-solution`)],
      },
    ],
  },
]
/** Most lessons have no solution. */
const plainLesson = (_id: string, slug: string, _type: string) => ({
  _id,
  _type,
  _updatedAt: '2024-01-01T00:00:00Z',
  title: _id,
  slug: {current: slug},
})
const section = (_id: string, slug: string, lessons: string[]) => ({
  _id,
  _type: 'section',
  title: _id,
  slug: {current: slug},
  resources: lessons.map(ref),
})
const moduleDoc = (_id: string, moduleType: string, resources: string[]) => ({
  _id,
  _type: 'module',
  moduleType,
  state: 'published',
  title: _id,
  slug: {current: _id},
  resources: resources.map(ref),
})
// The lessons that come first in the dataset belong to the first workshop.
const dataset = [
  ...lesson('a-overview', 'overview'),
  ...lesson('a-goodbye', 'goodbye'),
  ...lesson('b-overview', 'overview'),
  ...lesson('c-goodbye', 'goodbye'),
  plainLesson('a-plain', 'plain', 'explainer'),
  plainLesson('c-plain', 'plain', 'lesson'),
  plainLesson('d-goodbye', 'goodbye', 'interview'),
  section('a-parts', 'parts', ['a-overview']),
  section('a-end', 'end', ['a-goodbye', 'a-plain']),
  section('b-parts', 'three-parts', ['b-overview']),
  section('c-end', 'end', ['c-goodbye', 'c-plain']),
  moduleDoc('workshop-a', 'workshop', ['a-parts', 'a-end']),
  moduleDoc('workshop-b', 'workshop', ['b-parts']),
  moduleDoc('tutorial-c', 'tutorial', ['c-end']),
  moduleDoc('bonus-d', 'bonus', ['d-goodbye']),
]
const places = [
  ['workshop', 'workshop-a', 'parts', 'overview', 'a-overview', 'a-parts'],
  ['workshop', 'workshop-a', 'end', 'goodbye', 'a-goodbye', 'a-end'],
  [
    'workshop',
    'workshop-b',
    'three-parts',
    'overview',
    'b-overview',
    'b-parts',
  ],
  ['tutorial', 'tutorial-c', 'end', 'goodbye', 'c-goodbye', 'c-end'],
] as const
const pages = {
  workshop: [workshopLesson, workshopSolution],
  tutorial: [tutorialLesson, tutorialSolution],
}

const notFound = {notFound: true, revalidate: 60}

const execute = jest.fn()
const end = jest.fn()
beforeEach(() => {
  end.mockClear()
  jest.mocked(mysql.createConnection).mockClear()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.mocked(canViewVideo).mockResolvedValue(true)
  execute.mockResolvedValue([[]])
  jest.mocked(mysql.createConnection).mockResolvedValue({execute, end} as any)
  jest
    .mocked(sanityClient.fetch as jest.Mock)
    .mockImplementation(async (query, params = {}) =>
      (await evaluate(parse(query, {params}), {dataset, params})).get(),
    )
})

// Also when a lookup fails.
afterEach(() =>
  expect(end).toHaveBeenCalledTimes(
    jest.mocked(mysql.createConnection).mock.calls.length,
  ),
)

test.each(places)(
  '%s %s/%s/%s is the lesson its module lists',
  async (type, module, section, slug, lessonId, sectionId) => {
    const params = {module, section, lesson: slug}
    const [page, solutionPage] = pages[type]

    const {props, revalidate} = (await page.getStaticProps({params})) as any
    expect(revalidate).toBe(10)
    expect(props.lesson._id).toBe(lessonId)
    expect(props.section._id).toBe(sectionId)
    expect(props.videoResourceId).toBe(`video-${lessonId}`)

    const {props: solution, revalidate: solutionRevalidate} =
      (await solutionPage.getStaticProps({params})) as any
    expect(solutionRevalidate).toBe(10)
    expect(solution.lesson._id).toBe(lessonId)
    expect(solution.section._id).toBe(sectionId)
    expect(solution.videoResourceId).toBe(`video-${lessonId}-solution`)

    for (const isSolution of [false, true]) {
      const suffix = isSolution ? '-solution' : ''
      const embed = await getPropsForEmbed(
        {params, query: {}, req: {headers: {}, cookies: {}}} as any,
        type,
        isSolution,
      )
      expect(embed?.section?._id).toBe(sectionId)
      expect(embed?.videoResourceId).toBe(`video-${lessonId}${suffix}`)

      const device = await getLessonVideoForDevice({
        useSolution: isSolution,
        moduleSlug: module,
        sectionSlug: section,
        lessonSlug: slug,
        country: 'US',
        user: {role: 'ADMIN', name: null, purchases: []} as any,
      })
      expect(device).toMatchObject({
        muxPlaybackId: `playback-${lessonId}${suffix}`,
        httpUrl: expect.stringContaining(
          `/${type}s/${module}/${section}/${slug}`,
        ),
      })
      expect(jest.mocked(canViewVideo).mock.calls.at(-1)?.[1]).toEqual({
        _id: `video-${lessonId}${suffix}`,
        muxPlaybackId: `playback-${lessonId}${suffix}`,
      })
    }
  },
)

test.each([
  ['workshop', workshopLesson, 'workshop-a', 'plain', 'a-plain'],
  ['tutorial', tutorialLesson, 'tutorial-c', 'plain', 'c-plain'],
  ['bonus', bonusLesson, 'bonus-d', 'goodbye', 'd-goodbye'],
])(
  'a %s page shows a lesson that has no solution, text or video',
  async (_name, page, module, lesson, id) => {
    const params = {module, section: 'end', lesson}
    const {props, revalidate} = (await page.getStaticProps({params})) as any
    expect(props.lesson._id).toBe(id)
    expect(revalidate).toBe(10)
  },
)

test.each([
  ['workshop', workshopLesson, 'workshop-b', 'goodbye'],
  ['workshop solution', workshopSolution, 'workshop-b', 'goodbye'],
  ['tutorial', tutorialLesson, 'tutorial-c', 'overview'],
  ['tutorial solution', tutorialSolution, 'tutorial-c', 'overview'],
  ['bonus', bonusLesson, 'bonus-d', 'overview'],
])(
  'a %s page is not found for a lesson its module does not list',
  async (_name, page, module, slug) => {
    const get = (module: string, lesson: string) =>
      page.getStaticProps({params: {module, section: 'end', lesson}})

    // Another module has it, published.
    expect(await getExercise(slug)).toBeTruthy()
    expect(await get(module, slug)).toEqual(notFound)
    expect(await get('no-such-module', slug)).toEqual(notFound)
  },
)

test.each([
  ['workshop', workshopSolution, 'workshop-a'],
  ['tutorial', tutorialSolution, 'tutorial-c'],
])(
  'a %s lesson without a solution has no solution page',
  async (_name, page, module) => {
    const params = {module, section: 'end', lesson: 'plain'}
    expect(await page.getStaticProps({params})).toEqual(notFound)
  },
)

test('only an exercise gets its tutorial solution page built', async () => {
  const {paths} = await tutorialSolution.getStaticPaths({})
  expect(paths).toEqual([
    {params: {module: 'tutorial-c', section: 'end', lesson: 'goodbye'}},
  ])
})

test('a section that was renamed still leads to the lesson', async () => {
  const params = {
    module: 'workshop-b',
    section: 'its-old-name',
    lesson: 'overview',
  }
  const {props} = (await workshopLesson.getStaticProps({params})) as any
  expect(props.lesson._id).toBe('b-overview')
})

test.each([
  ['workshop', workshopLesson, 'workshop-a'],
  ['workshop solution', workshopSolution, 'workshop-a'],
  ['tutorial', tutorialLesson, 'tutorial-c'],
  ['tutorial solution', tutorialSolution, 'tutorial-c'],
  ['bonus', bonusLesson, 'bonus-d'],
])(
  'a %s page that cannot look its lesson up is an error',
  async (_name, page, module) => {
    execute.mockImplementation(async (sql: string) => {
      if (sql.includes(`type = 'post'`)) throw new Error('down')
      return [[]]
    })
    const params = {module, section: 'end', lesson: 'goodbye'}
    await expect(page.getStaticProps({params})).rejects.toThrow('down')
  },
)

test('a tutorial whose own row cannot be read is an error, not a missing one', async () => {
  execute.mockImplementation(async (sql: string) => {
    if (sql.includes(`type = 'tutorial'`)) throw new Error('down')
    return [[]]
  })
  // The second is in Sanity, where a missing row is looked for next.
  for (const module of ['tutorial-e', 'tutorial-c']) {
    const params = {module, section: 'end', lesson: 'goodbye'}
    for (const page of [tutorialLesson, tutorialSolution]) {
      await expect(page.getStaticProps({params})).rejects.toThrow('down')
    }
  }
})

test('an outline that cannot be read is an error, not an empty tutorial', async () => {
  const fields = {title: 'E', slug: 'tutorial-e', state: 'published'}
  execute.mockImplementation(async (sql: string) => {
    if (sql.includes('zEW_ContentResourceResource')) throw new Error('down')
    if (!sql.includes(`type = 'tutorial'`)) return [[]]
    return [[{id: 'tutorial-e', type: 'tutorial', fields}]]
  })
  const params = {module: 'tutorial-e', section: 'end', lesson: 'goodbye'}
  for (const page of [tutorialLesson, tutorialSolution]) {
    await expect(page.getStaticProps({params})).rejects.toThrow('down')
  }
  await expect(getAllTutorials()).rejects.toThrow('down')

  // A list that shows no lessons doesn't need it.
  expect(await getAllTutorials(true, false)).toContainEqual(
    expect.objectContaining({_id: 'tutorial-e', sections: []}),
  )
})

describe('a lesson in the course database', () => {
  const row = (id: string, type = 'lesson') => ({
    id,
    type,
    fields: {title: id, slug: 'overview'},
  })
  const mockRows = (...rows: unknown[]) =>
    execute.mockImplementation(async (sql: string) => [
      sql.includes('JSON_EXTRACT') ? rows : [],
    ])

  test('is the one the module lists', async () => {
    mockRows(row('first'), row('second'))
    expect((await getExercise('overview', false, 'second'))?._id).toBe('second')
    expect((await getExercise('overview'))?._id).toBe('first')
  })

  test('does not replace the Sanity lesson the module lists', async () => {
    mockRows(row('first'))
    expect((await getExercise('overview', false, 'b-overview'))?._id).toBe(
      'b-overview',
    )
  })

  test('is found by slug alone when nothing has the listed id', async () => {
    mockRows(row('first'))
    expect((await getExercise('overview', false, 'gone'))?._id).toBe('first')
  })
})
