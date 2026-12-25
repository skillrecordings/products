import {
  isCourseBuilderCheckoutSession,
  processStripeWebhook,
  receiveInternalStripeWebhooks,
  receiveStripeWebhooks,
} from './process-stripe-webhook'
import {
  NO_ASSOCIATED_PRODUCT,
  recordNewPurchase,
} from '@skillrecordings/commerce-server'
import {
  FoldedEmailCollisionError,
  UpgradeNotSavedError,
} from '@skillrecordings/database'
import {PURCHASE_TAGGING_FAILED_EVENT} from '@skillrecordings/inngest'
import {Inngest} from 'inngest'
import nodeFetch from 'node-fetch'
import {sendPostmarkEmail} from '../../lib/postmark'
import {postSaleToSlack} from '../../server'
import {convertkitTagPurchase} from './convertkit'

const mockUpdatePurchaseStatusForCharge = jest.fn()
const mockGetUpgradedPurchaseIds = jest.fn()
const mockGetPurchaseForStripeCharge = jest.fn()
const {Response} = jest.requireActual<typeof import('node-fetch')>('node-fetch')

jest.mock('@skillrecordings/database', () => ({
  FoldedEmailCollisionError: jest.requireActual(
    '../../../../database/src/email-identity',
  ).FoldedEmailCollisionError,
  UpgradeNotSavedError: jest.requireActual(
    '../../../../database/src/upgrade-not-saved',
  ).UpgradeNotSavedError,
  getSdk: () => ({
    getUpgradedPurchaseIds: mockGetUpgradedPurchaseIds,
    getPurchaseForStripeCharge: mockGetPurchaseForStripeCharge,
    updatePurchaseStatusForCharge: mockUpdatePurchaseStatusForCharge,
    findOrCreateUser: jest.fn(),
    transferPurchasesToNewUser: jest.fn(),
  }),
  prisma: {},
}))
jest.mock('@skillrecordings/commerce-server', () => ({
  recordNewPurchase: jest.fn(async () => ({
    user: {id: 'user-1', email: 'buyer@example.com'},
    purchase: {id: 'purchase-1', productId: 'product-1', createdAt: new Date()},
    purchaseInfo: {quantity: 1},
  })),
  NO_ASSOCIATED_PRODUCT: 'no-associated-product',
  StripeProvider: jest.fn(),
  defaultPaymentOptions: jest.fn(),
}))
jest.mock('@skillrecordings/stripe-sdk', () => ({
  defaultContext: {stripe: {}},
}))
jest.mock('../../server', () => ({
  postSaleToSlack: jest.fn(),
  sendServerEmail: jest.fn(),
}))
jest.mock('./convertkit', () => ({convertkitTagPurchase: jest.fn()}))
jest.mock('../../lib/postmark', () => ({sendPostmarkEmail: jest.fn()}))
jest.mock('micro', () => ({buffer: jest.fn(async () => Buffer.from('{}'))}))
jest.mock('node-fetch', () => ({
  __esModule: true,
  default: jest.fn(),
  Headers: jest.fn(),
}))

const COURSE_BUILDER_METADATA = {
  siteName: 'epic-web',
  cbPricingContract: '2026-11-01',
  productId: 'product-1',
}
const LEGACY_METADATA = {siteName: 'epic-web', productId: 'product-1'}

const checkoutCompleted = (metadata: Record<string, string> | null) => ({
  id: 'evt_1',
  livemode: true,
  type: 'checkout.session.completed',
  data: {
    object: {
      id: 'cs_test_1',
      object: 'checkout.session',
      metadata,
      payment_status: 'paid',
    },
  },
})

const paymentOptions = {
  providers: {
    stripe: {
      getPurchaseInfo: jest.fn(async () => ({
        email: 'buyer@example.test',
        productIdentifier: 'prod_1',
      })),
      paymentClient: {
        webhooks: {constructEvent: jest.fn()},
      },
    },
  },
} as any

const options = {nextAuthOptions: undefined as any, paymentOptions}

const ORIGINAL_ENV = process.env

