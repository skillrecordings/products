import {evaluate, parse} from 'groq-js'
import {getToken} from 'next-auth/jwt'
import {signSubscriberCookie} from '@skillrecordings/convertkit-sdk'
import {prisma} from '@skillrecordings/database'
import {sanityClient} from '../utils/sanity-client'
import {modulesRouter} from '../trpc/routers/modules'
import {videoResourceRouter} from '../trpc/routers/video-resource'
import {createAppAbility} from '../utils/ability'
import {logRefusal} from './log-refusal'
import {clearVideoUsesCache} from './video-uses'
import {getViewer} from './viewer'
import {
  canViewLesson,
  canViewVideo,
  getVideoForViewer,
  withoutTranscripts,
} from './video-access'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {purchase: {findMany: jest.fn()}, user: {findUnique: jest.fn()}},
}))
jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('../utils/sanity-client', () => ({sanityClient: {fetch: jest.fn()}}))
jest.mock('../trpc/trpc.server', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})

const ref = (_ref: string) => ({_type: 'reference', _ref})
const video = (_id: string, fields = {}) => ({
  _id,
  _type: 'videoResource',
  duration: 60,
  castingwords: {transcript: `words of ${_id}`},
  muxAsset: {muxPlaybackId: `playback-${_id}`},
  poster: `https://images.example.test/${_id}.png`,
  ...fields,
})
const lesson = (_id: string, videoId: string, fields = {}) => ({
  _id,
  _type: 'lesson',
  _updatedAt: '2024-01-01T00:00:00Z',
  title: _id,
  slug: {current: _id},
  resources: [ref(videoId)],
  ...fields,
})
const moduleDoc = (
  _id: string,
  moduleType: string,
  children: string[],
  fields = {},
) => ({
  _id,
  _type: 'module',
  moduleType,
  title: _id,
  state: 'published',
  slug: {current: _id},
  resources: children.map(ref),
  ...fields,
})

