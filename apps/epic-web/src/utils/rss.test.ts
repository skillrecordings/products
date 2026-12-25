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
