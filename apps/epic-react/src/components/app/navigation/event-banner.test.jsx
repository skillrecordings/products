/** @jest-environment node */
import * as React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {useRouter} from 'next/router'
import {Banner} from '@/components/app/navigation'

jest.mock('next/router', () => ({useRouter: jest.fn()}))
jest.mock('@/trpc/trpc.client', () => {
  const event = {title: 'Event', event: {slug: 'event'}}
  const cta = {CURRENT_ACTIVE_LIVE_EVENT: {product: event}}
  return {
    trpc: {
      cta: {forResource: {useQuery: () => ({data: cta})}},
      pricing: {propsForCommerce: {useQuery: () => ({})}},
    },
  }
})
jest.mock('@/hooks/use-global-banner', () => ({useGlobalBanner: () => ({})}))

test.each([
  ['no code', {}, '/events/event'],
  ['one code', {code: 'a'}, '/events/event?code=a'],
  ['a repeated code', {code: ['a', 'b']}, '/events/event?code=a'],
])('the event banner links on with %s', (_name, query, href) => {
  useRouter.mockReturnValue({query, pathname: '/'})
  const html = renderToStaticMarkup(<Banner />)
  expect(html.match(/href="([^"]*)"/)[1]).toBe(href)
})
