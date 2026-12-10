jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('../../lib/lesson-resource', () => ({}))
jest.mock('../../lib/module-progress', () => ({}))
jest.mock('inngest', () => ({}))
jest.mock('../trpc.server', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})

const {getSdk} = require('@skillrecordings/database')
const {getToken} = require('next-auth/jwt')
const {progressRouter} = require('./progress')

const req = {
  cookies: {
    ck_subscriber: JSON.stringify({
      id: 99,
      email_address: 'other@example.test',
    }),
    ck_subscriber_id: '99',
  },
}
const caller = () => progressRouter.createCaller({req})

beforeEach(() => jest.resetAllMocks())

it('does not read or write progress for unauthenticated cookie holders', async () => {
  jest.mocked(getToken).mockResolvedValue(null)
  await expect(caller().get()).resolves.toEqual([])
  await expect(caller().add({lessonSlug: 'test'})).resolves.toEqual({
    error: 'sign in to save progress',
  })
  await expect(caller().toggle({lessonSlug: 'test'})).resolves.toEqual({
    error: 'sign in to save progress',
  })
  expect(getSdk).not.toHaveBeenCalled()
})

it('reads progress only by the session user ID', async () => {
  jest.mocked(getToken).mockResolvedValue({sub: 'session-user'})
  const getLessonProgressForUser = jest.fn().mockResolvedValue([])
  getSdk.mockReturnValue({getLessonProgressForUser})
  await expect(caller().get()).resolves.toEqual([])
  expect(getLessonProgressForUser).toHaveBeenCalledWith('session-user')
})
