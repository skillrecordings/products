/**
 * Is this the id of a draft or of an unreleased version? They never belong to
 * a published lesson, so nothing says who may see them.
 */
export const isDraftId = (id: unknown) =>
  /^\s*(drafts|versions)\./i.test(String(id))
