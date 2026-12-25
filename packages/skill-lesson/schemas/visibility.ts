import z from 'zod'

/**
 * Who a lesson is for. Only `public` makes one free. `paid` and `subscribed`
 * come from Sanity; `private` and `unlisted` come from Course Builder, where
 * new lessons start out unlisted.
 */
export const VisibilitySchema = z.enum([
  'public',
  'paid',
  'subscribed',
  'private',
  'unlisted',
])
