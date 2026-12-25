import groq from 'groq'
import {sanityClientCheckingEmpty} from '@/utils/sanity-client'

/**
 * Whether prices are on sale to everyone. A list with a parameter counts as a
 * lookup, so an empty one is checked for at most two seconds and may stand.
 * The answer is then "not on sale", never an error on a sales page. It is
 * checked every time, so an old cached answer can't hide a sale that is on.
 */
export const isPricingActive = async () => {
  const active: unknown[] = await sanityClientCheckingEmpty.fetch(
    groq`*[_type == $type && active == true][0...1]{_id}`,
    {type: 'pricing'},
  )
  return active.length > 0
}
