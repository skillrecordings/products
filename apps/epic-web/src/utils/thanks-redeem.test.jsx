/** @jest-environment node */
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {setClaimedEmail} from '@skillrecordings/skill-lesson/path-to-purchase/claimed-email'
import * as page from '../pages/thanks/redeem'

jest.mock(
  '../components/app/layout',
  () =>
    ({children}) =>
      children,
)

const text = () =>
  renderToStaticMarkup(<page.default />)
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')

it('tells someone who arrives by the link alone to check their inbox', () => {
  expect(text()).toMatch(/sent to: ?the address you entered/)
  expect(text()).toContain('check your inbox where you will find an email')
})

it('shows the address that was typed in this tab', () => {
  setClaimedEmail('a@example.test')
  expect(text()).toMatch(/sent to: ?a@example\.test/)
  expect(text()).toContain('inbox (a@example.test) where you will find')
})

it('looks nothing up', () => {
  expect(Object.keys(page)).toEqual(['default'])
})
