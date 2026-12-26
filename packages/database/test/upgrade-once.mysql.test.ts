import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {after, before, beforeEach, test} from 'node:test'

// Drives checkout, webhook, refund and quote together against a real MySQL,
// because the rule under test is a unique index. Only Stripe and Postmark are
// pretend. Build the packages first, then on a fresh MySQL 8 instance:
//   URL=mysql://root@127.0.0.1:47327/products_upgrade_once
//   DATABASE_URL=$URL pnpm --filter @skillrecordings/database exec prisma db push
//   UPGRADE_ONCE_MYSQL_URL=$URL pnpm --filter @skillrecordings/database \
//     exec tsx --test test/upgrade-once.mysql.test.ts
// Never point this test at a shared instance.
const url = process.env.UPGRADE_ONCE_MYSQL_URL
const skip = !url

const secret = 'made-up-secret'
const sent: {subject: string; text: string}[] = []
const sessions = new Map<string, any>()
/** The coupon behind each promotion code. */
const promotions = new Map<string, string>()
let credits = 0
const errors: unknown[][] = []

const stripe = {
  customers: {
    create: async ({email}: {email: string}) => ({id: `cus_${email}`}),
  },
  coupons: {
    // Checkout makes a coupon of its own for what an upgrade gives credit for.
    create: async () => ({id: `credit_${++credits}`}),
    retrieve: async () => ({percent_off: 50}),
  },
  promotionCodes: {
    create: async ({coupon}: {coupon: string}) => {
      const id = `promo_${promotions.size + 1}`
      promotions.set(id, coupon)
      return {id}
    },
  },
  charges: {
    retrieve: async (id: string) => ({
      id,
      amount: 1000,
      amount_refunded: 0,
      refunded: true, // Read only when a refund arrives.
      balance_transaction: {net: 970, fee: 30},
    }),
  },
  checkout: {
    sessions: {
      create: async (session: any) => {
        const id = `cs_${sessions.size + 1}`
        sessions.set(id, session)
        return {url: id}
      },
      retrieve: async (id: string) => {
        const {customer, line_items, metadata, discounts} = sessions.get(id)
        const product = line_items[0].price.replace('price_', 'prod_')
        return {
          id,
          metadata,
          customer: {
            id: customer ?? `cus_${id}`,
            email: customer?.replace('cus_', '') ?? `${id}@example.test`,
            name: null,
          },
          line_items: {
            data: [
              {
                quantity: line_items[0].quantity,
                price: {product: {id: product, name: product}},
                discounts: discounts.map(({coupon, promotion_code}: any) => ({
                  discount: {
                    coupon: {id: coupon ?? promotions.get(promotion_code)},
                  },
                })),
              },
            ],
          },
          payment_intent: {charges: {data: [{id: `ch_${id}`, amount: 1000}]}},
        }
      },
    },
  },
}

type Intercept = (params: any, next: any) => Promise<unknown>
/** Stands between the app and the database, to order two deliveries exactly. */
let intercept: Intercept | undefined

let app: Awaited<ReturnType<typeof load>>