const dataset = [
  // a workshop with lessons of its own and a section
  moduleDoc('workshop', 'workshop', [
    'ws-first',
    'ws-paid',
    'ws-public',
    'ws-exercise',
    'ws-also-a-tip',
    'ws-also-in-tutorial',
    'ws-also-in-drafts',
    'ws-public-solution',
    'ws-section',
  ]),
  {
    _id: 'ws-section',
    _type: 'section',
    title: 'Section',
    slug: {current: 'ws-section'},
    resources: [ref('ws-in-section')],
  },
  lesson('ws-first', 'v-first'),
  lesson('ws-paid', 'v-paid', {visibility: 'paid'}),
  lesson('ws-public', 'v-public', {visibility: 'public'}),
  lesson('ws-in-section', 'v-in-section'),
  lesson('ws-exercise', 'v-exercise', {
    _type: 'exercise',
    resources: [
      ref('v-exercise'),
      {
        _type: 'solution',
        _key: 's1',
        title: 'Solution',
        slug: {current: 'solution'},
        resources: [ref('v-solution')],
      },
    ],
  }),
  lesson('ws-public-solution', 'v-none', {
    _type: 'exercise',
    resources: [
      ref('v-none'),
      {_type: 'solution', _key: 's4', visibility: 'public', resources: []},
    ],
  }),
  lesson('ws-also-a-tip', 'v-shared-with-tip'),
  lesson('ws-also-in-tutorial', 'v-shared-with-tutorial'),
  lesson('ws-also-in-drafts', 'v-shared-with-drafts'),

  // the first lesson is free, its solution is not
  moduleDoc('workshop-2', 'workshop', [
    'ws2-first',
    'ws2-second',
    'ws2-chapter-copy',
    'ws2-tip-copy',
  ]),
  lesson('ws2-first', 'v-ws2-first', {
    _type: 'exercise',
    resources: [
      ref('v-ws2-first'),
      {
        _type: 'solution',
        _key: 's2',
        title: 'Solution',
        slug: {current: 'solution'},
        resources: [ref('v-ws2-first-solution')],
      },
    ],
  }),
  lesson('ws2-second', 'v-ws2-second'),

  moduleDoc('bonus', 'bonus', ['bonus-first', 'bonus-second']),
  lesson('bonus-first', 'v-bonus-first'),
  lesson('bonus-second', 'v-bonus-second'),

  moduleDoc('tutorial', 'tutorial', ['tut-first', 'tut-second', 'tut-shared']),
  lesson('tut-first', 'v-tut-first'),
  lesson('tut-second', 'v-tut-second'),
  lesson('tut-shared', 'v-shared-with-tutorial'),

  // drafts reuse a sold video: as a free first lesson, and in a tutorial
  moduleDoc('draft-workshop', 'workshop', ['dw-first'], {state: 'draft'}),
  lesson('dw-first', 'v-shared-with-drafts'),
  moduleDoc('draft-tutorial', 'tutorial', ['dt-first'], {state: 'draft'}),
  lesson('dt-first', 'v-shared-with-drafts'),
  moduleDoc('drafts.workshop', 'tutorial', ['ws-paid']),
  {...lesson('tip-draft', 'v-paid'), _type: 'tip', state: 'draft'},

  moduleDoc('legacy', 'legacy-module', ['legacy-first', 'legacy-second']),
  lesson('legacy-first', 'v-legacy-first'),
  lesson('legacy-second', 'v-legacy-second'),

  // two modules with one slug: the page reads whichever comes first
  moduleDoc('twin-old', 'workshop', [], {slug: {current: 'twin'}}),
  moduleDoc('twin-new', 'workshop', ['twin-first', 'twin-second'], {
    slug: {current: 'twin'},
  }),
  lesson('twin-first', 'v-twin-first'),
  lesson('twin-second', 'v-twin-second'),

  moduleDoc('expert-interviews-module', 'workshop', []),
  {...lesson('interview', 'v-interview'), _type: 'interview'},

  moduleDoc('chapter', 'chapter', ['chapter-lesson']),
  lesson('chapter-lesson', 'v-chapter'),

  {...lesson('tip', 'v-tip'), _type: 'tip', state: 'published'},
  {...lesson('tip-shared', 'v-shared-with-tip'), _type: 'tip'},
  {...lesson('talk', 'v-talk'), _type: 'talk', state: 'published'},
  lesson('no-module', 'v-no-module', {visibility: 'public'}),
  // tips that are not out yet, one with a video that left a course
  {...lesson('tip-new', 'v-tip-new'), _type: 'tip', state: 'processing'},
  lesson('no-module-tip-new', 'v-no-module-tip-new'),
  {...lesson('tip-new-2', 'v-no-module-tip-new'), _type: 'tip', state: 'draft'},
  lesson('no-module-tip', 'v-no-module-tip'),
  {...lesson('tip-2', 'v-no-module-tip'), _type: 'tip', state: 'published'},
  lesson('no-module-solution', 'v-none', {
    _type: 'exercise',
    resources: [
      {_type: 'solution', _key: 's3', resources: [ref('v-no-module-solution')]},
    ],
  }),
  {
    _id: 'section-no-module',
    _type: 'section',
    slug: {current: 'section-no-module'},
    resources: [ref('in-section-no-module')],
  },
  lesson('in-section-no-module', 'v-section-no-module', {_type: 'explainer'}),
  {
    ...lesson('interview-elsewhere', 'v-interview-elsewhere'),
    _type: 'interview',
  },
  moduleDoc('other-interviews', 'workshop', ['x', 'interview-elsewhere']),
  lesson('drafts.ws-paid', 'v-paid', {visibility: 'public'}),
  lesson('versions.r1.ws-paid', 'v-paid', {visibility: 'public'}),

  // two lessons and two sections with one slug, in different modules
  moduleDoc('course-a', 'workshop', ['a-first', 'a-section']),
  lesson('a-first', 'v-a-first'),
  {
    _id: 'a-section',
    _type: 'section',
    title: 'Goodbye',
    slug: {current: 'goodbye'},
    resources: [ref('a-goodbye')],
  },
  lesson('a-goodbye', 'v-a-goodbye', {slug: {current: 'goodbye'}}),
  moduleDoc('course-b', 'workshop', ['b-section']),
  {
    _id: 'b-section',
    _type: 'section',
    title: 'Goodbye',
    slug: {current: 'goodbye'},
    resources: [ref('b-goodbye')],
  },
  lesson('b-goodbye', 'v-b-goodbye', {
    slug: {current: 'goodbye'},
    visibility: 'public',
  }),

  // the same recording, stored more than once
  video('v-paid-copy', {muxAsset: {muxPlaybackId: 'playback-v-paid'}}),
  video('v-chapter-copy', {muxAsset: {muxPlaybackId: 'playback-v-chapter'}}),
  lesson('ws2-chapter-copy', 'v-chapter-copy'),
  video('v-tip-copy', {muxAsset: {muxPlaybackId: 'playback-v-tip'}}),
  // a speaker's page finds this one by its slug
  video('v-conference', {slug: {current: 'conf-interview-someone'}}),
  video('v-unused-slug', {slug: {current: 'about-conf-interview-someone'}}),
  lesson('ws2-tip-copy', 'v-tip-copy'),

  ...[
    'v-first',
    'v-paid',
    'v-public',
    'v-in-section',
    'v-exercise',
    'v-solution',
    'v-shared-with-tip',
    'v-shared-with-tutorial',
    'v-shared-with-drafts',
    'v-ws2-first',
    'v-ws2-first-solution',
    'v-ws2-second',
    'v-bonus-first',
    'v-bonus-second',
    'v-tut-first',
    'v-tut-second',
    'v-legacy-first',
    'v-legacy-second',
    'v-twin-first',
    'v-twin-second',
    'v-interview',
    'v-chapter',
    'v-tip',
    'v-talk',
    'v-no-module',
    'v-tip-new',
    'v-no-module-tip-new',
    'v-no-module-tip',
    'v-no-module-solution',
    'v-section-no-module',
    'v-interview-elsewhere',
    'v-a-goodbye',
    'v-b-goodbye',
    'v-unused',
    'drafts.v-paid',
    'versions.r1.v-paid',
  ].map((id) => video(id)),

  {
    _id: 'product-1',
    _type: 'product',
    productId: 'p1',
    modules: [
      ref('workshop'),
      ref('bonus'),
      ref('legacy'),
      ref('twin-old'),
      ref('expert-interviews-module'),
    ],
  },
  {
    _id: 'product-2',
    _type: 'product',
    productId: 'p2',
    modules: [ref('workshop-2')],
  },
]

const runGroq = async (query: string, params: Record<string, unknown> = {}) =>
  await (await evaluate(parse(query, {params}), {dataset, params})).get()

const purchase = (fields = {}) => ({
  id: 'purchase',
  productId: 'p1',
  status: 'Valid',
  bulkCouponId: null,
  country: 'US',
  ...fields,
})
const user = (purchases: unknown[] = [], fields = {}) => ({
  id: 'user',
  name: 'Test Learner',
  email: 'learner@example.test',
  role: 'User',
  purchases,
  ...fields,
})
type Request = {token?: unknown; subscribed?: boolean; country?: string}

const viewers = {
  stranger: {},
  subscriber: {subscribed: true},
  'signed in, no purchase': {token: user()},
  buyer: {token: user([purchase()])},
  'buyer of another product': {token: user([purchase({productId: 'p2'})])},
  'refunded buyer': {token: user([purchase({status: 'Refunded'})])},
  'restricted buyer at home': {
    token: user([purchase({status: 'Restricted', country: 'IN'})]),
    country: 'IN',
  },
  'restricted buyer abroad': {
    token: user([purchase({status: 'Restricted', country: 'IN'})]),
    country: 'US',
  },
  'team owner without a seat': {
    token: user([purchase({bulkCouponId: 'bulk'})]),
  },
  // a claimed seat is a purchase of its own, linked to the bulk one
  'team member': {
    token: user([purchase({redeemedBulkCouponId: 'bulk'})]),
  },
  admin: {token: user([], {role: 'ADMIN'})},
  contributor: {token: user([], {role: 'Contributor'})},
} satisfies Record<string, Request>
type ViewerName = keyof typeof viewers
const everyone = Object.keys(viewers) as ViewerName[]
const staff: ViewerName[] = ['admin', 'contributor']
const signedInOrSubscribed = everyone.filter((name) => name !== 'stranger')

