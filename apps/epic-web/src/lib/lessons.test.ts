/** @jest-environment node */
import {createRequire} from 'module'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {getLessonIdsWithModule, getLessonWithModule} from './lessons'

const {evaluate, parse} = createRequire(
  require.resolve('@skillrecordings/skill-lesson/utils/sanity-client'),
)('groq-js')

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@skillrecordings/skill-lesson/lib/modules', () => ({}))
jest.mock('@skillrecordings/skill-lesson/lib/products', () => ({}))
jest.mock('@skillrecordings/skill-lesson/lib/video-access', () => ({}))
jest.mock('@skillrecordings/skill-lesson', () => ({}))
jest.mock('@skillrecordings/skill-lesson/schemas/lesson', () => ({}))
jest.mock('lib/sections', () => ({}))
jest.mock('lib/exercises', () => ({}))
jest.mock('@sentry/nextjs', () => ({}))
jest.mock('mysql2/promise', () => ({}))

const doc = (_type: string, _id: string, ...children: string[]) => ({
  _id,
  _type,
  title: _id,
  slug: {current: `${_id}-slug`},
  resources: children.map((_ref) => ({_type: 'reference', _ref})),
})
const dataset = [
  doc('exercise', 'first'),
  doc('explainer', 'second'),
  doc('exercise', 'in-no-module'),
  doc('exercise', 'in-no-section'),
  doc('section', 'section', 'first', 'second'),
  doc('section', 'spare-section', 'in-no-module'),
  doc('module', 'workshop', 'section'),
]

beforeEach(() => {
  ;(sanityClient.fetch as jest.Mock).mockImplementation(
    async (query: string, params: object) =>
      await (await evaluate(parse(query, {params}), {dataset, params})).get(),
  )
})

it('finds the lessons that have a module, the way one is looked up', async () => {
  const ids = ['in-no-section', 'second', 'in-no-module', 'first', 'unknown']
  expect((await getLessonIdsWithModule(ids)).sort()).toEqual([
    'first',
    'second',
  ])
  for (const id of ids) {
    const lesson = await getLessonWithModule(id)
    expect([id, Boolean(lesson?.module)]).toEqual([
      id,
      ['first', 'second'].includes(id),
    ])
  }
})

it('knows the slugs an email links to', async () => {
  expect(await getLessonWithModule('first')).toMatchObject({
    _id: 'first',
    slug: 'first-slug',
    section: {slug: 'section-slug'},
    module: {slug: {current: 'workshop-slug'}},
  })
})
