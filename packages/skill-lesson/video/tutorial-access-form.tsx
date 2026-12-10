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
  const [pendingConfirmation, setPendingConfirmation] = React.useState(false)

  return (
    <SubscribeToConvertkitForm
      subscribeApiURL="/api/skill/tutorial-access"
      actionLabel="Continue Watching"
      successMessage={
        pendingConfirmation ? (
          <p role="status">
            Check your email to confirm. Then come back and enter your email to
            unlock the lesson.
          </p>
        ) : (
          ''
        )
      }
      errorMessage="We couldn't unlock the lesson. Please try again."
      onSuccess={async (response) => {
        setPendingConfirmation(false)
        if (
          !response ||
          !('received' in response) ||
          response.received !== true
        ) {
          throw new Error('Tutorial access request was not received')
        }
        const rules = await refetchAbility()
        if (!rules.isSuccess) {
          throw new Error('Tutorial access could not be refreshed')
        }
        if (createAppAbility(rules.data).can('view', 'Content')) {
          void refetchSubscriber()
          tutorialAccessGrantedToast()
        } else {
          setPendingConfirmation(true)
        }
      }}
    />
  )
}
