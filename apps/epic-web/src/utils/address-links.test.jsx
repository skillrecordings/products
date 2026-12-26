import * as React from 'react'
import Router, {useRouter} from 'next/router'
import {fireEvent, render, screen, waitFor} from '@testing-library/react'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {
  ConvertkitProvider,
  useConvertkit,
} from '@skillrecordings/skill-lesson/hooks/use-convertkit'
import RedeemDialog from '@skillrecordings/skill-lesson/path-to-purchase/redeem-dialog'
import Share from 'components/share'

jest.mock('next/router', () => {
  const {EventEmitter} = jest.requireActual('events')
  return {
    __esModule: true,
    default: {replace: jest.fn(), events: new EventEmitter()},
    useRouter: jest.fn(),
  }
})
jest.mock('next-auth/react', () => ({useSession: () => ({data: null})}))
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({
  identify: jest.fn(),
}))

const originalFetch = global.fetch
beforeEach(() => {
  jest.clearAllMocks()
  Router.replace.mockImplementation(async (address) => {
    window.history.replaceState(null, '', address)
    return true
  })
  global.fetch = jest.fn(async () => ({
    json: async () => ({subscribed: false}),
  }))
})
afterAll(() => {
  global.fetch = originalFetch
})

const Loaded = () => (useConvertkit().loadingSubscriber ? null : <p>loaded</p>)

/** Opens an address, and lets the page load. */
const open = async (address) => {
  window.history.replaceState(null, '', address)
  const {unmount} = render(
    <QueryClientProvider client={new QueryClient()}>
      <ConvertkitProvider>
        <Loaded />
      </ConvertkitProvider>
    </QueryClientProvider>,
  )
  await waitFor(() => screen.getByText('loaded'))
  unmount()
  const {pathname, search, hash} = window.location
  return `${pathname}${search}${hash}`
}

it.each([
  ['/articles?ck_subscriber_id=77', '/articles'],
  ['/a?ck_subscriber_id=77&code=forty#buy', '/a?code=forty#buy'],
])('a link from an email: %s', async (link, address) => {
  expect(await open(link)).toBe(address)
  // Pages build links from the router's address, so it has to hear.
  expect(Router.replace.mock.calls).toEqual([
    [address, undefined, {shallow: true, scroll: false}],
  ])
})

it('leaves any other address alone', async () => {
  expect(await open('/articles?code=forty#buy')).toBe(
    '/articles?code=forty#buy',
  )
  expect(Router.replace).not.toHaveBeenCalled()
})

it.each(['routeChangeComplete', 'routeChangeError'])(
  "doesn't stop a page that is on its way (%s)",
  async (end) => {
    Router.events.emit('routeChangeStart')
    expect(await open('/tips?code=forty&ck_subscriber_id=77')).toBe(
      '/tips?code=forty',
    )
    expect(Router.replace).not.toHaveBeenCalled()

    Router.events.emit(end)
    await open('/tips?ck_subscriber_id=77')
    expect(Router.replace).toHaveBeenCalledTimes(1)
  },
)

const query = '?utm_source=kit&code=claim&ck_subscriber_id=77'

it('a page is shared by its own address', () => {
  useRouter.mockReturnValue({asPath: '/article' + query})
  render(<Share title="Article" />)
  const links = screen
    .getAllByRole('link')
    .map(({href}) => decodeURIComponent(href))
  expect(links.length).toBeGreaterThan(2)
  for (const link of links) {
    expect(link).toContain('/article')
    expect(link).not.toMatch(/ck_subscriber_id|utm_source|code=/)
  }
})

it('someone who claims no seat stays on the page, without the coupon', () => {
  const push = jest.fn()
  useRouter.mockReturnValue({asPath: '/buy' + query, push})
  render(<RedeemDialog open couponId="claim" />)
  fireEvent.click(screen.getByRole('button', {name: 'Cancel'}))
  expect(push.mock.calls).toEqual([['/buy']])
})