beforeEach(() => {
  jest.clearAllMocks()
  process.env = {...ORIGINAL_ENV}
  delete process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS
  delete process.env.INNGEST_EVENT_KEY
  process.env.SLACK_ANNOUNCE_CHANNEL_ID = ''
  process.env.SKIP_CK_TAGGING = 'true'
  process.env.NEXT_PUBLIC_APP_NAME = 'epic-web'
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL = 'support@example.test'
  delete process.env.PURCHASE_ALERT_EMAIL
  jest
    .mocked(sendPostmarkEmail)
    .mockResolvedValue({messageId: 'pm_1', rejected: []})
})

afterAll(() => {
  process.env = ORIGINAL_ENV
})

describe('a purchase that could not be tagged in Kit', () => {
  const send = jest.spyOn(Inngest.prototype, 'send')
  const buy = () =>
    processStripeWebhook(checkoutCompleted(LEGACY_METADATA), options)
  const jobs = () =>
    send.mock.calls
      .map(([event]) => event as {name: string; data: unknown})
      .filter(({name}) => name === PURCHASE_TAGGING_FAILED_EVENT)

  beforeEach(() => {
    delete process.env.SKIP_CK_TAGGING
    process.env.INNGEST_EVENT_KEY = 'made-up-event-key'
    process.env.SLACK_ANNOUNCE_CHANNEL_ID = 'sales'
    jest.spyOn(console, 'error').mockImplementation(() => {})
    send.mockResolvedValue({ids: []})
    jest.mocked(convertkitTagPurchase).mockRejectedValue(new Error('no Sanity'))
  })

  afterAll(() => {
    send.mockRestore()
    jest.mocked(convertkitTagPurchase).mockReset()
  })

  it('still finishes, and leaves the tag to a job', async () => {
    await expect(buy()).resolves.toEqual({status: 200, body: 'success!'})
    expect(jobs()).toEqual([
      {name: PURCHASE_TAGGING_FAILED_EVENT, data: {purchaseId: 'purchase-1'}},
    ])
    expect(postSaleToSlack).toHaveBeenCalledTimes(1)
  })

  it('still finishes when the job cannot be started', async () => {
    send.mockImplementation(async (event: any) => {
      if (event.name === PURCHASE_TAGGING_FAILED_EVENT) throw new Error('down')
      return {ids: []}
    })
    await expect(buy()).resolves.toEqual({status: 200, body: 'success!'})
    expect(postSaleToSlack).toHaveBeenCalledTimes(1)
  })

  it('finishes a repeated sale with one error when the job is refused', async () => {
    jest.mocked(recordNewPurchase).mockResolvedValueOnce({
      user: {id: 'user-1', email: 'buyer@example.com'},
      purchase: {
        id: 'purchase-1',
        productId: 'product-1',
        createdAt: new Date(Date.now() - 120_000),
      },
      purchaseInfo: {quantity: 1},
    } as any)
    send.mockImplementation(async (event: any) => {
      if (event.name === PURCHASE_TAGGING_FAILED_EVENT)
        throw new Error('Inngest API Error: 401 Event key not found')
      return {ids: []}
    })
    await expect(buy()).resolves.toEqual({status: 200, body: 'success!'})
    expect(convertkitTagPurchase).not.toHaveBeenCalled()
    expect(jest.mocked(console.error).mock.calls).toEqual([
      [
        'Could not ask for the Kit tag again',
        {purchaseId: 'purchase-1', error: expect.any(Error)},
      ],
    ])
  })

  it('waits 3 seconds at most for the job to be taken', async () => {
    const {setImmediate} = globalThis
    jest.useFakeTimers()
    try {
      let asked = () => {}
      const retryEvent = new Promise<void>((resolve) => (asked = resolve))
      send.mockImplementation(async (event: any) => {
        if (event.name !== PURCHASE_TAGGING_FAILED_EVENT) return {ids: []}
        asked()
        return new Promise(() => {})
      })
      const answer = buy()
      await retryEvent
      jest.advanceTimersByTime(2_999)
      await new Promise((resolve) => setImmediate(resolve))
      expect(postSaleToSlack).not.toHaveBeenCalled()
      jest.advanceTimersByTime(1)
      await expect(answer).resolves.toEqual({status: 200, body: 'success!'})
    } finally {
      jest.useRealTimers()
    }
    expect(postSaleToSlack).toHaveBeenCalledTimes(1)
    expect(console.error).toHaveBeenCalledWith(
      'Could not ask for the Kit tag again',
      {purchaseId: 'purchase-1', error: expect.any(Error)},
    )
  })

  it('still finishes on a site with no jobs', async () => {
    delete process.env.INNGEST_EVENT_KEY
    await expect(buy()).resolves.toEqual({status: 200, body: 'success!'})
    expect(send).not.toHaveBeenCalled()
  })

  it('starts no job when the tag went through', async () => {
    jest.mocked(convertkitTagPurchase).mockResolvedValue({tagged: true} as any)
    await buy()
    expect(jobs()).toEqual([])
  })
})

