/** @jest-environment node */
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {setClaimedEmail} from '@skillrecordings/skill-lesson/path-to-purchase/claimed-email'
import * as page from '../pages/thanks/redeem'

jest.mock(
  '@/components/app/layout',
  () =>
    ({children}) =>
      children,
)
jest.mock('../pages/thanks/purchase', () => ({
  LoginLink: ({email}) => `email: ${email}`,
}))

it('names nobody to someone who arrives by the link alone', () => {
  expect(renderToStaticMarkup(<page.default />)).toContain('email: undefined')
})

it('shows the address that was typed in this tab', () => {
  setClaimedEmail('a@example.test')
  expect(renderToStaticMarkup(<page.default />)).toContain(
    'email: a@example.test',
  )
})

it('looks nothing up', () => {
  expect(Object.keys(page)).toEqual(['default'])
})
