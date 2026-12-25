/** @jest-environment node */
import {getToken} from 'next-auth/jwt'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {bonusesRouter} from './bonuses'

const mockWaiting = new Map<string, string>()

jest.mock('@skillrecordings/skill-lesson', () =>
  jest.requireActual('@skillrecordings/skill-lesson/trpc/trpc.server'),
)
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('uuid', () => ({v4: () => 'bonus-purchase'}))
jest.mock('@upstash/redis', () => ({
  Redis: class {
    get = async (key: string) => mockWaiting.get(key) ?? null
    set = async (key: string, value: string) => mockWaiting.set(key, value)
    del = async (key: string) => mockWaiting.delete(key)
  },
}))

const key = 'bonus::available::buyer::course'
const create = jest.fn(async ({data}) => data)

/** The one purchase in the database, found the way Prisma would find it. */
const callerWith = (purchase: {userId: string; status: string}) => {
  const row: Record<string, unknown> = {id: 'course', ...purchase}
  const findFirst = async ({where}: {where: Record<string, any>}) =>
    Object.entries(where).every(([name, value]) =>
      value?.in ? value.in.includes(row[name]) : value === row[name],
    )
      ? row
      : null
  return bonusesRouter.createCaller({
    prisma: {purchase: {findFirst, create}},
  } as any)
}

const claim = {purchaseId: 'course', bonusSlug: 'epic-react'}

beforeEach(() => {
  jest.clearAllMocks()
  mockWaiting.clear()
  mockWaiting.set(key, 'epic-react,testing-javascript')
  jest.mocked(getToken).mockResolvedValue({id: 'buyer', sub: 'buyer'} as any)
  jest
    .mocked(sanityClient.fetch)
    .mockImplementation(async (query: string) =>
      query.includes('"epic-react"') ? [{slug: 'epic-react'}] : [],
    )
})

test.each(['Valid', 'Restricted'])(
  'a %s purchase shows its bonuses, and gives each one once',
  async (status) => {
    const caller = callerWith({userId: 'buyer', status})
    expect(
      await caller.availableBonusesForPurchase({purchaseId: 'course'}),
    ).toEqual([{slug: 'epic-react'}])
    await caller.redeemBonus(claim)
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0].data).toMatchObject({
      userId: 'buyer',
      status: 'Valid',
    })
    expect(mockWaiting.get(key)).toBe('testing-javascript')
    expect(await caller.redeemBonus(claim)).toEqual({status: 'error'})
    expect(create).toHaveBeenCalledTimes(1)
  },
)

test.each([
  ['a Refunded purchase', {userId: 'buyer', status: 'Refunded'}],
  ['a Disputed purchase', {userId: 'buyer', status: 'Disputed'}],
  ['a Banned purchase', {userId: 'buyer', status: 'Banned'}],
  ['a purchase that is now someone else’s', {userId: 'x', status: 'Valid'}],
])('%s shows and gives no bonus', async (_name, purchase) => {
  const caller = callerWith(purchase)
  expect(
    await caller.availableBonusesForPurchase({purchaseId: 'course'}),
  ).toEqual([])
  expect(await caller.redeemBonus(claim)).toEqual({status: 'error'})
  expect(create).not.toHaveBeenCalled()
  // Kept, in case the purchase stands again.
  expect(mockWaiting.get(key)).toBe('epic-react,testing-javascript')
})

test('someone who is not signed in gets nothing', async () => {
  jest.mocked(getToken).mockResolvedValue(null)
  const caller = callerWith({userId: 'buyer', status: 'Valid'})
  expect(
    await caller.availableBonusesForPurchase({purchaseId: 'course'}),
  ).toEqual([])
  expect(await caller.redeemBonus(claim)).toEqual({status: 'error'})
  expect(create).not.toHaveBeenCalled()
})
