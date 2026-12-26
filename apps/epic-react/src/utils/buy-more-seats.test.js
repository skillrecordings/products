/** @jest-environment node */
import {getSdk} from '@skillrecordings/database'
import {getToken} from 'next-auth/jwt'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import BuyMoreSeats, {getServerSideProps} from '../pages/team/buy-more-seats'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}), {
  virtual: true,
})
jest.mock('react-markdown', () => () => null)
jest.mock(
  '@/components/app/layout',
  () =>
    ({children}) =>
      children,
)
jest.mock('next/image', () => (props) => `[image ${props.src}]`)
jest.mock('@skillrecordings/skill-lesson/team/buy-more-seats', () => () => null)
jest.mock('@skillrecordings/skill-lesson/team/card', () => () => null)
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn(async () => null)},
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

describe('someone who owns a product', () => {
  const inSanity = {
    title: 'Epic React Pro',
    description: 'All of it',
    image: {url: '/product.png'},
    features: [{value: 'Videos'}],
    modules: [
      {
        title: 'React Hooks',
        image: {url: '/hooks.png'},
        state: 'published',
        slug: 'react-hooks',
        moduleType: 'workshop',
        sections: [{_id: 'section', lessons: [{_id: 'lesson'}]}],
      },
    ],
  }
  const open = async (sanityProduct) => {
    getToken.mockResolvedValue({sub: 'user'})
    getProduct.mockResolvedValueOnce({id: 'a', name: 'Pro'})
    sanityClient.fetch.mockResolvedValueOnce(sanityProduct)
    return getServerSideProps({req: {}, query: {productId: 'a'}})
  }
  const look = async (sanityProduct) =>
    renderToStaticMarkup(
      React.createElement(BuyMoreSeats, (await open(sanityProduct)).props),
    )

  it('can buy more seats', async () => {
    const page = await look(inSanity)
    expect(page).toContain('Level up your team with Epic React Pro')
    expect(page).toContain('[image /product.png]')
    expect(page).toContain('[image /hooks.png]')
    expect(page).toContain('React Hooks')
  })

  it('can when a workshop has no picture and the product no description', async () => {
    const [workshop] = inSanity.modules
    const page = await look({
      ...inSanity,
      description: null,
      modules: [{...workshop, image: null}],
    })
    expect(page).toContain('React Hooks')
    expect(page).not.toContain('[image /hooks.png]')
  })

  it('goes to the products page when the product has no page of its own', async () => {
    expect(await open(null)).toEqual({redirect})
  })
})
