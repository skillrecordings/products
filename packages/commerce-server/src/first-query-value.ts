/**
 * One value for a query parameter. `?coupon=a&coupon=b` reaches a page as a
 * list, which the database refuses, so use the first, as browsers do.
 */
export const firstQueryValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value
