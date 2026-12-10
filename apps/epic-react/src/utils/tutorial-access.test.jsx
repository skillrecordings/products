/** @jest-environment ./src/purchase-transfer/jest-jsdom.cjs */
import React from 'react'
import {createRoot} from 'react-dom/client'
import {act, Simulate} from 'react-dom/test-utils'
import axios from 'axios'
import toast from 'react-hot-toast'
import fetch from 'node-fetch'
import {TutorialAccessForm} from '@skillrecordings/skill-lesson/video/tutorial-access-form'
import {useMuxPlayer} from '@skillrecordings/skill-lesson/hooks/use-mux-player'
import {defineRulesForPurchases} from '@skillrecordings/skill-lesson/utils/ability'
import {hasSignedSubscriberCookie} from '@skillrecordings/convertkit-sdk'
import {subscribeForTutorialAccess} from '../../../../packages/skill-api/src/core/services/convertkit/subscribe-to-convertkit'

jest.mock('axios', () => ({post: jest.fn()}))
jest.mock('node-fetch', () => jest.fn())
jest.mock('react-hot-toast', () =>
  Object.assign(jest.fn(), {success: jest.fn()}),
)
jest.mock('@skillrecordings/skill-lesson/hooks/use-mux-player', () => ({
  useMuxPlayer: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({
  identify: jest.fn(),
}))
jest.mock('@skillrecordings/ui', () => ({
  Button: 'button',
  Input: 'input',
  Label: 'label',
  Spinner: () => null,
}))

it('submitting an active subscriber unlocks the mounted lesson with no Kit signup or check-email copy', async () => {
  const email = 'reader@example.test'
  const previous = {
    act: globalThis.IS_REACT_ACT_ENVIRONMENT,
    secret: process.env.NEXTAUTH_SECRET,
    kit: process.env.CONVERTKIT_API_SECRET,
  }
  process.env.NEXTAUTH_SECRET = 'tutorial-fixture-secret'
  process.env.CONVERTKIT_API_SECRET = 'kit-fixture-secret'
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  fetch.mockResolvedValue({
    ok: true,
    json: async () => ({
      subscribers: [{email_address: email, state: 'active'}],
    }),
  })
  const now = Date.now()
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  let cookie = '12345'

  let finishPost
  const posted = new Promise((resolve) => (finishPost = resolve))
  axios.post.mockImplementation(async (url, body) => {
    const result = await subscribeForTutorialAccess({params: {req: {body}}})
    cookie = result.cookies?.[0]?.value
    finishPost({url, result})
    return {data: result.body}
  })
  const rules = () =>
    defineRulesForPurchases({
      module: {moduleType: 'tutorial'},
      subscribed: hasSignedSubscriberCookie(cookie),
    })
  const refetch = jest.fn()
  function Lesson() {
    const [unlocked, setUnlocked] = React.useState(false)
    useMuxPlayer.mockReturnValue({refetchAbility: refetch})
    refetch.mockImplementation(async () => {
      const data = rules()
      setUnlocked(
        data.some(
          (rule) => rule.action === 'view' && rule.subject === 'Content',
        ),
      )
      return {data, isSuccess: true}
    })
    return unlocked ? (
      <video aria-label="Lesson video" />
    ) : (
      <TutorialAccessForm />
    )
  }

  try {
    await act(async () => root.render(<Lesson />))
    expect(rules()).not.toContainEqual(
      expect.objectContaining({action: 'view', subject: 'Content'}),
    )
    const input = container.querySelector('input[name=email]')
    expect(input).not.toBeNull()
    await act(async () => {
      input.value = email
      Simulate.change(input)
    })
    clock.mockReturnValue(now + 2000)
    await act(async () => {
      Simulate.submit(container.querySelector('form'))
      await posted
    })
    expect(await posted).toMatchObject({
      url: '/api/skill/tutorial-access',
      result: {status: 200, body: {subscribed: true}},
    })
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(container.querySelector('video')).not.toBeNull()
    expect(toast.success).toHaveBeenCalledWith("You're in. Enjoy the lesson.")
    expect(toast).not.toHaveBeenCalled()
    expect(container.textContent).not.toMatch(/check your (email|inbox)/i)
    expect(fetch).toHaveBeenCalledTimes(1)
    const [lookup, options] = fetch.mock.calls[0]
    expect(new URL(lookup).pathname).toMatch(/\/subscribers$/)
    expect(options?.method).toBeUndefined()
  } finally {
    await act(async () => root.unmount())
    container.remove()
    clock.mockRestore()
    fetch.mockReset()
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous.act
    if (previous.secret === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = previous.secret
    if (previous.kit === undefined) delete process.env.CONVERTKIT_API_SECRET
    else process.env.CONVERTKIT_API_SECRET = previous.kit
  }
})