const readPurchases = prisma.purchase.findMany as jest.Mock
const readUser = prisma.user.findUnique as jest.Mock

/** Like the database: a field that nobody asked for isn't in the answer. */
const onlySelected =
  (rows?: unknown[]) =>
  async ({select}: {select: Record<string, unknown>}) =>
    rows?.map((row) =>
      Object.fromEntries(
        Object.entries(row as object).filter(([field]) => select[field]),
      ),
    )

const toContext = ({token, subscribed, country}: Request) => {
  jest.mocked(getToken).mockResolvedValue((token as any) ?? null)
  // The database agrees with the cookie, unless a test says otherwise.
  readPurchases.mockImplementation(onlySelected((token as any)?.purchases))
  readUser.mockResolvedValue({roles: (token as any)?.role})
  return {
    req: {
      headers: country ? {'x-vercel-ip-country': country} : {},
      cookies: subscribed
        ? {ck_subscriber: signSubscriberCookie('synthetic-test-secret')}
        : {},
    },
    res: {setHeader: jest.fn()},
  } as any
}
const byId = (request: Request, input: any) =>
  videoResourceRouter.createCaller(toContext(request)).byId(input)
const whoCanWatch = async (id: string) => {
  const allowed: ViewerName[] = []
  for (const name of everyone) {
    if ((await byId(viewers[name], {id})).muxPlaybackId) allowed.push(name)
  }
  return allowed
}

const whoCanRead = async (id: string, isSolution = false) => {
  const allowed: ViewerName[] = []
  for (const name of everyone) {
    const viewer = await getViewer(toContext(viewers[name]).req)
    if (await canViewLesson(viewer, {id, isSolution})) allowed.push(name)
  }
  return allowed
}

const savedEnv = {...process.env}
beforeEach(() => {
  clearVideoUsesCache()
  process.env.NEXTAUTH_SECRET = 'synthetic-test-secret'
  delete process.env.COURSE_BUILDER_DATABASE_URL
  delete process.env.DEFAULT_COUNTRY
  delete process.env.NEXT_PUBLIC_TUTORIALS_EMAIL_NOT_REQUIRED
  process.env.NEXT_PUBLIC_UNUSED_VIDEOS_FOR_STAFF = 'true'
  jest.mocked(sanityClient.fetch).mockReset()
  jest.mocked(sanityClient.fetch).mockImplementation(runGroq as any)
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  process.env = {...savedEnv}
  jest.restoreAllMocks()
})

test('the staff role for a paid video comes from the database', async () => {
  const watch = async () => (await byId2({id: 'v-paid'})).muxPlaybackId
  let ctx = toContext(viewers.admin)
  const byId2 = (input: any) =>
    videoResourceRouter.createCaller(ctx).byId(input)
  expect(await watch()).toBe('playback-v-paid')

  ctx = toContext(viewers.admin)
  readUser.mockResolvedValue({roles: 'User'})
  expect(await watch()).toBeFalsy()

  ctx = toContext(viewers.admin)
  readUser.mockRejectedValue(new Error('unavailable'))
  expect(await watch()).toBeFalsy()
})

const workshopViewers: ViewerName[] = [
  'buyer',
  'restricted buyer at home',
  'team member',
  ...staff,
]
// a lesson that left its course stays open to anyone who bought something
const anyBuyer: ViewerName[] = [...workshopViewers, 'buyer of another product']
const openToEveryone = [
  ['the first lesson', 'v-first'],
  ['a public lesson', 'v-public'],
  ['a tip', 'v-tip'],
  ['a talk', 'v-talk'],
  ['a tip that is not out yet', 'v-tip-new'],
  ['a lesson in no module that is also a tip', 'v-no-module-tip'],
  ['a book chapter', 'v-chapter'],
  ['a conference interview', 'v-conference'],
  ['a paid lesson that is also a tip', 'v-shared-with-tip'],
  ['the first lesson of a tutorial', 'v-tut-first'],
  ['the first lesson of a bonus', 'v-bonus-first'],
  ['a copy of a tip in a workshop', 'v-tip-copy'],
]
const openTo: [string, string, ViewerName[]][] = [
  ['a paid lesson', 'v-paid', workshopViewers],
  ['a paid exercise', 'v-exercise', workshopViewers],
  ['a solution', 'v-solution', workshopViewers],
  ['a lesson in a section', 'v-in-section', workshopViewers],
  ['a paid lesson reused by drafts', 'v-shared-with-drafts', workshopViewers],
  ['a legacy module lesson', 'v-legacy-second', workshopViewers],
  ['an interview', 'v-interview', workshopViewers],
  [
    'an interview listed in another module',
    'v-interview-elsewhere',
    workshopViewers,
  ],
  ['a video used by nothing', 'v-unused', staff],
  ['a video used by nothing, with a slug', 'v-unused-slug', staff],
  ['a lesson in no module', 'v-no-module', anyBuyer],
  ['a solution in no module', 'v-no-module-solution', anyBuyer],
  [
    'a lesson in no module that is also a tip not out yet',
    'v-no-module-tip-new',
    anyBuyer,
  ],
  ['a lesson in a section in no module', 'v-section-no-module', anyBuyer],
  ['an unused copy of a paid lesson', 'v-paid-copy', workshopViewers],
  ['a lesson in a module with a twin', 'v-twin-second', workshopViewers],
  ['a bonus lesson', 'v-bonus-second', ['buyer', 'team member', ...staff]],
  ['another workshop', 'v-ws2-second', ['buyer of another product', ...staff]],
  [
    'the solution of a free first lesson',
    'v-ws2-first-solution',
    ['buyer of another product', ...staff],
  ],
  ['a tutorial lesson', 'v-tut-second', signedInOrSubscribed],
  [
    'a paid lesson that is also in a tutorial',
    'v-shared-with-tutorial',
    signedInOrSubscribed,
  ],
]

