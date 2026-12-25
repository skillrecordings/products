/** @jest-environment node */
import {sanityClient} from 'utils/sanity-client'
import {getAvailableBonuses} from './available-bonuses'
import {getContributorResources} from './contributors.server'

jest.mock('utils/sanity-client', () => ({sanityClient: {fetch: jest.fn()}}))
jest.mock('mysql2/promise', () => ({}))

test.each([
  ['bonuses', getAvailableBonuses, 'bonuses'],
  ['contributor pages', () => getContributorResources('person'), 'resources'],
])(
  '%s take an empty list only with proof that Sanity can be read',
  async (_name, load, key) => {
    sanityClient.fetch.mockResolvedValue({hasContent: true, [key]: []})
    await expect(load()).resolves.toEqual([])
    sanityClient.fetch.mockResolvedValue({hasContent: false, [key]: []})
    await expect(load()).rejects.toThrow('Sanity')
  },
)
