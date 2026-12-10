import {getToken} from 'next-auth/jwt'
import {getSdk} from '@skillrecordings/database'
import {formatPricesForProduct} from '@skillrecordings/commerce-server'
import {defaultContext} from '@skillrecordings/stripe-sdk'
import type {TrpcContext} from '../trpc-context'
import {purchasesRouter} from './purchases'
import {pricing} from './pricing'
import {invoicesRouter} from './invoices'
import {purchaseUserTransferRouter} from './purchaseUserTransfer'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}))
jest.mock('@skillrecordings/commerce-server', () => ({
  formatPricesForProduct: jest.fn(),
  getValidPurchases: (purchases: unknown[]) => purchases,
  getActiveMerchantCoupon: jest.fn().mockResolvedValue({}),
}))
jest.mock('../../lib/products', () => ({}))
jest.mock('@skillrecordings/convertkit-sdk', () => ({}))
jest.mock('@skillrecordings/skill-api', () => ({}))
jest.mock('@skillrecordings/stripe-sdk', () => ({
  defaultContext: {stripe: {charges: {retrieve: jest.fn()}}},
}))

const request = {cookies: {}, headers: {}}
const baseContext = {req: request} as TrpcContext

beforeEach(() => jest.clearAllMocks())

test.each([undefined, 'other-user'])(
  'purchase lookup refuses subject %s',
  async (sub) => {
    jest.mocked(getToken).mockResolvedValue(sub ? {sub} : null)
    const findFirst = jest.fn(({where}) =>
      where.userId === 'owner'
        ? {productId: 'course', status: 'Restricted'}
        : null,
    )
    const caller = purchasesRouter.createCaller({
      ...baseContext,
      prisma: {purchase: {findFirst}},
    } as unknown as TrpcContext)
    await expect(
      caller.getPurchaseById({purchaseId: 'purchase'}),
    ).resolves.toBeNull()
    if (sub) {
      expect(findFirst).toHaveBeenCalledWith({
        where: {id: 'purchase', userId: sub},
        select: {productId: true, status: true},
      })
    } else {
      expect(findFirst).not.toHaveBeenCalled()
    }

    jest.mocked(getToken).mockResolvedValue({sub: 'owner'})
    await expect(
      caller.getPurchaseById({purchaseId: 'purchase'}),
    ).resolves.toEqual({productId: 'course', status: 'Restricted'})
  },
)

test.each([undefined, 'other-user', 'owner'])(
  'quote only uses an upgrade from verified subject %s',
  async (sub) => {
    jest.mocked(getToken).mockResolvedValue(sub ? {sub} : null)
    const getPurchasesForUser = jest.fn((id: string) =>
      id === 'owner'
        ? [{id: 'upgrade', productId: 'older-course', status: 'Valid'}]
        : [],
    )
    jest
      .mocked(getSdk)
      .mockReturnValue({getPurchasesForUser} as unknown as ReturnType<
        typeof getSdk
      >)
    await pricing.createCaller(baseContext).formatted({
      productId: 'course',
      quantity: 1,
      upgradeFromPurchaseId: 'upgrade',
    })
    const [options] = jest.mocked(formatPricesForProduct).mock.calls[0]
    expect(options.upgradeFromPurchaseId).toBe(
      sub === 'owner' ? 'upgrade' : undefined,
    )
    if (!sub) expect(getPurchasesForUser).not.toHaveBeenCalled()
    else expect(getPurchasesForUser).toHaveBeenCalledWith(sub)
  },
)

test.each([undefined, 'other-user', 'owner'])(
  'shared invoice shows only display data to subject %s',
  async (sub) => {
    jest.mocked(getToken).mockResolvedValue(sub ? {sub} : null)
    jest.mocked(getSdk).mockReturnValue({
      getProduct: jest.fn().mockResolvedValue({name: 'Course'}),
      getMerchantCharge: jest.fn().mockResolvedValue({
        identifier: 'fixture-stripe-id',
        merchantAccount: {label: 'test'},
      }),
      getPurchaseForStripeCharge: jest.fn().mockResolvedValue({
        id: 'purchase',
        userId: 'owner',
        productId: 'course',
        merchantChargeId: 'private-charge',
        bulkCoupon: {id: 'private-invite', maxUses: 2},
      }),
    } as unknown as ReturnType<typeof getSdk>)
    const charge = {
      id: 'fixture-stripe-id',
      customer: {
        id: 'private-customer',
        name: 'Test buyer',
        email: 'buyer@example.test',
      },
      created: 0,
      amount: 500,
      currency: 'usd',
      status: 'succeeded',
      refunded: false,
    }
    jest
      .mocked(defaultContext.stripe.charges.retrieve)
      .mockResolvedValue(
        charge as unknown as Awaited<
          ReturnType<typeof defaultContext.stripe.charges.retrieve>
        >,
      )

    await expect(
      invoicesRouter.createCaller(baseContext).getChargeDetails({
        merchantChargeId: '9ead9899-c62a-412f-a548-06a97eb178ad',
      }),
    ).resolves.toEqual({
      state: 'SUCCESS',
      result: {
        product: {name: 'Course'},
        charge: {
          customer: {name: 'Test buyer', email: 'buyer@example.test'},
          created: 0,
          amount: 500,
          currency: 'usd',
          status: 'succeeded',
          refunded: false,
        },
        quantity: 2,
        bulkCoupon: true,
        purchaseId: sub === 'owner' ? 'purchase' : undefined,
      },
    })
  },
)