test.each(openToEveryone)('%s is open to everyone', async (_name, id) => {
  expect(await whoCanWatch(id)).toEqual(everyone)
})

test.each(openTo)('%s is open only to those with it', async (_n, id, who) => {
  expect((await whoCanWatch(id)).sort()).toEqual([...who].sort())
})

test('an interview in no module is open only to anyone who bought', async () => {
  // a site without the module that shows every interview
  const others = dataset.filter(({_id}) => _id !== 'expert-interviews-module')
  jest
    .mocked(sanityClient.fetch)
    .mockImplementation((async (query: string, params: any = {}) =>
      (
        await evaluate(parse(query, {params}), {dataset: others, params})
      ).get()) as any)
  expect((await whoCanWatch('v-interview')).sort()).toEqual(
    [...anyBuyer].sort(),
  )
})

test('a refusal keeps the shape and gives nothing to play or read', async () => {
  const context = toContext({})
  const caller = videoResourceRouter.createCaller(context)
  await expect(caller.byId({id: 'v-paid'})).resolves.toEqual({
    _id: 'v-paid',
    duration: 60,
    muxPlaybackId: null,
    transcript: null,
    poster: 'https://images.example.test/v-paid.png',
  })
  expect(context.res.setHeader).toHaveBeenCalledWith(
    'Cache-Control',
    'private, no-store',
  )
  await expect(byId(viewers.buyer, {id: 'v-paid'})).resolves.toEqual({
    _id: 'v-paid',
    duration: 60,
    muxPlaybackId: 'playback-v-paid',
    transcript: 'words of v-paid',
    poster: 'https://images.example.test/v-paid.png',
  })
})

test('a refusal drops a poster that names the video', async () => {
  const poster = 'https://image.mux.com/playback-v-paid/thumbnail.png'
  jest.mocked(sanityClient.fetch).mockImplementation((async (
    query: string,
    params: any,
  ) => {
    const result = await runGroq(query, params)
    return params.id && !params.lessonTypes ? {...result, poster} : result
  }) as any)
  expect(JSON.stringify(await byId({}, {id: 'v-paid'}))).not.toContain(
    'playback-v-paid',
  )
  expect(await byId(viewers.buyer, {id: 'v-paid'})).toMatchObject({poster})
})

test.each([
  {lessonSlug: 'ws-first', moduleSlug: 'workshop'},
  {moduleSlug: 'tutorial', moduleType: 'tutorial'},
  {isSolution: false, visibility: 'public', _type: 'tip'},
  {user: {role: 'ADMIN'}, subscribed: true, country: 'IN'},
  {purchasedModules: [{productId: 'p1', modules: [{_id: 'workshop'}]}]},
])('extra input never opens a paid video: %j', async (extra) => {
  for (const id of ['v-paid', 'v-solution']) {
    expect(
      (await byId({subscribed: true}, {id, ...extra})).muxPlaybackId,
    ).toBeNull()
  }
})

test('ignores an unsigned subscriber cookie', async () => {
  const context = toContext({})
  context.req.cookies = {ck_subscriber: JSON.stringify({id: 1})}
  const {byId} = videoResourceRouter.createCaller(context)
  expect((await byId({id: 'v-tut-second'})).muxPlaybackId).toBeNull()
})

test('someone who buys is not held to an earlier refusal', async () => {
  expect((await byId({}, {id: 'v-paid'})).muxPlaybackId).toBeNull()
  expect((await byId(viewers.buyer, {id: 'v-paid'})).muxPlaybackId).toBe(
    'playback-v-paid',
  )
  expect((await byId({}, {id: 'v-paid'})).muxPlaybackId).toBeNull()
})

const lookups = () =>
  jest
    .mocked(sanityClient.fetch)
    .mock.calls.filter(([, params]) => (params as any)?.lessonTypes).length

test('looks up where a video is used once a minute', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
  const id = 'v-in-section'
  await Promise.all([byId({}, {id}), byId({}, {id})])
  now.mockReturnValue(1_059_000)
  await byId(viewers.buyer, {id})
  expect(lookups()).toBe(1)
  now.mockReturnValue(1_061_000)
  await byId({}, {id})
  expect(lookups()).toBe(2)
})

test('counts the queries each viewer adds', async () => {
  const count = async (request: Request, id: string) => {
    clearVideoUsesCache()
    jest.mocked(sanityClient.fetch).mockClear()
    await canViewVideo(
      {
        user: request.token as any,
        subscribed: false,
        country: 'US',
      },
      {_id: id, muxPlaybackId: `playback-${id}`},
    )
    return jest.mocked(sanityClient.fetch).mock.calls.length
  }
  // where it is used and which other videos are the same recording
  expect(await count(viewers.stranger, 'v-in-section')).toBe(2)
  expect(await count(viewers.admin, 'v-in-section')).toBe(2)
  expect(await count(viewers.buyer, 'v-first')).toBe(2)
  // and what they bought
  expect(await count(viewers.buyer, 'v-in-section')).toBe(4)
})

