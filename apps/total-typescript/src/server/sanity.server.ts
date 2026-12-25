import {Logger} from 'next-axiom'
import {
  CHECK_TIMEOUT_MS,
  createDatasetCheck,
  type ProvenAnswer,
  withContentProof,
} from '@skillrecordings/skill-lesson/utils/sanity-read-client'

type SanityQueryOptions = {
  useCdn?: boolean
  revalidate?: number
  tags?: string[]
  cache?: RequestCache
  timeout?: number
}

const defaultSanityQueryOptions = {
  useCdn: true,
  tags: [],
  revalidate: 60,
  cache: 'default' as RequestCache,
}

const checkDataset = createDatasetCheck()

export async function sanityQuery<T = any>(
  query: string,
  options: SanityQueryOptions = defaultSanityQueryOptions,
): Promise<T> {
  const result = await sendQuery<T>(query, options)
  if (!process.env.SANITY_API_READ_TOKEN) return result
  return checkDataset(result, () =>
    sendQuery<ProvenAnswer>(withContentProof(query), {
      useCdn: false,
      cache: 'no-store',
      timeout: CHECK_TIMEOUT_MS,
    }),
  )
}

async function sendQuery<T>(
  query: string,
  options: SanityQueryOptions,
): Promise<T> {
  const log = new Logger()

  const signal =
    options.timeout !== undefined
      ? AbortSignal.timeout(options.timeout)
      : options.cache === 'no-cache'
      ? new AbortController().signal
      : undefined

  return await fetch(
    `https://${process.env.SANITY_STUDIO_PROJECT_ID}.${
      options.useCdn ? 'apicdn' : 'api'
    }.sanity.io/v${process.env.SANITY_STUDIO_API_VERSION}/data/query/${
      process.env.SANITY_STUDIO_DATASET
    }?query=${encodeURIComponent(query)}&perspective=published`,
    {
      method: 'get',
      cache: options.cache,
      ...(signal && {signal}),
      headers: {
        Authorization: `Bearer ${
          process.env.SANITY_API_READ_TOKEN || process.env.SANITY_API_TOKEN
        }`,
      },
    },
  )
    .then(async (response) => {
      if (response.status !== 200) {
        throw new Error(
          `Sanity Query failed with status ${response.status}: ${
            response.statusText
          }\n\n\n${JSON.stringify(await response.json(), null, 2)})}`,
        )
      }
      const {result} = await response.json()

      return result as T
    })
    .catch((error) => {
      log.error(error)
      console.error(error)
      throw error
    })
    .finally(() => {
      log.flush()
    })
}
