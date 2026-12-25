import * as mysql from 'mysql2/promise'
import {sanityClient} from '../utils/sanity-client'
import {getLesson} from './lesson-resource'
import {getListedLessonId, getModule, getModuleStructure} from './modules'
import {withCourseDatabase} from './course-database'
import {getSection} from './sections'
import {modulesRouter} from '../trpc/routers/modules'

jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('mysql2/promise', () => ({createConnection: jest.fn()}))
jest.mock('../utils/sanity-client', () => ({sanityClient: {fetch: jest.fn()}}))
jest.mock('next-auth/jwt', () => ({getToken: async () => null}))
jest.mock('../trpc/trpc.server', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})

const stored = (id: string, type: string, fields = {}) => ({
  id,
  type,
  fields: JSON.stringify({slug: 'made-up', title: `Title ${id}`, ...fields}),
})

/** Answers by what a statement looks for: a row by slug, or its children. */
const answer = async (sql: string, [param]: string[]) => {
  if (sql.includes('$.slug')) {
    if (param !== 'made-up') return [[]]
    if (sql.includes("type = 'tutorial'")) return [[stored('t', 'tutorial')]]
    if (sql.includes("type = 'section'")) return [[stored('s', 'section')]]
    return [[stored('l', 'post')]]
  }
  if (sql.includes("type = 'section'")) {
    return [[stored('s', 'section'), stored('s2', 'section', {slug: 'last'})]]
  }
  if (sql.includes('AS sectionId')) {
    return [
      [
        {...stored('l', 'post'), sectionId: 's'},
        {...stored('l2', 'lesson', {slug: 'next'}), sectionId: 's2'},
        {...stored('l3', 'lesson', {slug: 'after'}), sectionId: 's'},
      ],
    ]
  }
  if (sql.includes("type = 'solution'")) return [[stored('x', 'solution')]]
  return [[stored('l', 'post')]]
}
const execute = jest.fn()
const destroy = jest.fn()
const isDown = () =>
  jest.mocked(mysql.createConnection).mockRejectedValue(new Error('down'))
const inSanity = (document: unknown) =>
  jest.mocked(sanityClient.fetch as jest.Mock).mockResolvedValue(document)

const savedUrl = process.env.COURSE_BUILDER_DATABASE_URL
beforeEach(() => {
  jest.clearAllMocks()
  execute.mockImplementation(answer)
  process.env.COURSE_BUILDER_DATABASE_URL = 'mysql://made-up'
  jest
    .mocked(mysql.createConnection)
    .mockResolvedValue({execute, destroy} as any)
  inSanity(null)
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  if (savedUrl === undefined) delete process.env.COURSE_BUILDER_DATABASE_URL
  else process.env.COURSE_BUILDER_DATABASE_URL = savedUrl
})

const document = {
  _id: 'in-sanity',
  _type: 'lesson',
  _updatedAt: '2024-01-01T00:00:00Z',
  title: 'In Sanity',
  slug: 'made-up',
}

describe.each<[string, (slug: string) => Promise<any>, string]>([
  ['getModule', getModule, 't'],
  ['getSection', getSection, 's'],
  ['getLesson', getLesson, 'l'],
])('%s', (name, lookUp, id) => {
  test('finds it in the course database, and lets go of it', async () => {
    expect((await lookUp('made-up'))._id).toBe(id)
    expect(sanityClient.fetch).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(destroy).toHaveBeenCalledTimes(1)
  })

  test('looks in Sanity when the course database has none', async () => {
    inSanity(document)
    expect((await lookUp('other'))._id).toBe('in-sanity')
  })

  test('uses what Sanity has while the course database is down', async () => {
    isDown()
    inSanity(document)
    expect((await lookUp('made-up'))._id).toBe('in-sanity')
  })

  test('does not call it missing while the course database is down', async () => {
    isDown()
    await expect(lookUp('made-up')).rejects.toThrow('down')
  })

  test('says it is missing when both could be read', async () => {
    const lookup = lookUp('other')
    if (name === 'getLesson') {
      await expect(lookup).rejects.toThrow('Lesson not found')
    } else {
      expect(await lookup).toBeNull()
    }
  })

  test('never connects on a site without a course database', async () => {
    delete process.env.COURSE_BUILDER_DATABASE_URL
    inSanity(document)
    expect((await lookUp('made-up'))._id).toBe('in-sanity')
    expect(mysql.createConnection).not.toHaveBeenCalled()
  })
})