test('a failed lookup is an error to retry, and is not remembered', async () => {
  let isDown = true
  jest.mocked(sanityClient.fetch).mockImplementation((async (
    query: string,
    params: any,
  ) => {
    if (isDown && params.lessonTypes) throw new Error('Sanity is down')
    return await runGroq(query, params)
  }) as any)
  await expect(byId(viewers.buyer, {id: 'v-paid'})).rejects.toThrow(
    'Unable to check access',
  )
  await expect(
    getVideoForViewer(toContext(viewers.buyer).req, 'v-paid'),
  ).resolves.toBeNull()

  isDown = false
  expect((await byId(viewers.buyer, {id: 'v-paid'})).muxPlaybackId).toBe(
    'playback-v-paid',
  )
  await expect(
    getVideoForViewer(toContext(viewers.buyer).req, 'v-paid'),
  ).resolves.toMatchObject({muxPlaybackId: 'playback-v-paid'})
  await expect(
    getVideoForViewer(toContext({}).req, 'v-paid'),
  ).resolves.toBeNull()
})

test('content that can no longer be read opens and locks nothing', async () => {
  const lostAccess = async (query: string, params: any) =>
    params.id && !params.lessonTypes
      ? await runGroq(query, params)
      : (await evaluate(parse(query, {params}), {dataset: [], params})).get()
  jest.mocked(sanityClient.fetch).mockImplementation(lostAccess as any)
  for (const id of ['v-unused', 'v-paid', 'v-no-module', 'v-first']) {
    for (const viewer of [viewers.stranger, viewers.buyer, viewers.admin]) {
      await expect(byId(viewer, {id})).rejects.toThrow('Unable to check access')
    }
  }

  // and it is asked again as soon as the content is back
  jest.mocked(sanityClient.fetch).mockImplementation(runGroq as any)
  expect((await byId({}, {id: 'v-first'})).muxPlaybackId).not.toBeNull()
  expect((await byId({}, {id: 'v-paid'})).muxPlaybackId).toBeNull()
})

test('a paid copy never closes a video that is shown openly', async () => {
  expect(await whoCanWatch('v-chapter')).toEqual(everyone)
  expect(await whoCanWatch('v-tip')).toEqual(everyone)
})

test.each(['drafts.v-paid', 'versions.r1.v-paid', 'DRAFTS.v-paid'])(
  '%s is refused before anything is read',
  async (id) => {
    await expect(byId(viewers.admin, {id})).rejects.toThrow('not found')
    await expect(
      canViewVideo({subscribed: false, country: 'US'}, {_id: id}),
    ).resolves.toBe(false)
    expect(sanityClient.fetch).not.toHaveBeenCalled()
  },
)

// Only the exact word turns the rule on.
test.each([undefined, '', 'false', '1', 'TRUE', ' true'])(
  'a video used by nothing is open on a site with the setting %j',
  async (setting) => {
    if (setting === undefined)
      delete process.env.NEXT_PUBLIC_UNUSED_VIDEOS_FOR_STAFF
    else process.env.NEXT_PUBLIC_UNUSED_VIDEOS_FOR_STAFF = setting
    jest.mocked(console.warn).mockClear()
    expect(await whoCanWatch('v-unused')).toEqual(everyone)
    expect(console.warn).toHaveBeenCalledWith(
      '[canViewVideo] open: v-unused is used by nothing',
    )
  },
)

test('says which videos it left open or locked without a module', async () => {
  const logged = async (id: string, request: Request = {}) => {
    jest.mocked(console.warn).mockClear()
    await byId(request, {id})
    return jest.mocked(console.warn).mock.calls.map(([line]) => line)
  }
  expect(await logged('v-unused')).toEqual([
    '[canViewVideo] locked: v-unused is used by nothing',
  ])
  expect(await logged('v-unused', viewers.admin)).toEqual([])
  expect(await logged('v-unused', viewers.buyer)).toEqual([
    '[canViewVideo] locked: v-unused is used by nothing',
    '[canViewVideo] refused owner: video=v-unused modules=none products=p1 reason=used-by-nothing',
  ])
  expect(await logged('v-conference')).toEqual([])
  expect(await logged('v-no-module')).toEqual([
    '[canViewVideo] locked: v-no-module is only in lessons with no module',
  ])
  expect(await logged('v-no-module', viewers.admin)).toEqual([])
  expect(await logged('v-paid')).toEqual([])
  expect(await logged('v-tip')).toEqual([])
})

