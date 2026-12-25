/** @jest-environment node */
import {prisma} from '@skillrecordings/database'
import {getModuleProgress} from '@skillrecordings/skill-lesson/lib/module-progress'
import {inngest} from 'inngest/inngest.server'
import {getLessonIdsWithModule, getLessonWithModule} from 'lib/lessons'
import {sendTheEmail} from 'server/send-the-email'
import {lessonCompleted} from './lesson-completed'

const mockRedis = {get: jest.fn(), set: jest.fn()}
jest.mock('@upstash/redis', () => ({
  Redis: function () {
    return {
      get: (key: string) => mockRedis.get(key),
      set: (key: string, value: unknown) => mockRedis.set(key, value),
    }
  },
}))
jest.mock(
  'inngest/inngest.server',
  () => ({
    inngest: {
      createFunction: (config: unknown, _trigger: unknown, handler: unknown) =>
        Object.assign(handler as object, {config}),
      send: jest.fn(),
    },
  }),
  {virtual: true},
)
jest.mock(
  'inngest/events',
  () => ({
    EMAIL_WRITING_REQUESTED_EVENT: 'requested',
    EMAIL_WRITING_REQUEST_COMPLETED_EVENT: 'written',
  }),
  {virtual: true},
)
jest.mock('@skillrecordings/database', () => ({
  prisma: {
    lessonProgress: {findMany: jest.fn()},
    deviceAccessToken: {findFirst: jest.fn()},
  },
}))
jest.mock('@skillrecordings/skill-lesson/lib/module-progress', () => ({
  getModuleProgress: jest.fn(),
}))
jest.mock('@skillrecordings/skill-api', () => ({postToSlack: jest.fn()}))
jest.mock('@slack/web-api', () => ({WebClient: jest.fn()}))
jest.mock('lib/lessons', () => ({
  getLessonIdsWithModule: jest.fn(),
  getLessonWithModule: jest.fn(),
}))
jest.mock('server/send-the-email', () => ({sendTheEmail: jest.fn()}))
jest.mock('emails/lesson-complete-email', () => () => null)

const HOUR = 60 * 60 * 1000
const now = Date.parse('2024-01-10T12:00:00Z')
const waitForEvent = jest.fn()
const findMany = prisma.lessonProgress.findMany as jest.Mock

/** Everything they completed, as hours before the event. */
const completed = (lessons: Record<string, number>) =>
  findMany.mockResolvedValue(
    Object.entries(lessons).map(([lessonId, hours]) => ({
      lessonId,
      completedAt: new Date(now - hours * HOUR),
    })),
  )

const someone = {id: 'user', email: 'someone@example.com'}
const run = async (lessonSanityId: string, user: object = someone) =>
  await (lessonCompleted as any)({
    event: {
      ts: now,
      data: {lessonSanityId, lessonSlug: `${lessonSanityId}-slug`},
      user,
    },
    step: {
      run: async (_name: string, work: () => Promise<unknown>) => await work(),
      waitForEvent,
    },
  })

const subjects = () =>
  jest.mocked(sendTheEmail).mock.calls.map(([{Subject}]) => Subject)

beforeEach(() => {
  jest
    .mocked(getLessonIdsWithModule)
    .mockImplementation(async (ids) =>
      ids.filter((id) => id.startsWith('workshop')).sort(),
    )
  jest.mocked(getLessonWithModule).mockImplementation(async (id) => ({
    _id: id,
    slug: `${id}-slug`,
    title: id,
    section: id.startsWith('workshop') ? {slug: 'section'} : null,
    module: id.startsWith('workshop')
      ? {title: 'Workshop', slug: {current: 'workshop'}}
      : null,
  }))
  jest
    .mocked(getModuleProgress)
    .mockResolvedValue({moduleCompleted: true, lessons: []} as any)
  jest.mocked(sendTheEmail).mockResolvedValue({
    ErrorCode: 0,
    MessageID: 'sent',
  } as any)
  mockRedis.get.mockResolvedValue(null)
  waitForEvent.mockResolvedValue(null)
  completed({})
})

it('says well done for the last lesson of a workshop', async () => {
  await run('workshop-last')
  expect(subjects()).toEqual(['You finished Workshop'])
  expect(findMany).not.toHaveBeenCalled()
})

it('still does when they went on to a course database lesson', async () => {
  completed({'database-2': 0, 'database-1': 11, 'workshop-last': 22})
  await run('database-2')

  expect(subjects()).toEqual(['You finished Workshop'])
  expect(mockRedis.set).toHaveBeenCalledWith(
    'module-complete:user:workshop',
    'sent',
  )
})

