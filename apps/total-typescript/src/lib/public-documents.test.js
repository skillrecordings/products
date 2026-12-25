/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {getAllConcepts, getConcept} from './concepts'
import {getAllEmails, getEmail} from './emails'

jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))

const document = {
  _type: 'any',
  title: 'Title',
  slug: {current: 'one'},
  body: '',
}

test('public pages read concepts and emails with the published client', async () => {
  sanityClient.fetch.mockResolvedValue(document)
  await expect(getConcept('one')).resolves.toMatchObject(document)
  await expect(getEmail('one')).resolves.toMatchObject(document)
  sanityClient.fetch.mockResolvedValue([document])
  await expect(getAllConcepts()).resolves.toHaveLength(1)
  await expect(getAllEmails()).resolves.toHaveLength(1)
  expect(sanityClient.fetch).toHaveBeenCalledTimes(4)
})
