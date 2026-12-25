/** @jest-environment node */
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {stripeCheckoutCompleted as checkout} from './checkout-completed'

const mockSave = jest.fn()

jest.mock('@/inngest/inngest.server', () => ({
  inngest: {createFunction: (_config, _trigger, run) => run},
}))
jest.mock('@skillrecordings/inngest', () => ({}))
jest.mock('@skillrecordings/skill-api', () => ({}))
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {
    purchase: {
      findUnique: async () => ({status: 'Valid', bulkCouponId: null}),
    },
  },
}))
jest.mock('@upstash/redis', () => ({
  Redis: class {
    set = (...args) => mockSave(...args)
  },
}))

const product = {title: 'Product', productId: 'p', slug: 'p', modules: []}
const buy = (answer) => {
  sanityClient.fetch.mockImplementation(async (query) =>
    query.includes('"bonuses"') ? answer : product,
  )
  return checkout({
    event: {
      data: {quantity: 1, created: 0, purchaseId: 'purchase', productId: 'p'},
      user: {id: 'buyer'},
    },
    step: {run: (_name, work) => work()},
  })
}

beforeEach(() => mockSave.mockReset())

test('gives the buyer the bonus on offer', async () => {
  await buy({hasContent: true, bonuses: [{slug: 'extra'}]})
  expect(mockSave).toHaveBeenCalledWith(
    'bonus::available::buyer::purchase',
    'extra',
  )
})

test('finishes when no bonus is on offer', async () => {
  await buy({hasContent: true, bonuses: []})
  expect(mockSave).not.toHaveBeenCalled()
})

test('fails, so the step runs again, when Sanity cannot be read', async () => {
  await expect(buy({hasContent: false, bonuses: []})).rejects.toThrow('Sanity')
})