describe('charge.dispute.created', () => {
  it.each(['ch_fixture', {id: 'ch_fixture', object: 'charge'}])(
    'marks the underlying charge as disputed for charge %j',
    async (charge) => {
      const event = {
        id: 'evt_fixture',
        type: 'charge.dispute.created',
        data: {object: {id: 'dp_fixture', object: 'dispute', charge}},
      }

      await expect(processStripeWebhook(event, options)).resolves.toEqual({
        status: 200,
        body: 'success!',
      })
      expect(mockUpdatePurchaseStatusForCharge).toHaveBeenCalledWith(
        'ch_fixture',
        'Disputed',
      )
    },
  )

  it('acknowledges a dispute without a charge and updates no purchase', async () => {
    const event = {
      id: 'evt_fixture',
      type: 'charge.dispute.created',
      data: {object: {id: 'dp_fixture', object: 'dispute'}},
    }
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await expect(processStripeWebhook(event, options)).resolves.toMatchObject(
        {
          status: 200,
        },
      )
      expect(warn).toHaveBeenCalledWith('stripe_dispute_missing_charge', {
        eventId: 'evt_fixture',
        disputeId: 'dp_fixture',
      })
      expect(mockUpdatePurchaseStatusForCharge).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })
})

describe('isCourseBuilderCheckoutSession', () => {
  it('is false while the variable is unset, even for a marked session', () => {
    expect(
      isCourseBuilderCheckoutSession({metadata: COURSE_BUILDER_METADATA}),
    ).toBe(false)
  })

  it('is false for any value other than the string "true"', () => {
    process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = '1'
    expect(
      isCourseBuilderCheckoutSession({metadata: COURSE_BUILDER_METADATA}),
    ).toBe(false)
  })

  it('is false for "false"', () => {
    process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = 'false'
    expect(
      isCourseBuilderCheckoutSession({metadata: COURSE_BUILDER_METADATA}),
    ).toBe(false)
  })

  it('tolerates casing and surrounding whitespace in "true"', () => {
    for (const value of ['TRUE', 'True', ' true', 'true\n']) {
      process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = value
      expect(
        isCourseBuilderCheckoutSession({metadata: COURSE_BUILDER_METADATA}),
      ).toBe(true)
    }
  })

  it('is true for a marked session when enabled', () => {
    process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = 'true'
    expect(
      isCourseBuilderCheckoutSession({metadata: COURSE_BUILDER_METADATA}),
    ).toBe(true)
  })

  it('is false for unmarked, empty-marker or metadata-less sessions', () => {
    process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = 'true'
    expect(isCourseBuilderCheckoutSession({metadata: LEGACY_METADATA})).toBe(
      false,
    )
    expect(
      isCourseBuilderCheckoutSession({
        metadata: {...LEGACY_METADATA, cbPricingContract: ''},
      }),
    ).toBe(false)
    expect(isCourseBuilderCheckoutSession({metadata: null})).toBe(false)
    expect(isCourseBuilderCheckoutSession({})).toBe(false)
  })
})

