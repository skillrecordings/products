import {evaluate, parse} from 'groq-js'
import {sanityClient} from '../utils/sanity-client'
import {canViewVideo} from './video-access'
import {clearVideoUsesCache} from './video-uses'

/** What Sanity answers with. The read client around it is the real one. */
const mockFetch = jest.fn()

jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@sanity/client', () => ({
  createClient: () => ({fetch: (...args: unknown[]) => mockFetch(...args)}),
}))
jest.mock('../utils/sanity-client', () => {
  const previousToken = process.env.SANITY_API_READ_TOKEN
  process.env.SANITY_API_READ_TOKEN = 'made-up-read-token'
  const sanityClient = jest
    .requireActual('../utils/sanity-read-client')
    .createSanityReadClient({})
  if (previousToken === undefined) delete process.env.SANITY_API_READ_TOKEN
  else process.env.SANITY_API_READ_TOKEN = previousToken
  return {sanityClient}
})

const ref = (_ref: string) => ({_type: 'reference', _ref})
const video = (_id: string, muxPlaybackId = `playback-${_id}`) => ({
  _id,
  _type: 'videoResource',
  muxAsset: {muxPlaybackId},
})
const lesson = (_id: string, videoId: string) => ({
  _id,
  _type: 'lesson',
  resources: [ref(videoId)],
})
const dataset = [
  {
    _id: 'workshop',
    _type: 'module',
    moduleType: 'workshop',
    state: 'published',
    slug: {current: 'workshop'},
    resources: [ref('first'), ref('paid')],
  },
  lesson('first', 'v-first'),
  lesson('paid', 'v-paid'),
  video('v-first'),
  video('v-paid'),
  video('v-paid-copy', 'playback-v-paid'),
  {
    _id: 'product',
    _type: 'product',
    productId: 'p1',
    modules: [ref('workshop')],
  },
]

type Access = 'good' | 'blind' | 'refused'
let access: Access
/** Sanity's CDN can still hold an answer from before access was lost. */
let isCached: (query: string) => boolean
let checkFails: boolean
let now = 0

const stranger = {subscribed: false, country: 'US'}
const buyer = {
  ...stranger,
  user: {
    id: 'user',
    name: 'Test Learner',
    role: 'User',
    purchases: [
      {
        id: 'purchase',
        productId: 'p1',
        status: 'Valid',
        bulkCouponId: null,
        country: 'US',
      },
    ],
  } as any,
}
const paid = {_id: 'v-paid', muxPlaybackId: 'playback-v-paid'}
const paidCopy = {_id: 'v-paid-copy', muxPlaybackId: 'playback-v-paid'}

/** The client's own check, not a query that carries its proof with it. */
const isCheck = (query: string) => query.includes('"result": ')
const checks = () =>
  mockFetch.mock.calls.filter(([query]) => isCheck(query)).length

/** A search that finds nothing, so the client remembers a good check. */
const rememberGoodCheck = async () => {
  await sanityClient.fetch('*[_id in $ids]', {ids: []})
  expect(checks()).toBe(1)
}

beforeEach(() => {
  clearVideoUsesCache()
  // Long enough for the client to forget the last test's good check.
  now += 600_000
  jest.spyOn(Date, 'now').mockReturnValue(now)
  access = 'good'
  isCached = () => false
  checkFails = false
  mockFetch.mockReset().mockImplementation(async (query, params = {}) => {
    if (isCheck(query) && checkFails) throw new Error('timed out')
    const canRead = access === 'good' || isCached(query)
    if (!canRead && access === 'refused') {
      throw Object.assign(new Error('Unauthorized'), {statusCode: 401})
    }
    const tree = parse(query, {params})
    const documents = canRead ? dataset : []
    return (await evaluate(tree, {dataset: documents, params})).get()
  })
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

test('a buyer watches and a stranger does not', async () => {
  await expect(canViewVideo(buyer, paid)).resolves.toBe(true)
  await expect(canViewVideo(stranger, paid)).resolves.toBe(false)
  await expect(canViewVideo(stranger, paidCopy)).resolves.toBe(false)
})

describe.each(['blind', 'refused'] as const)('when access is %s', (lost) => {
  test.each([
    ['nothing is remembered', false, false],
    ['a good check is remembered', true, false],
    ['the uses are remembered', false, true],
    ['both are remembered', true, true],
  ])('a buyer gets an error, not a lock: %s', async (_name, check, uses) => {
    if (check) await rememberGoodCheck()
    if (uses) await canViewVideo(stranger, paid)
    jest.mocked(console.warn).mockClear()
    access = lost
    await expect(canViewVideo(buyer, paid)).rejects.toThrow()
    // It is a failed lookup, never logged as a buyer who was refused.
    expect(console.warn).not.toHaveBeenCalled()

    access = 'good'
    await expect(canViewVideo(buyer, paid)).resolves.toBe(true)
  })

  test('a buyer gets an error when the check fails too', async () => {
    await canViewVideo(stranger, paid)
    access = lost
    checkFails = true
    await expect(canViewVideo(buyer, paid)).rejects.toThrow()
  })

  test.each([
    ['products', 'productId in $productIds'],
    ['module products', "moduleType == 'workshop'"],
  ])(
    'a buyer gets an error when only %s are still cached',
    async (_n, part) => {
      await rememberGoodCheck()
      await canViewVideo(stranger, paid)
      access = lost
      isCached = (query) => query.includes(part)
      await expect(canViewVideo(buyer, paid)).rejects.toThrow()
    },
  )

  test('an unseen paid copy is an error, never open', async () => {
    await rememberGoodCheck()
    access = lost
    isCached = (query) => query.includes('$lessonTypes')
    await expect(canViewVideo(stranger, paidCopy)).rejects.toThrow()
    await expect(canViewVideo(buyer, paidCopy)).rejects.toThrow()
  })
})

test('ordinary views never need the extra check', async () => {
  const onlyInCourseDatabase = {_id: 'v-other', muxPlaybackId: 'playback-other'}
  const viewAll = async (viewer: typeof stranger) => {
    for (const video of [paid, paidCopy, onlyInCourseDatabase]) {
      clearVideoUsesCache()
      await canViewVideo(viewer, video)
    }
  }
  await viewAll(stranger)
  await viewAll(buyer)
  expect(checks()).toBe(0)
})