it('looks only at what this person had completed by then', async () => {
  await run('database-1')
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {userId: 'user', completedAt: {lte: new Date(now)}},
      orderBy: {completedAt: 'desc'},
    }),
  )
})

it("takes the writer's answer about the lesson it was given", async () => {
  completed({'database-1': 0, 'workshop-last': 1})
  waitForEvent.mockResolvedValue({data: {subject: 'Written', body: 'Hi'}})
  await run('database-1')

  const [{data}] = jest.mocked(inngest.send).mock.calls[0] as any
  expect(data.currentLesson._id).toBe('workshop-last')
  expect(data.currentLessonSlug).toBe('workshop-last-slug')
  expect(waitForEvent.mock.calls[0][1].if).toBe(
    'event.user.id == async.user.id && async.data.lessonId == "workshop-last"',
  )
  expect(subjects()).toEqual(['Written'])
})

it('leaves lessons from before the last run alone', async () => {
  completed({'database-1': 0, 'workshop-last': 13})
  expect(await run('database-1')).toBe('lesson is in no Sanity module')
  expect(subjects()).toEqual([])
})

it('does not write twice about one workshop', async () => {
  completed({'database-1': 0, 'workshop-last': 1})
  mockRedis.get.mockImplementation(async (key) =>
    key === 'module-complete:user:workshop' ? 'sent' : null,
  )
  await run('database-1')
  expect(subjects()).toEqual([])
})

it('tries again when the content store can not be read', async () => {
  completed({'database-1': 0, 'workshop-last': 1})
  jest.mocked(getLessonIdsWithModule).mockRejectedValue(new Error('down'))
  await expect(run('database-1')).rejects.toThrow('down')
})

it('takes the last of several, and asks about all of them at once', async () => {
  completed({
    'database-2': 0,
    'workshop-b': 1,
    'database-1': 2,
    'workshop-a': 3,
  })
  await run('database-2')

  expect(getLessonIdsWithModule).toHaveBeenCalledTimes(1)
  expect(jest.mocked(getLessonWithModule).mock.calls).toEqual([
    ['database-2'],
    ['workshop-b'],
  ])
})

it('looks back as far as it waits', () => {
  expect((lessonCompleted as any).config.debounce).toEqual({
    period: '12h',
    key: 'event.user.id',
  })
})

it.each([undefined, null, ''])('does nothing for the id %p', async (id) => {
  completed({'workshop-last': 1})
  await run('database-1', {id, email: 'someone@example.com'})
  await run('workshop-last', {id, email: 'someone@example.com'})

  expect(subjects()).toEqual([])
  expect(findMany).not.toHaveBeenCalled()
  expect(getModuleProgress).not.toHaveBeenCalled()
})

it('sends nothing to someone who opted out', async () => {
  mockRedis.get.mockImplementation(async (key) =>
    key === 'unsubscribed:user:kody-the-encouragement-bot' ? 'yes' : null,
  )
  await run('workshop-last')
  completed({'workshop-last': 1})
  await run('database-1')

  expect(subjects()).toEqual([])
  expect(inngest.send).not.toHaveBeenCalled()
})

it('waits for the rest of the workshop to say it is finished', async () => {
  jest
    .mocked(getModuleProgress)
    .mockResolvedValue({moduleCompleted: false, lessons: []} as any)
  await run('workshop-last')
  expect(subjects()).toEqual([])
  expect(mockRedis.set).not.toHaveBeenCalled()
})

describe('the email about the first lesson with a solution', () => {
  beforeEach(() => {
    jest.mocked(getLessonWithModule).mockResolvedValue({
      _id: 'workshop-first',
      slug: 'workshop-first-slug',
      title: 'First',
      solution: {_key: 'solution'},
      section: {slug: 'section'},
      module: {title: 'Workshop', slug: {current: 'workshop'}},
    })
    jest
      .mocked(getModuleProgress)
      .mockResolvedValue({moduleCompleted: false, lessons: []} as any)
  })

  it('goes out', async () => {
    await run('workshop-first')
    expect(subjects()).toEqual(['You finished First'])
    expect(mockRedis.set).toHaveBeenCalledWith(
      'first-lesson:user:workshop',
      'sent',
    )
  })

  it('goes out once for a workshop', async () => {
    mockRedis.get.mockImplementation(async (key) =>
      key === 'first-lesson:user:workshop' ? 'sent' : null,
    )
    await run('workshop-first')
    expect(subjects()).toEqual([])
  })
})
