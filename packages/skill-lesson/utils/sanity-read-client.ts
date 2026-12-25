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

/**
 * How long a read may take, retries included. Next gives a page 60 seconds to
 * build, and a busy build can be slow to pick up an answer that has arrived.
 */
export const READ_TIMEOUT_MS = 30_000

/** How long the check below may hold up a lookup that found an empty list. */
export const LOOKUP_CHECK_TIMEOUT_MS = 2_000

/**
 * How long it may take for any other read. It runs the whole query again,
 * uncached, and the slowest list a site asks for took 1.3 seconds.
 */
export const CHECK_TIMEOUT_MS = 10_000

const REMEMBER_GOOD_CHECK_MS = 60_000

/** Sanity gave no whole answer in time, or one that makes no sense. */
export class SanityBadAnswerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SanityBadAnswerError'
  }
}

/**
 * Whether a lookup found nothing, which Sanity says with `null`. An answer
 * with no result at all, like a web page, comes back as `undefined`. That is a
 * failed read, and must not turn a real page into a cached 404.
 */
export const isNotFound = (result: unknown): result is null => {
  if (result === undefined) {
    throw new SanityBadAnswerError('Sanity gave an answer with no result')
  }
  return result === null
}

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
 *
 * For the same reason, a check that fails stops the read, unless it was a
 * lookup that found an empty list.
 */
export const createDatasetCheck = (rememberMs = REMEMBER_GOOD_CHECK_MS) => {
  let goodUntil = 0

  return async <T>(
    result: T,
    askAgain: (timeout: number) => Promise<ProvenAnswer>,
    isLookup = false,
  ): Promise<T> => {
    if (!isEmpty(result)) return result
    const isEmptyLookup = isLookup && Array.isArray(result)
    if (isEmptyLookup && Date.now() < goodUntil) return result

    let proven: ProvenAnswer
    try {
      proven = await askAgain(
        isEmptyLookup ? LOOKUP_CHECK_TIMEOUT_MS : CHECK_TIMEOUT_MS,
      )
    } catch (error) {
      console.error(
        'Could not check that the Sanity dataset is readable',
        error,
      )
      if (isEmptyLookup) return result
      throw error
    }
    if (proven.hasContent) {
      goodUntil = Date.now() + rememberMs
      return proven.result as T
    }
    goodUntil = 0
    const error = new SanityDatasetUnreadableError()
    console.error(error)
    throw error
  }
}

/**
 * Sanity's error answers have a `statusCode`. Network and database errors have
 * a `code`, like `ETIMEDOUT`, or on the edge `isNetworkError`. A missing or
 * malformed document has none of these.
 */
const isFailedRead = (error: unknown) => {
  const {statusCode, code, isNetworkError} = (error ?? {}) as Record<
    string,
    unknown
  >
  return (
    error instanceof SanityDatasetUnreadableError ||
    error instanceof SanityBadAnswerError ||
    typeof statusCode === 'number' ||
    typeof code === 'string' ||
    isNetworkError === true
  )
}

/**
 * For a `catch` that answers "not found": pass on every error that means the
 * read itself failed, so none turns a real page into a cached 404.
 */
export const rethrowIfReadFailed = (error: unknown) => {
  if (isFailedRead(error)) throw error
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
 *
 * `rememberGoodCheckMs: 0` checks every empty answer, for a read that can't be
 * a minute behind.
 */
export const createSanityReadClient = (
  config: ClientConfig,
  {rememberGoodCheckMs}: {rememberGoodCheckMs?: number} = {},
): SanityClient => {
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
    const safeRead = async (
      query: string,
      params: {} | undefined,
      options: {} | undefined,
      timeout: number,
    ) => {
      // The client's own `timeout` stops counting once an answer starts, so a
      // connection that drops halfway would leave the read waiting for good.
      const signal = AbortSignal.timeout(timeout)
      let result: unknown
      try {
        result = await read(query, params, {signal, ...options})
      } catch (error) {
        if (signal.aborted) {
          throw new SanityBadAnswerError(
            `Sanity gave no whole answer in ${timeout / 1000} seconds`,
          )
        }
        withoutRequest(error)
        if (isFailedRead(error)) throw error
        // An answer that isn't JSON fails with a plain `Error`.
        throw new SanityBadAnswerError(`Sanity gave a bad answer: ${error}`)
      }
      // "Nothing found" is `null`. A real answer always has a `result`.
      if (result === undefined) {
        throw new SanityBadAnswerError('Sanity gave an answer with no result')
      }
      return result
    }
    return {client, safeRead}
  }

  const {client, safeRead} = createSafeClient()
  // Straight from the API: a cached answer could hide lost or restored access.
  const checker = createSafeClient({
    useCdn: false,
    maxRetries: 0,
  })
  const checkDataset = createDatasetCheck(rememberGoodCheckMs)
  client.fetch = (async (query: string, params?: {}, options?: {}) =>
    checkDataset(
      await safeRead(query, params, options, READ_TIMEOUT_MS),
      (timeout) =>
        checker.safeRead(
          withContentProof(query),
          params,
          options,
          timeout,
        ) as Promise<ProvenAnswer>,
      // Index pages list everything, so their queries take no parameters.
      Object.keys(params ?? {}).length > 0,
    )) as typeof client.fetch
  return client
}
