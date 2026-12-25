import groq from 'groq'
import {ANY_DOCUMENT_QUERY} from '@skillrecordings/skill-lesson/utils/sanity-read-client'
import {sanityClient} from 'utils/sanity-client'

export const getAvailableBonuses = async () => {
  const {hasContent, bonuses} = await sanityClient.fetch(
    groq`{
    "hasContent": ${ANY_DOCUMENT_QUERY} > 0,
    "bonuses": *[_type == "bonus" && expiresAt > $date && validFrom < $validFrom]{
    title,
    "slug": slug.current,
    "image": image.asset->{url},
    filter,
    description,
    expiresAt,
  }}`,
    {
      date: new Date().toISOString(),
      validFrom: new Date().toISOString(),
    },
  )
  // Sales pages are saved, so an empty answer has to be a real one.
  if (!hasContent) throw new Error('Sanity returned no content at all')
  return bonuses
}