describe('processStripeWebhook', () => {
  it('skips a Course Builder session when enabled, recording nothing', async () => {
    process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = 'true'
    const result = await processStripeWebhook(
      checkoutCompleted(COURSE_BUILDER_METADATA),
      options,
    )
    expect(result).toEqual({
      status: 200,
      body: 'not handled: course-builder session',
    })
    expect(recordNewPurchase).not.toHaveBeenCalled()
  })

  it('still records a legacy session when enabled', async () => {
    process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = 'true'
    const result = await processStripeWebhook(
      checkoutCompleted(LEGACY_METADATA),
      options,
    )
    expect(result).toEqual({status: 200, body: 'success!'})
    expect(recordNewPurchase).toHaveBeenCalledTimes(1)
    expect(recordNewPurchase).toHaveBeenCalledWith('cs_test_1', {
      paymentProvider: expect.objectContaining({
        paymentClient: paymentOptions.providers.stripe.paymentClient,
      }),
    })
    expect(sendPostmarkEmail).not.toHaveBeenCalled()
  })

  it('is inert while the variable is unset: a marked session records', async () => {
    const result = await processStripeWebhook(
      checkoutCompleted(COURSE_BUILDER_METADATA),
      options,
    )
    expect(result).toEqual({status: 200, body: 'success!'})
    expect(recordNewPurchase).toHaveBeenCalledTimes(1)
  })
})

describe('both entry points reach the skip', () => {
  it('direct Stripe endpoint: a verified Course Builder event is not recorded', async () => {
    process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = 'true'
    const event = checkoutCompleted(COURSE_BUILDER_METADATA)
    paymentOptions.providers.stripe.paymentClient.webhooks.constructEvent.mockReturnValue(
      event,
    )
    const result = await receiveStripeWebhooks({
      params: {
        req: {headers: {'stripe-signature': 'sig'}},
        rawReq: {},
        options: {nextAuthOptions: undefined},
      } as any,
      paymentOptions,
    })
    expect(result).toEqual({
      status: 200,
      body: 'not handled: course-builder session',
    })
    expect(recordNewPurchase).not.toHaveBeenCalled()
  })

  it('stripe-internal (forwarded) endpoint: a Course Builder event is not recorded', async () => {
    process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = 'true'
    process.env.SKILL_SECRET = 'internal-secret'
    const result = await receiveInternalStripeWebhooks({
      params: {
        req: {
          headers: {'x-skill-secret': 'internal-secret'},
          body: {event: checkoutCompleted(COURSE_BUILDER_METADATA)},
        },
        options: {nextAuthOptions: undefined},
      } as any,
      paymentOptions,
    })
    expect(result).toEqual({
      status: 200,
      body: 'not handled: course-builder session',
    })
    expect(recordNewPurchase).not.toHaveBeenCalled()
  })
})

