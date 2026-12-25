import * as mysql from 'mysql2/promise'
import {sanityClient} from '../utils/sanity-client'
import {videoResourceRouter} from '../trpc/routers/video-resource'
import {canViewLesson, canViewVideo} from './video-access'
import {getVideoResource} from './video-resources'
import {clearVideoUsesCache, getVideoUses} from './video-uses'

jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('mysql2/promise', () => ({createConnection: jest.fn()}))
jest.mock('../utils/sanity-client', () => ({sanityClient: {fetch: jest.fn()}}))
jest.mock('next-auth/jwt', () => ({getToken: async () => null}))
jest.mock('../trpc/trpc.server', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})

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
  row('v-private-tip', 'videoResource'),
  row('v-private-article', 'videoResource'),
  row('v-unlisted-tip', 'videoResource'),
  row('v-sold-private-tip', 'videoResource'),
  row('v-private-and-public', 'videoResource'),
  row('v-private-and-unlisted', 'videoResource'),
  row('v-paid-tip', 'videoResource'),
  row('v-old-private-tip', 'videoResource'),
  row('v-private-tutorial-tip', 'videoResource'),
  row('v-private-post', 'videoResource'),
  row('v-private-playlist', 'videoResource'),
  row('v-paid-lesson', 'videoResource'),
  row('v-unused', 'videoResource'),
  row('V-Mixed', 'videoResource'),
  row('Mixed-Lesson', 'lesson', {visibility: 'paid'}),
  row('v-copy', 'videoResource', {muxPlaybackId: 'playback-v-gated'}),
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
  row('private-tip', 'post', {postType: 'tip', visibility: 'private'}),
  row('private-article', 'post', {postType: 'article', visibility: 'private'}),
  row('unlisted-tip', 'post', {postType: 'tip', visibility: 'unlisted'}),
  row('sold-private-tip', 'post', {postType: 'tip', visibility: 'private'}),
  row('paid-tip', 'post', {postType: 'tip', visibility: 'paid'}),
  // a tip by its own type, not by `postType`
  row('old-private-tip', 'tip', {visibility: 'private'}),
  row('tutorial-tip', 'post', {postType: 'tip', visibility: 'private'}),
  // neither a tip nor an article, and in no module
  row('private-post', 'post', {visibility: 'private'}),
  row('private-playlist', 'post', {
    postType: 'playlist',
    visibility: 'private',
  }),
  row('paid-lesson', 'lesson', {visibility: 'paid'}),
  row('list', 'list'),
  row('list-post', 'post'),
  row('draft-post', 'post', {state: 'draft'}),
  row('published-post', 'post', {state: 'published', slug: 'another-slug'}),
  row('deleted-post', 'post', {state: 'published'}),
]
// child, parent
const edges = [
  ['tutorial-section', 'tutorial'],
  ['first', 'tutorial-section'],
  ['free', 'tutorial-section'],
  ['gated', 'tutorial-section'],
  // spelled differently from the rows they point at
  ['mixed-lesson', 'Tutorial-Section'],
  ['v-mixed', 'MIXED-LESSON'],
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
  ['private-tip', 'list'],
  ['v-private-tip', 'private-tip'],
  ['v-private-article', 'private-article'],
  ['v-unlisted-tip', 'unlisted-tip'],
  ['sold-private-tip', 'workshop-section'],
  ['v-sold-private-tip', 'sold-private-tip'],
  ['v-private-and-public', 'private-tip'],
  ['v-private-and-public', 'tip'],
  ['v-private-and-unlisted', 'private-tip'],
  ['v-private-and-unlisted', 'unlisted-tip'],
  ['v-paid-tip', 'paid-tip'],
  ['old-private-tip', 'workshop-section'],
  ['v-old-private-tip', 'old-private-tip'],
  ['tutorial-tip', 'tutorial-section'],
  ['v-private-tutorial-tip', 'tutorial-tip'],
  ['v-private-post', 'private-post'],
  ['v-private-playlist', 'private-playlist'],
  ['v-paid-lesson', 'paid-lesson'],
]
/** Compares like `utf8mb4_0900_ai_ci`: letter case and accents don't count. */
const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const same = (a: string, b: string) => fold(a) === fold(b)
const find = (id: string) => rows.find((r) => same(r.id, id)) as Row
const childrenOf = (id: string) =>
  edges.filter(([, parent]) => same(parent, id)).map(([child]) => find(child))
