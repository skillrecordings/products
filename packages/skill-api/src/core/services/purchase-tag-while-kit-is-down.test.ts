import http from 'http'
import type {AddressInfo} from 'net'
import {inspect} from 'util'
import {Inngest} from 'inngest'
import {prisma} from '@skillrecordings/database'
import {PURCHASE_TAGGING_FAILED_EVENT} from '@skillrecordings/inngest'
import {sendServerEmail} from '../../server'

let mockSoldAt: Date

// The real webhook, retry job and Kit package, with a small server as Kit.
jest.mock('@skillrecordings/database', () => ({
  FoldedEmailCollisionError: class extends Error {},
  UpgradeNotSavedError: class extends Error {},
  getSdk: () => ({}),
  prisma: {purchase: {findUnique: jest.fn()}},
}))
jest.mock('@skillrecordings/commerce-server', () => ({
  recordNewPurchase: jest.fn(async () => ({
    user: {id: 'user-1', email: 'buyer@example.test'},
    purchase: {id: 'purchase-1', productId: 'product-1', createdAt: mockSoldAt},
    purchaseInfo: {quantity: 1},
  })),
  NO_ASSOCIATED_PRODUCT: 'no-associated-product',
  StripeProvider: jest.fn(),
  defaultPaymentOptions: jest.fn(),
}))
jest.mock('@skillrecordings/stripe-sdk', () => ({
  defaultContext: {stripe: {}},
}))
jest.mock('../../lib/sanity-client', () => ({
  liveSanityClient: {
    fetch: jest.fn(async () => ({
      hasContent: true,
      product: {slug: 'a-course', convertkitPurchasedTagId: '7'},
    })),
  },
}))
jest.mock('../../server', () => ({
  postSaleToSlack: jest.fn(),
  postToSlack: jest.fn(),
  sendServerEmail: jest.fn(),
}))

type Reply = (res: http.ServerResponse) => void
const says =
  (status: number, body: unknown): Reply =>
  (res) => {
    res.statusCode = status
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
  }

const troubles: [string, Reply][] = [
  ['is failing', says(500, {error: 'Internal Server Error'})],
  ['is limiting us', says(429, 'Retry Later')],
  ['refuses our key', says(401, {error: 'Authorization Failed'})],
  ['has lost the tag', says(404, {error: 'Not Found'})],
  ['shows a holding page', says(200, '<html>')],
  ['cuts the connection', (res) => void res.destroy()],
]

/** What Kit keeps, and how it answers instead while there is trouble. */
let kit: {tagged: string[]; fields: Record<string, string>}
let instead: {[call: string]: Reply}
let known: boolean
let kitEmail: string
let asked: string[]
let lookedUp: string | null
let server: http.Server
let buy: () => Promise<any>
let retry: () => Promise<any>
const send = jest.spyOn(Inngest.prototype, 'send')
const logged: unknown[][] = []
const previousEnv = {...process.env}

const kitAnswers = (req: http.IncomingMessage, res: http.ServerResponse) => {
  let text = ''
  req.on('data', (part) => (text += part))
  req.on('end', () => {
    const call = `${req.method} ${req.url?.split('?')[0]}`
    asked.push(call)
    const trouble = instead[call] ?? instead.every
    if (trouble) return trouble(res)
    const body = text && JSON.parse(text)
    const person = {
      id: 42,
      email_address: kitEmail,
      fields: kit.fields,
    }
    if (call === 'POST /tags/7/subscribe') {
      kit.tagged.push(body.email)
      // Kit has the tag now, even if its answer gets lost.
      if (instead.lost) return instead.lost(res)
      return says(200, {subscription: {subscriber: person}})(res)
    }
    if (call === 'PUT /subscribers/42') {
      Object.assign(kit.fields, body.fields)
      return says(200, {subscriber: person})(res)
    }
    if (call === 'GET /subscribers') {
      lookedUp = new URL(req.url!, 'http://kit').searchParams.get(
        'email_address',
      )
      return says(200, {
        subscribers: known || kit.tagged.length ? [person] : [],
      })(res)
    }
    if (call === 'GET /subscribers/42/tags')
      return says(200, {
        tags: kit.tagged.length ? [{id: 8}, {id: 7}] : [{id: 8}],
      })(res)
    says(200, {subscriber: person})(res)
  })
}

