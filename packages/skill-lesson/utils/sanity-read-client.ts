import {
  createClient,
  type ClientConfig,
  type SanityClient,
} from '@sanity/client'

/** Any document at all, leaving out Sanity's own system documents. */
export const ANY_DOCUMENT_QUERY = `count(*[!(_id in path("_.**"))][0...1])`

/** What `withContentProof` answers with. */
export type ProvenAnswer = {hasContent: boolean; result: unknown}

/** The same question, with proof that the dataset can be read at all. */
export const withContentProof = (query: string) =>
  `{"hasContent": ${ANY_DOCUMENT_QUERY} > 0, "result": ${query}\n}`

/** How long the check below may hold up a read. */
export const CHECK_TIMEOUT_MS = 2000

const REMEMBER_GOOD_CHECK_MS = 60_000

export class SanityDatasetUnreadableError extends Error {
  constructor() {
    super(
      'Sanity returned no documents at all. The read token probably has no access to this dataset.',
    )
    this.name = 'SanityDatasetUnreadableError'
  }
}

/** Every answer a query can give when it is allowed to see nothing. */
const isEmpty = (result: unknown): boolean => {
  if (Array.isArray(result)) return result.length === 0
  if (result && typeof result === 'object') {
    return Object.values(result).every(isEmpty)
  }
  return (
    result === null || result === undefined || result === false || result === 0
  )
}

/**
 * Sanity answers a read it won't allow with a 200 and an empty result, which
 * looks the same as "no such lesson". So when a read comes back empty, ask it
 * again with proof that the dataset holds something, and throw if it doesn't. A
 * page rebuild that throws leaves the last good page up; one that finds nothing
 * replaces it with Not Found.
 *
 * The second answer is the one to use. Sanity's CDN can keep an empty answer
 * from before access came back, so ask the API, which doesn't cache.
 *
 * An empty list from a lookup is everyday traffic: no purchases, no search
 * results. A lookup trusts a good answer for a minute. Any other empty result
 * can turn into a cached empty page or a skipped purchase, so it asks again.
 */
export const createDatasetCheck = () => {
  let goodUntil = 0

  return async <T>(
    result: T,
    askAgain: () => Promise<ProvenAnswer>,
    isLookup = false,
  ): Promise<T> => {
    if (!isEmpty(result)) return result
    if (isLookup && Array.isArray(result) && Date.now() < goodUntil) {
      return result
    }

    let proven: ProvenAnswer
    try {
      proven = await askAgain()
    } catch (error) {
      // The check failing says nothing about the read, so let the read stand.
      console.error(
        'Could not check that the Sanity dataset is readable',
        error,
      )
      return result
    }
    if (proven.hasContent) {
      goodUntil = Date.now() + REMEMBER_GOOD_CHECK_MS
      return proven.result as T
    }
    goodUntil = 0
    const error = new SanityDatasetUnreadableError()
    console.error(error)
    throw error
  }
}

/**
 * For a `catch` that answers "not found": pass on the errors that mean the
 * token can't read, so they never turn a real page into a cached 404.
 */
export const rethrowIfSanityRefused = (error: unknown) => {
  const status = (error as {statusCode?: unknown} | null)?.statusCode
  if (
    error instanceof SanityDatasetUnreadableError ||
    status === 401 ||
    status === 403
  ) {
    throw error
  }
}

/**
 * On the edge, the client attaches the whole request to a network error,
 * Authorization header included. Drop it before anyone can log the error.
 */
const withoutRequest = (error: unknown) => {
  if (error && typeof error === 'object' && 'request' in error) {
    delete error.request
  }
  return error
}

/**
 * A client for published content. On a server with `SANITY_API_READ_TOKEN` set
 * it can read a private dataset. Otherwise it is a plain `createClient`.
 *
 * Next resolves `typeof window` at build time, so neither the token nor the
 * name of its variable reaches a client bundle.
 */
export const createSanityReadClient = (config: ClientConfig): SanityClient => {
  const token =
    typeof window === 'undefined'
      ? process.env.SANITY_API_READ_TOKEN
      : undefined
  if (!token) return createClient(config)

  const createSafeClient = (extra: ClientConfig = {}) => {
    // A token can read drafts, and API versions before 2025-02-19 return them
    // unless the request asks for published documents.
    const client = createClient({
      ...config,
      ...extra,
      token,
      perspective: 'published',
    })
    const read = client.fetch.bind(client) as (
      ...args: unknown[]
    ) => Promise<unknown>
    const safeRead = async (...args: unknown[]) => {
      try {
        return await read(...args)
      } catch (error) {
        throw withoutRequest(error)
      }
    }
    return {client, safeRead}
  }

  const {client, safeRead} = createSafeClient()
  // Straight from the API: a cached answer could hide lost or restored access.
  const checker = createSafeClient({
    useCdn: false,
    timeout: CHECK_TIMEOUT_MS,
    maxRetries: 0,
  })
  const checkDataset = createDatasetCheck()
  client.fetch = (async (query: string, params?: {}, ...rest: unknown[]) =>
    checkDataset(
      await safeRead(query, params, ...rest),
      () =>
        checker.safeRead(
          withContentProof(query),
          params,
          ...rest,
        ) as Promise<ProvenAnswer>,
      // Index pages list everything, so their queries take no parameters.
      Object.keys(params ?? {}).length > 0,
    )) as typeof client.fetch
  return client
}