const stored = (r: Row) => ({
  ...r,
  fields: JSON.stringify({muxPlaybackId: `playback-${r.id}`, ...r.fields}),
})

/** Answers the few statements the lookups send. */
const execute = async (sql: string, params: string[]) => {
  if (sql.includes('AS childId')) {
    return [
      edges
        .filter(([child]) => params.some((param) => same(param, child)))
        .map(([child, parent]) => ({
          ...stored(find(parent)),
          childId: find(child).id,
        })),
    ]
  }
  if (sql.includes('$.muxPlaybackId')) {
    return [
      rows
        .filter((r) => r.type === 'videoResource')
        .filter((r) => stored(r).fields.includes(`"${params[0]}"`)),
    ]
  }
  if (sql.includes("type = 'videoResource'")) {
    const video = find(params[0])
    return [video?.type === 'videoResource' ? [stored(video)] : []]
  }
  if (sql.includes('SELECT id, type, fields')) {
    return [
      rows
        .filter(
          ({id, fields}) =>
            same(id, params[0]) ||
            (sql.includes('$.slug') && fields.slug === params[0]),
        )
        .filter(
          ({id}) => id !== 'deleted-post' || !sql.includes('deletedAt IS NULL'),
        )
        .map(stored),
    ]
  }
  if (sql.includes('LIMIT 1')) {
    return [
      childrenOf(params[0])
        .flatMap((r) => childrenOf(r.id))
        .slice(0, 1),
    ]
  }
  throw new Error(`Unexpected statement: ${sql}`)
}

const emptySanity = {hasContent: true, lessons: [], interviewModules: []}
const mockSanity = (uses: unknown, video: unknown = null) =>
  jest
    .mocked(sanityClient.fetch as jest.Mock)
    .mockImplementation(async (_query, params) =>
      params.lessonTypes
        ? uses
        : params.playbackId
        ? {hasContent: true, copyIds: []}
        : video,
    )
const destroy = jest.fn()
const savedUrl = process.env.COURSE_BUILDER_DATABASE_URL
beforeEach(() => {
  clearVideoUsesCache()
  destroy.mockClear()
  process.env.COURSE_BUILDER_DATABASE_URL = 'mysql://made-up'
  process.env.NEXT_PUBLIC_UNUSED_VIDEOS_FOR_STAFF = 'true'
  jest
    .mocked(mysql.createConnection)
    .mockResolvedValue({execute, destroy} as any)
  mockSanity(emptySanity)
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  if (savedUrl === undefined) delete process.env.COURSE_BUILDER_DATABASE_URL
  else process.env.COURSE_BUILDER_DATABASE_URL = savedUrl
})

/** Loads the video first, as every caller does. */
const canView = async (
  viewer: Parameters<typeof canViewVideo>[0],
  id: string,
) => await canViewVideo(viewer, await getVideoResource(id))
const usesOf = async (id: string) => getVideoUses(await getVideoResource(id))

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
  ['v-private-tip', false, false, true],
  ['v-private-article', false, false, true],
  ['v-unlisted-tip', true, true, true],
  ['v-sold-private-tip', false, false, true],
  ['v-private-and-public', true, true, true],
  ['v-private-and-unlisted', true, true, true],
  ['v-paid-tip', false, false, true],
  ['v-old-private-tip', false, false, true],
  // open like the lessons around it
  ['v-private-tutorial-tip', false, true, true],
  // only tips and articles are for staff when they are private
  ['v-private-post', true, true, true],
  ['v-private-playlist', true, true, true],
  ['v-paid-lesson', true, true, true],
  ['v-unused', false, false, true],
  // nothing shows it, but it is another copy of `v-gated`
  ['v-copy', false, true, true],
  // any spelling of an id finds the same video, and the same answer
  ['v-mixed', false, true, true],
  ['V-Mixed', false, true, true],
  ['V-GATED', false, true, true],
  ['v-gatéd', false, true, true],
  ['V-Wörkshop', false, false, true],
])('%s: stranger %s, subscriber %s, admin %s', async (id, ...expected) => {
  expect([
    await canView(stranger, id),
    await canView(subscriber, id),
    await canView(admin, id),
  ]).toEqual(expected)
})

