import {evaluate, parse} from 'groq-js'
import {getToken} from 'next-auth/jwt'
import {signSubscriberCookie} from '@skillrecordings/convertkit-sdk'
import {sanityClient} from '../utils/sanity-client'
import {modulesRouter} from '../trpc/routers/modules'
import {videoResourceRouter} from '../trpc/routers/video-resource'
import {createAppAbility} from '../utils/ability'
import {clearVideoUsesCache} from './video-uses'
import {
  canViewVideo,
  getVideoForViewer,
  withoutTranscripts,
} from './video-access'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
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
  lesson('ws-also-a-tip', 'v-shared-with-tip'),
  lesson('ws-also-in-tutorial', 'v-shared-with-tutorial'),
  lesson('ws-also-in-drafts', 'v-shared-with-drafts'),

  // the first lesson is free, its solution is not
  moduleDoc('workshop-2', 'workshop', ['ws2-first', 'ws2-second']),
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
  lesson('no-module', 'v-no-module'),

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
    'v-unused',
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

const toContext = ({token, subscribed, country}: Request) => {
  jest.mocked(getToken).mockResolvedValue((token as any) ?? null)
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

const savedEnv = {...process.env}
beforeEach(() => {
  clearVideoUsesCache()
  process.env.NEXTAUTH_SECRET = 'synthetic-test-secret'
  delete process.env.COURSE_BUILDER_DATABASE_URL
  delete process.env.DEFAULT_COUNTRY
  delete process.env.NEXT_PUBLIC_TUTORIALS_EMAIL_NOT_REQUIRED
  jest.mocked(sanityClient.fetch).mockReset()
  jest.mocked(sanityClient.fetch).mockImplementation(runGroq as any)
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  process.env = {...savedEnv}
  jest.restoreAllMocks()
})

const workshopViewers: ViewerName[] = [
  'buyer',
  'restricted buyer at home',
  'team member',
  ...staff,
]
const openToEveryone = [
  ['the first lesson', 'v-first'],
  ['a public lesson', 'v-public'],
  ['a tip', 'v-tip'],
  ['a talk', 'v-talk'],
  ['a book chapter', 'v-chapter'],
  ['a video used by nothing', 'v-unused'],
  ['a lesson in no module', 'v-no-module'],
  ['a paid lesson that is also a tip', 'v-shared-with-tip'],
  ['the first lesson of a tutorial', 'v-tut-first'],
  ['the first lesson of a bonus', 'v-bonus-first'],
]
const openTo: [string, string, ViewerName[]][] = [
  ['a paid lesson', 'v-paid', workshopViewers],
  ['a paid exercise', 'v-exercise', workshopViewers],
  ['a solution', 'v-solution', workshopViewers],
  ['a lesson in a section', 'v-in-section', workshopViewers],
  ['a paid lesson reused by drafts', 'v-shared-with-drafts', workshopViewers],
  ['a legacy module lesson', 'v-legacy-second', workshopViewers],
  ['an interview', 'v-interview', workshopViewers],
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
  await Promise.all([byId({}, {id: 'v-paid'}), byId({}, {id: 'v-paid'})])
  now.mockReturnValue(1_059_000)
  await byId(viewers.buyer, {id: 'v-paid'})
  expect(lookups()).toBe(1)
  now.mockReturnValue(1_061_000)
  await byId({}, {id: 'v-paid'})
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
      id,
    )
    return jest.mocked(sanityClient.fetch).mock.calls.length
  }
  expect(await count(viewers.stranger, 'v-paid')).toBe(1)
  expect(await count(viewers.admin, 'v-paid')).toBe(1)
  expect(await count(viewers.buyer, 'v-first')).toBe(1)
  expect(await count(viewers.buyer, 'v-paid')).toBe(3)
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

test('checks every copy of one recording together', async () => {
  const viewer = {subscribed: false, country: 'US'}
  await expect(canViewVideo(viewer, 'v-unused')).resolves.toBe(true)
  await expect(canViewVideo(viewer, 'v-unused', 'v-paid')).resolves.toBe(false)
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
  }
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
