import * as React from 'react'
import {render} from '@testing-library/react'
import Share from './share'

jest.mock('next/router', () => ({
  useRouter: () => ({asPath: '/article?utm_source=kit&ck_subscriber_id=77'}),
}))

const shared = (props) =>
  decodeURIComponent(
    render(<Share title="Article" {...props} />).container.innerHTML,
  )

it('a page is shared by its own address', () => {
  expect(shared()).toContain('/article')
  expect(shared()).not.toMatch(/ck_subscriber_id|utm_source/)
})

it('keeps what the page itself adds', () => {
  expect(shared({query: {answer: 'a'}})).toContain('/article?answer=a')
})
