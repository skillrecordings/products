jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('../../lib/lesson-resource', () => ({getLesson: jest.fn()}))
jest.mock('../../lib/modules', () => ({getListedLessonId: jest.fn()}))
jest.mock('../../lib/module-progress', () => ({getModuleProgress: jest.fn()}))
jest.mock('../../utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
const mockSend = jest.fn()
jest.mock('inngest', () => ({
  Inngest: jest.fn(() => ({send: (...args) => mockSend(...args)})),
}))
jest.mock('../trpc.server', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})

const {getSdk} = require('@skillrecordings/database')
const {getToken} = require('next-auth/jwt')
const {progressRouter} = require('./progress')
const {signSubscriberCookie} = require('@skillrecordings/convertkit-sdk')
const {getLesson} = require('../../lib/lesson-resource')
const {getListedLessonId} = require('../../lib/modules')
const {getModuleProgress} = require('../../lib/module-progress')
const {sanityClient} = require('../../utils/sanity-client')

const req = {
  cookies: {
    ck_subscriber: JSON.stringify({
      id: 99,
      email_address: 'other@example.test',
    }),
    ck_subscriber_id: '99',
  },
}
const signedReq = {
  cookies: {
    ...req.cookies,
    ck_subscriber: signSubscriberCookie('synthetic-test-secret'),
  },
}
const cookieVariants = [
  ['legacy', req],
  ['signed', signedReq],
]
const caller = (req) => progressRouter.createCaller({req})

const previousSecret = process.env.NEXTAUTH_SECRET
beforeEach(() => {
  jest.resetAllMocks()
  process.env.NEXTAUTH_SECRET = 'synthetic-test-secret'
})
afterEach(() => {
  if (previousSecret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = previousSecret
})

it.each(cookieVariants)(
  'does not read or write progress for unauthenticated %s cookie holders',
  async (_kind, req) => {
    jest.mocked(getToken).mockResolvedValue(null)
    await expect(caller(req).get()).resolves.toEqual([])
    await expect(caller(req).lessonSlugs()).resolves.toEqual([])
    await expect(caller(req).add({lessonSlug: 'test'})).resolves.toEqual({
      error: 'sign in to save progress',
    })
    await expect(
      caller(req).toggle({lessonSlug: 'test'}),
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    })
    await expect(caller(req).clear({lessons: []})).resolves.toBeUndefined()
    expect(getSdk).not.toHaveBeenCalled()
    expect(sanityClient.fetch).not.toHaveBeenCalled()
  },
)

it('reads progress only by the session user ID', async () => {
  jest.mocked(getToken).mockResolvedValue({sub: 'session-user'})
  const getLessonProgressForUser = jest.fn().mockResolvedValue([])
  getSdk.mockReturnValue({getLessonProgressForUser})
  await expect(caller(signedReq).get()).resolves.toEqual([])
  expect(getLessonProgressForUser).toHaveBeenCalledWith('session-user')
})

it("looks up slugs only for lessons in the session user's own progress", async () => {
  jest.mocked(getToken).mockResolvedValue({sub: 'session-user'})
  const getLessonProgressForUser = jest
    .fn()
    .mockResolvedValue([{lessonId: 'one'}, {lessonId: 'two'}])
  getSdk.mockReturnValue({getLessonProgressForUser})
  sanityClient.fetch.mockResolvedValue([{slug: 'first'}, {slug: 'second'}])
  await expect(caller(signedReq).lessonSlugs()).resolves.toEqual([
    {slug: 'first'},
    {slug: 'second'},
  ])
  expect(getLessonProgressForUser).toHaveBeenCalledWith('session-user')
  expect(sanityClient.fetch).toHaveBeenCalledWith(expect.any(String), {
    lessonIds: ['one', 'two'],
  })
})

