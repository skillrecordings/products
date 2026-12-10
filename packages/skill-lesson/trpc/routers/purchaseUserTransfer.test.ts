import type {IncomingHttpHeaders} from 'node:http'
import {getToken} from 'next-auth/jwt'
import {getSdk} from '@skillrecordings/database'
import {sendServerEmail} from '@skillrecordings/skill-api'
import {
  transferInviteGuidance,
  transferRefusal,
} from '../../lib/transfer-acceptance'
import type {TrpcContext} from '../trpc-context'
import {purchaseUserTransferRouter} from './purchaseUserTransfer'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({getSdk: jest.fn()}))
jest.mock('@skillrecordings/skill-api', () => ({sendServerEmail: jest.fn()}))
jest.mock('@skillrecordings/stripe-sdk', () => ({defaultContext: {stripe: {}}}))
const mockSend = jest.fn()
jest.mock('inngest', () => ({Inngest: jest.fn(() => ({send: mockSend}))}))

const recipient = {
  id: 'recipient',
  email: 'recipient@example.test',
  name: 'Recipient',
  emailVerified: new Date(0),
}
const input = {purchaseUserTransferId: 'fixture-transfer'}
const owner = 'source'
const guest = 'unrelated'

type State = 'AVAILABLE' | 'INITIATED' | 'CANCELED' | 'COMPLETED'

function fixture(transferState: State = 'INITIATED') {
  const row = {
    id: input.purchaseUserTransferId,
    sourceUserId: owner,
    targetUserId: transferState === 'AVAILABLE' ? null : recipient.id,
    transferState,
    expiresAt: new Date(Date.now() + 60_000),
    purchaseId: 'fixture-purchase',
  }
  const identity: Omit<typeof recipient, 'emailVerified'> & {
    emailVerified: Date | null
  } = {...recipient}
  let purchaseOwner = owner
  const rows = new Map([[row.id, row]])
  const findUnique = jest.fn(async ({where}: {where: {id: string}}) => {
    const transfer = rows.get(where.id)
    return transfer ? {...transfer} : null
  })
  const updateMany = jest.fn(
    async ({
      where,
      data,
    }: {
      where: {
        id: string
        sourceUserId?: string
        targetUserId?: string
        transferState: State
        OR?: Array<{expiresAt: null | {gt: Date}}>
        targetUser?: {is: {email: string; emailVerified: {not: null}}}
      }
      data: {transferState: State; targetUserId?: string}
    }) => {
      const current = rows.get(where.id)
      if (
        !current ||
        where.transferState !== current.transferState ||
        (where.sourceUserId && where.sourceUserId !== current.sourceUserId) ||
        (where.targetUserId && where.targetUserId !== current.targetUserId) ||
        (where.OR &&
          !where.OR.some(
            ({expiresAt}) =>
              expiresAt !== null && current.expiresAt > expiresAt.gt,
          )) ||
        (where.targetUser &&
          (!identity.emailVerified ||
            where.targetUser.is.email !== identity.email))
      ) {
        return {count: 0}
      }
      Object.assign(current, data)
      return {count: 1}
    },
  )
  const create = jest.fn(
    async ({data}: {data: Omit<typeof row, 'id' | 'targetUserId'>}) => {
      const replacement = {
        ...data,
        id: 'fixture-replacement',
        targetUserId: null,
      }
      rows.set(replacement.id, replacement)
      return replacement
    },
  )
  const findMany = jest.fn(async ({where}) =>
    where.sourceUserId === owner && where.purchaseId === row.purchaseId
      ? [{...row}]
      : [],
  )
  const purchaseUpdate = jest.fn(async ({where, data}) => {
    if (where.id !== row.purchaseId || where.userId !== purchaseOwner)
      throw Error('Purchase owner changed')
    purchaseOwner = data.userId
    return {id: row.purchaseId}
  })
  const models = {
    user: {
      findUnique: jest.fn(async ({where}) =>
        where.id === identity.id
          ? {...identity}
          : {id: where.id, emailVerified: new Date(0)},
      ),
    },
    purchaseUserTransfer: {
      findUnique,
      findUniqueOrThrow: findUnique,
      updateMany,
      create,
      findMany,
    },
    purchase: {
      findUniqueOrThrow: jest.fn(async () => ({merchantCharge: null})),
      update: purchaseUpdate,
    },
  }
  const prisma = {
    ...models,
    $transaction: jest.fn(async (work: (tx: typeof models) => unknown) =>
      work(models),
    ),
  }
  const findOrCreateUser = jest.fn(async () => ({user: recipient}))
  jest
    .mocked(getSdk)
    .mockReturnValue({findOrCreateUser} as unknown as ReturnType<typeof getSdk>)
  const caller = (sub?: string) =>
    purchaseUserTransferRouter.createCaller({
      req: {headers: {'x-fixture-sub': sub}},
      prisma,
      nextAuthOptions: {},
    } as unknown as TrpcContext)
  return {
    caller,
    row,
    identity,
    models,
    prisma,
    findOrCreateUser,
    purchaseOwner: () => purchaseOwner,
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  jest.mocked(getToken).mockImplementation(async ({req}) => {
    const sub = (req.headers as IncomingHttpHeaders)['x-fixture-sub']
    return typeof sub === 'string' ? {sub} : null
  })
})

