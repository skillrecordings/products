import * as React from 'react'
import {isEmpty} from 'lodash'
import axios from '@skillrecordings/axios'
import {CK_SUBSCRIBER_KEY} from '@skillrecordings/config'

type ConvertkitContextType = {
  subscriber?: {
    fields?: Record<string, string>
    created_at?: Date
    email_address?: string
    first_name?: string
    id?: number
    state?: 'active' | 'inactive'
    tags?: {
      id?: number
      name?: string
      created_at?: Date
    }[]
  }
  subscribed: boolean
  loadingSubscriber: boolean
}

const defaultConvertKitContext: ConvertkitContextType = {
  subscribed: false,
  loadingSubscriber: true,
}

/**
 * @deprecated use skill-lessons packages instead
 */
export const ConvertkitContext = React.createContext(defaultConvertKitContext)

/**
 * @deprecated use skill-lessons packages instead
 * @param children
 * @param getSubscriberApiUrl
 * @constructor
 */
export const ConvertkitProvider: React.FC<
  React.PropsWithChildren<{getSubscriberApiUrl?: string}>
> = ({
  children,
  getSubscriberApiUrl = process.env.NEXT_PUBLIC_CONVERTKIT_GET_SUBSCRIBER_URL ||
    `/api/subscriber`,
}) => {
  const [state, setState] = React.useState<
    Pick<ConvertkitContextType, 'subscriber' | 'subscribed'>
  >({subscribed: false})
  const [loadingSubscriber, setLoadingSubscriber] = React.useState(true)
  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      const ckSubscriberId = params.get(CK_SUBSCRIBER_KEY)

      if (!isEmpty(ckSubscriberId)) {
        params.delete(CK_SUBSCRIBER_KEY)
        window.history.replaceState(
          null,
          document.title,
          `${window.location.pathname}?${params.toString()}`,
        )
      }

      axios
        .get(getSubscriberApiUrl)
        .then(({data}) =>
          setState({
            subscriber: data?.subscriber,
            subscribed: data?.subscribed === true,
          }),
        )
        .catch(() => setState({subscribed: false}))
        .finally(() => setLoadingSubscriber(false))
    }
  }, [])

  return (
    <ConvertkitContext.Provider value={{...state, loadingSubscriber}}>
      {children}
    </ConvertkitContext.Provider>
  )
}

/**
 * @deprecated use skill-lessons packages instead
 */
export function useConvertkit() {
  return React.useContext(ConvertkitContext)
}