describe('checkout refusal alerts', () => {
  const receiveRefusal = (paymentStatus = 'paid') => {
    const event = checkoutCompleted(LEGACY_METADATA)
    event.data.object.payment_status = paymentStatus
    jest
      .mocked(recordNewPurchase)
      .mockImplementationOnce(async (sessionId, {paymentProvider}) => {
        await paymentProvider.getPurchaseInfo(sessionId)
        throw Object.assign(new FoldedEmailCollisionError(), {
          memberId: 'never-include-member-id',
          memberEmail: 'member-not-for-alert@example.test',
        })
      })
    process.env.SKILL_SECRET = 'test-secret'
    return receiveInternalStripeWebhooks({
      params: {
        req: {headers: {'x-skill-secret': 'test-secret'}, body: {event}},
        options: {nextAuthOptions: undefined},
      } as any,
      paymentOptions,
    })
  }

  it.each([
    ['no_payment_required', undefined, 'support@example.test'],
    ['paid', undefined, 'support@example.test'],
    ['paid', 'urgent@example.test', 'urgent@example.test'],
  ])(
    'alerts before acknowledging a %s checkout refusal',
    async (status, override, recipient) => {
      if (override) process.env.PURCHASE_ALERT_EMAIL = override
      const log = jest.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const result = await receiveRefusal(status)
        expect(result).toEqual({
          status: 200,
          body: {refused: true, alerted: true},
        })
        const subject =
          'ACTION: paid, unfulfilled (ambiguous email): epic-web evt_1'
        expect(jest.mocked(sendPostmarkEmail).mock.calls).toEqual([
          [
            {
              from: 'support@example.test',
              to: recipient,
              subject,
              headers: {'X-Stripe-Event-Id': 'evt_1'},
              text: [
                subject,
                '',
                'Site: epic-web',
                'Stripe event ID: evt_1',
                'Checkout session ID: cs_test_1',
                'Product ID: prod_1',
                'Buyer email: buyer@example.test',
                'Livemode: true',
                `Payment status: ${status}`,
                '',
                "The buyer's email resembles an existing account, so the purchase was not attached. Verify the payer, then fulfil or refund today.",
              ].join('\n'),
            },
          ],
        ])
        expect(
          paymentOptions.providers.stripe.getPurchaseInfo,
        ).toHaveBeenCalledTimes(1)
        expect(log.mock.calls).toEqual([
          [
            'Paid purchase refused; support alerted',
            {errorName: 'FoldedEmailCollisionError', eventId: 'evt_1'},
          ],
        ])
      } finally {
        log.mockRestore()
      }
    },
  )

  it('retries when Postmark throws, then acknowledges once accepted', async () => {
    jest
      .mocked(sendPostmarkEmail)
      .mockRejectedValueOnce(new Error('private provider error'))
    const failed = await receiveRefusal()
    expect(failed).toEqual({
      status: 500,
      body: {
        error: true,
        message: 'Unfulfilled purchase alert was not accepted by Postmark',
      },
    })
    expect(sendPostmarkEmail).toHaveBeenCalledTimes(1)
    await expect(receiveRefusal()).resolves.toEqual({
      status: 200,
      body: {refused: true, alerted: true},
    })
    expect(sendPostmarkEmail).toHaveBeenCalledTimes(2)
  })

  it.each([undefined, {messageId: 'pm_rejected', rejected: [{}]}])(
    'does not acknowledge a refusal without an acceptance receipt (%j)',
    async (receipt) => {
      jest.mocked(sendPostmarkEmail).mockResolvedValueOnce(receipt)
      await expect(receiveRefusal()).resolves.toMatchObject({status: 500})
      expect(sendPostmarkEmail).toHaveBeenCalledTimes(1)
    },
  )

  it('does not alert on an unpaid checkout', async () => {
    await expect(receiveRefusal('unpaid')).resolves.toEqual({
      status: 500,
      body: {error: true, message: 'Email identity is ambiguous'},
    })
    expect(sendPostmarkEmail).not.toHaveBeenCalled()
  })
})