afterEach(() => jest.restoreAllMocks())

test('source owner can initiate and the assigned recipient gets the invite', async () => {
  const f = fixture('AVAILABLE')
  await f.caller(owner).initiate({...input, email: recipient.email})
  expect(f.row).toMatchObject({
    transferState: 'INITIATED',
    targetUserId: recipient.id,
  })
  expect(f.models.purchaseUserTransfer.updateMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        id: f.row.id,
        sourceUserId: owner,
        transferState: 'AVAILABLE',
      }),
    }),
  )
  expect(sendServerEmail).toHaveBeenCalledWith(
    expect.objectContaining({email: recipient.email, type: 'transfer'}),
  )
  const [{html, text}] = jest.mocked(sendServerEmail).mock.calls[0]
  const invitation = {
    url: 'https://example.test/invitation',
    host: 'example.test',
    email: recipient.email,
  }
  expect(html?.(invitation, {})).toContain(transferInviteGuidance)
  expect(text?.(invitation)).toContain(transferInviteGuidance)
})

test('owner can cancel and resend after an invite email fails after the write', async () => {
  const f = fixture('AVAILABLE')
  const caller = f.caller(owner)
  jest
    .mocked(sendServerEmail)
    .mockRejectedValueOnce(new Error('fixture email unavailable'))
  await expect(
    caller.initiate({...input, email: recipient.email}),
  ).rejects.toThrow('fixture email unavailable')
  expect(f.row).toMatchObject({
    transferState: 'INITIATED',
    targetUserId: recipient.id,
  })
  const replacement = await caller.cancel(input)
  expect(f.row.transferState).toBe('CANCELED')
  await expect(
    caller.initiate({
      purchaseUserTransferId: replacement.id,
      email: recipient.email,
    }),
  ).resolves.toBeUndefined()
  expect(sendServerEmail).toHaveBeenCalledTimes(2)
  expect(sendServerEmail).toHaveBeenLastCalledWith(
    expect.objectContaining({
      email: recipient.email,
      callbackUrl: expect.stringContaining(replacement.id),
    }),
  )
})

test('source owner can cancel and replace the invitation inside one transaction', async () => {
  const f = fixture()
  await expect(f.caller(owner).cancel(input)).resolves.toMatchObject({
    transferState: 'AVAILABLE',
    sourceUserId: owner,
  })
  expect(f.prisma.$transaction).toHaveBeenCalledTimes(1)
  expect(f.row.transferState).toBe('CANCELED')
  expect(f.models.purchaseUserTransfer.create).toHaveBeenCalledTimes(1)
})

function expectRefusal(procedure: string, code: string, reason: string) {
  const refusals = jest
    .mocked(console.warn)
    .mock.calls.filter(([event]) => event === 'purchase_transfer_refused')
  expect(refusals).toStrictEqual([
    ['purchase_transfer_refused', {procedure, code, reason}],
  ])
  jest.mocked(console.warn).mockClear()
}

test.each([
  [guest, 'FORBIDDEN', 'not_owner'],
  [undefined, 'UNAUTHORIZED', 'unauthenticated'],
])('rejects initiate and cancel for %s', async (subject, code, reason) => {
  const initiate = fixture('AVAILABLE')
  await expect(
    initiate.caller(subject).initiate({...input, email: recipient.email}),
  ).rejects.toMatchObject({code})
  expectRefusal('initiate', code, reason)
  expect(initiate.findOrCreateUser).not.toHaveBeenCalled()
  expect(initiate.models.purchaseUserTransfer.updateMany).not.toHaveBeenCalled()
  expect(sendServerEmail).not.toHaveBeenCalled()
  const cancel = fixture()
  await expect(cancel.caller(subject).cancel(input)).rejects.toMatchObject({
    code,
  })
  expectRefusal('cancel', code, reason)
  expect(cancel.models.purchaseUserTransfer.updateMany).not.toHaveBeenCalled()
  expect(cancel.models.purchaseUserTransfer.create).not.toHaveBeenCalled()
})

