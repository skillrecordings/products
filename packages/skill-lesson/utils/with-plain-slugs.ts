import type {SanityProductModule} from '@skillrecordings/commerce-server/dist/@types'

const plainSlug = (slug: string | {current: string}) =>
  typeof slug === 'object' ? slug?.current : slug

/**
 * Some product queries return a module's slug as Sanity stores it, an object
 * with `current`, and others as plain text. Links need the text.
 */
export const withPlainSlugs = (modules: SanityProductModule[] | undefined) =>
  modules?.map((module) => ({...module, slug: plainSlug(module.slug)}))
