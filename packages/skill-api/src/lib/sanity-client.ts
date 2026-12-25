import {createClient} from '@sanity/client'
import type {SanityClient} from '@sanity/client'

// Same rule as skill-lesson's createSanityReadClient, which this package can't
// import: only a server sends the token, and never without the published
// perspective. Empty reads don't throw here, because sign-in depends on them.
const readToken =
  typeof window === 'undefined' ? process.env.SANITY_API_READ_TOKEN : undefined

export const sanityClient: SanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET_ID,
  useCdn: true, // `false` if you want to ensure fresh data
  apiVersion: process.env.NEXT_PUBLIC_SANITY_API_VERSION,
  ...(readToken && {token: readToken, perspective: 'published'}),
})

if (readToken) {
  const read = sanityClient.fetch.bind(sanityClient) as (
    ...args: unknown[]
  ) => Promise<unknown>
  sanityClient.fetch = (async (...args: unknown[]) => {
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
  }) as typeof sanityClient.fetch
}