describe('the log line for a refusal', () => {
  const refusals = async (request: Request, id = 'v-paid') => {
    jest.mocked(console.warn).mockClear()
    expect((await byId(request, {id})).muxPlaybackId).toBeNull()
    return jest
      .mocked(console.warn)
      .mock.calls.map(([line]) => String(line))
      .filter((line) => line.includes('refused'))
  }
  const line = (who: string, facts: string) => [
    `[canViewVideo] refused ${who}: video=v-paid modules=workshop ${facts}`,
  ]

  test.each<[ViewerName, string, string]>([
    ['buyer of another product', 'owner', 'not-in-their-products'],
    ['restricted buyer abroad', 'owner', 'region'],
    ['team owner without a seat', 'owner', 'unclaimed-seat'],
    ['refunded buyer', 'signed in', 'refunded'],
    ['signed in, no purchase', 'signed in', 'no-purchase'],
  ])('%s: refused %s, %s', async (name, who, reason) => {
    const products = {
      'buyer of another product': 'p2',
      'refunded buyer': 'none',
      'signed in, no purchase': 'none',
    }[name as string]
    expect(await refusals(viewers[name])).toEqual(
      line(who, `products=${products || 'p1'} reason=${reason}`),
    )
  })

  test('says nothing about someone who is signed out', async () => {
    expect(await refusals(viewers.stranger)).toEqual([])
    expect(await refusals(viewers.subscriber)).toEqual([])
  })

  test('says nothing when the video plays', async () => {
    for (const name of workshopViewers) {
      await byId(viewers[name], {id: 'v-paid'})
    }
    expect(console.warn).not.toHaveBeenCalled()
  })

  test('stands out when their own product includes the module', async () => {
    // a session that left out a field the rules read
    const {bulkCouponId, ...incomplete} = purchase()
    expect(await refusals({token: user([incomplete])})).toEqual(
      line('owner of this module', 'products=p1 reason=unexplained'),
    )
    // another purchase that is rightly refused doesn't hide it
    expect(
      await refusals({
        token: user([purchase({status: 'Refunded'}), incomplete]),
      }),
    ).toEqual(line('owner of this module', 'products=p1 reason=unexplained'))
  })

  test('stands out when their product lists a module of the same name', () => {
    logRefusal({
      viewer: {user: user([purchase()]), subscribed: false, country: 'US'},
      videoId: 'v-paid',
      uses: [
        {
          modules: [
            {
              _id: 'new-id',
              moduleType: 'workshop',
              slug: {current: 'workshop'},
              sameSlugIds: [],
            },
          ],
        } as any,
      ],
      purchasedModules: [
        {productId: 'p1', modules: [{_id: 'old-id', slug: 'workshop'}]},
      ],
    })
    expect(console.warn).toHaveBeenCalledWith(
      '[canViewVideo] refused owner of this module: video=v-paid modules=new-id products=p1 reason=unexplained',
    )
  })

  test('says when a product they own lists nothing', async () => {
    expect(
      await refusals({token: user([purchase({productId: 'p-gone'})])}),
    ).toEqual(line('owner', 'products=p-gone reason=product-lists-no-modules'))
  })

  test('restricted purchases never include a bonus', async () => {
    expect(
      await refusals(viewers['restricted buyer at home'], 'v-bonus-second'),
    ).toEqual([
      '[canViewVideo] refused owner: video=v-bonus-second modules=bonus products=p1 reason=region',
    ])
  })

  test('covers a video whose lesson is in no module', async () => {
    const {bulkCouponId, ...incomplete} = purchase()
    for (const [request, who, products, reason] of [
      [viewers['restricted buyer abroad'], 'owner', 'p1', 'region'],
      [viewers['team owner without a seat'], 'owner', 'p1', 'unclaimed-seat'],
      [viewers['refunded buyer'], 'signed in', 'none', 'refunded'],
      [viewers['signed in, no purchase'], 'signed in', 'none', 'no-purchase'],
      [{token: user([incomplete])}, 'owner', 'p1', 'unexplained'],
    ] as const) {
      expect(await refusals(request, 'v-no-module')).toEqual([
        `[canViewVideo] refused ${who}: video=v-no-module modules=none products=${products} reason=${reason}`,
      ])
    }
  })

  test('never names the person', async () => {
    const lines = await refusals({
      token: user([purchase({productId: 'p2', id: 'purchase-id'})], {
        id: 'user-id',
      }),
    })
    expect(lines).toHaveLength(1)
    for (const secret of [
      'user-id',
      'purchase-id',
      'Test Learner',
      'learner@example.test',
    ]) {
      expect(lines[0]).not.toContain(secret)
    }
  })

  test('a failed lookup is not a refusal', async () => {
    jest.mocked(sanityClient.fetch).mockImplementation((async (
      query: string,
      params: any,
    ) => {
      if (params.lessonTypes) throw new Error('Sanity is down')
      return await runGroq(query, params)
    }) as any)
    await expect(byId(viewers.buyer, {id: 'v-paid'})).rejects.toThrow()
    expect(console.warn).not.toHaveBeenCalled()
  })

  test('a log that fails changes nothing', async () => {
    jest.mocked(console.warn).mockImplementation(() => {
      throw new Error('the log is full')
    })
    expect(await whoCanWatch('v-paid')).toEqual(
      everyone.filter((name) => workshopViewers.includes(name)),
    )
    // nor does a purchase it can't read
    expect(() =>
      logRefusal({
        viewer: {
          user: {purchases: 'broken'},
          subscribed: false,
          country: 'US',
        } as any,
        videoId: 'v-paid',
        uses: [],
      }),
    ).not.toThrow()
    // nor a use it can't read
    expect(() =>
      logRefusal({
        viewer: {user: user([purchase()]), subscribed: false, country: 'US'},
        videoId: 'v-paid',
        uses: [{modules: null} as any],
      }),
    ).not.toThrow()
  })
})

test('the page rules read the lesson its own module lists', async () => {
  const canView = async (moduleSlug: string) => {
    const rules = await modulesRouter
      .createCaller(toContext({}))
      .rules({moduleSlug, lessonSlug: 'goodbye', sectionSlug: 'goodbye'})
    return createAppAbility(rules).can('view', 'Content')
  }
  // only the lesson in the second course is public
  expect(await canView('course-a')).toBe(false)
  expect(await canView('course-b')).toBe(true)
  expect((await byId({}, {id: 'v-a-goodbye'})).muxPlaybackId).toBeNull()
  expect((await byId({}, {id: 'v-b-goodbye'})).muxPlaybackId).not.toBeNull()
})

test('a lesson that left its course still plays at its old address', async () => {
  for (const name of workshopViewers) {
    const rules = await modulesRouter
      .createCaller(toContext(viewers[name]))
      .rules({moduleSlug: 'workshop', lessonSlug: 'in-section-no-module'})
    expect(createAppAbility(rules).can('view', 'Content')).toBe(true)
    expect(
      (await byId(viewers[name], {id: 'v-section-no-module'})).muxPlaybackId,
    ).toBe('playback-v-section-no-module')
  }
})

