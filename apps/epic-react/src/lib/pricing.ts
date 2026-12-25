import groq from 'groq'
import {sanityClient} from '@/utils/sanity-client'

/**
 * Whether prices are on sale to everyone. A list with a parameter counts as a
 * lookup, so an empty one is checked for at most two seconds and may stand.
 * The answer is then "not on sale", never an error on a sales page.
 */
export const isPricingActive = async () => {
  const active: unknown[] = await sanityClient.fetch(
    groq`*[_type == $type && active == true][0...1]{_id}`,
    {type: 'pricing'},
  )
  return active.length > 0
}
