/** @jest-environment node */
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {getToken} from 'next-auth/jwt'
import Activate, {getServerSideProps} from '../pages/activate'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('next/router', () => ({useRouter: () => ({})}))
jest.mock('@/trpc/trpc.client', () => ({
  trpc: {deviceVerification: {verify: {useMutation: () => ({})}}},
}))
jest.mock(
  '@/components/app/layout',
  () =>
    ({children}) =>
      children,
)

const open = (query) => getServerSideProps({req: {}, query})
const text = (props) =>
  renderToStaticMarkup(<Activate {...props} />)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')

it.each([
  ['one code', {user_code: 'a-b-1'}],
  ['two codes', {user_code: ['a-b-1', 'c-d-2']}],
])('shows the code from an address with %s', async (_, query) => {
  getToken.mockResolvedValue({sub: 'user'})
  const {props} = await open(query)
  expect(props).toEqual({userCode: 'a-b-1'})
  expect(text(props)).toContain('Workshop App a-b-1 Confirm Device')
})

it('says what to do when the address has no code', async () => {
  getToken.mockResolvedValue({sub: 'user'})
  const {props} = await open({})
  // Next.js refuses undefined here
  expect(props).toEqual(JSON.parse(JSON.stringify(props)))
  expect(text(props)).toContain('open the link in your Workshop App again')
  expect(text(props)).not.toContain('Confirm Device')
})

it.each([
  ['with its code', {user_code: 'a-b-1'}, '/activate%3Fuser_code=a-b-1&'],
  ['without a code', {}, '/activate&'],
])('brings a visitor back %s after signing in', async (_, query, page) => {
  getToken.mockResolvedValue(null)
  const {redirect} = await open(query)
  expect(redirect.destination).toContain(`/login?callbackUrl=${page}message=`)
})
