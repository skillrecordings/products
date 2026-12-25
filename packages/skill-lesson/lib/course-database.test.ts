import * as mysql from 'mysql2/promise'
import {sanityClient} from '../utils/sanity-client'
import {getLesson} from './lesson-resource'
import {getListedLessonId, getModule} from './modules'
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
const execute = jest.fn(async (sql: string, [param]: string[]) => {
  if (sql.includes('$.slug')) {
    if (param !== 'made-up') return [[]]
    if (sql.includes("type = 'tutorial'")) return [[stored('t', 'tutorial')]]
    if (sql.includes("type = 'section'")) return [[stored('s', 'section')]]
    return [[stored('l', 'post')]]
  }
  if (sql.includes("type = 'section'")) return [[stored('s', 'section')]]
  if (sql.includes("type = 'solution'")) return [[stored('x', 'solution')]]
  return [[stored('l', 'post')]]
})
const destroy = jest.fn()
const isDown = () =>
  jest.mocked(mysql.createConnection).mockRejectedValue(new Error('down'))
const inSanity = (document: unknown) =>
  jest.mocked(sanityClient.fetch as jest.Mock).mockResolvedValue(document)

const savedUrl = process.env.COURSE_BUILDER_DATABASE_URL
beforeEach(() => {
  jest.clearAllMocks()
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
    sections: [{_id: 's', lessons: [{_id: 'l', _type: 'lesson'}]}],
    lessons: [{_id: 'l'}],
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