describe('a paid upgrade that could not be saved', () => {
  const deliver = (paymentStatus = 'paid') => {
    const event = checkoutCompleted(LEGACY_METADATA)
    event.data.object.payment_status = paymentStatus
    jest
      .mocked(recordNewPurchase)
      .mockRejectedValueOnce(new UpgradeNotSavedError('product-1', 'old-1'))
    process.env.SKILL_SECRET = 'test-secret'
    return receiveInternalStripeWebhooks({
      params: {
        req: {headers: {'x-skill-secret': 'test-secret'}, body: {event}},
        options: {nextAuthOptions: undefined},
      } as any,
      paymentOptions,
    })
  }
  const logged = [
    'Paid upgrade not saved: refund this payment',
    {
      checkoutSessionId: 'cs_test_1',
      productId: 'product-1',
      upgradedFromPurchaseId: 'old-1',
      eventId: 'evt_1',
    },
  ]
  let log: jest.SpyInstance
  beforeEach(() => {
    log = jest.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => log.mockRestore())

  it('is logged once, tells support to refund, and is not sent again', async () => {
    await expect(deliver()).resolves.toEqual({
      status: 200,
      body: {refused: true, alerted: true},
    })
    expect(log.mock.calls).toEqual([logged])
    expect(jest.mocked(sendPostmarkEmail).mock.calls).toEqual([
      [
        expect.objectContaining({
          to: 'support@example.test',
          subject:
            'ACTION: paid, unfulfilled (already upgraded): epic-web evt_1',
          text: expect.stringMatching(
            /Checkout session ID: cs_test_1[^]*upgrade purchase old-1[^]*Refund the payment today\.$/,
          ),
        }),
      ],
    ])
  })

  it('is logged the same way when Stripe sends it again', async () => {
    jest.mocked(sendPostmarkEmail).mockRejectedValueOnce(new Error('down'))
    await expect(deliver()).resolves.toMatchObject({status: 500})
    await expect(deliver()).resolves.toMatchObject({status: 200})
    expect(log.mock.calls.filter(([text]) => text === logged[0])).toEqual([
      logged,
      logged,
    ])
  })

  it('is only an error while nothing was paid', async () => {
    await expect(deliver('unpaid')).resolves.toMatchObject({status: 500})
    expect(sendPostmarkEmail).not.toHaveBeenCalled()
  })
})

describe('checkout fulfilment failures', () => {
  it('still acknowledges an unassociated product at the direct endpoint', async () => {
    jest.mocked(recordNewPurchase).mockRejectedValueOnce(
      Object.assign(new Error(NO_ASSOCIATED_PRODUCT), {
        name: 'PurchaseError',
      }),
    )
    paymentOptions.providers.stripe.paymentClient.webhooks.constructEvent.mockReturnValue(
      checkoutCompleted(LEGACY_METADATA),
    )
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await receiveStripeWebhooks({
        params: {
          req: {headers: {'stripe-signature': 'sig'}},
          rawReq: {},
          options: {nextAuthOptions: undefined},
        } as any,
        paymentOptions,
      })
      expect(result).toEqual({status: 200, body: 'not handled'})
      expect(log.mock.calls).toEqual([
        [NO_ASSOCIATED_PRODUCT, {errorName: 'PurchaseError'}],
      ])
    } finally {
      log.mockRestore()
    }
  })

  it.each(['direct', 'internal'])(
    'logs and rejects an identity refusal at the %s endpoint',
    async (endpoint) => {
      const event = checkoutCompleted(LEGACY_METADATA)
      const refusal = new Error('Email identity is ambiguous')
      refusal.name = 'FoldedEmailCollisionError'
      jest.mocked(recordNewPurchase).mockRejectedValueOnce(refusal)
      paymentOptions.providers.stripe.paymentClient.webhooks.constructEvent.mockReturnValue(
        event,
      )
      process.env.SKILL_SECRET = 'internal-secret'
      const params = {
        req: {
          headers: {
            'stripe-signature': 'sig',
            'x-skill-secret': 'internal-secret',
          },
          body: {event},
        },
        rawReq: {},
        options: {nextAuthOptions: undefined},
      } as any
      const log = jest.spyOn(console, 'error').mockImplementation(() => {})
      try {
        if (endpoint === 'internal') {
          const result = await receiveInternalStripeWebhooks({
            params,
            paymentOptions,
          })
          expect(result.status).toBe(500)
          expect(log).toHaveBeenCalledWith(
            'Internal Stripe webhook processing failed',
            {
              errorName: refusal.name,
            },
          )
        } else {
          const result = await receiveStripeWebhooks({params, paymentOptions})
          expect(result.status).toBe(400)
          expect(log).toHaveBeenCalledWith(refusal)
        }
      } finally {
        log.mockRestore()
      }
    },
  )
})

const chargeRefunded = (metadata: Record<string, string> | null) => ({
  id: 'evt_2',
  type: 'charge.refunded',
  data: {object: {id: 'ch_1', object: 'charge', metadata}},
})

