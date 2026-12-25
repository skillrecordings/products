/** @jest-environment node */
import {getSdk} from '@skillrecordings/database'
import {getServerSideProps} from '../pages/thanks/redeem'

jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}), {
  virtual: true,
})
jest.mock('@/components/app/layout', () => () => null)
jest.mock('../pages/thanks/purchase', () => ({}))

const getPurchaseWithUser = jest.fn()

beforeEach(() => {
  jest.clearAllMocks()
  getSdk.mockReturnValue({getPurchaseWithUser})
  getPurchaseWithUser.mockResolvedValue({user: {email: 'a@example.test'}})
})

it('shows where the login link went', async () => {
  expect(await getServerSideProps({query: {purchaseId: 'seat'}})).toEqual({
    props: {email: 'a@example.test'},
  })
  expect(getPurchaseWithUser.mock.calls).toEqual([['seat']])
})

it.each([[{}], [{purchaseId: ['a', 'b']}]])(
  'answers 404 without one purchase id: %j',
  async (query) => {
    expect(await getServerSideProps({query})).toEqual({notFound: true})
    expect(getPurchaseWithUser).not.toHaveBeenCalled()
  },
)

it.each([
  ['an unknown purchase', null],
  ['a purchase that belongs to nobody', {id: 'x', user: null}],
])('answers 404 for %s', async (_, purchase) => {
  getPurchaseWithUser.mockResolvedValue(purchase)
  expect(await getServerSideProps({query: {purchaseId: 'x'}})).toEqual({
    notFound: true,
  })
})
