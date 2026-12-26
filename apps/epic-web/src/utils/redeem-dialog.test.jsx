import * as React from 'react'
import {fireEvent, render, screen, waitFor} from '@testing-library/react'
import toast from 'react-hot-toast'
import RedeemDialog from '@skillrecordings/skill-lesson/path-to-purchase/redeem-dialog'
import {getClaimedEmail} from '@skillrecordings/skill-lesson/path-to-purchase/claimed-email'
import SelfRedeemButton from '@skillrecordings/skill-lesson/team/self-redeem-button'

const mockPush = jest.fn()
jest.mock('next/router', () => ({
  useRouter: () => ({query: {}, asPath: '/', push: mockPush}),
}))
jest.mock('next-auth/react', () => ({useSession: () => ({data: null})}))
jest.mock('react-hot-toast', () => ({
  __esModule: true,
  default: {error: jest.fn()},
}))

const answer = (body) => async () => ({json: async () => body})
const refusal = (message) => answer({error: true, message})
const notJson = async () => ({
  json: async () => {
    throw new SyntaxError('Unexpected token <')
  },
})
const dropped = async () => {
  throw new TypeError('Failed to fetch')
}
const originalEnv = process.env
const originalFetch = global.fetch

beforeEach(() => {
  jest.clearAllMocks()
  process.env = {...originalEnv, NEXT_PUBLIC_SUPPORT_EMAIL: 'help@site.test'}
  global.fetch = jest.fn()
})
afterAll(() => {
  process.env = originalEnv
  global.fetch = originalFetch
})

const claim = async () => {
  const button = screen.getByRole('button', {name: 'Yes, Claim License'})
  fireEvent.click(button)
  await waitFor(() => expect(button.disabled).toBe(true))
  await waitFor(() => expect(button.disabled).toBe(false))
}
const open = () => {
  render(<RedeemDialog open couponId="secret-code" />)
  fireEvent.change(screen.getByLabelText('Email address'), {
    target: {value: 'a@example.test'},
  })
}

const dead = 'This link no longer works.'
const tryAgain = 'Please try again in a minute.'

describe('the redeem box', () => {
  it.each([
    ['a closed team', refusal('team-purchase-inactive-secret-code'), dead],
    ['a used code', refusal('coupon-is-invalid-secret-code'), dead],
    [
      'someone with access',
      refusal('already-purchased-a@example.test'),
      'This email address already has access',
    ],
    ['any other error', refusal('secret-code: database is down'), tryAgain],
    ['an answer that is not JSON', notJson, tryAgain],
    ['an empty answer', answer({}), tryAgain],
    ['a dropped connection', dropped, tryAgain],
  ])('says what to do after %s, and can be used again', async (...row) => {
    const [, reply, text] = row
    fetch.mockImplementation(reply)
    open()
    await claim()
    const {textContent} = screen.getByRole('alert')
    expect(textContent).toContain(text)
    expect(textContent).not.toMatch(/secret-code|purchased|refund|down/)
    expect(screen.getByRole('link', {name: 'help@site.test'}).href).toBe(
      'mailto:help@site.test',
    )
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('gives no address on a site that has none', async () => {
    delete process.env.NEXT_PUBLIC_SUPPORT_EMAIL
    fetch.mockImplementation(refusal('team-purchase-inactive-secret-code'))
    open()
    await claim()
    expect(screen.getByRole('alert').textContent).toContain(
      'reply to any email you have had from us.',
    )
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('drops the message and moves on when the next try works', async () => {
    fetch.mockImplementationOnce(dropped)
    open()
    await claim()
    fetch.mockImplementation(answer({purchase: {id: 'seat'}}))
    await claim()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(mockPush.mock.calls).toEqual([['/thanks/redeem']])
    expect(getClaimedEmail()).toBe('a@example.test')
  })

  it('goes on to the course when only the session refresh fails', async () => {
    fetch
      .mockImplementationOnce(
        answer({purchase: {id: 'seat'}, redeemingForCurrentUser: true}),
      )
      .mockImplementationOnce(dropped)
    open()
    await claim()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(mockPush.mock.calls).toEqual([['/welcome?purchaseId=seat']])
  })
})

describe('the button for claiming your own seat', () => {
  const claimOwnSeat = () => {
    const onSuccess = jest.fn()
    render(
      <SelfRedeemButton
        userEmail="a@example.test"
        bulkCouponId="secret-code"
        disabled={false}
        onSuccess={onSuccess}
      />,
    )
    const button = screen.getByRole('button')
    fireEvent.click(button)
    return {button, onSuccess}
  }

  it('gives the seat when only the session refresh fails', async () => {
    fetch
      .mockImplementationOnce(answer({purchase: {id: 'seat'}}))
      .mockImplementationOnce(dropped)
    const {button, onSuccess} = claimOwnSeat()
    await waitFor(() => expect(onSuccess.mock.calls).toEqual([[{id: 'seat'}]]))
    expect(fetch).toHaveBeenLastCalledWith('/api/auth/session?update')
    await waitFor(() =>
      expect(button.textContent).toBe('Claim one seat for yourself'),
    )
    expect(button.disabled).toBe(false)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it.each([
    ['a refusal', refusal('team-purchase-inactive-secret-code'), /unable/],
    [
      'a second claim',
      refusal('already-purchased-a@example.test'),
      /already redeemed/,
    ],
    ['an answer that is not JSON', notJson, /unable/],
    ['a dropped connection', dropped, /unable/],
  ])('says so after %s, and can be used again', async (_name, reply, text) => {
    fetch.mockImplementation(reply)
    const {button, onSuccess} = claimOwnSeat()
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    const shown = render(toast.error.mock.calls[0][0]).container.textContent
    expect(shown).toMatch(text)
    expect(shown).toContain('email help@site.test.')
    expect(shown).not.toMatch(/secret-code|refund/)
    await waitFor(() =>
      expect(button.textContent).toBe('Claim one seat for yourself'),
    )
    expect(button.disabled).toBe(false)
    expect(onSuccess).not.toHaveBeenCalled()
  })
})