test('agrees with the rules the page asks for', async () => {
  const pages: [string, string, string, string?, boolean?][] = [
    ['v-first', 'workshop', 'ws-first'],
    ['v-paid', 'workshop', 'ws-paid'],
    ['v-public', 'workshop', 'ws-public'],
    ['v-exercise', 'workshop', 'ws-exercise'],
    ['v-solution', 'workshop', 'ws-exercise', undefined, true],
    ['v-in-section', 'workshop', 'ws-in-section', 'ws-section'],
    ['v-ws2-first-solution', 'workshop-2', 'ws2-first', undefined, true],
    ['v-bonus-first', 'bonus', 'bonus-first'],
    ['v-bonus-second', 'bonus', 'bonus-second'],
    ['v-legacy-second', 'legacy', 'legacy-second'],
    ['v-twin-second', 'twin', 'twin-second'],
    ['v-interview', 'expert-interviews-module', 'interview'],
    ['v-tut-first', 'tutorial', 'tut-first'],
    ['v-tut-second', 'tutorial', 'tut-second'],
  ]
  for (const [id, moduleSlug, lessonSlug, sectionSlug, isSolution] of pages) {
    const allowed: ViewerName[] = []
    for (const name of everyone) {
      const rules = await modulesRouter
        .createCaller(toContext(viewers[name]))
        .rules({moduleSlug, lessonSlug, sectionSlug, isSolution})
      if (createAppAbility(rules).can('view', 'Content')) allowed.push(name)
    }
    expect([id, await whoCanWatch(id)]).toEqual([id, allowed])
    expect([id, await whoCanRead(lessonSlug, isSolution)]).toEqual([
      id,
      allowed,
    ])
  }
})

describe('the text of a lesson', () => {
  test('is not opened by what else shows its video', async () => {
    // a tip and a tutorial show the videos of two paid lessons
    expect(await whoCanWatch('v-shared-with-tip')).toEqual(everyone)
    expect((await whoCanRead('ws-also-a-tip')).sort()).toEqual(
      [...workshopViewers].sort(),
    )
    expect((await whoCanRead('ws-also-in-tutorial')).sort()).toEqual(
      [...workshopViewers].sort(),
    )
    expect(await whoCanRead('tut-shared')).toEqual(signedInOrSubscribed)
  })

  test('and of its solution are decided apart', async () => {
    expect((await whoCanRead('ws-public-solution')).sort()).toEqual(
      [...workshopViewers].sort(),
    )
    expect(await whoCanRead('ws-public-solution', true)).toEqual(everyone)
  })

  test('is found by the id of the lesson, not by its slug', async () => {
    const viewer = await getViewer(toContext(viewers.admin).req)
    expect(await canViewLesson(viewer, {id: 'a-goodbye'})).toBe(true)
    // a slug that two lessons share
    await expect(canViewLesson(viewer, {id: 'goodbye'})).rejects.toThrow(
      'Unable to check access',
    )
  })

  test('is looked up once a minute', async () => {
    const viewer = await getViewer(toContext(viewers.stranger).req)
    jest.mocked(sanityClient.fetch).mockClear()
    await canViewLesson(viewer, {id: 'ws-paid'})
    await canViewLesson(viewer, {id: 'ws-paid'})
    expect(sanityClient.fetch).toHaveBeenCalledTimes(1)
  })

  test('needs no video', async () => {
    const withoutVideos = dataset.filter(({_type}) => _type !== 'videoResource')
    jest.mocked(sanityClient.fetch).mockImplementation((async (
      query: string,
      params: any = {},
    ) =>
      (
        await evaluate(parse(query, {params}), {
          dataset: withoutVideos.map((doc: any) =>
            doc._id === 'ws-paid' ? {...doc, resources: []} : doc,
          ),
          params,
        })
      ).get()) as any)
    expect((await whoCanRead('ws-paid')).sort()).toEqual(
      [...workshopViewers].sort(),
    )
  })

  test('of a lesson that left its course is for anyone who bought', async () => {
    expect((await whoCanRead('no-module')).sort()).toEqual([...anyBuyer].sort())
  })

  test('of a draft copy is for nobody', async () => {
    expect(await whoCanRead('drafts.ws-paid')).toEqual([])
    expect(await whoCanRead('versions.r1.ws-paid')).toEqual([])
  })

  test('is an error to retry when nothing says who it is for', async () => {
    const viewer = {subscribed: false, country: 'US'}
    await expect(canViewLesson(viewer, {id: 'missing'})).rejects.toThrow(
      'Unable to check access',
    )
    // this one has no solution
    await expect(
      canViewLesson(viewer, {id: 'ws-paid', isSolution: true}),
    ).rejects.toThrow('Unable to check access')

    clearVideoUsesCache()
    ;(sanityClient.fetch as jest.Mock).mockRejectedValue(new Error('down'))
    await expect(canViewLesson(viewer, {id: 'ws-paid'})).rejects.toThrow(
      'Unable to check access',
    )
  })

  test('says so in the log when an owner is refused', async () => {
    const refunded = await getViewer(toContext(viewers['refunded buyer']).req)
    expect(await canViewLesson(refunded, {id: 'ws-paid'})).toBe(false)
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringMatching(/refused .*video=lesson:ws-paid .*reason=refunded/),
    )
  })
})

