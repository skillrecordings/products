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
const getProduct = jest.fn(async () => null)

beforeEach(() => {
  getProduct.mockClear()
  getSdk.mockReturnValue({getPurchasesForUser: async () => [], getProduct})
})

it.each([
  ['a visitor', null],
  ['someone with no purchase', {sub: 'user'}],
])('sends %s to the products page', async (_, token) => {
  getToken.mockResolvedValue(token)
  expect(await getServerSideProps({req: {}, query: {}})).toEqual({redirect})
})

it('looks for one product when the address names two', async () => {
  getToken.mockResolvedValue(null)
  const query = {productId: ['a', 'b']}
  expect(await getServerSideProps({req: {}, query})).toEqual({redirect})
  expect(getProduct.mock.calls).toEqual([[{where: {id: 'a'}}]])
})

it('sends an owner there when their product has no page of its own', async () => {
  getToken.mockResolvedValue({sub: 'user'})
  getProduct.mockResolvedValueOnce({id: 'a', name: 'Old course'})
  const query = {productId: 'a'}
  expect(await getServerSideProps({req: {}, query})).toEqual({redirect})
})
