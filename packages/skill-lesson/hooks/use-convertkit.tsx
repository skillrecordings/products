import * as React from 'react'
import {isEmpty} from 'lodash'

import Cookies from 'js-cookie'
import {useQuery} from '@tanstack/react-query'
import toast from 'react-hot-toast'
import {CK_SUBSCRIBER_KEY} from '@skillrecordings/config'

import {type Subscriber, SubscriberSchema} from '../schemas/subscriber'
import {identify} from '../utils/analytics'

export type ConvertkitContextType = {
  subscriber?: Subscriber
  subscribed: boolean
  loadingSubscriber: boolean
  refetch: () => Promise<any>
}

const defaultConvertKitContext: ConvertkitContextType = {
  subscribed: false,
  loadingSubscriber: true,
  refetch: async () => {},
}

export const ConvertkitContext = React.createContext(defaultConvertKitContext)

export const ConvertkitProvider: React.FC<
  React.PropsWithChildren<{getSubscriberApiUrl?: string; learnerId?: string}>
> = ({children, learnerId}) => {
  const {data, status, refetch} = useQuery<{
    subscribed: boolean
    subscriber?: Subscriber
  }>([`convertkit-subscriber`, learnerId], async () => {
    const params = new URLSearchParams(window.location.search)
    const ckSubscriberId =
      params.get(CK_SUBSCRIBER_KEY) || Cookies.get('ck_subscriber_id')

    try {
      const result = await fetch('/api/skill/subscriber/convertkit').then(
        (response) => response.json(),
      )
      const parsed = SubscriberSchema.safeParse(result?.subscriber)
      const subscriber = parsed.success ? parsed.data : undefined
      if (subscriber) identify(subscriber)

      if (!isEmpty(ckSubscriberId)) {
        params.delete(CK_SUBSCRIBER_KEY)
        window.history.replaceState(
          null,
          document.title,
          `${window.location.pathname}${
            params.toString() ? `?${params.toString()}` : ''
          }`,
        )
      }

      return {subscriber, subscribed: result?.subscribed === true}
    } catch {
      return {subscribed: false}
    }
  })

  return (
    <ConvertkitContext.Provider
      value={{
        subscriber: data?.subscriber,
        subscribed: data?.subscribed ?? false,
        loadingSubscriber: status === 'loading',
        refetch,
      }}
    >
      {children}
    </ConvertkitContext.Provider>
  )
}

export function useConvertkit() {
  return React.useContext(ConvertkitContext)
}

export const tutorialAccessGrantedToast = () =>
  toast.success("You're in. Enjoy the lesson.")

export const confirmSubscriptionToast = (email?: string) => {
  return toast(
    () => (
      <div>
        <strong>Confirm your subscription</strong>
        <p>
          Please check your inbox{' '}
          {email && (
            <>
              (<strong>{email}</strong>)
            </>
          )}{' '}
          for an email that just got sent. Thanks!
        </p>
      </div>
    ),
    {
      icon: '✉️',
      duration: 6000,
    },
  )
}