test.each([
  // [lesson, is it the solution, stranger, subscriber, admin]
  ['free', false, true, true, true],
  ['first', false, true, true, true],
  ['gated', false, false, true, true],
  ['gated', true, false, true, true],
  ['workshop-lesson', false, false, false, true],
  // the first lesson of a tutorial, but not the one it asks about
  ['Mixed-Lesson', false, false, true, true],
  // however the id is spelled
  ['GATED', false, false, true, true],
  ['Wörkshop-Lesson', false, false, false, true],
  // in no module
  ['published-post', false, true, true, true],
  ['draft-post', false, false, false, false],
  ['private-tip', false, false, false, true],
  ['private-article', false, false, false, true],
  ['unlisted-tip', false, true, true, true],
])(
  'the text of %s, solution %s: stranger %s, subscriber %s, admin %s',
  async (id, isSolution, ...expected) => {
    expect([
      await canViewLesson(stranger, {id, isSolution}),
      await canViewLesson(subscriber, {id, isSolution}),
      await canViewLesson(admin, {id, isSolution}),
    ]).toEqual(expected)
  },
)

test('a private tip in a workshop opens for the people who bought it', async () => {
  const purchases = [{productId: 'p1', status: 'Valid', bulkCouponId: null}]
  const buyer = {...stranger, user: {name: null, purchases}} as any
  const modules = [{_id: 'workshop', moduleType: 'workshop'}]
  const products = [{productId: 'p1', modules}]
  mockSanity(emptySanity, {hasContent: true, products})
  await expect(canView(buyer, 'v-sold-private-tip')).resolves.toBe(true)
  await expect(canView(buyer, 'v-private-tip')).resolves.toBe(false)
})

test('a lesson that left its course does not open a private tip to strangers', async () => {
  const stray = {_id: 'stray', _type: 'lesson', isDirect: true}
  const lessons = [{...stray, modules: [], sections: []}]
  mockSanity({...emptySanity, lessons})
  await expect(canView(stranger, 'v-private-tip')).resolves.toBe(false)
  await expect(canView(admin, 'v-private-tip')).resolves.toBe(true)
})

test('only lessons have text to ask for', async () => {
  for (const id of [
    'v-free',
    'tutorial',
    'tutorial-section',
    'nothing',
    'another-slug',
    'deleted-post',
  ]) {
    await expect(canViewLesson(admin, {id})).rejects.toThrow(
      'Unable to check access',
    )
  }
})

test.each(['V-GATED', 'v-gatéd', 'v-Mixed'])(
  'a request for %j gets no playback id',
  async (id) => {
    const context: any = {
      req: {headers: {}, cookies: {}},
      res: {setHeader: jest.fn()},
    }
    const {byId} = videoResourceRouter.createCaller(context)
    expect(await byId({id})).toMatchObject({
      muxPlaybackId: null,
      transcript: null,
    })
    // even when the id reaches the check as it was typed
    await expect(canViewVideo(stranger, {_id: id})).resolves.toBe(false)
  },
)

test('an id with a space after it is not a video', async () => {
  await expect(getVideoResource('v-gated ')).rejects.toThrow('not found')
})

test('gives up on a database that does not answer', async () => {
  jest.useFakeTimers()
  try {
    const slow = {execute: () => new Promise(() => {}), destroy}
    jest.mocked(mysql.createConnection).mockResolvedValue(slow as any)
    const check = expect(canViewVideo(stranger, {_id: 'v'})).rejects.toThrow(
      'Unable to check access',
    )
    for (let i = 0; i < 10; i++) await Promise.resolve()
    jest.advanceTimersByTime(3000)
    await check
    expect(destroy).toHaveBeenCalled()
  } finally {
    jest.useRealTimers()
  }
})

test('leaves a lesson the course database shows as it was', async () => {
  // Sanity has it in no module; the course database has it in a list
  mockSanity({
    hasContent: true,
    interviewModules: [],
    lessons: [
      {
        _id: 'stray',
        _type: 'lesson',
        isDirect: true,
        modules: [],
        sections: [],
      },
    ],
  })
  await expect(canView(stranger, 'v-list')).resolves.toBe(true)
  await expect(canView(stranger, 'v-unused')).resolves.toBe(false)
  await expect(canView(admin, 'v-unused')).resolves.toBe(true)

  // and while the course database can't say, it is an error and not a lock
  clearVideoUsesCache()
  jest.mocked(mysql.createConnection).mockRejectedValue(new Error('down'))
  await expect(canViewVideo(stranger, {_id: 'v-list'})).rejects.toThrow(
    'Unable to check access',
  )
})

