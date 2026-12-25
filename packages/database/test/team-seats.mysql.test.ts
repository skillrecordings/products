import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {after, before, beforeEach, test} from 'node:test'
import {PrismaClient} from '@prisma/client'

// Claims team seats through the built skill-api against a real MySQL, because
// a refund and a claim can meet at the same moment. Build the packages first,
// then on a fresh MySQL 8 instance, with the schema pushed:
//   TEAM_SEATS_MYSQL_URL=mysql://root@127.0.0.1:<port>/<database> \
//     pnpm --filter @skillrecordings/database exec \
//     tsx --test test/team-seats.mysql.test.ts
// Never point this test at a shared instance.
const url = process.env.TEAM_SEATS_MYSQL_URL
const skip = !url

type Intercept = (params: any, next: any) => Promise<unknown>
/** Stands between the claim and the database, to order it with a refund. */
let intercept: Intercept | undefined
let prisma: PrismaClient
/** The refund arrives on a connection of its own. */
let other: PrismaClient
let updatePurchaseStatusForCharge: ReturnType<
  typeof import('../src/prisma-api').getSdk
>['updatePurchaseStatusForCharge']
/** What Stripe says about each charge. */
const charges: Record<string, {amount: number; amount_refunded: number}> = {}
let redeemGoldenTicket: (
  options: object,
) => Promise<{status: number; body: any}>

before(async () => {
  if (!url) return
  const target = new URL(url)
  assert.equal(target.hostname, '127.0.0.1')
  assert.ok(Number(target.port) >= 1024 && target.port !== '3306')
  Object.assign(process.env, {
    DATABASE_URL: url,
    NEXT_PUBLIC_SANITY_PROJECT_ID: 'unused',
    NEXT_PUBLIC_SANITY_DATASET_ID: 'unused',
    NEXT_PUBLIC_SANITY_API_VERSION: '2021-10-21',
    STRIPE_SECRET_TOKEN: 'made-up-token',
  })
  delete process.env.INNGEST_EVENT_KEY
  const fromApi = createRequire(require.resolve('../../skill-api/package.json'))
  const database = fromApi('@skillrecordings/database')
  prisma = database.prisma
  ;({updatePurchaseStatusForCharge} = database.getSdk())
  const fromDatabase = createRequire(require.resolve('../package.json'))
  const {stripe} = fromDatabase('@skillrecordings/stripe-sdk').defaultContext
  stripe.charges.retrieve = async (id: string) => ({
    ...charges[id],
    refunded: charges[id].amount_refunded >= charges[id].amount,
    balance_transaction: {net: 900, fee: 100},
  })
  prisma.$use((params, next) =>
    intercept ? intercept(params, next) : next(params),
  )
  other = new PrismaClient({datasourceUrl: url})
  ;({redeemGoldenTicket} = fromApi('./dist/core/services/redeem-golden-ticket'))
  assert.equal(await prisma.user.count(), 0, 'User table must be empty')
  assert.equal(await prisma.purchase.count(), 0, 'Purchase must be empty')
  await prisma.product.create({data: {id: 'course', name: 'Course'}})
})

after(async () => {
  await prisma?.$disconnect()
  await other?.$disconnect()
})

beforeEach(() => {
  intercept = undefined
})

/** A code with one team purchase for each status given. */
async function teamCode(id: string, statuses: string[], used = 0) {
  await prisma.coupon.create({
    data: {
      id,
      maxUses: 5,
      usedCount: used,
      percentageDiscount: 1,
      restrictedToProductId: 'course',
    },
  })
  for (const [index, status] of statuses.entries())
    await prisma.purchase.create({
      data: {
        id: `${id}-${index}`,
        productId: 'course',
        totalAmount: 500,
        bulkCouponId: id,
        status,
      },
    })
}

const claim = (couponId: string, email = `${couponId}@example.test`) =>
  redeemGoldenTicket({
    params: {
      req: {body: {email, couponId, productIds: ['course']}},
      options: {},
    },
    token: null,
  })

const refund = (id: string) =>
  other.purchase.update({where: {id: `${id}-0`}, data: {status: 'Refunded'}})

const seats = (id: string) =>
  prisma.purchase.findMany({where: {redeemedBulkCouponId: id}})
const used = async (id: string) =>
  (await prisma.coupon.findUniqueOrThrow({where: {id}})).usedCount

for (const [name, statuses] of [
  ['a team', ['Valid']],
  ['a regional team', ['Restricted']],
  ['a team whose first of two purchases was refunded', ['Refunded', 'Valid']],
] as const)
  test(`${name} can claim a seat`, {skip}, async () => {
    const id = statuses.join('-')
    await teamCode(id, [...statuses])
    const {status, body} = await claim(id)
    assert.equal(status, 200)
    const [seat, ...rest] = await seats(id)
    assert.deepEqual(rest, [])
    assert.equal(seat.id, body.purchase.id)
    assert.equal(seat.status, 'Valid')
    assert.equal(seat.couponId, null)
    assert.equal(await used(id), 1)
    const transfers = {where: {purchaseId: seat.id}}
    assert.equal(await prisma.purchaseUserTransfer.count(transfers), 1)
  })

