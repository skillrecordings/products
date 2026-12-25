/** @jest-environment node */
import * as mysql from 'mysql2/promise'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {getExercise, getListedExercise} from './exercises'

jest.mock('mysql2/promise', () => ({createConnection: jest.fn()}))
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))

const row = (id: string, state?: string, type = 'lesson') => ({
  id,
  type,
  fields: JSON.stringify({slug: 'lesson', title: id, body: id, state}),
})
const inDatabase = (...rows: unknown[]) =>
  jest.mocked(mysql.createConnection).mockResolvedValue({
    execute: async (sql: string) => [sql.includes('$.slug') ? rows : []],
    end: async () => {},
  } as any)
const inSanity = (lesson: unknown) =>
  (sanityClient.fetch as jest.Mock).mockResolvedValue(lesson)

beforeEach(() => inSanity(null))

it('finds only published lessons by slug alone', async () => {
  inDatabase(row('draft', 'draft'))
  expect(await getExercise('lesson')).toBeNull()
  // nor when the course in the address doesn't list it
  expect(await getExercise('lesson', false, 'another')).toBeNull()
})

it('gives a course the lesson it lists, whatever its state', async () => {
  inDatabase(row('draft', 'draft'))
  expect(await getExercise('lesson', false, 'draft')).toMatchObject({
    _id: 'draft',
    body: 'draft',
  })
})

it.each(['post', 'lesson', 'exercise', 'explainer'])(
  'gives a page the %s its course lists',
  async (type) => {
    inDatabase(row('post_other'), row('post_listed', 'draft', type))
    expect(await getListedExercise('lesson', 'post_listed')).toMatchObject({
      _id: 'post_listed',
      _type: type === 'post' ? 'lesson' : type,
    })
  },
)

it.each(['published', undefined])(
  'keeps old addresses working for a lesson with state %s',
  async (state) => {
    inDatabase(row('draft', 'draft'), row('moved', state))
    expect(await getExercise('lesson', false, 'another')).toMatchObject({
      _id: 'moved',
    })
  },
)

it('uses what Sanity has when the database has no published lesson', async () => {
  inDatabase(row('draft', 'draft'))
  inSanity({
    _id: 'in-sanity',
    _type: 'lesson',
    _updatedAt: '2024-01-01',
    title: 'In Sanity',
    slug: 'lesson',
    solution: null,
  })
  expect(await getExercise('lesson')).toMatchObject({_id: 'in-sanity'})
})