test('closes its connection and does not go round a loop', async () => {
  edges.push(['tutorial', 'tutorial-section'])
  try {
    const {uses, complete} = await usesOf('v-gated')
    expect(complete).toBe(true)
    expect(uses.map((use) => use.modules[0]._id)).toEqual(['tutorial'])
    expect(destroy).toHaveBeenCalled()
  } finally {
    edges.pop()
  }
})

describe('when the database is down', () => {
  beforeEach(() => {
    jest.mocked(mysql.createConnection).mockRejectedValue(new Error('down'))
  })

  test('its text is an error to retry', async () => {
    for (const id of ['free', 'gated', 'draft-post']) {
      await expect(canViewLesson(subscriber, {id})).rejects.toThrow(
        'Unable to check access',
      )
    }
  })
  const sanityWorkshop = (fields = {}) => ({
    hasContent: true,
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

  test('a book page does not open a video that may be sold', async () => {
    const [own] = sanityWorkshop().lessons
    const chapter = {...own.modules[0], _id: 'chapter', moduleType: 'chapter'}
    // the book shows the video; the course that sells it holds another copy
    jest
      .mocked(sanityClient.fetch as jest.Mock)
      .mockImplementation(async (_query, {lessonTypes, id}) =>
        lessonTypes
          ? {
              hasContent: true,
              interviewModules: [],
              lessons: [id === 'v' ? {...own, modules: [chapter]} : own],
            }
          : {hasContent: true, copyIds: ['v', 'v-copy']},
      )
    const video = {_id: 'v', muxPlaybackId: 'playback'}
    await expect(canViewVideo(stranger, video)).rejects.toThrow(
      'Unable to check access',
    )
    await expect(canViewVideo(admin, video)).resolves.toBe(true)

    // the book is free reading again once the database answers
    jest
      .mocked(mysql.createConnection)
      .mockResolvedValue({execute, destroy} as any)
    await expect(canViewVideo(stranger, video)).resolves.toBe(true)
  })

  test('a lesson that Sanity would refuse is an error, not a no', async () => {
    mockSanity(sanityWorkshop())
    await expect(canViewLesson(stranger, {id: 'lesson'})).rejects.toThrow(
      'Unable to check access',
    )
    await expect(canViewLesson(admin, {id: 'lesson'})).resolves.toBe(true)
  })

  test('someone Sanity lets in still watches', async () => {
    mockSanity(sanityWorkshop({visibility: 'public'}))
    await expect(canViewVideo(stranger, {_id: 'v'})).resolves.toBe(true)
  })

  test.each([
    ['the free first lesson of a draft workshop', 'workshop', stranger],
    ['a lesson in a draft tutorial', 'tutorial', subscriber],
  ])('%s is an error until we can look', async (_n, moduleType, viewer) => {
    const owned = {productId: 'p1', modules: [{_id: 'draft', moduleType}]}
    const products = {hasContent: true, products: [owned]}
    const modules = [
      {
        _id: 'draft',
        moduleType,
        state: 'draft',
        lessons: [{_id: 'lesson'}],
        sameSlugIds: [],
      },
    ]
    mockSanity(sanityWorkshop({modules}), products)
    await expect(canViewVideo(viewer, {_id: 'v'})).rejects.toThrow(
      'Unable to check access',
    )
    // what someone bought still plays, draft or not
    const purchases = [{productId: 'p1', status: 'Valid', bulkCouponId: null}]
    const buyer = {...stranger, user: {name: null, purchases}} as any
    await expect(canViewVideo(buyer, {_id: 'v'})).resolves.toBe(true)
    await expect(canViewVideo(admin, {_id: 'v'})).resolves.toBe(true)

    // nothing sells it, so it is free again once the database answers
    jest
      .mocked(mysql.createConnection)
      .mockResolvedValue({execute, destroy} as any)
    await expect(canViewVideo(viewer, {_id: 'v'})).resolves.toBe(true)
  })

  test.each([
    ['a video Sanity would refuse', sanityWorkshop()],
    ['a video Sanity knows nothing about', emptySanity],
  ])('%s is an error, not a refusal', async (_name, content) => {
    mockSanity(content)
    await expect(canViewVideo(stranger, {_id: 'v'})).rejects.toThrow(
      'Unable to check access',
    )
    // and it is asked again next time
    jest
      .mocked(mysql.createConnection)
      .mockResolvedValue({execute, destroy} as any)
    await expect(canViewVideo(admin, {_id: 'v'})).resolves.toBe(true)
    expect((await getVideoUses({_id: 'v'})).complete).toBe(true)
  })
})