async function load() {
  assert.ok(url)
  const target = new URL(url)
  assert.equal(target.hostname, '127.0.0.1')
  assert.ok(Number(target.port) >= 1024 && target.port !== '3306')
  assert.equal(target.pathname, '/products_upgrade_once')
  Object.assign(process.env, {
    DATABASE_URL: url,
    NEXTAUTH_SECRET: secret,
    NEXT_PUBLIC_APP_NAME: 'epic-web',
    NEXT_PUBLIC_SUPPORT_EMAIL: 'support@example.test',
    POSTMARK_KEY: 'made-up-key',
    NEXT_PUBLIC_SANITY_PROJECT_ID: 'unused',
    NEXT_PUBLIC_SANITY_DATASET_ID: 'unused',
    NEXT_PUBLIC_SANITY_API_VERSION: '2021-10-21',
    SKIP_CK_TAGGING: 'true',
    STRIPE_SECRET_TOKEN: 'made-up-token',
  })
  for (const name of ['INNGEST_EVENT_KEY', 'SLACK_ANNOUNCE_CHANNEL_ID'])
    delete process.env[name]

  const fromApi = createRequire(require.resolve('../../skill-api/package.json'))
  fromApi('nodemailer').createTransport = () => ({
    sendMail: async (mail: any) => {
      sent.push(mail)
      return {messageId: 'pm_1'}
    },
  })
  fromApi('@skillrecordings/stripe-sdk').defaultContext.stripe = stripe

  const {prisma} = fromApi('@skillrecordings/database')
  prisma.$use((params: any, next: any) =>
    intercept ? intercept(params, next) : next(params),
  )
  const {StripeProvider, defaultPaymentOptions} = fromApi(
    '@skillrecordings/commerce-server',
  )
  const {stripeCheckout} = fromApi('./dist/core/services/stripe-checkout')
  const {processStripeWebhook} = fromApi(
    './dist/core/services/process-stripe-webhook',
  )
  const {encode} = fromApi('next-auth/jwt')
  const {pricing} = createRequire(
    require.resolve('../../skill-lesson/package.json'),
  )('./trpc/routers/pricing')
  const paymentOptions = defaultPaymentOptions({
    stripeProvider: StripeProvider({defaultStripeClient: stripe}),
  })

  /** What the buyer's browser would send: their session, and nothing else. */
  const request = async (email?: string, country = 'US') => {
    const user = email && (await prisma.user.findUnique({where: {email}}))
    const token = user && (await encode({token: {sub: user.id}, secret}))
    return {
      headers: {origin: 'https://site.test', 'x-vercel-ip-country': country},
      cookies: token ? {'next-auth.session-token': token} : {},
    }
  }

  return {
    prisma,
    async checkout(email: string | undefined, query: object) {
      const req = {...(await request(email)), query}
      return await stripeCheckout({
        params: {req},
        options: {paymentOptions},
      })
    },
    async quote(email: string, productId: string) {
      const req = await request(email)
      return await pricing.createCaller({req}).formatted({
        productId,
        quantity: 1,
      })
    },
    pay: (sessionId: string) =>
      processStripeWebhook(
        {
          id: `evt_${sessionId}`,
          livemode: false,
          type: 'checkout.session.completed',
          data: {object: {id: sessionId, payment_status: 'paid'}},
        },
        {paymentOptions},
      ),
    refund: (sessionId: string) =>
      processStripeWebhook(
        {
          id: `evt_refund_${sessionId}`,
          type: 'charge.refunded',
          data: {
            object: {
              id: `ch_${sessionId}`,
              metadata: sessions.get(sessionId).metadata,
            },
          },
        },
        {paymentOptions},
      ),
    purchaseFor: (sessionId: string) =>
      prisma.purchase.findFirst({
        where: {merchantCharge: {identifier: `ch_${sessionId}`}},
      }),
  }
}

const refused = {status: 200, body: {refused: true, alerted: true}}
const success = {status: 200, body: 'success!'}

before(async () => {
  if (skip) return
  app = await load()
  const {prisma} = app
  for (const table of ['user', 'purchase', 'product'])
    assert.equal(await prisma[table].count(), 0, `${table} must be empty`)
  console.error = (...line) => void errors.push(line)
  console.log = () => {}
  console.warn = () => {}

  const account = await prisma.merchantAccount.create({
    data: {label: 'stripe', status: 1},
  })
  await prisma.merchantCoupon.create({
    data: {
      id: 'half',
      identifier: 'half',
      type: 'ppp',
      status: 1,
      percentageDiscount: 0.5,
      merchantAccountId: account.id,
    },
  })
  for (const id of ['course', 'bundle']) {
    await prisma.product.create({
      data: {
        id,
        name: id,
        status: 1,
        productType: 'self-paced',
        prices: {
          create: {unitAmount: id === 'course' ? 100 : 300, status: 1},
        },
      },
    })
    const merchantProduct = await prisma.merchantProduct.create({
      data: {
        identifier: `prod_${id}`,
        status: 1,
        productId: id,
        merchantAccountId: account.id,
      },
    })
    await prisma.merchantPrice.create({
      data: {
        identifier: `price_${id}`,
        status: 1,
        merchantAccountId: account.id,
        merchantProductId: merchantProduct.id,
      },
    })
  }
  await prisma.upgradableProducts.create({
    data: {upgradableFromId: 'course', upgradableToId: 'bundle'},
  })
})

after(() => app?.prisma.$disconnect())

beforeEach(() => {
  intercept = undefined
  sent.length = 0
  errors.length = 0
})

/** A buyer who paid the lower price for their region. */
async function restrictedBuyer(email: string) {
  await app.prisma.user.create({data: {email}})
  const {redirect} = await app.checkout(email, {
    productId: 'course',
    couponId: 'half',
  })
  assert.deepEqual(await app.pay(redirect), success)
  const purchase = await app.purchaseFor(redirect)
  assert.equal(purchase.status, 'Restricted')
  return purchase
}

const lift = (email: string, upgradeFromPurchaseId: string) =>
  app.checkout(email, {productId: 'course', upgradeFromPurchaseId})

