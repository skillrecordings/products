import {type IncomingMessage} from 'http'
import {prisma} from '@skillrecordings/database'
import {type User} from '../utils/ability'

type Purchases = NonNullable<User['purchases']>
export type LoadPurchases = (userId: string) => Promise<Purchases | undefined>

/** A slow database must not keep someone waiting for a video they bought. */
const TIMEOUT_IN_MS = 2000

/** What the access rules read. The sign-in cookie holds the same fields. */
const readPurchases = async (userId: string): Promise<Purchases> =>
  await prisma.purchase.findMany({
    where: {userId},
    select: {
      id: true,
      status: true,
      country: true,
      merchantChargeId: true,
      productId: true,
      bulkCouponId: true,
      bulkCoupon: {select: {maxUses: true, usedCount: true}},
    },
  })

/** What `read` answers, or undefined with `failure` in the logs. */
export const readInTime = async <T>(
  read: () => Promise<T>,
  failure: string,
): Promise<T | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error(), {code: 'timeout'})),
          TIMEOUT_IN_MS,
        )
      }),
    ])
  } catch (error: any) {
    // Not the message: it can hold what was asked for.
    const reason = error?.code || error?.name || 'unknown'
    console.error(`${failure}: ${reason}`)
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

const loaders = new WeakMap<IncomingMessage, LoadPurchases>()

/** For a request that has already read them, so that nothing reads them again. */
export const rememberPurchases = (
  req: IncomingMessage,
  purchases: Purchases,
) => {
  loaders.set(req, async () => purchases)
}

/**
 * Reads someone's purchases at most once for each request, however many videos
 * and texts it asks for. Undefined when the database didn't answer.
 */
export const getPurchasesLoader = (req: IncomingMessage): LoadPurchases => {
  const known = loaders.get(req)
  if (known) return known

  const reads = new Map<string, ReturnType<LoadPurchases>>()
  const load: LoadPurchases = (userId) => {
    const read =
      reads.get(userId) ||
      readInTime(
        () => readPurchases(userId),
        '[freshPurchases] not read, using the cookie',
      )
    reads.set(userId, read)
    return read
  }
  loaders.set(req, load)
  return load
}
