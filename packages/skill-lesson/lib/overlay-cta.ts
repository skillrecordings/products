import groq from 'groq'
import {z} from 'zod'
import {sanityClient} from '../utils/sanity-client'

/** The calls to action a video overlay may show. Anyone can read these. */
export const OverlayCtaSlugSchema = z.enum([
  'subscribe',
  'free-tutorial',
  'paid-workshop',
])

export type OverlayCtaSlug = z.infer<typeof OverlayCtaSlugSchema>

/** Portable Text or Markdown, depending on the site's schema. */
export const getOverlayCtaBody = async (slug: OverlayCtaSlug): Promise<any> => {
  const [cta] = await sanityClient.fetch(
    groq`*[_type == 'cta' && slug.current == $slug][0...1]{body}`,
    {slug},
  )
  return cta?.body ?? null
}