test.each([
  ['owner', 'recipient', 'INITIATED'],
  ['recipient', 'recipient', 'INITIATED'],
  ['owner', null, 'AVAILABLE'],
  ['recipient', null, 'AVAILABLE'],
])(
  'transfer read as %s with target %s and state %s',
  async (sub, target, transferState) => {
    jest.mocked(getToken).mockResolvedValue({sub})
    const transfer = {
      id: 'team-transfer',
      transferState,
      sourceUser: {name: 'Team Buyer', email: 'buyer@example.test'},
      targetUser: target ? {email: 'recipient@example.test'} : null,
    }
    const findFirst = jest.fn(({where}) =>
      where.id === transfer.id &&
      where.OR.some(
        (subject: {sourceUserId?: string; targetUserId?: string}) =>
          subject.sourceUserId === 'owner' ||
          (target !== null && subject.targetUserId === target),
      )
        ? transfer
        : null,
    )
    const caller = purchaseUserTransferRouter.createCaller({
      ...baseContext,
      prisma: {purchaseUserTransfer: {findFirst}},
    } as unknown as TrpcContext)
    await expect(caller.byId({id: transfer.id})).resolves.toEqual(
      sub === 'owner' || sub === target ? transfer : null,
    )
    expect(findFirst).toHaveBeenCalledTimes(1)
    expect(findFirst.mock.calls[0]).toStrictEqual([
      {
        where: {
          id: transfer.id,
          OR: [{sourceUserId: sub}, {targetUserId: sub}],
        },
        select: {
          id: true,
          transferState: true,
          sourceUser: {select: {name: true, email: true}},
          targetUser: {select: {email: true}},
        },
      },
    ])
  },
)

test.each([
  ['team-purchase', 'team-buyer'],
  ['redeemed-seat', 'seat-holder'],
])(
  'details are available to the verified holder of %s',
  async (purchaseId, sub) => {
    const details = {purchase: {id: purchaseId}, state: 'SUCCESS'}
    const getPurchaseDetails = jest.fn().mockResolvedValue(details)
    jest
      .mocked(getSdk)
      .mockReturnValue({getPurchaseDetails} as unknown as ReturnType<
        typeof getSdk
      >)
    jest.mocked(getToken).mockResolvedValue({sub})
    await expect(
      purchasesRouter
        .createCaller(baseContext)
        .getPurchaseDetailsById({purchaseId}),
    ).resolves.toEqual(details)
    expect(getPurchaseDetails).toHaveBeenCalledWith(purchaseId, sub)
  },
)

test.each([undefined, 'unrelated'])(
  'transfer reads refuse subject %s',
  async (sub) => {
    jest.mocked(getToken).mockResolvedValue(sub ? {sub} : null)
    const findFirst = jest.fn().mockResolvedValue(null)
    const findMany = jest.fn().mockResolvedValue([])
    const caller = purchaseUserTransferRouter.createCaller({
      ...baseContext,
      prisma: {purchaseUserTransfer: {findFirst, findMany}},
    } as unknown as TrpcContext)
    await expect(caller.byId({id: 'transfer'})).resolves.toBeNull()
    const input = {id: 'purchase', sourceUserId: 'owner'}
    if (sub) {
      await expect(caller.forPurchaseId(input)).resolves.toEqual([])
      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'transfer',
            OR: [{sourceUserId: sub}, {targetUserId: sub}],
          },
        }),
      )
      expect(findMany.mock.calls).toStrictEqual([
        [
          {
            where: {
              sourceUserId: sub,
              purchaseId: 'purchase',
              expiresAt: {gte: expect.any(Date)},
            },
            select: {id: true, purchaseId: true, transferState: true},
          },
        ],
      ])
    } else {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        await expect(caller.forPurchaseId(input)).rejects.toMatchObject({
          code: 'UNAUTHORIZED',
        })
        expect(warn).toHaveBeenCalledWith('purchase_transfer_refused', {
          procedure: 'forPurchaseId',
          code: 'UNAUTHORIZED',
          reason: 'unauthenticated',
        })
      } finally {
        warn.mockRestore()
      }
      expect(findFirst).not.toHaveBeenCalled()
      expect(findMany).not.toHaveBeenCalled()
    }
  },
)
