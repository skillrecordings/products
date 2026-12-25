/** @jest-environment node */
import {getSdk} from '@skillrecordings/database'
import {getToken} from 'next-auth/jwt'
import {getServerSideProps} from '../pages/team/buy-more-seats'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}), {
  virtual: true,
})
jest.mock('react-markdown', () => () => null)
jest.mock('@/components/app/layout', () => () => null)
jest.mock('@skillrecordings/skill-lesson/team/buy-more-seats', () => () => null)
jest.mock('@skillrecordings/skill-lesson/team/card', () => () => null)
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: async () => null},
}))

const redirect = {destination: '/products', permanent: false}

it.each([
  ['a visitor', null],
  ['someone with no purchase', {sub: 'user'}],
])('sends %s to the products page', async (_, token) => {
  getToken.mockResolvedValue(token)
  getSdk.mockReturnValue({
    getPurchasesForUser: async () => [],
    getProduct: async () => null,
  })
  expect(await getServerSideProps({req: {}, query: {}})).toEqual({redirect})
})
