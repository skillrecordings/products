import * as React from 'react'
import {render} from '@testing-library/react'
import {useRouter} from 'next/router'
import {trpcSkillLessons} from '@skillrecordings/skill-lesson/utils/trpc-skill-lessons'
import {GoldenTicketProvider} from '@skillrecordings/skill-lesson/hooks/use-golden-ticket'

jest.mock('next/router', () => ({useRouter: jest.fn()}))
jest.mock('@skillrecordings/skill-lesson/utils/trpc-skill-lessons', () => ({
  trpcSkillLessons: {
    coupons: {getForCodeOrCoupon: {useQuery: jest.fn()}},
    products: {getProductById: {useQuery: () => ({})}},
  },
}))

test.each([
  ['one of each', {code: 'a', coupon: 'b'}, {code: 'a', coupon: 'b'}],
  ['two codes', {code: ['a', 'b']}, {code: 'a'}],
  ['two coupons', {coupon: ['a', 'b']}, {coupon: 'a'}],
  ['neither', {}, {}],
])('looks up a ticket for an address with %s', (_name, query, expected) => {
  const {useQuery} = trpcSkillLessons.coupons.getForCodeOrCoupon
  useQuery.mockReset().mockReturnValue({})
  useRouter.mockReturnValue({query})
  render(<GoldenTicketProvider>page</GoldenTicketProvider>)
  expect(useQuery.mock.calls[0]).toEqual([expected])
})
