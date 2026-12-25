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
let bundleProductId: string
/** The refund arrives on a connection of its own. */
let other: PrismaClient
let updatePurchaseStatusForCharge: ReturnType<
  typeof import('../src/prisma-api').getSdk
>['updatePurchaseStatusForCharge']
/** What Stripe says about each charge. */
const charges: Record<
  string,
  {amount: number; amount_refunded: number; refunded: boolean}
> = {}
/** Runs just after Stripe has answered, before anything is saved. */
let afterStripe: (() => Promise<unknown>) | undefined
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
  bundleProductId = database.MEGA_BUNDLE_2024_PRODUCT_ID
  ;({updatePurchaseStatusForCharge} = database.getSdk())
  const fromDatabase = createRequire(require.resolve('../package.json'))
  const {stripe} = fromDatabase('@skillrecordings/stripe-sdk').defaultContext
  stripe.charges.retrieve = async (id: string) => {
    const charge = {
      ...charges[id],
      balance_transaction: {net: 900, fee: 100},
    }
    const wait = afterStripe
    afterStripe = undefined
    await wait?.()
    return charge
  }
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
async function teamCode(id: string, statuses: string[], maxUses = 5) {
  await prisma.coupon.create({
    data: {
      id,
      maxUses,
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
  ['a regional team that was refunded once', ['Refunded', 'Restricted']],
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
    assert.deepEqual(Object.keys(body.purchase), ['id'])
    const seat = await prisma.purchase.findUniqueOrThrow({
      where: {id: body.purchase.id},
    })
    assert.equal(seat.couponId, 'free')
    assert.equal(seat.redeemedBulkCouponId, null)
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

/** A charge for this purchase, with the amount our own records have for it. */
async function chargeFor(id: string, amount: number, recorded = amount) {
  const user = await prisma.user.create({
    data: {email: `buyer-${id}@example.test`},
  })
  charges[id] = {amount, amount_refunded: 0, refunded: false}
  await prisma.merchantCharge.create({
    data: {
      identifier: id,
      amount: recorded,
      user: {connect: {id: user.id}},
      merchantAccount: {create: {identifier: `account-${id}`}},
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

/** Stripe gives this much back in total, and tells us. */
const giveBack = (id: string, total: number) => {
  charges[id].amount_refunded = total
  charges[id].refunded = total === charges[id].amount
  return updatePurchaseStatusForCharge(id, 'Refunded')
}
const statusOf = async (id: string) =>
  (await prisma.purchase.findUniqueOrThrow({where: {id}})).status
const refundedSoFar = async (identifier: string) =>
  (await prisma.merchantCharge.findUniqueOrThrow({where: {identifier}}))
    .refundAmount

test('a team keeps its link until all its money is back', {skip}, async () => {
  for (const status of ['Valid', 'Restricted']) {
    const id = `part-${status}`
    await teamCode(id, [status])
    await chargeFor(id, 1000)
    for (const total of [200, 999]) {
      assert.equal((await giveBack(id, total))?.status, status)
      const answer = await claim(id, `${total}-${id}@example.test`)
      assert.equal(answer.status, 200)
    }
    assert.equal((await giveBack(id, 1000))?.status, 'Refunded')
    assert.equal((await claim(id, `late-${id}@example.test`)).status, 500)
    assert.equal((await seats(id)).length, 2, 'Claimed seats are kept')
  }
})

test(
  'one person keeps the course until all their money is back',
  {skip},
  async () => {
    for (const status of ['Valid', 'Restricted']) {
      const id = `one-${status}`
      await prisma.purchase.create({
        data: {id: `${id}-0`, productId: 'course', totalAmount: 10, status},
      })
      await chargeFor(id, 1000)
      await giveBack(id, 500)
      assert.equal(await statusOf(`${id}-0`), status)
      await giveBack(id, 1000)
      assert.equal(await statusOf(`${id}-0`), 'Refunded')
      assert.equal(await refundedSoFar(id), 1000)
    }
  },
)

test('a bundle and its courses stand or fall together', {skip}, async () => {
  await prisma.product.create({data: {id: bundleProductId, name: 'Bundle'}})
  const all = ['bundle-0', 'bundle-0~a', 'bundle-0~b']
  for (const id of all)
    await prisma.purchase.create({
      data: {
        id,
        productId: id === 'bundle-0' ? bundleProductId : 'course',
        totalAmount: 0,
      },
    })
  await chargeFor('bundle', 1000)
  await giveBack('bundle', 700)
  assert.deepEqual(
    await Promise.all(all.map(statusOf)),
    all.map(() => 'Valid'),
  )
  await giveBack('bundle', 1000)
  assert.deepEqual(
    await Promise.all(all.map(statusOf)),
    all.map(() => 'Refunded'),
  )
})

test(
  'late and repeated refund events change nothing back',
  {skip},
  async () => {
    for (const when of ['late', 'together']) {
      await prisma.purchase.create({
        data: {id: `${when}-0`, productId: 'course', totalAmount: 10},
      })
      await chargeFor(when, 1000)
    }
    await giveBack('late', 1000)
    await giveBack('late', 1000)
    // Stripe's answer to the first event was read before the second refund.
    await giveBack('late', 500)
    assert.equal(await statusOf('late-0'), 'Refunded')
    assert.equal(await refundedSoFar('late'), 1000)

    // The second event is saved while the first still holds the older answer.
    afterStripe = () => giveBack('together', 1000)
    await giveBack('together', 500)
    assert.equal(await statusOf('together-0'), 'Refunded')
    assert.equal(await refundedSoFar('together'), 1000)
  },
)

test('what we recorded as paid never decides', {skip}, async () => {
  // A charge with no recorded amount, and one in a currency without cents.
  for (const [id, amount, recorded] of [
    ['unrecorded', 1000, 0],
    ['yen', 50, 5000],
  ] as const) {
    await prisma.purchase.create({
      data: {id: `${id}-0`, productId: 'course', totalAmount: 0},
    })
    await chargeFor(id, amount, recorded)
    await giveBack(id, amount - 1)
    assert.equal(await statusOf(`${id}-0`), 'Valid')
    await giveBack(id, amount)
    assert.equal(await statusOf(`${id}-0`), 'Refunded')
  }
})

test('a refund between the read and the claim stops it', {skip}, async () => {
  await teamCode('between', ['Valid'])
  let refunded = false
  intercept = async (params, next) => {
    const result = await next(params)
    if (params.model === 'Coupon' && params.action === 'findUnique') {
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

/** How many of these claims, all made at once, got each answer. */
async function claimTogether(id: string, people: string[]) {
  const answers = await Promise.all(people.map((who) => claim(id, who)))
  const counts: Record<string, number> = {}
  for (const {status, body} of answers) {
    const answer = status === 200 ? 'seat' : body.message
    counts[answer] = (counts[answer] ?? 0) + 1
  }
  return counts
}
const twelve = (id: string) =>
  Array.from({length: 12}, (_, n) => `${id}${n}@example.test`)

for (const [name, id, statuses] of [
  ['a team link', 'full', ['Valid']],
  ['a team link two purchases paid for', 'full-twice', ['Valid', 'Valid']],
  ['a code with no team', 'full-free', []],
] as const)
  test(`${name} never gives more seats than it has`, {skip}, async () => {
    await teamCode(id, [...statuses])
    assert.deepEqual(await claimTogether(id, twelve(id)), {
      seat: 5,
      [`coupon-is-invalid-${id}`]: 7,
    })
    assert.equal(await used(id), 5)
    const saved = statuses.length
      ? await seats(id)
      : await prisma.purchase.findMany({where: {couponId: id}})
    assert.equal(saved.length, 5)
  })

test('a code with no limit gives everyone a seat', {skip}, async () => {
  await teamCode('unlimited', [], -1)
  const answers = await claimTogether('unlimited', twelve('unlimited'))
  assert.deepEqual(answers, {seat: 12})
  assert.equal(await used('unlimited'), 12)
})

test('seats bought during a claim count', {skip}, async () => {
  await teamCode('bought', ['Valid'], 1)
  let bought = false
  intercept = async (params, next) => {
    const result = await next(params)
    if (params.model === 'Coupon' && params.action === 'findUnique') {
      // Someone else takes the only seat, and the team buys five more.
      await other.coupon.update({
        where: {id: 'bought'},
        data: {maxUses: 6, usedCount: 1},
      })
      bought = true
    }
    return result
  }
  assert.equal((await claim('bought')).status, 200)
  assert.ok(bought)
  assert.equal(await used('bought'), 2)
})

test('one person claiming twice at once gets one seat', {skip}, async () => {
  await teamCode('twice', ['Valid'])
  const who = 'twice@example.test'
  await prisma.user.create({data: {email: who}})
  assert.deepEqual(await claimTogether('twice', [who, who]), {
    seat: 1,
    [`already-purchased-${who}`]: 1,
  })
  assert.equal(await used('twice'), 1)
})

for (const [name, id, purchase] of [
  [
    'someone whose own purchase was refunded',
    'came-back',
    {productId: 'course', status: 'Refunded'},
  ],
  [
    'someone who owns another course',
    'other-course',
    {productId: 'other', status: 'Valid'},
  ],
  [
    'the person who bought the team seats',
    'team-buyer',
    {productId: 'course', status: 'Valid', bulkCouponId: 'team-buyer'},
  ],
] as const)
  test(`${name} can claim a seat`, {skip}, async () => {
    await teamCode(id, ['Valid'])
    await prisma.product.upsert({
      where: {id: 'other'},
      create: {id: 'other', name: 'Other'},
      update: {},
    })
    const email = `${id}@example.test`
    const user = await prisma.user.create({data: {email}})
    await prisma.purchase.create({
      data: {...purchase, userId: user.id, totalAmount: 100},
    })
    assert.equal((await claim(id, email)).status, 200)
    assert.deepEqual(
      (await seats(id)).map(({userId}) => userId),
      [user.id],
    )
    assert.equal(await used(id), 1)
  })
