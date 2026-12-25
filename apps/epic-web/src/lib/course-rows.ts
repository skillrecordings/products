/** The `fields` of a row from the course database, as text or already parsed. */
export const parseFields = (fields: any) =>
  (typeof fields === 'string' ? JSON.parse(fields) : fields) || {}

/** A row without a state is older than states, so it is out. */
export const isPublished = (row: any) => {
  const {state} = parseFields(row.fields)
  return !state || state === 'published'
}

const isOutAnd = (row: any, visibilities: string[]) => {
  const {visibility} = parseFields(row.fields)
  return isPublished(row) && (!visibility || visibilities.includes(visibility))
}

/** For public lists. An `unlisted` tip or article is only for its address. */
export const isListed = (row: any) => isOutAnd(row, ['public'])

/** For its own page. A `private` one is for staff. */
export const isOpenByAddress = (row: any) =>
  isOutAnd(row, ['public', 'unlisted'])

/** Any value but `public` and `unlisted` is for staff. */
export const getVisibility = (visibility?: string | null) => {
  if (!visibility) return null
  return visibility === 'public' || visibility === 'unlisted'
    ? visibility
    : 'private'
}