describe('charge.refunded', () => {
  const noPurchase = () =>
    mockUpdatePurchaseStatusForCharge.mockRejectedValueOnce(
      new Error('no-purchase-found-for-charge ch_1'),
    )

  it('answers 200 for a Course Builder charge this app has no purchase for', async () => {
    process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = 'true'
    noPurchase()
    const result = await processStripeWebhook(
      chargeRefunded(COURSE_BUILDER_METADATA),
      options,
    )
    expect(result).toEqual({
      status: 200,
      body: 'not handled: course-builder charge',
    })
  })

  it('answers 200 for the refund of an upgrade that was never saved', async () => {
    noPurchase()
    mockGetUpgradedPurchaseIds.mockResolvedValueOnce(['old-1'])
    mockGetPurchaseForStripeCharge.mockResolvedValueOnce(null)
    await expect(
      processStripeWebhook(
        chargeRefunded({...LEGACY_METADATA, upgradedFromPurchaseId: 'old-1'}),
        options,
      ),
    ).resolves.toEqual({
      status: 200,
      body: 'not handled: upgrade was never saved',
    })
    expect(mockGetUpgradedPurchaseIds).toHaveBeenCalledWith(['old-1'])
  })

  it.each([
    ['may yet be saved', 'no-purchase-found-for-charge ch_1', [], null],
    ['was just saved', 'no-purchase-found-for-charge ch_1', ['old-1'], {}],
    ['could not be updated', 'database is down', ['old-1'], null],
  ])(
    'asks for the refund again when the upgrade %s',
    async (_name, message, upgraded, saved) => {
      mockUpdatePurchaseStatusForCharge.mockRejectedValueOnce(
        new Error(message),
      )
      mockGetUpgradedPurchaseIds.mockResolvedValue(upgraded)
      mockGetPurchaseForStripeCharge.mockResolvedValue(saved)
      await expect(
        processStripeWebhook(
          chargeRefunded({...LEGACY_METADATA, upgradedFromPurchaseId: 'old-1'}),
          options,
        ),
      ).rejects.toThrow(message)
    },
  )

  it('asks for the refund again when the last look for a purchase fails', async () => {
    noPurchase()
    mockGetUpgradedPurchaseIds.mockResolvedValueOnce(['old-1'])
    mockGetPurchaseForStripeCharge.mockRejectedValueOnce(
      new Error('cannot read'),
    )
    await expect(
      processStripeWebhook(
        chargeRefunded({...LEGACY_METADATA, upgradedFromPurchaseId: 'old-1'}),
        options,
      ),
    ).rejects.toThrow('cannot read')
  })

  it('still updates a Course Builder charge this app does have a purchase for', async () => {
    process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = 'true'
    mockUpdatePurchaseStatusForCharge.mockResolvedValueOnce({id: 'p'})
    const result = await processStripeWebhook(
      chargeRefunded(COURSE_BUILDER_METADATA),
      options,
    )
    expect(result).toEqual({status: 200, body: 'success!'})
    expect(mockUpdatePurchaseStatusForCharge).toHaveBeenCalledWith(
      'ch_1',
      'Refunded',
    )
  })

  it('still fails for an unknown legacy charge, so Stripe retries', async () => {
    process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = 'true'
    noPurchase()
    await expect(
      processStripeWebhook(chargeRefunded(LEGACY_METADATA), options),
    ).rejects.toThrow('no-purchase-found-for-charge')
  })

  it('still fails for a Course Builder charge while the variable is unset', async () => {
    noPurchase()
    await expect(
      processStripeWebhook(chargeRefunded(COURSE_BUILDER_METADATA), options),
    ).rejects.toThrow('no-purchase-found-for-charge')
  })
})