test('a module comes with its sections and lessons', async () => {
  expect(await getModule('made-up')).toMatchObject({
    moduleType: 'tutorial',
    slug: {current: 'made-up'},
    sections: [
      {_id: 's', lessons: [{_id: 'l', _type: 'lesson'}, {_id: 'l3'}]},
      {_id: 's2', lessons: [{_id: 'l2'}]},
    ],
    lessons: [{_id: 'l'}, {_id: 'l3'}, {_id: 'l2'}],
  })
  // the module, its sections, and all of their lessons at once
  expect(execute).toHaveBeenCalledTimes(3)
})

test('progress can count the lessons of a course only the database has', async () => {
  expect(await getModuleStructure({slug: 'made-up'})).toMatchObject({
    _id: 't',
    slug: 'made-up',
    moduleType: 'tutorial',
    resources: [
      {_id: 's', _type: 'section', resources: [{_id: 'l'}, {_id: 'l3'}]},
      {_id: 's2', _type: 'section', resources: [{_id: 'l2'}]},
    ],
  })
  await expect(getModuleStructure({slug: 'other'})).rejects.toThrow('No module')
  isDown()
  await expect(getModuleStructure({slug: 'made-up'})).rejects.toThrow('down')
})

test.each(['public', 'private', 'unlisted'])(
  'reads a lesson that Course Builder calls %s',
  async (visibility) => {
    execute.mockImplementation(async (sql: string) => [
      [
        sql.includes("type = 'solution'")
          ? stored('x', 'solution', {visibility})
          : stored('l', 'lesson', {visibility}),
      ],
    ])
    expect(await getLesson('made-up')).toMatchObject({
      visibility,
      solution: {visibility},
    })
  },
)

describe('a database that is slow to answer', () => {
  const waited = async (ms: number) => {
    jest.useFakeTimers()
    try {
      const gaveUp = jest.fn()
      withCourseDatabase(() => new Promise(() => {})).catch(gaveUp)
      jest.advanceTimersByTime(ms)
      for (let i = 0; i < 10; i++) await Promise.resolve()
      return !gaveUp.mock.calls.length
    } finally {
      jest.useRealTimers()
    }
  }
  const savedPhase = process.env.NEXT_PHASE
  afterEach(() => {
    if (savedPhase === undefined) delete process.env.NEXT_PHASE
    else process.env.NEXT_PHASE = savedPhase
  })

  test('keeps someone on a page waiting for 3 seconds', async () => {
    delete process.env.NEXT_PHASE
    expect(await waited(2900)).toBe(true)
    expect(await waited(3100)).toBe(false)
  })

  test('has half a minute in a build', async () => {
    process.env.NEXT_PHASE = 'phase-production-build'
    expect(await waited(29000)).toBe(true)
    expect(await waited(31000)).toBe(false)
  })
})

test('names the lesson a module lists, if it can', async () => {
  expect(await getListedLessonId('made-up', 'made-up')).toBe('l')
  expect(await getListedLessonId('other', 'made-up')).toBeUndefined()
  expect(await getListedLessonId('made-up', 'other')).toBeUndefined()
  expect(await getListedLessonId('made-up')).toBeUndefined()
  // saving progress shouldn't fail because of this
  isDown()
  expect(await getListedLessonId('made-up', 'made-up')).toBeUndefined()
})

test('a page with no section asks for nothing', async () => {
  isDown()
  expect(await getSection(undefined)).toBeNull()
  expect(mysql.createConnection).not.toHaveBeenCalled()
  expect(sanityClient.fetch).not.toHaveBeenCalled()
})

describe('the rules a page asks for while the course database is down', () => {
  const context: any = {req: {headers: {}, cookies: {}}}
  const rules = (moduleSlug: string, moduleType: string) =>
    modulesRouter
      .createCaller(context)
      .rules({moduleSlug, moduleType, lessonSlug: 'made-up'})

  test('a tip is still free', async () => {
    isDown()
    inSanity({...document, _type: 'tip'})
    expect(await rules('tips', 'tip')).toContainEqual({
      action: 'view',
      subject: 'Content',
    })
  })

  test('a course that Sanity lacks is an error, not a no', async () => {
    isDown()
    await expect(rules('made-up', 'tutorial')).rejects.toThrow('down')
  })
})
