import {type SanityClient} from '@sanity/client'
import {createSanityReadClient} from '@skillrecordings/skill-lesson/utils/sanity-read-client'

export const sanityClient: SanityClient = createSanityReadClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET_ID,
  useCdn: true, // `false` if you want to ensure fresh data
  apiVersion: process.env.NEXT_PUBLIC_SANITY_API_VERSION,
})

/** Cached too, but it checks every empty answer against the API. */
export const sanityClientCheckingEmpty: SanityClient = createSanityReadClient(
  {
    projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID,
    dataset: process.env.NEXT_PUBLIC_SANITY_DATASET_ID,
    useCdn: true,
    apiVersion: process.env.NEXT_PUBLIC_SANITY_API_VERSION,
  },
  {rememberGoodCheckMs: 0},
)

export const sanityClientNoCdn: SanityClient = createSanityReadClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET_ID,
  useCdn: false, // `false` if you want to ensure fresh data
  apiVersion: process.env.NEXT_PUBLIC_SANITY_API_VERSION,
})