test.each(['expired', 'not_available', 'conflict'] as const)(
  'initiate logs %s without recipient data',
  async (reason) => {
    const f = fixture(reason === 'not_available' ? 'CANCELED' : 'AVAILABLE')
    if (reason === 'expired') f.row.expiresAt = new Date(0)
    if (reason === 'conflict')
      f.models.purchaseUserTransfer.updateMany.mockResolvedValueOnce({count: 0})
    await expect(
      f.caller(owner).initiate({...input, email: recipient.email}),
    ).rejects.toMatchObject({code: 'CONFLICT'})
    expectRefusal('initiate', 'CONFLICT', reason)
    expect(sendServerEmail).not.toHaveBeenCalled()
  },
)

test('verified intended recipient accepts once; repeating cannot transfer it again', async () => {
  const f = fixture()
  await expect(f.caller(recipient.id).accept(input)).resolves.toMatchObject({
    newPurchase: {id: f.row.purchaseId},
  })
  expect(f.row.transferState).toBe('COMPLETED')
  expect(f.purchaseOwner()).toBe(recipient.id)
  await expect(f.caller(recipient.id).accept(input)).rejects.toMatchObject({
    code: 'CONFLICT',
    message: transferRefusal.unavailable,
  })
  expect(f.models.purchase.update).toHaveBeenCalledTimes(1)
})

test('wrong recipient cannot accept even with a verified account', async () => {
  const f = fixture()
  await expect(f.caller(guest).accept(input)).rejects.toMatchObject({
    code: 'FORBIDDEN',
    message: transferRefusal.wrongAccount,
  })
  expectRefusal('accept', 'FORBIDDEN', 'not_recipient')
  await expect(f.caller(guest).cancel(input)).rejects.toMatchObject({
    code: 'FORBIDDEN',
    message: transferRefusal.wrongAccount,
  })
  expectRefusal('cancel', 'FORBIDDEN', 'not_owner')
  expect(f.models.purchaseUserTransfer.updateMany).not.toHaveBeenCalled()
  expect(f.models.purchase.update).not.toHaveBeenCalled()
})

test.each(['expired', 'canceled'] as const)(
  '%s transfers refuse both acceptance and cancellation',
  async (scenario) => {
    const f = fixture(scenario === 'canceled' ? 'CANCELED' : 'INITIATED')
    if (scenario === 'expired') f.row.expiresAt = new Date(0)
    const message =
      scenario === 'expired'
        ? transferRefusal.expired
        : transferRefusal.unavailable
    const reason = scenario === 'expired' ? 'expired' : 'not_available'
    await expect(f.caller(recipient.id).accept(input)).rejects.toMatchObject({
      code: 'CONFLICT',
      message,
    })
    expectRefusal('accept', 'CONFLICT', reason)
    await expect(f.caller(owner).cancel(input)).rejects.toMatchObject({
      code: 'CONFLICT',
      message,
    })
    expectRefusal('cancel', 'CONFLICT', reason)
    expect(f.models.purchase.update).not.toHaveBeenCalled()
    expect(f.models.purchaseUserTransfer.create).not.toHaveBeenCalled()
    expect(f.purchaseOwner()).toBe(owner)
  },
)

test('anonymous acceptance is refused without reading or writing a transfer', async () => {
  const f = fixture()
  await expect(f.caller().accept(input)).rejects.toMatchObject({
    code: 'UNAUTHORIZED',
  })
  expectRefusal('accept', 'UNAUTHORIZED', 'unauthenticated')
  expect(f.models.purchaseUserTransfer.findUnique).not.toHaveBeenCalled()
  expect(f.models.purchaseUserTransfer.updateMany).not.toHaveBeenCalled()
})

