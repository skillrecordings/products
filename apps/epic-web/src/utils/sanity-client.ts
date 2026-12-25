import {createSanityReadClient} from '@skillrecordings/skill-lesson/utils/sanity-read-client'

export const sanityClient = createSanityReadClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET_ID,
  useCdn: true, // Public reads should not consume the uncached API quota.
  apiVersion: process.env.NEXT_PUBLIC_SANITY_API_VERSION,
})