it('adds, toggles and clears progress for the authenticated user despite a signed subscriber cookie', async () => {
  const previousEventKey = process.env.INNGEST_EVENT_KEY
  delete process.env.INNGEST_EVENT_KEY
  try {
    const userId = 'session-user'
    const lessonId = 'lesson-id'
    const lessonSlug = 'test'
    const moduleId = 'module-id'
    const lessons = [{id: lessonId, slug: lessonSlug}]
    const progress = {completedAt: null}
    const moduleProgress = {completedLessons: []}
    getToken.mockResolvedValue({sub: userId})
    getLesson.mockResolvedValue({_id: lessonId, slug: lessonSlug})
    getModuleProgress.mockResolvedValue(moduleProgress)
    const db = {
      completeLessonProgressForUser: jest.fn(),
      toggleLessonProgressForUser: jest.fn().mockResolvedValue(progress),
      clearLessonProgressForUser: jest.fn(),
    }
    getSdk.mockReturnValue(db)
    await expect(caller(signedReq).add({lessonSlug})).resolves.toBe(true)
    await expect(
      caller(signedReq).toggle({lessonSlug, moduleId}),
    ).resolves.toEqual({progress, moduleProgress})
    await expect(caller(signedReq).clear({lessons})).resolves.toBeUndefined()
    expect(db.completeLessonProgressForUser).toHaveBeenCalledWith({
      userId,
      lessonId,
    })
    expect(db.toggleLessonProgressForUser).toHaveBeenCalledWith({
      userId,
      lessonId,
      moduleId,
    })
    expect(db.clearLessonProgressForUser).toHaveBeenCalledWith({
      userId,
      lessons,
    })
    expect(getModuleProgress).toHaveBeenCalledWith({moduleId, userId})
  } finally {
    if (previousEventKey !== undefined)
      process.env.INNGEST_EVENT_KEY = previousEventKey
  }
})

it('saves progress on the lesson that the module lists', async () => {
  getToken.mockResolvedValue({sub: 'session-user'})
  getListedLessonId.mockImplementation(async (_slug, moduleSlug) =>
    moduleSlug ? `listed-by-${moduleSlug}` : undefined,
  )
  getLesson.mockImplementation(async (slug, listedId = 'first-with-slug') => ({
    _id: listedId,
    slug,
  }))
  const saved = jest.fn().mockResolvedValue({completedAt: null})
  getSdk.mockReturnValue({
    completeLessonProgressForUser: saved,
    toggleLessonProgressForUser: saved,
  })
  const lessonSlug = 'shared'
  const moduleSlug = 'workshop'

  await caller(req).add({lessonSlug, moduleSlug})
  await caller(req).toggle({lessonSlug, moduleSlug})
  // a page loaded before this change sends no module
  await caller(req).add({lessonSlug})
  expect(saved.mock.calls.map(([{lessonId}]) => lessonId)).toEqual([
    'listed-by-workshop',
    'listed-by-workshop',
    'first-with-slug',
  ])
})

describe('once progress is saved', () => {
  const progress = {completedAt: new Date(0)}
  const lessonSlug = 'lesson'
  const saved = jest.fn()
  const previousEventKey = process.env.INNGEST_EVENT_KEY
  beforeEach(() => {
    process.env.INNGEST_EVENT_KEY = 'made-up'
    getToken.mockResolvedValue({sub: 'session-user'})
    getLesson.mockResolvedValue({_id: 'lesson', slug: lessonSlug})
    getModuleProgress.mockResolvedValue({moduleCompleted: false})
    saved.mockResolvedValue(progress)
    require('inngest').Inngest.mockImplementation(() => ({send: mockSend}))
    getSdk.mockReturnValue({
      completeLessonProgressForUser: saved,
      toggleLessonProgressForUser: saved,
    })
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    if (previousEventKey === undefined) delete process.env.INNGEST_EVENT_KEY
    else process.env.INNGEST_EVENT_KEY = previousEventKey
    jest.restoreAllMocks()
  })

  it('a switch that names no module still says so', async () => {
    await expect(caller(req).toggle({lessonSlug})).resolves.toEqual({
      progress,
      moduleProgress: null,
    })
    expect(getModuleProgress).not.toHaveBeenCalled()
    expect(mockSend).toHaveBeenCalledTimes(1)
  })

  it('a module that cannot be read does not undo it', async () => {
    getModuleProgress.mockRejectedValue(new Error('No module found'))
    await expect(
      caller(req).toggle({lessonSlug, moduleSlug: 'module'}),
    ).resolves.toEqual({progress, moduleProgress: null})
    expect(mockSend).toHaveBeenCalledTimes(1)
  })

  it('an event that cannot be sent does not undo it', async () => {
    mockSend.mockRejectedValue(new Error('events are down'))
    await expect(
      caller(req).toggle({lessonSlug, moduleSlug: 'module'}),
    ).resolves.toEqual({progress, moduleProgress: {moduleCompleted: false}})
    await expect(caller(req).add({lessonSlug})).resolves.toBe(true)
  })

  it('a save that failed is still an error', async () => {
    saved.mockRejectedValue(new Error('database is down'))
    await expect(caller(req).toggle({lessonSlug})).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
    })
    await expect(caller(req).add({lessonSlug})).resolves.toEqual({
      error: 'database is down',
    })
  })
})