test('Inngest failure after commit logs and leaves ownership moved', async () => {
  const f = fixture()
  const key = process.env.INNGEST_EVENT_KEY
  const error = jest.spyOn(console, 'error').mockImplementation(() => {})
  mockSend.mockImplementationOnce(async () => {
    expect(f.purchaseOwner()).toBe(recipient.id)
    expect(f.row.transferState).toBe('COMPLETED')
    throw new Error('fixture Inngest unavailable')
  })
  process.env.INNGEST_EVENT_KEY = 'fixture-key'
  try {
    await expect(f.caller(recipient.id).accept(input)).resolves.toMatchObject({
      completedTransfer: {transferState: 'COMPLETED'},
    })
    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith('purchase_transfer_event_failed', {
      transferId: f.row.id,
    })
    expect(f.purchaseOwner()).toBe(recipient.id)
  } finally {
    error.mockRestore()
    if (key === undefined) delete process.env.INNGEST_EVENT_KEY
    else process.env.INNGEST_EVENT_KEY = key
  }
})

test('assigned recipient without a verified email cannot accept', async () => {
  const f = fixture()
  f.identity.emailVerified = null
  await expect(f.caller(recipient.id).accept(input)).rejects.toMatchObject({
    code: 'FORBIDDEN',
    message: transferRefusal.unverified,
  })
  expectRefusal('accept', 'FORBIDDEN', 'unverified')
  expect(f.models.purchaseUserTransfer.updateMany).not.toHaveBeenCalled()
  expect(f.models.purchase.update).not.toHaveBeenCalled()
})

test.each(['cancel', 'accept'] as const)(
  'only one competing transition commits (%s wins)',
  async (winner) => {
    const f = fixture()
    const update = f.models.purchaseUserTransfer.updateMany
    const apply = update.getMockImplementation()!
    let release: (() => void) | undefined
    const winnerWrote = new Promise<void>((resolve) => {
      release = resolve
    })
    update.mockImplementation(async (args) => {
      const isWinner =
        args.data.transferState ===
        (winner === 'cancel' ? 'CANCELED' : 'COMPLETED')
      if (!isWinner) await winnerWrote
      const result = await apply(args)
      if (isWinner) release?.()
      return result
    })
    const race = await Promise.allSettled([
      f.caller(owner).cancel(input),
      f.caller(recipient.id).accept(input),
    ])
    expect(f.row.transferState).toBe(
      winner === 'cancel' ? 'CANCELED' : 'COMPLETED',
    )
    expect(race.filter(({status}) => status === 'fulfilled')).toHaveLength(1)
    expect(race.find(({status}) => status === 'rejected')).toMatchObject({
      reason: {code: 'CONFLICT'},
    })
    expectRefusal(
      winner === 'cancel' ? 'accept' : 'cancel',
      'CONFLICT',
      'conflict',
    )
    if (f.row.transferState === 'COMPLETED') {
      expect(f.models.purchaseUserTransfer.create).not.toHaveBeenCalled()
      expect(f.purchaseOwner()).toBe(recipient.id)
    } else {
      expect(f.row.transferState).toBe('CANCELED')
      expect(f.models.purchaseUserTransfer.create).toHaveBeenCalledTimes(1)
      expect(f.purchaseOwner()).toBe(owner)
      expect(f.models.purchase.update).not.toHaveBeenCalled()
    }
  },
)

test('transfer list requires a purchase ID and scopes to the verified subject only', async () => {
  const f = fixture()
  const forgedOwner = {sourceUserId: owner}
  await expect(
    f.caller(guest).forPurchaseId({...forgedOwner, id: f.row.purchaseId}),
  ).resolves.toEqual([])
  expect(f.models.purchaseUserTransfer.findMany).toHaveBeenCalledWith({
    where: {
      purchaseId: f.row.purchaseId,
      sourceUserId: guest,
      expiresAt: {gte: expect.any(Date)},
    },
    select: {id: true, purchaseId: true, transferState: true},
  })
  await expect(
    f.caller(guest).forPurchaseId(forgedOwner as unknown as {id: string}),
  ).rejects.toMatchObject({code: 'BAD_REQUEST'})
  await expect(
    f.caller().forPurchaseId({id: f.row.purchaseId}),
  ).rejects.toMatchObject({code: 'UNAUTHORIZED'})
  expectRefusal('forPurchaseId', 'UNAUTHORIZED', 'unauthenticated')
  expect(f.models.purchaseUserTransfer.findMany).toHaveBeenCalledTimes(1)
  await expect(
    f.caller(owner).forPurchaseId({id: f.row.purchaseId}),
  ).resolves.toHaveLength(1)
})