for (const status of ['Refunded', 'Disputed', 'Banned'])
  test(`a ${status} team claims nothing`, {skip}, async () => {
    await teamCode(status, [status])
    const users = await prisma.user.count()
    assert.deepEqual(await claim(status), {
      status: 500,
      body: {error: true, message: `team-purchase-inactive-${status}`},
    })
    assert.deepEqual(await seats(status), [])
    assert.equal(await used(status), 0)
    assert.equal(await prisma.user.count(), users, 'No account is created')
  })

test(
  'a free code with no team works, whatever its status',
  {skip},
  async () => {
    await teamCode('free', [])
    const {status, body} = await claim('free')
    assert.equal(status, 200)
    assert.equal(body.purchase.couponId, 'free')
    assert.equal(body.purchase.redeemedBulkCouponId, null)
    assert.equal(await used('free'), 1)
  },
)

test('a seat claimed before the refund is kept', {skip}, async () => {
  await teamCode('kept', ['Valid'])
  assert.equal((await claim('kept')).status, 200)
  await refund('kept')
  assert.equal((await claim('kept', 'late@example.test')).status, 500)
  const [seat, ...rest] = await seats('kept')
  assert.deepEqual(rest, [])
  assert.equal(seat.status, 'Valid')
  assert.equal(await used('kept'), 1)
})

/** Gives a team's purchase a charge, so that a refund can find it. */
async function chargeFor(id: string, amount: number) {
  const user = await prisma.user.create({
    data: {email: `buyer-${id}@example.test`},
  })
  const merchantAccount = {create: {identifier: `account-${id}`}}
  charges[id] = {amount, amount_refunded: 0}
  await prisma.merchantCharge.create({
    data: {
      identifier: id,
      amount,
      user: {connect: {id: user.id}},
      merchantAccount,
      merchantProduct: {
        create: {
          identifier: `product-${id}`,
          product: {connect: {id: 'course'}},
          merchantAccount: {create: {identifier: `product-account-${id}`}},
        },
      },
      merchantCustomer: {
        create: {
          identifier: `customer-${id}`,
          user: {connect: {id: user.id}},
          merchantAccount: {create: {identifier: `customer-account-${id}`}},
        },
      },
      purchase: {connect: {id: `${id}-0`}},
    },
  })
}

test(
  'a team keeps its link until the whole charge is refunded',
  {skip},
  async () => {
    for (const status of ['Valid', 'Restricted']) {
      const id = `part-${status}`
      await teamCode(id, [status])
      await chargeFor(id, 1000)

      for (const [amount_refunded, stands] of [
        [200, true],
        [999, true],
        [1000, false],
      ] as const) {
        charges[id].amount_refunded = amount_refunded
        const updated = await updatePurchaseStatusForCharge(id, 'Refunded')
        assert.equal(updated?.id, `${id}-0`)
        assert.equal(updated?.status, stands ? status : 'Refunded')
        const charge = {where: {identifier: id}}
        const saved = await prisma.merchantCharge.findUniqueOrThrow(charge)
        assert.equal(saved.refundAmount, amount_refunded)
        const answer = await claim(id, `${amount_refunded}-${id}@example.test`)
        assert.equal(answer.status, stands ? 200 : 500)
      }
      assert.equal((await seats(id)).length, 2, 'Claimed seats are kept')
    }
  },
)

test('a refund between the read and the claim stops it', {skip}, async () => {
  await teamCode('between', ['Valid'])
  let refunded = false
  intercept = async (params, next) => {
    const result = await next(params)
    if (params.model === 'Coupon' && params.action === 'findFirst') {
      await refund('between')
      refunded = true
    }
    return result
  }
  const {status, body} = await claim('between')
  assert.ok(refunded)
  assert.equal(status, 500)
  assert.equal(body.message, 'team-purchase-inactive-between')
  assert.deepEqual(await seats('between'), [])
  assert.equal(await used('between'), 0)
})

test('a refund during the claim waits for the seat', {skip}, async () => {
  await teamCode('during', ['Valid'])
  const order: string[] = []
  let refunding: Promise<unknown> | undefined
  intercept = async (params, next) => {
    if (params.model === 'Purchase' && params.action === 'create') {
      refunding = refund('during').then(() => order.push('refund'))
      await new Promise((done) => setTimeout(done, 300))
      order.push('seat')
    }
    return await next(params)
  }
  assert.equal((await claim('during')).status, 200)
  await refunding
  assert.deepEqual(order, ['seat', 'refund'])
})

test('five people claiming at once all get a seat', {skip}, async () => {
  await teamCode('rush', ['Valid'])
  const people = [1, 2, 3, 4, 5].map((n) => `rush${n}@example.test`)
  const answers = await Promise.all(people.map((who) => claim('rush', who)))
  assert.deepEqual(
    answers.map(({status}) => status),
    [200, 200, 200, 200, 200],
  )
  assert.equal(await used('rush'), 5)
  assert.equal((await seats('rush')).length, 5)
})
