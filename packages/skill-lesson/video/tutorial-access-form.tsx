import * as React from 'react'
import {SubscribeToConvertkitForm} from '../convertkit/convertkit-subscribe-form'
import {
  tutorialAccessGrantedToast,
  useConvertkit,
} from '../hooks/use-convertkit'
import {useMuxPlayer} from '../hooks/use-mux-player'
import {createAppAbility} from '../utils/ability'

export function TutorialAccessForm() {
  const {refetch: refetchSubscriber} = useConvertkit()
  const {refetchAbility} = useMuxPlayer()

  return (
    <SubscribeToConvertkitForm
      subscribeApiURL="/api/skill/tutorial-access"
      actionLabel="Continue Watching"
      successMessage=""
      errorMessage="We couldn't unlock the lesson. Please try again."
      onSuccess={async (response) => {
        if (
          !response ||
          !('subscribed' in response) ||
          response.subscribed !== true
        ) {
          throw new Error('Tutorial access was not granted')
        }
        void refetchSubscriber()
        const rules = await refetchAbility()
        if (
          !rules.isSuccess ||
          !createAppAbility(rules.data).can('view', 'Content')
        ) {
          throw new Error('Tutorial access could not be refreshed')
        }
        tutorialAccessGrantedToast()
      }}
    />
  )
}
