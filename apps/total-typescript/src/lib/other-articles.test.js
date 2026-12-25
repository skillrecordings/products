/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {getOtherArticles} from './articles'

jest.mock('@/trpc/trpc.client', () => ({}))
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))

test('takes an empty list only with proof that Sanity can be read', async () => {
  sanityClient.fetch.mockResolvedValue({hasContent: true, articles: []})
  await expect(getOtherArticles('one', {limit: 6})).resolves.toEqual([])
  sanityClient.fetch.mockResolvedValue({hasContent: false, articles: []})
  await expect(getOtherArticles('one', {limit: 6})).rejects.toThrow('Sanity')
})