beforeAll(async () => {
  server = http.createServer(kitAnswers)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  process.env.CONVERTKIT_BASE_URL = `http://127.0.0.1:${
    (server.address() as AddressInfo).port
  }`
  process.env.CONVERTKIT_API_SECRET = 'made-up-secret'
  process.env.CONVERTKIT_PUBLIC_TOKEN = 'made-up-key'
  process.env.INNGEST_EVENT_KEY = 'made-up-event-key'
  process.env.INNGEST_APP_NAME = 'shop'
  process.env.SKIP_CK_TAGGING = 'false'
  process.env.SLACK_ANNOUNCE_CHANNEL_ID = ''

  const {processStripeWebhook} = await import('./process-stripe-webhook')
  const {retryPurchaseTagging} = await import(
    './convertkit/retry-purchase-tagging'
  )
  const event = {
    id: 'evt_1',
    type: 'checkout.session.completed',
    data: {object: {id: 'cs_1', metadata: {}, payment_status: 'paid'}},
  }
  buy = () =>
    processStripeWebhook(event, {
      nextAuthOptions: {} as any,
      paymentOptions: {providers: {stripe: {}}} as any,
    })
  const job = retryPurchaseTagging({
    createFunction: (_config: any, _trigger: any, run: any) => run,
  } as any) as any
  retry = () =>
    job({
      event: {data: {purchaseId: 'purchase-1'}},
      step: {run: (_name: string, work: () => unknown) => work()},
    })
})

afterAll(async () => {
  process.env = previousEnv
  await new Promise((done) => server.close(done))
})

