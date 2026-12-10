import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {LoginEmailForm} from './login-email-form'

test('renders a visible reload fallback, not a native POST form, without CSRF', () => {
  const html = renderToStaticMarkup(
    <LoginEmailForm
      csrfToken={null}
      method="post"
      action="/api/auth/signin/email"
    />,
  )

  expect(html).toContain('Sign-in couldn’t load.')
  expect(html).toContain('<a href="/login">Refresh the page</a>')
  expect(html).not.toContain('<form')
})

test('keeps the native POST form when the server supplied a token', () => {
  const html = renderToStaticMarkup(
    <LoginEmailForm
      csrfToken="seeded"
      method="post"
      action="/api/auth/signin/email"
    />,
  )

  expect(html).toContain('<form')
  expect(html).not.toContain('Refresh the page')
})
