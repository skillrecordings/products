import type {SanityClient} from '@sanity/client'
import {createSanityReadClient} from '@skillrecordings/skill-lesson/utils/sanity-read-client'

export const sanityClient: SanityClient = createSanityReadClient({
  projectId: process.env.SANITY_PROJECT_ID,
  dataset: process.env.SANITY_DATASET,
  useCdn: true, // `false` if you want to ensure fresh data
  apiVersion: process.env.SANITY_API_VERSION,
})
