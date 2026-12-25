import {createClient} from '@sanity/client'
import type {ClientConfig, SanityClient} from '@sanity/client'

// Same rule as skill-lesson's createSanityReadClient, which this package can't
// import: only a server sends the token, and never without the published
// perspective. Unlike that client, these don't notice when the token can see
// nothing, so each query asks for its own proof (`hasContent`).
const readToken =
  typeof window === 'undefined' ? process.env.SANITY_API_READ_TOKEN : undefined

const createReadClient = (config: ClientConfig): SanityClient => {
  const client = createClient({
    projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID,
    dataset: process.env.NEXT_PUBLIC_SANITY_DATASET_ID,
    apiVersion: process.env.NEXT_PUBLIC_SANITY_API_VERSION,
    ...config,
    ...(readToken && {token: readToken, perspective: 'published'}),
  })
  if (!readToken) return client

  const read = client.fetch.bind(client) as (
    ...args: unknown[]
  ) => Promise<unknown>
  client.fetch = (async (...args: unknown[]) => {
    try {
      return await read(...args)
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

/**
 * Skips the CDN, for a read where an old answer would do harm. It gives up
 * quickly, because a paid checkout may be waiting.
 */
export const liveSanityClient = createReadClient({
  useCdn: false,
  timeout: 5_000,
  maxRetries: 0,
})
