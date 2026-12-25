/** @jest-environment node */
// Two workshops and a tutorial hold lessons with the same slug. Every way into
// a lesson must load the one its own module lists.
import {createRequire} from 'module'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {canViewVideo} from '@skillrecordings/skill-lesson/lib/video-access'
import {getExercise} from 'lib/exercises'
import {getLessonVideoForDevice} from 'lib/lessons'
import {getPropsForEmbed} from 'utils/get-props-for-embeds'
import * as mysql from 'mysql2/promise'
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
const section = (_id: string, slug: string, lessons: string[]) => ({
  _id,
  _type: 'section',
  title: _id,
  slug: {current: slug},
  resources: lessons.map(ref),
})
const moduleDoc = (_id: string, moduleType: string, sections: string[]) => ({
  _id,
  _type: 'module',
  moduleType,
  state: 'published',
  title: _id,
  slug: {current: _id},
  resources: sections.map(ref),
})
// The lessons that come first in the dataset belong to the first workshop.
const dataset = [
  ...lesson('a-overview', 'overview'),
  ...lesson('a-goodbye', 'goodbye'),
  ...lesson('b-overview', 'overview'),
  ...lesson('c-goodbye', 'goodbye'),
  section('a-parts', 'parts', ['a-overview']),
  section('a-end', 'end', ['a-goodbye']),
  section('b-parts', 'three-parts', ['b-overview']),
  section('c-end', 'end', ['c-goodbye']),
  moduleDoc('workshop-a', 'workshop', ['a-parts', 'a-end']),
  moduleDoc('workshop-b', 'workshop', ['b-parts']),
  moduleDoc('tutorial-c', 'tutorial', ['c-end']),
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

const execute = jest.fn()
beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.mocked(canViewVideo).mockResolvedValue(true)
  execute.mockResolvedValue([[]])
  jest
    .mocked(mysql.createConnection)
    .mockResolvedValue({execute, end: async () => {}} as any)
  jest
    .mocked(sanityClient.fetch as jest.Mock)
    .mockImplementation(async (query, params = {}) =>
      (await evaluate(parse(query, {params}), {dataset, params})).get(),
    )
})

test.each(places)(
  '%s %s/%s/%s is the lesson its module lists',
  async (type, module, section, slug, lessonId, sectionId) => {
    const params = {module, section, lesson: slug}
    const [page, solutionPage] = pages[type]

    const {props} = (await page.getStaticProps({params})) as any
    expect(props.lesson._id).toBe(lessonId)
    expect(props.section._id).toBe(sectionId)
    expect(props.videoResourceId).toBe(`video-${lessonId}`)

    const solution = ((await solutionPage.getStaticProps({params})) as any)
      .props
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

describe('a lesson in the course database', () => {
  const row = (id: string) => ({
    id,
    type: 'lesson',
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