describe('router: forwarded webhooks', () => {
  it.each([
    ['epic-react', 200, 'EPIC_REACT_INTERNAL_STRIPE_URL', 'ER_SKILL_SECRET'],
    ['epic-react', 401, 'EPIC_REACT_INTERNAL_STRIPE_URL', 'ER_SKILL_SECRET'],
    [
      'testing-javascript',
      200,
      'TESTING_JAVASCRIPT_INTERNAL_STRIPE_URL',
      'TJS_SKILL_SECRET',
    ],
    [
      'testing-javascript',
      422,
      'TESTING_JAVASCRIPT_INTERNAL_STRIPE_URL',
      'TJS_SKILL_SECRET',
    ],
  ])(
    'forwards a %s checkout and acknowledges downstream HTTP %i',
    async (siteName, status, urlVar, secretVar) => {
      process.env.SKIP_COURSE_BUILDER_CHECKOUT_SESSIONS = 'true'
      process.env[urlVar] = `https://${siteName}.example/internal`
      process.env[secretVar] = 'secret'
      jest
        .mocked(nodeFetch)
        .mockResolvedValueOnce(new Response(undefined, {status}))
      const event = checkoutCompleted({siteName, productId: 'product-1'})
      paymentOptions.providers.stripe.paymentClient.webhooks.constructEvent.mockReturnValue(
        event,
      )
      const result = await receiveStripeWebhooks({
        params: {
          req: {headers: {'stripe-signature': 'sig'}},
          rawReq: {},
          options: {nextAuthOptions: undefined},
        } as any,
        paymentOptions,
      })
      expect(result).toEqual({status: 200, body: `handled by ${siteName}`})
      expect(nodeFetch).toHaveBeenCalledTimes(1)
      expect((nodeFetch as unknown as jest.Mock).mock.calls[0][0]).toBe(
        `https://${siteName}.example/internal`,
      )
      expect(recordNewPurchase).not.toHaveBeenCalled()
    },
  )

  it.each([
    {
      reason: NO_ASSOCIATED_PRODUCT,
      errorName: 'PurchaseError',
      receiver: {status: 200, body: 'not handled'},
      relay: {status: 200, body: 'handled by epic-react'},
    },
    {
      reason: 'Email identity is ambiguous',
      errorName: 'FoldedEmailCollisionError',
      receiver: {
        status: 500,
        body: {error: true, message: 'Email identity is ambiguous'},
      },
      relay: {status: 502, body: 'Forwarded Stripe webhook failed'},
    },
  ])('forwards a checkout that rejects with $errorName', async (expected) => {
    process.env.EPIC_REACT_INTERNAL_STRIPE_URL =
      'https://epic-react.example/internal'
    process.env.ER_SKILL_SECRET = 'test-secret'
    process.env.SKILL_SECRET = 'test-secret'
    const event = checkoutCompleted({siteName: 'epic-react'})
    paymentOptions.providers.stripe.paymentClient.webhooks.constructEvent.mockReturnValue(
      event,
    )
    const error = Object.assign(new Error(expected.reason), {
      name: expected.errorName,
      email: 'not-for-logs@example.test',
    })
    jest.mocked(recordNewPurchase).mockRejectedValueOnce(error)

    let receiver:
      | Awaited<ReturnType<typeof receiveInternalStripeWebhooks>>
      | undefined
    jest.mocked(nodeFetch).mockImplementationOnce(async () => {
      receiver = await receiveInternalStripeWebhooks({
        params: {
          req: {
            headers: {'x-skill-secret': 'test-secret'},
            body: {event},
          },
          options: {nextAuthOptions: undefined},
        } as any,
        paymentOptions,
      })
      return new Response(undefined, {status: receiver.status})
    })

    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const relay = await receiveStripeWebhooks({
        params: {
          req: {headers: {'stripe-signature': 'sig'}},
          rawReq: {},
          options: {nextAuthOptions: undefined},
        } as any,
        paymentOptions,
      })
      expect({receiver, relay}).toEqual({
        receiver: expected.receiver,
        relay: expected.relay,
      })
      expect(log.mock.calls).toEqual(
        expected.receiver.status === 500
          ? [
              [
                'Internal Stripe webhook processing failed',
                {errorName: error.name},
              ],
              [
                'Forwarded Stripe webhook failed',
                {handler: 'epic-react', eventId: event.id, status: 500},
              ],
            ]
          : [[NO_ASSOCIATED_PRODUCT, {errorName: error.name}]],
      )
    } finally {
      log.mockRestore()
    }
  })
})
