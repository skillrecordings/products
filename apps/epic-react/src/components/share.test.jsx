import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import Share from './share'

jest.mock('next/router', () => ({
  useRouter: () => ({asPath: '/article?utm_source=kit&ck_subscriber_id=77'}),
}))

const shared = (props) =>
  decodeURIComponent(renderToStaticMarkup(<Share title="Article" {...props} />))

it('a page is shared by its own address', () => {
  expect(shared()).toContain('/article')
  expect(shared()).not.toMatch(/ck_subscriber_id|utm_source/)
})
