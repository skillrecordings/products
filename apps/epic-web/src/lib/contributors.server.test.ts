/** @jest-environment node */
import {sanityClient} from '../utils/sanity-client'
import * as mysql from 'mysql2/promise'
import {getContributorResources} from './contributors.server'

jest.mock('mysql2/promise', () => ({createConnection: jest.fn()}))
jest.mock('../utils/sanity-client', () => ({sanityClient: {fetch: jest.fn()}}))

test("an author's page lists only their public articles", async () => {
  jest
    .mocked(sanityClient.fetch as jest.Mock)
    .mockResolvedValue({hasContent: true, resources: []})
  const rows = ['unlisted', 'private', 'public', undefined].map(
    (visibility) => ({
      id: visibility || 'old',
      fields: {
        title: 'An article',
        slug: visibility || 'old',
        state: 'published',
        visibility,
      },
    }),
  )
  jest.mocked(mysql.createConnection).mockResolvedValue({
    execute: jest.fn().mockResolvedValue([[]]).mockResolvedValueOnce([rows]),
    end: jest.fn(),
  } as any)
  const resources = await getContributorResources('author', 'user')
  expect(resources?.map(({_id}) => _id)).toEqual(['public', 'old'])
})
