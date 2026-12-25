import {getSdk, prisma} from '@skillrecordings/database'
import {redeemGoldenTicket} from './redeem-golden-ticket'

jest.mock('@skillrecordings/database', () => ({
  getSdk: jest.fn(),
  prisma: {$transaction: jest.fn()},
  Prisma: {join: (ids: string[]) => ids},
}))
jest.mock('@skillrecordings/commerce-server', () => ({
  validateCoupon: ({usedCount}: {usedCount: number}) => ({
    isRedeemable: usedCount < 5,
  }),
}))
jest.mock('../../server', () => ({sendServerEmail: jest.fn()}))
jest.mock('../../server/post-to-slack', () => ({}))
jest.mock('uuid', () => ({v4: () => 'seat'}))

const findOrCreateUser = jest.fn()
const tx = {
  $queryRaw: jest.fn(),
  purchase: {create: jest.fn(), findFirst: jest.fn()},
  coupon: {update: jest.fn()},
  purchaseUserTransfer: {create: jest.fn()},
}

/**
 * Claim with the team's purchases as first read, then as they are now, and
 * with this many of the five seats used by now.
 */
const claim = (read: string[], now = read, usedCount = 0) => {
  jest.mocked(getSdk).mockReturnValue({
    findOrCreateUser,
    getCouponWithBulkPurchases: async () => ({
      id: 'code',
      usedCount: 0,
      restrictedToProductId: 'course',
      bulkCouponPurchases: read.map((status, index) => ({
        id: `team-${index}`,
        bulkCouponId: 'code',
        status,
      })),
    }),
  } as any)
  tx.$queryRaw.mockImplementation(async ([sql]) =>
    sql.includes('FROM Coupon')
      ? [{usedCount}]
      : now.map((status) => ({status})),
  )
  return redeemGoldenTicket({
    params: {
      req: {body: {email: 'a@example.test', couponId: 'code'}},
      options: {},
    } as any,
    token: null,
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  findOrCreateUser.mockResolvedValue({user: {id: 'user-1'}})
  tx.purchase.create.mockResolvedValue({id: 'seat', productId: 'course'})
  jest
    .mocked(prisma.$transaction)
    .mockImplementation(async (run: any) => await run(tx))
})

it.each([[['Valid']], [['Restricted']], [['Refunded', 'Valid']], [[]]])(
  'gives a seat when the team purchases are %j',
  async (statuses) => {
    await expect(claim(statuses)).resolves.toMatchObject({status: 200})
    expect(tx.purchase.create).toHaveBeenCalledTimes(1)
    expect(tx.coupon.update).toHaveBeenCalledTimes(1)
  },
)

it.each(['Refunded', 'Disputed', 'Banned'])(
  'creates nothing for a %s team, not even an account',
  async (status) => {
    await expect(claim([status])).resolves.toEqual({
      status: 500,
      body: {error: true, message: 'team-purchase-inactive-code'},
    })
    expect(findOrCreateUser).not.toHaveBeenCalled()
    expect(tx.purchase.create).not.toHaveBeenCalled()
  },
)

it('looks at the team again before saving the seat', async () => {
  await expect(claim(['Valid'], ['Refunded'])).resolves.toMatchObject({
    status: 500,
  })
  expect(tx.purchase.create).not.toHaveBeenCalled()
})

it('counts the seats again before saving one', async () => {
  await expect(claim(['Valid'], ['Valid'], 5)).resolves.toEqual({
    status: 500,
    body: {error: true, message: 'coupon-is-invalid-code'},
  })
  expect(tx.purchase.create).not.toHaveBeenCalled()
})
