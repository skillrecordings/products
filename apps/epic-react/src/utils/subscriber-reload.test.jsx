/** @jest-environment ./src/purchase-transfer/jest-jsdom.cjs */
import * as React from 'react'
import {createRoot} from 'react-dom/client'
import {act} from 'react-dom/test-utils'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import axios from 'axios'
import {
  ConvertkitProvider as LegacyProvider,
  useConvertkit as useLegacySubscriber,
} from '../../../../packages/convertkit-react-ui/src/hooks/use-convertkit'
import {
  ConvertkitProvider as SkillProvider,
  useConvertkit as useSkillSubscriber,
} from '@skillrecordings/skill-lesson/hooks/use-convertkit'
import {convertkitLoadSubscriber} from '../../../../packages/skill-api/src/core/services/convertkit/convertkit-load-subscriber'
import {subscribeToConvertkit} from '../../../../packages/skill-api/src/core/services/convertkit/subscribe-to-convertkit'
import {subscribeToEndpoint} from '@skillrecordings/convertkit-sdk'
import {identify} from '@skillrecordings/skill-lesson/utils/analytics'

jest.mock(
  'botid/server',
  () => ({
    checkBotId: async () => ({
      isHuman: true,
      isBot: false,
      isVerifiedBot: false,
      bypassed: false,
    }),
  }),
  {virtual: true},
)

jest.mock('axios', () => ({
  get: jest.fn(),
  create: jest.fn(),
  interceptors: {request: {use: jest.fn()}},
}))
jest.mock('@skillrecordings/convertkit-sdk', () => ({
  ...jest.requireActual('@skillrecordings/convertkit-sdk'),
  subscribeToEndpoint: jest.fn(),
}))
jest.mock('@skillrecordings/database', () => ({
  prisma: {user: {findUnique: jest.fn()}},
}))
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({
  identify: jest.fn(),
}))

const options = {site: {title: 'Test', supportEmail: 'support@example.test'}}
const endpoint = '/api/skill/subscriber/convertkit'

it.each([
  ['legacy React provider', LegacyProvider, useLegacySubscriber],
  ['Skill Lesson React provider', SkillProvider, useSkillSubscriber],
])(
  '%s recognizes a signed-out signup on reload without exposing identity',
  async (_name, Provider, useSubscriber) => {
    const previousSecret = process.env.NEXTAUTH_SECRET
    const previousFetch = globalThis.fetch
    const previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT
    process.env.NEXTAUTH_SECRET = 'synthetic-reload-test-secret'
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    let cookies = {}
    const load = async () => {
      const response = await convertkitLoadSubscriber({
        params: {
          token: null,
          req: {
            action: 'subscriber',
            cookies,
            query: {},
            headers: {},
            body: {},
          },
          options,
        },
      })
      return response.body
    }
    axios.get.mockImplementation(async () => ({data: await load()}))
    globalThis.fetch = jest.fn(async () => ({json: load}))

    function State() {
      const {subscriber, subscribed, loadingSubscriber} = useSubscriber()
      return (
        <output>
          {loadingSubscriber
            ? 'loading'
            : `${subscribed}:${subscriber ? 'identity' : 'anonymous'}`}
        </output>
      )
    }

    async function readOnPageLoad() {
      const container = document.createElement('div')
      const root = createRoot(container)
      const queryClient = new QueryClient({
        defaultOptions: {queries: {retry: false, cacheTime: 0}},
      })
      try {
        await act(async () => {
          root.render(
            <QueryClientProvider client={queryClient}>
              <Provider getSubscriberApiUrl={endpoint}>
                <State />
              </Provider>
            </QueryClientProvider>,
          )
        })
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0))
        })
        return container.textContent
      } finally {
        await act(async () => root.unmount())
        queryClient.clear()
      }
    }

    try {
      expect(await readOnPageLoad()).toBe('false:anonymous')
      subscribeToEndpoint.mockResolvedValueOnce({id: 42})
      const signup = await subscribeToConvertkit({
        params: {
          token: null,
          req: {
            action: 'subscribe',
            body: {email: 'reader@example.test'},
            query: {},
            headers: {},
          },
          options,
        },
      })
      expect(signup.status).toBe(200)
      expect(signup.cookies).toHaveLength(1)
      const [{name, value}] = signup.cookies
      cookies = {[name]: value}
      expect(await load()).toEqual({subscribed: true})
      expect(await readOnPageLoad()).toBe('true:anonymous')
      expect(identify).not.toHaveBeenCalled()
    } finally {
      if (previousSecret === undefined) delete process.env.NEXTAUTH_SECRET
      else process.env.NEXTAUTH_SECRET = previousSecret
      globalThis.fetch = previousFetch
      globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct
    }
  },
)
