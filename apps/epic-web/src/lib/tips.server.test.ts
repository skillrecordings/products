/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import * as mysql from 'mysql2/promise'
import {getAllTips, getTip} from './tips.server'

jest.mock('mysql2/promise', () => ({createConnection: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({prisma: {}}))
jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))

const row = (id: string, state?: string) => ({
  id,
  type: 'post',
  fields: {slug: 'tip', title: id, postType: 'tip', ...(state && {state})},
})
const execute = jest.fn()
const end = jest.fn()
const inDatabase = (...rows: unknown[]) => execute.mockResolvedValue([rows])
const inSanity = (tip: unknown) =>
  (sanityClient.fetch as jest.Mock).mockResolvedValue(tip)

beforeEach(() => {
  end.mockClear()
  jest.mocked(mysql.createConnection).mockResolvedValue({execute, end} as any)
  inSanity(null)
})

test.each([['published'], [undefined]])(
  'a tip with state %s is found by slug',
  async (state) => {
    inDatabase(row('out', state))
    expect(await getTip('tip')).toMatchObject({_id: 'out'})
  },
)

test.each(['draft', 'new', 'processing', 'reviewing', 'retired', 'unlisted'])(
  'a tip with state %s is not',
  async (state) => {
    inDatabase(row('not-out', state))
    await expect(getTip('tip')).rejects.toThrow()

    // and it does not hide one that is out
    inDatabase(row('not-out', state), row('out', 'published'))
    expect(await getTip('tip')).toMatchObject({_id: 'out'})
  },
)

test('the people who make tips find drafts', async () => {
  inDatabase(row('draft', 'draft'))
  expect(await getTip('tip', false)).toMatchObject({_id: 'draft'})
})

test('a tip in Sanity is found when the database has only a draft', async () => {
  inDatabase(row('draft', 'draft'))
  inSanity({
    _id: 'sanity',
    _type: 'tip',
    title: 'Tip',
    slug: 'tip',
    state: 'published',
  })
  expect(await getTip('tip')).toMatchObject({_id: 'sanity'})
})

test('the public list has only tips that are out', async () => {
  inSanity([])
  inDatabase(
    row('draft', 'draft'),
    row('unlisted', 'unlisted'),
    row('out', 'published'),
    row('old'),
  )
  expect((await getAllTips()).map(({_id}) => _id)).toEqual(['out', 'old'])
})

test('the list closes its connection, also when a query fails', async () => {
  inSanity([])
  inDatabase(row('out', 'published'))
  await getAllTips()
  expect(end).toHaveBeenCalledTimes(1)

  execute.mockRejectedValue(new Error('down'))
  await expect(getAllTips()).rejects.toThrow('down')
  expect(end).toHaveBeenCalledTimes(2)
})

test('deleted tips are never asked for', async () => {
  inSanity([])
  inDatabase(row('out', 'published'))
  await getTip('tip')
  await getTip('tip', false)
  await getAllTips()
  await getAllTips(false)
  expect(execute).toHaveBeenCalledTimes(4)
  for (const [sql] of execute.mock.calls) {
    expect(sql).toContain('tip.deletedAt IS NULL')
  }
})

const withVisibility = (visibility: string, id = visibility) => {
  const published = row(id, 'published')
  return {...published, fields: {...published.fields, visibility}}
}

test('the public list leaves out unlisted and private tips, and still loads', async () => {
  inSanity([])
  inDatabase(
    withVisibility('unlisted'),
    withVisibility('private'),
    withVisibility('public'),
    row('old'),
  )
  expect((await getAllTips()).map(({_id}) => _id)).toEqual(['public', 'old'])
})

test.each(['public', 'unlisted'])('a %s tip opens by slug', async (name) => {
  inDatabase(withVisibility(name))
  expect(await getTip('tip')).toMatchObject({_id: name, visibility: name})
})

test('a private tip opens only for the people who make tips', async () => {
  inDatabase(withVisibility('private'))
  await expect(getTip('tip')).rejects.toThrow()
  expect(await getTip('tip', false)).toMatchObject({_id: 'private'})

  // and it does not hide one that is out
  inDatabase(withVisibility('private'), row('out', 'published'))
  expect(await getTip('tip')).toMatchObject({_id: 'out'})
})

test('the people who make tips see every tip, whatever its state', async () => {
  inSanity([])
  inDatabase(
    withVisibility('unlisted'),
    withVisibility('private'),
    withVisibility('unheard-of'),
    row('draft', 'draft'),
    row('archived', 'archived'),
    row('deleted', 'deleted'),
    row('out', 'published'),
  )
  const tips = await getAllTips(false)
  expect(
    tips.map(({_id, state, visibility}) => [_id, state, visibility]),
  ).toEqual([
    ['unlisted', 'published', 'unlisted'],
    ['private', 'published', 'private'],
    ['unheard-of', 'published', 'private'],
    ['draft', 'draft', null],
    ['archived', 'retired', null],
    ['deleted', 'retired', null],
    ['out', 'published', null],
  ])
})
