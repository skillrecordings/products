/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import * as mysql from 'mysql2/promise'
import {getServerSideProps} from 'pages/rss.xml'

jest.mock('mysql2/promise', () => ({createConnection: jest.fn()}))
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@skillrecordings/database', () => ({prisma: {}}))
jest.mock('@sindresorhus/slugify', () => (text: string) => text)
jest.mock('lib/articles', () => ({getAllArticles: async () => []}))
jest.mock('lib/tips.server', () => ({getAllTips: async () => []}))
jest.mock('lib/workshops', () => ({getAllWorkshops: async () => []}))

test('the feed has a tutorial whose outline cannot be read', async () => {
  ;(sanityClient.fetch as jest.Mock).mockResolvedValue([])
  const tutorial = {
    id: 'tutorial',
    type: 'tutorial',
    fields: {title: 'A tutorial', slug: 'a-tutorial', state: 'published'},
    createdAt: new Date(),
    updatedAt: new Date(),
  }
  const execute = async (sql: string) => {
    if (sql.includes('zEW_ContentResourceResource')) throw new Error('down')
    return [[tutorial]]
  }
  jest
    .mocked(mysql.createConnection)
    .mockResolvedValue({execute, end: async () => {}} as any)

  const res = {setHeader: jest.fn(), write: jest.fn(), end: jest.fn()}
  await getServerSideProps({res} as any)
  expect(res.write.mock.calls[0][0]).toContain('/tutorials/a-tutorial')
})

test('the feed leaves out tutorials that are drafts', async () => {
  const draft = {state: 'draft', title: 'Not out', createdAt: new Date()}
  ;(sanityClient.fetch as jest.Mock).mockImplementation(async (query) =>
    query.includes(`state == 'published'`)
      ? []
      : [{...draft, _type: 'module', slug: {current: 'sanity-draft'}}],
  )
  // Drafts even from a query that asks for published ones.
  const row = (id: string, state: string) => ({
    id,
    type: 'tutorial',
    fields: {title: id, slug: id, state},
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  const execute = async () => [[row('out', 'published'), row('new', 'draft')]]
  jest
    .mocked(mysql.createConnection)
    .mockResolvedValue({execute, end: async () => {}} as any)

  const res = {setHeader: jest.fn(), write: jest.fn(), end: jest.fn()}
  await getServerSideProps({res} as any)
  const feed = res.write.mock.calls[0][0]
  expect(feed).toContain('/tutorials/out')
  expect(feed).not.toMatch(/draft|\/tutorials\/new/)
})
