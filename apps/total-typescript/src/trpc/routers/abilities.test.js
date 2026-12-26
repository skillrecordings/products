/** @jest-environment node */
import {getToken} from 'next-auth/jwt'
import {createAppAbility} from '@skillrecordings/skill-lesson/utils/ability'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {abilities} from './abilities'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('@skillrecordings/database', () => ({}))
jest.mock('@skillrecordings/skill-lesson', () => {
  const t = jest.requireActual('@trpc/server').initTRPC.create()
  return {router: t.router, publicProcedure: t.procedure}
})
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))

const menu = async (token) => {
  getToken.mockResolvedValue(token)
  const rules = await abilities
    .createCaller({req: {headers: {}}})
    .getAbilities()
  return createAppAbility(rules)
}

beforeEach(() => {
  sanityClient.fetch.mockRejectedValue(new Error('Sanity is unavailable'))
})

test('a buyer keeps the invoice and team links when Sanity fails', async () => {
  const ability = await menu({
    id: 'buyer',
    name: null,
    purchases: [
      {
        productId: 'product',
        merchantChargeId: 'charge',
        bulkCoupon: {maxUses: 5, usedCount: 1},
      },
    ],
  })
  expect(ability.can('view', 'Invoice')).toBe(true)
  expect(ability.can('view', 'Team')).toBe(true)
  expect(ability.can('invite', 'Team')).toBe(true)
  expect(ability.can('view', 'Content')).toBe(false)
})

test('a visitor gets none of them', async () => {
  const ability = await menu(null)
  expect(ability.can('view', 'Invoice')).toBe(false)
  expect(ability.can('view', 'Team')).toBe(false)
})
