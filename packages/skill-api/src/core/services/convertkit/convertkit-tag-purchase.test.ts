import {
  saveSubscriberFields,
  tagSubscriber,
} from '@skillrecordings/convertkit-sdk'
import {postToSlack} from '../../../server'
import {liveSanityClient} from '../../../lib/sanity-client'
import {convertkitTagPurchase} from './convertkit-tag-purchase'

jest.mock('@skillrecordings/convertkit-sdk', () => ({
  tagSubscriber: jest.fn(),
  saveSubscriberFields: jest.fn(),
}))
jest.mock('../../../lib/sanity-client', () => ({
  liveSanityClient: {fetch: jest.fn()},
}))
jest.mock('../../../server', () => ({postToSlack: jest.fn()}))

const readSanity = liveSanityClient.fetch as unknown as jest.Mock
const previousEnv = {...process.env}
const purchase = {id: 'purchase', productId: 'p', createdAt: new Date(0)} as any
const buy = (answer: object) => {
  readSanity.mockResolvedValue(answer)
  return convertkitTagPurchase('buyer@example.test', purchase)
}

beforeEach(() => {
  jest.clearAllMocks()
  delete process.env.SKIP_CK_TAGGING
  process.env.CONVERTKIT_PURCHASED_TAG_ID = 'default-tag'
  jest.mocked(tagSubscriber).mockResolvedValue({id: 'subscriber'} as any)
  jest.mocked(saveSubscriberFields).mockResolvedValue(true)
  jest.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  process.env = {...previousEnv}
})

it.each([
  [
    'a product with its own tag',
    {product: {slug: 'a-course', convertkitPurchasedTagId: 'own-tag'}},
    'own-tag',
    'purchased_a_course_on',
  ],
  [
    'a product inside a workshop',
    {
      product: null,
      workshopProduct: {slug: 'old', convertkitPurchasedTagId: 'old-tag'},
    },
    'old-tag',
    'purchased_old_on',
  ],
  [
    'a product with no tag',
    {product: {slug: 'epic-react-pro', convertkitPurchasedTagId: null}},
    'default-tag',
    'purchased_epic_react_pro_v2_on',
  ],
  [
    'a product Sanity has never heard of',
    {product: null, workshopProduct: null},
    'default-tag',
    'purchased_on',
  ],
])('tags a buyer of %s', async (_case, answer, tag, field) => {
  await expect(buy({hasContent: true, ...answer})).resolves.toMatchObject({
    tagged: true,
  })
  expect(tagSubscriber).toHaveBeenCalledWith('buyer@example.test', tag)
  expect(saveSubscriberFields).toHaveBeenCalledWith(
    {id: 'subscriber'},
    {[field]: expect.any(String)},
  )
})

it('fails, and gives no tag, when Sanity shows it nothing at all', async () => {
  await expect(
    buy({hasContent: false, product: null, workshopProduct: null}),
  ).rejects.toThrow('Sanity returned no content at all')
  expect(tagSubscriber).not.toHaveBeenCalled()
})

it('fails, and gives no tag, when Sanity answers with an error', async () => {
  readSanity.mockRejectedValue(new Error('busy'))
  await expect(
    convertkitTagPurchase('buyer@example.test', purchase),
  ).rejects.toThrow('busy')
  expect(tagSubscriber).not.toHaveBeenCalled()
})

it('fails when Kit is down, so the caller can try again', async () => {
  jest.mocked(tagSubscriber).mockRejectedValue(new Error('Kit is down'))
  await expect(buy({hasContent: true, product: null})).rejects.toThrow(
    'Kit is down',
  )
})

it('says why when a product has no tag at all', async () => {
  delete process.env.CONVERTKIT_PURCHASED_TAG_ID
  await expect(buy({hasContent: true, product: null})).resolves.toEqual({
    tagged: false,
    reason: 'convertkitPurchasedTagId is not set',
  })
  expect(tagSubscriber).not.toHaveBeenCalled()
})

it('says so when Slack cannot be told that a product has no tag', async () => {
  delete process.env.CONVERTKIT_PURCHASED_TAG_ID
  ;(process.env as any).NODE_ENV = 'production'
  jest.mocked(postToSlack).mockRejectedValue(new Error('Slack is down'))
  await expect(buy({hasContent: true, product: null})).resolves.toMatchObject({
    tagged: false,
  })
  expect(postToSlack).toHaveBeenCalledTimes(1)
})