beforeEach(() => {
  kit = {tagged: [], fields: {}}
  instead = {}
  known = false
  kitEmail = 'buyer@example.test'
  asked = []
  logged.length = 0
  jest.mocked(sendServerEmail).mockClear()
  send.mockReset().mockResolvedValue({ids: []})
  soldHoursAgo(0)
  for (const level of ['log', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation((...args) => {
      logged.push(args)
    })
  }
})

afterEach(() => {
  expect(inspect(logged, {depth: 9})).not.toMatch(
    /made-up|buyer[@+]|api_secret/i,
  )
})

const soldHoursAgo = (hours: number, change = {}) => {
  mockSoldAt = new Date(Date.now() - hours * 60 * 60 * 1000)
  jest.mocked(prisma.purchase.findUnique).mockResolvedValue({
    id: 'purchase-1',
    productId: 'product-1',
    status: 'Valid',
    createdAt: mockSoldAt,
    user: {email: 'buyer@example.test'},
    ...change,
  } as any)
}
const retriesAsked = () =>
  send.mock.calls.filter(
    ([event]: any[]) => event.name === PURCHASE_TAGGING_FAILED_EVENT,
  ).length
const stripeIsAnswered = async () => {
  await expect(buy()).resolves.toEqual({status: 200, body: 'success!'})
}
const finished = {
  tagged: ['buyer@example.test'],
  fields: {purchased_a_course_on: expect.stringMatching(/^20\d\d-\d\d-\d\d /)},
}

it('tags a buyer without the job, and asks Kit nothing extra', async () => {
  await stripeIsAnswered()
  expect(kit).toEqual(finished)
  expect(retriesAsked()).toBe(0)
  expect(asked).not.toContain('GET /subscribers')
  expect(logged).toContainEqual([
    'Kit purchase tag',
    {purchaseId: 'purchase-1', tagged: true},
  ])
})

it.each([
  ['is new to Kit', false],
  ['has only another tag', true],
])('adds the tag in the job when the buyer %s', async (_, isKnown) => {
  known = isKnown
  await expect(retry()).resolves.toEqual({tagged: true})
  expect(kit).toEqual(finished)
})

describe.each(troubles)('when Kit %s', (_, trouble) => {
  it('answers Stripe, fails until Kit is back, then tags once', async () => {
    instead = {every: trouble}
    await stripeIsAnswered()
    expect(retriesAsked()).toBe(1)
    await expect(retry()).rejects.toThrow('Kit')
    instead = {}
    await expect(retry()).resolves.toEqual({tagged: true})
    expect(kit).toEqual(finished)
    expect(sendServerEmail).toHaveBeenCalledTimes(1)
  })

  it('tags once when only the date was not saved', async () => {
    instead = {'PUT /subscribers/42': trouble}
    await stripeIsAnswered()
    expect(retriesAsked()).toBe(1)
    await expect(retry()).rejects.toThrow()
    expect(kit.fields).toEqual({})
    instead = {}
    await expect(retry()).resolves.toEqual({tagged: true})
    expect(kit).toEqual(finished)
    expect(sendServerEmail).toHaveBeenCalledTimes(1)
  })

  it('tags once when the answer to the tag was lost', async () => {
    instead = {lost: trouble}
    await stripeIsAnswered()
    expect(retriesAsked()).toBe(1)
    instead = {}
    await expect(retry()).resolves.toEqual({tagged: true})
    expect(kit).toEqual(finished)
    expect(sendServerEmail).toHaveBeenCalledTimes(1)
  })

  it.each(['GET /subscribers', 'GET /subscribers/42/tags'])(
    'does not tag again while %s cannot say who has the tag',
    async (read) => {
      kit.tagged = ['buyer@example.test']
      instead = {[read]: trouble}
      await expect(retry()).rejects.toThrow('Kit')
      expect(asked).not.toContain('POST /tags/7/subscribe')
    },
  )
})

it.each([400, 422])('reports a buyer Kit refuses with a %s', async (status) => {
  instead = {
    'POST /tags/7/subscribe': says(status, {message: 'buyer@example.test'}),
  }
  await stripeIsAnswered()
  expect(retriesAsked()).toBe(0)
  expect(logged).toContainEqual([
    'Kit purchase tag',
    {
      purchaseId: 'purchase-1',
      tagged: false,
      reason: 'Kit refused this buyer',
    },
  ])
  await expect(retry()).resolves.toEqual({
    tagged: false,
    reason: 'Kit refused this buyer',
  })
})

it.each([400, 422])(
  'asks only once for a date Kit refuses with a %s',
  async (status) => {
    instead = {
      'PUT /subscribers/42': says(status, {error: 'buyer@example.test'}),
    }
    const result = {tagged: true, reason: 'Kit refused the purchase date'}
    await stripeIsAnswered()
    expect(retriesAsked()).toBe(0)
    expect(logged).toContainEqual([
      'Kit purchase tag',
      {purchaseId: 'purchase-1', ...result},
    ])
    await expect(retry()).resolves.toEqual(result)
    expect(kit.tagged).toHaveLength(1)
  },
)

describe('someone Kit does not know', () => {
  it('is added while the sale is new', async () => {
    soldHoursAgo(5.9)
    await expect(retry()).resolves.toEqual({tagged: true})
    expect(kit).toEqual(finished)
  })

  it('is left out once they may have asked to be erased', async () => {
    soldHoursAgo(6.1)
    await expect(retry()).resolves.toEqual({
      tagged: false,
      reason: 'Kit does not know this buyer',
    })
    expect(asked).toEqual(['GET /subscribers'])
    expect(logged).toContainEqual([
      'kit.purchase_tag.left_out',
      {shop: 'shop', purchaseId: 'purchase-1'},
    ])
  })

  it('is not mistaken for another person Kit found', async () => {
    soldHoursAgo(6.1)
    known = true
    kitEmail = 'other.buyer@example.test'
    await expect(retry()).resolves.toMatchObject({tagged: false})
    expect(asked).toEqual(['GET /subscribers'])
  })
})

it('still tags someone Kit knows after an old sale, however they spell it', async () => {
  soldHoursAgo(1000)
  known = true
  kitEmail = 'Buyer@Example.test'
  await expect(retry()).resolves.toEqual({tagged: true})
  expect(kit).toEqual(finished)
})

it.each(['buyer+course@example.test', ' buyer+course@example.test '])(
  'finds a buyer by the address on file, when Kit has "%s"',
  async (inKit) => {
    soldHoursAgo(1000, {user: {email: ' Buyer+Course@Example.test '}})
    known = true
    kitEmail = inKit
    await expect(retry()).resolves.toEqual({tagged: true})
    expect(lookedUp).toBe('Buyer+Course@Example.test')
  },
)

describe('a sale Stripe sends again', () => {
  // Nothing is written from the webhook, whatever the job then finds.
  const buyAgain = async () => {
    await stripeIsAnswered()
    expect(asked).toEqual([])
    expect(retriesAsked()).toBe(1)
    return retry()
  }

  it('tags the buyer when the first delivery went wrong', async () => {
    soldHoursAgo(5)
    await expect(buyAgain()).resolves.toEqual({tagged: true})
    expect(kit).toEqual(finished)
  })

  it('does not tag a buyer twice', async () => {
    await stripeIsAnswered()
    asked = []
    soldHoursAgo(1)
    await expect(buyAgain()).resolves.toEqual({tagged: true})
    expect(kit).toEqual(finished)
  })

  it('leaves out a refunded buyer', async () => {
    soldHoursAgo(1, {status: 'Refunded'})
    await expect(buyAgain()).resolves.toMatchObject({tagged: false})
    expect(asked).toEqual([])
  })

  it('does not bring back an erased buyer', async () => {
    soldHoursAgo(6.1)
    await expect(buyAgain()).resolves.toMatchObject({tagged: false})
    expect(kit.tagged).toEqual([])
  })

  it('tags the person who has the purchase now', async () => {
    soldHoursAgo(1, {user: {email: 'new.owner@example.test'}})
    await expect(buyAgain()).resolves.toEqual({tagged: true})
    expect(kit.tagged).toEqual(['new.owner@example.test'])
  })
})

it('answers Stripe after 10 seconds when Kit never does', async () => {
  let release = () => {}
  const reached = new Promise<void>((resolve) => {
    instead = {
      every: (res) => {
        release = () => void res.destroy()
        resolve()
      },
    }
  })
  const {setImmediate} = globalThis
  jest.useFakeTimers()
  try {
    const answer = buy()
    await reached
    jest.advanceTimersByTime(9_999)
    await new Promise((resolve) => setImmediate(resolve))
    expect(retriesAsked()).toBe(0)
    jest.advanceTimersByTime(1)
    await expect(answer).resolves.toEqual({status: 200, body: 'success!'})
    expect(retriesAsked()).toBe(1)
  } finally {
    jest.useRealTimers()
    release()
  }
})
