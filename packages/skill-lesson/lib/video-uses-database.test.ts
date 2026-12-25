import * as mysql from 'mysql2/promise'
import {sanityClient} from '../utils/sanity-client'
import {canViewVideo} from './video-access'
import {clearVideoUsesCache, getVideoUses} from './video-uses'

jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('mysql2/promise', () => ({createConnection: jest.fn()}))
jest.mock('../utils/sanity-client', () => ({sanityClient: {fetch: jest.fn()}}))

type Row = {id: string; type: string; fields: Record<string, unknown>}
const row = (id: string, type: string, fields = {}): Row => ({
  id,
  type,
  fields: {slug: id, ...fields},
})
const rows = [
  row('v-free', 'videoResource'),
  row('v-first', 'videoResource'),
  row('v-gated', 'videoResource'),
  row('v-solution', 'videoResource'),
  row('v-workshop', 'videoResource'),
  row('v-tip', 'videoResource'),
  row('v-list', 'videoResource'),
  row('tutorial', 'tutorial', {state: 'published'}),
  row('tutorial-section', 'section'),
  row('first', 'lesson', {visibility: 'paid'}),
  row('free', 'post'),
  row('gated', 'exercise', {visibility: 'paid'}),
  row('gated-solution', 'solution'),
  row('workshop', 'workshop', {state: 'published'}),
  row('workshop-section', 'section'),
  row('workshop-lesson', 'lesson', {visibility: 'public'}),
  row('tip', 'post', {postType: 'tip', state: 'published'}),
  row('list', 'list'),
  row('list-post', 'post'),
]
// child, parent
const edges = [
  ['tutorial-section', 'tutorial'],
  ['first', 'tutorial-section'],
  ['free', 'tutorial-section'],
  ['gated', 'tutorial-section'],
  ['gated-solution', 'gated'],
  ['v-first', 'first'],
  ['v-free', 'free'],
  ['v-gated', 'gated'],
  ['v-solution', 'gated-solution'],
  ['workshop-section', 'workshop'],
  ['workshop-lesson', 'workshop-section'],
  ['v-workshop', 'workshop-lesson'],
  ['tip', 'workshop-section'],
  ['v-tip', 'tip'],
  ['list-post', 'list'],
  ['v-list', 'list-post'],
]
const find = (id: string) => rows.find((r) => r.id === id) as Row

/** Answers the few statements the lookup and `getModule` send. */
const execute = async (sql: string, params: string[]) => {
  if (sql.includes('AS childId')) {
    return [
      edges
        .filter(([child]) => params.includes(child))
        .map(([childId, parent]) => ({
          childId,
          ...find(parent),
          fields: JSON.stringify(find(parent).fields),
        })),
    ]
  }
  if (sql.includes("type = 'tutorial'")) {
    return [rows.filter((r) => r.type === 'tutorial' && r.id === params[0])]
  }
  const children = edges
    .filter(([, parent]) => parent === params[0])
    .map(([child]) => find(child))
  return [
    children.filter((r) =>
      sql.includes("resource.type = 'section'")
        ? r.type === 'section'
        : r.type !== 'section',
    ),
  ]
}

const emptySanity = {lessons: [], interviewModules: []}
const end = jest.fn()
const savedUrl = process.env.COURSE_BUILDER_DATABASE_URL
beforeEach(() => {
  clearVideoUsesCache()
  end.mockClear()
  process.env.COURSE_BUILDER_DATABASE_URL = 'mysql://made-up'
  jest.mocked(mysql.createConnection).mockResolvedValue({execute, end} as any)
  jest
    .mocked(sanityClient.fetch as jest.Mock)
    .mockResolvedValue(emptySanity as any)
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  if (savedUrl === undefined) delete process.env.COURSE_BUILDER_DATABASE_URL
  else process.env.COURSE_BUILDER_DATABASE_URL = savedUrl
})

const stranger = {subscribed: false, country: 'US'}
const subscriber = {subscribed: true, country: 'US'}
const admin = {...stranger, user: {role: 'ADMIN', name: null}}

test.each([
  // [video, stranger, subscriber, admin]
  ['v-free', true, true, true],
  ['v-first', true, true, true],
  ['v-gated', false, true, true],
  ['v-solution', false, true, true],
  ['v-workshop', false, false, true],
  ['v-tip', true, true, true],
  ['v-list', true, true, true],
  ['v-unused', true, true, true],
])('%s: stranger %s, subscriber %s, admin %s', async (id, ...expected) => {
  expect([
    await canViewVideo(stranger, id),
    await canViewVideo(subscriber, id),
    await canViewVideo(admin, id),
  ]).toEqual(expected)
})

test('closes its connection and does not go round a loop', async () => {
  edges.push(['tutorial', 'tutorial-section'])
  try {
    const {uses, complete} = await getVideoUses('v-gated')
    expect(complete).toBe(true)
    expect(uses.map((use) => use.modules[0]._id)).toEqual(['tutorial'])
    expect(end).toHaveBeenCalled()
  } finally {
    edges.pop()
  }
})

describe('when the database is down', () => {
  beforeEach(() => {
    jest.mocked(mysql.createConnection).mockRejectedValue(new Error('down'))
  })
  const sanityWorkshop = (fields = {}) => ({
    interviewModules: [],
    lessons: [
      {
        _id: 'lesson',
        _type: 'lesson',
        isDirect: true,
        sections: [],
        modules: [
          {
            _id: 'sanity-workshop',
            moduleType: 'workshop',
            state: 'published',
            lessons: [{_id: 'other'}],
            sameSlugIds: [],
          },
        ],
        ...fields,
      },
    ],
  })

  test('someone Sanity lets in still watches', async () => {
    jest
      .mocked(sanityClient.fetch as jest.Mock)
      .mockResolvedValue(sanityWorkshop({visibility: 'public'}) as any)
    await expect(canViewVideo(stranger, 'v')).resolves.toBe(true)
  })

  test.each([
    ['a video Sanity would refuse', sanityWorkshop()],
    ['a video Sanity knows nothing about', emptySanity],
  ])('%s is an error, not a refusal', async (_name, content) => {
    jest
      .mocked(sanityClient.fetch as jest.Mock)
      .mockResolvedValue(content as any)
    await expect(canViewVideo(stranger, 'v')).rejects.toThrow(
      'Unable to check access',
    )
    // and it is asked again next time
    jest.mocked(mysql.createConnection).mockResolvedValue({execute, end} as any)
    await expect(canViewVideo(admin, 'v')).resolves.toBe(true)
    expect((await getVideoUses('v')).complete).toBe(true)
  })
})
