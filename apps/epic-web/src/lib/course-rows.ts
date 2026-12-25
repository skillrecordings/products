/** The `fields` of a row from the course database, as text or already parsed. */
export const parseFields = (fields: any) =>
  (typeof fields === 'string' ? JSON.parse(fields) : fields) || {}

/** A row without a state is older than states, so it is out. */
export const isPublished = (row: any) => {
  const {state} = parseFields(row.fields)
  return !state || state === 'published'
}
