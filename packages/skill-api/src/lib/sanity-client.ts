import {createClient} from '@sanity/client'
import type {ClientConfig, SanityClient} from '@sanity/client'

// Same rule as skill-lesson's createSanityReadClient, which this package can't
// import: only a server sends the token, and never without the published
// perspective. Unlike that client, these don't notice when the token can see
// nothing, so each query asks for its own proof (`hasContent`).
const readToken =
  typeof window === 'undefined' ? process.env.SANITY_API_READ_TOKEN : undefined

/**
 * How long a read may take, retries included. Someone is always waiting: a
 * person signing in, or Stripe for its answer about a purchase.
 */
const READ_TIMEOUT_MS = 5_000

const createReadClient = (config: ClientConfig): SanityClient => {
  const client = createClient({
    projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID,
    dataset: process.env.NEXT_PUBLIC_SANITY_DATASET_ID,
    apiVersion: process.env.NEXT_PUBLIC_SANITY_API_VERSION,
    ...config,
    ...(readToken && {token: readToken, perspective: 'published'}),
  })
  const read = client.fetch.bind(client) as (
    ...args: unknown[]
  ) => Promise<unknown>
  client.fetch = (async (query: string, params?: {}, options?: {}) => {
    try {
      // The client's own `timeout` stops counting once an answer starts, so a
      // connection that drops halfway would leave the read waiting for good.
      const signal = AbortSignal.timeout(READ_TIMEOUT_MS)
      return await read(query, params, {signal, ...options})
    } catch (error) {
      // On the edge, a network error carries the whole request, Authorization
      // header included. Drop it before anyone can log the error.
      if (error && typeof error === 'object' && 'request' in error) {
        delete error.request
      }
      throw error
    }
  }) as typeof client.fetch
  return client
}

export const sanityClient = createReadClient({useCdn: true})

/** Skips the CDN, for a read where an old answer would do harm. */
export const liveSanityClient = createReadClient({
  useCdn: false,
  maxRetries: 0,
})
