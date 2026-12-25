/** @jest-environment node */
import {sanityClient} from '../utils/sanity-client'
import * as mysql from 'mysql2/promise'
import {getAllArticles, getArticle} from './articles'

jest.mock('mysql2/promise', () => ({createConnection: jest.fn()}))
jest.mock('../utils/sanity-client', () => ({sanityClient: {fetch: jest.fn()}}))

const article = {
  id: 'an-article',
  type: 'post',
  fields: {title: 'An article', slug: 'an-article', state: 'published'},
  createdAt: new Date(),
  updatedAt: new Date(),
}
const execute = jest.fn()
const end = jest.fn()

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
  end.mockClear()
  execute.mockResolvedValue([[]]).mockResolvedValueOnce([[article]])
  jest.mocked(mysql.createConnection).mockResolvedValue({execute, end} as any)
  jest.mocked(sanityClient.fetch as jest.Mock).mockResolvedValue([])
})

test('the list closes its connection after its last query', async () => {
  end.mockImplementation(() => expect(execute).toHaveBeenCalledTimes(2))
  expect(await getAllArticles()).toMatchObject([{_id: 'an-article'}])
  expect(end).toHaveBeenCalledTimes(1)
})

test('and when a query fails', async () => {
  execute.mockReset().mockRejectedValue(new Error('down'))
  await expect(getAllArticles()).rejects.toThrow('down')
  expect(end).toHaveBeenCalledTimes(1)
})

test('and when Sanity fails', async () => {
  jest
    .mocked(sanityClient.fetch as jest.Mock)
    .mockRejectedValue(new Error('no'))
  await expect(getAllArticles()).rejects.toThrow('no')
  expect(end).toHaveBeenCalledTimes(1)
})

const withVisibility = (visibility?: string) => ({
  ...article,
  id: visibility || 'old',
  fields: {...article.fields, visibility},
})

test('the list leaves out unlisted and private articles, and still loads', async () => {
  execute
    .mockReset()
    .mockResolvedValue([[]])
    .mockResolvedValueOnce([
      ['unlisted', 'private', 'public', undefined].map(withVisibility),
    ])
  const ids = (await getAllArticles()).map(({_id}) => _id)
  expect(ids).toEqual(['public', 'old'])
})

test.each([
  ['public', 'public'],
  ['unlisted', 'unlisted'],
  [undefined, 'old'],
  ['private', undefined],
])('by slug, an article that is %s gives %s', async (visibility, id) => {
  jest.mocked(sanityClient.fetch as jest.Mock).mockResolvedValue(null)
  execute
    .mockReset()
    .mockResolvedValue([[]])
    .mockResolvedValueOnce([[withVisibility(visibility)]])
  const found = await getArticle('an-article')
  expect(found?._id).toBe(id)
  if (found) expect(found.visibility).toBe(visibility ?? null)
})