function assertRefused(response: any, status = 409) {
  assert.equal(response.status, status)
  assert.equal(response.redirect, undefined)
  assert.match(response.body, /You haven't been charged/)
  assert.match(response.body, /mailto:support@example\.test/)
}

test('a new buyer pays and gets the course', {skip}, async () => {
  const {redirect, status} = await app.checkout(undefined, {
    productId: 'course',
  })
  assert.equal(status, 303)
  assert.deepEqual(await app.pay(redirect), success)
  const purchase = await app.purchaseFor(redirect)
  assert.equal(purchase.status, 'Valid')
  assert.equal(purchase.upgradedFromId, null)
})

test('lift, refund, lift again', {skip}, async () => {
  const email = 'lifter@example.test'
  const old = await restrictedBuyer(email)
  assert.equal((await app.quote(email, 'course')).upgradeFromPurchaseId, old.id)

  const first = await lift(email, old.id)
  assert.equal(first.status, 303)
  // They get credit for what they paid, not the price for their region.
  assert.match(sessions.get(first.redirect).discounts[0].coupon, /^credit_/)
  assert.deepEqual(await app.pay(first.redirect), success)
  const lifted = await app.purchaseFor(first.redirect)
  assert.equal(lifted.status, 'Valid')
  assert.equal(lifted.upgradedFromId, old.id)

  assert.deepEqual(await app.refund(first.redirect), success)
  assert.equal((await app.purchaseFor(first.redirect)).status, 'Refunded')

  const started = sessions.size
  const quote = await app.quote(email, 'course')
  assert.equal(quote.upgradeFromPurchaseId, undefined)
  assertRefused(await lift(email, old.id))
  // The same old purchase can't go to another product either.
  assertRefused(
    await app.checkout(email, {
      productId: 'bundle',
      upgradeFromPurchaseId: old.id,
    }),
  )
  assert.equal(sessions.size, started)

  // Nor once the upgrade belongs to someone else.
  const other = await app.prisma.user.create({
    data: {email: 'other@example.test'},
  })
  await app.prisma.purchase.update({
    where: {id: lifted.id},
    data: {userId: other.id, status: 'Valid'},
  })
  assertRefused(await lift(email, old.id))
  assert.equal(sessions.size, started)
  assert.deepEqual(errors, [])
})

test('an ordinary upgrade, once', {skip}, async () => {
  const email = 'upgrader@example.test'
  await app.prisma.user.create({data: {email}})
  const course = await app.checkout(email, {productId: 'course'})
  assert.deepEqual(await app.pay(course.redirect), success)
  const old = await app.purchaseFor(course.redirect)
  const quote = await app.quote(email, 'bundle')
  assert.equal(quote.upgradeFromPurchaseId, old.id)
  assert.equal(quote.fixedDiscountForUpgrade, 100)

  const upgrade = {productId: 'bundle', upgradeFromPurchaseId: old.id}
  const bundle = await app.checkout(email, upgrade)
  assert.equal(bundle.status, 303)
  assert.deepEqual(await app.pay(bundle.redirect), success)
  const saved = await app.purchaseFor(bundle.redirect)
  assert.equal(saved.upgradedFromId, old.id)
  assertRefused(await app.checkout(email, upgrade))
})

test(
  'two tabs both paid: one is saved, the other is for support',
  {skip},
  async () => {
    const email = 'tabs@example.test'
    const old = await restrictedBuyer(email)
    const tabs = [await lift(email, old.id), await lift(email, old.id)]
    const answers = await Promise.all(
      tabs.map(({redirect}) => app.pay(redirect)),
    )
    const loser = answers.findIndex(({body}) => body !== 'success!')
    assert.deepEqual(answers[loser], refused)
    assert.deepEqual(answers[1 - loser], success)
    const lost = tabs[loser].redirect
    const line = [
      'Paid upgrade not saved: refund this payment',
      {
        checkoutSessionId: lost,
        productId: 'course',
        upgradedFromPurchaseId: old.id,
        eventId: `evt_${lost}`,
      },
    ]
    assert.deepEqual(errors, [line])
    assert.equal(sent.length, 1)
    assert.match(sent[0].text, new RegExp(`Checkout session ID: ${lost}`))

    assert.deepEqual(await app.pay(lost), refused)
    assert.deepEqual(errors, [line, line])

    // Support refunds it. There is no purchase to update, and nothing is wrong.
    assert.equal((await app.refund(lost)).status, 200)
    assert.deepEqual(errors, [line, line])
    assert.equal(await app.purchaseFor(lost), null)
    const kept = await app.purchaseFor(tabs[1 - loser].redirect)
    assert.equal(kept.status, 'Valid')
  },
)

test(
  'one payment delivered twice at once is never one to refund',
  {skip},
  async () => {
    for (let round = 0; round < 10; round++) {
      const email = `twice${round}@example.test`
      const old = await restrictedBuyer(email)
      const {redirect} = await lift(email, old.id)
      const answers = await Promise.all([app.pay(redirect), app.pay(redirect)])
      assert.deepEqual(answers, [success, success])
      const upgrades = await app.prisma.purchase.count({
        where: {upgradedFromId: old.id},
      })
      assert.equal(upgrades, 1)
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(sent, [])
  },
)

const isRead = ({action}: any) => action.startsWith('find')
const isSave = ({model, action}: any) =>
  model === 'Purchase' && action === 'create'

test(
  'a save that fails while the same payment is being saved',
  {skip},
  async () => {
    const email = 'overlap@example.test'
    const old = await restrictedBuyer(email)
    const {redirect} = await lift(email, old.id)

    // The save fails, and after the next read the other delivery finishes.
    let failed = false
    intercept = async (params, next) => {
      if (isSave(params)) {
        failed = true
        throw new Error('connection lost')
      }
      const result = await next(params)
      if (failed && isRead(params)) {
        intercept = undefined
        assert.deepEqual(await app.pay(redirect), success)
      }
      return result
    }
    assert.deepEqual(await app.pay(redirect), success)
    assert.equal(intercept, undefined)
    assert.equal((await app.purchaseFor(redirect)).upgradedFromId, old.id)
    assert.deepEqual(errors, [])
    assert.deepEqual(sent, [])
  },
)

test('no refund is decided on a read that failed', {skip}, async () => {
  const email = 'unread@example.test'
  const old = await restrictedBuyer(email)
  const {redirect} = await lift(email, old.id)

  let failed = false
  intercept = async (params, next) => {
    if (isSave(params)) {
      const original = intercept
      intercept = undefined
      assert.deepEqual(await app.pay(redirect), success)
      intercept = original
      failed = true
      throw new Error('connection lost')
    }
    if (failed && isRead(params) && params.model === 'MerchantCharge')
      throw new Error('cannot read')
    return await next(params)
  }
  await assert.rejects(app.pay(redirect), /cannot read/)
  assert.deepEqual(sent, [])
  intercept = undefined
  assert.deepEqual(await app.pay(redirect), success)
  assert.deepEqual(sent, [])
})

test(
  'a save that fails for another reason is tried again',
  {skip},
  async () => {
    const email = 'again@example.test'
    const old = await restrictedBuyer(email)
    const upgrade = await lift(email, old.id)
    const ordinary = await app.checkout(undefined, {productId: 'course'})
    for (const {redirect} of [upgrade, ordinary]) {
      intercept = async (params, next) => {
        if (isSave(params)) throw new Error('connection lost')
        return await next(params)
      }
      await assert.rejects(app.pay(redirect), /connection lost/)
      intercept = undefined
      assert.equal(await app.purchaseFor(redirect), null)
      assert.deepEqual(await app.pay(redirect), success)
      assert.equal((await app.purchaseFor(redirect)).status, 'Valid')
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(sent, [])
  },
)

test(
  'a refund that arrives while its upgrade is being saved',
  {skip},
  async () => {
    // The payment lands after the refund's first, second or third read, or
    // after its answer if it never gets that far.
    for (const landsAfter of [1, 2, 3]) {
      const email = `early-refund${landsAfter}@example.test`
      const old = await restrictedBuyer(email)
      const {redirect} = await lift(email, old.id)
      let reads = 0
      intercept = async (params, next) => {
        const result = await next(params)
        if (isRead(params) && ++reads === landsAfter) {
          intercept = undefined
          assert.deepEqual(await app.pay(redirect), success)
        }
        return result
      }
      await assert.rejects(app.refund(redirect), /no-purchase-found-for-charge/)
      intercept = undefined
      assert.deepEqual(await app.pay(redirect), success)
      assert.deepEqual(await app.refund(redirect), success)
      assert.equal((await app.purchaseFor(redirect)).status, 'Refunded')
    }
  },
)

test('a team gets its seats', {skip}, async () => {
  const {redirect} = await app.checkout(undefined, {
    productId: 'course',
    quantity: 3,
  })
  assert.deepEqual(await app.pay(redirect), success)
  const {bulkCouponId} = await app.purchaseFor(redirect)
  const seats = await app.prisma.coupon.findUnique({where: {id: bulkCouponId}})
  assert.equal(seats.maxUses, 3)
})