describe('purchases that changed after the cookie was made', () => {
  const canView = async (context: any, lessonSlug = 'ws-paid') => {
    const rules = await modulesRouter
      .createCaller(context)
      .rules({moduleSlug: 'workshop', lessonSlug})
    return createAppAbility(rules).can('view', 'Content')
  }
  /** What the page, the video and the text each say. */
  const answers = async (cookie: Request, now: unknown[]) => {
    const context = toContext(cookie)
    readPurchases.mockImplementation(onlySelected(now))
    const video = await videoResourceRouter
      .createCaller(context)
      .byId({id: 'v-paid'})
    const viewer = await getViewer(context.req)
    return [
      await canView(context),
      video.muxPlaybackId !== null,
      video.transcript !== null,
      await canViewLesson(viewer, {id: 'ws-paid'}),
      (await getVideoForViewer(context.req, 'v-paid')) !== null,
    ]
  }
  const all = (answer: boolean) => Array(5).fill(answer)

  test.each<[string, unknown[], boolean]>([
    ['refunded', [purchase({status: 'Refunded'})], false],
    ['moved to somebody else', [], false],
    ['moved into a team', [purchase({bulkCouponId: 'bulk'})], false],
    ['for another product', [purchase({productId: 'p2'})], false],
    ['still theirs', [purchase()], true],
  ])('an old cookie with a purchase that is %s', async (_n, now, answer) => {
    expect(await answers(viewers.buyer, now)).toEqual(all(answer))
  })

  test('a purchase made a moment ago opens the lesson at once', async () => {
    expect(
      await answers(viewers['signed in, no purchase'], [purchase()]),
    ).toEqual(all(true))
    expect(
      await answers(viewers['refunded buyer'], [
        purchase({status: 'Refunded'}),
        purchase(),
      ]),
    ).toEqual(all(true))
  })

  test('a regional purchase still opens only in its own country', async () => {
    const regional = [purchase({status: 'Restricted', country: 'IN'})]
    const token = user([purchase()])
    expect(await answers({token, country: 'IN'}, regional)).toEqual(all(true))
    expect(await answers({token, country: 'US'}, regional)).toEqual(all(false))
  })

  test('a lesson that left its course goes by them too', async () => {
    const watch = async (cookie: Request, now: unknown[]) => {
      const context = toContext(cookie)
      readPurchases.mockImplementation(onlySelected(now))
      const {byId} = videoResourceRouter.createCaller(context)
      return (await byId({id: 'v-no-module'})).muxPlaybackId !== null
    }
    expect(await watch(viewers.buyer, [])).toBe(false)
    expect(await watch(viewers['signed in, no purchase'], [purchase()])).toBe(
      true,
    )
  })

  test("reads nobody else's", async () => {
    readPurchases.mockClear()
    await answers(viewers.buyer, [purchase()])
    expect(readPurchases).toHaveBeenCalled()
    for (const [{where}] of readPurchases.mock.calls) {
      expect(where).toEqual({userId: 'user'})
    }
  })

  test('are read for nothing that is free, and never for staff', async () => {
    const free: [string, string, string][] = [
      ['v-first', 'workshop', 'ws-first'],
      ['v-public', 'workshop', 'ws-public'],
      ['v-tut-second', 'tutorial', 'tut-second'],
      ['v-tip', 'tip', 'tip'],
      ['v-chapter', 'chapter', 'chapter-lesson'],
    ]
    const paid: typeof free = [['v-paid', 'workshop', 'ws-paid']]
    readPurchases.mockClear()
    for (const [names, pages] of [
      [['buyer', 'signed in, no purchase'], free.slice(0, 4)],
      [staff, [...free, ...paid]],
      [
        ['stranger', 'subscriber'],
        [...free, ...paid],
      ],
    ] as [ViewerName[], typeof free][]) {
      for (const name of names) {
        for (const [id, moduleSlug, lessonSlug] of pages) {
          const context = toContext(viewers[name])
          await videoResourceRouter.createCaller(context).byId({id})
          await canViewLesson(await getViewer(context.req), {id: lessonSlug})
          await modulesRouter.createCaller(context).rules({
            moduleSlug,
            lessonSlug,
            ...(moduleSlug === 'tip' && {moduleType: 'tip'}),
          })
        }
      }
    }
    expect(readPurchases).not.toHaveBeenCalled()
  })

  test('are read once for everything one request asks', async () => {
    const context = toContext(viewers.buyer)
    readPurchases.mockClear()
    const {byId} = videoResourceRouter.createCaller(context)
    await Promise.all([
      byId({id: 'v-paid'}),
      byId({id: 'v-solution'}),
      canView(context),
      canView(context, 'ws-exercise'),
      canViewLesson(await getViewer(context.req), {id: 'ws-paid'}),
    ])
    expect(readPurchases).toHaveBeenCalledTimes(1)

    await canView(toContext(viewers.buyer))
    expect(readPurchases).toHaveBeenCalledTimes(2)
  })

  describe('when the database', () => {
    const line = (reason: string) => [
      [`[freshPurchases] not read, using the cookie: ${reason}`],
    ]
    const watch = async (request: Request, read: () => Promise<unknown>) => {
      const context = toContext(request)
      readPurchases.mockImplementation(read)
      jest.mocked(console.error).mockClear()
      const {byId} = videoResourceRouter.createCaller(context)
      const both = await Promise.all([
        byId({id: 'v-paid'}),
        byId({id: 'v-solution'}),
      ])
      return both.map(({muxPlaybackId}) => muxPlaybackId !== null)
    }

    test('fails, the cookie decides and the log names nobody', async () => {
      const fail = async () => {
        throw Object.assign(new Error('user learner@example.test: no answer'), {
          code: 'P1001',
        })
      }
      expect(await watch(viewers.buyer, fail)).toEqual([true, true])
      expect(jest.mocked(console.error).mock.calls).toEqual(line('P1001'))
      expect(await watch(viewers['refunded buyer'], fail)).toEqual([
        false,
        false,
      ])
    })

    test('takes longer than two seconds, the cookie decides', async () => {
      const started = Date.now()
      const never = () => new Promise(() => {})
      expect(await watch(viewers.buyer, never)).toEqual([true, true])
      expect(jest.mocked(console.error).mock.calls).toEqual(line('timeout'))
      // Both videos wait for the same read.
      expect(Date.now() - started).toBeGreaterThan(1900)
      expect(Date.now() - started).toBeLessThan(3500)
    })

    test('answers a little late, its answer still decides', async () => {
      const late = () =>
        new Promise((resolve) => setTimeout(() => resolve([]), 50))
      expect(await watch(viewers.buyer, late)).toEqual([false, false])
      expect(console.error).not.toHaveBeenCalled()
    })
  })
})

test('takes the words out of a lesson and its solution', () => {
  const lesson = {
    title: 'Lesson',
    transcript: 'words',
    solution: {title: 'Solution', legacyTranscript: 'more words'},
  }
  expect(withoutTranscripts(lesson)).toEqual({
    title: 'Lesson',
    transcript: null,
    solution: {title: 'Solution', legacyTranscript: null},
  })
  expect(withoutTranscripts(null)).toBeNull()
})
