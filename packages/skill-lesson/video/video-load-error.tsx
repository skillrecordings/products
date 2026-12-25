import * as React from 'react'
import {Button} from '@skillrecordings/ui'

/**
 * For when the video, or whether someone may watch it, failed to load. Without
 * it they could see the offer to buy what they already have.
 */
export const VideoLoadError: React.FC<{onRetry: () => unknown}> = ({
  onRetry,
}) => (
  <div
    role="alert"
    className="flex w-full flex-col items-center justify-center gap-4 p-5 text-center"
  >
    <p>We couldn't load this video.</p>
    <Button type="button" onClick={() => onRetry()}>
      Try again
    </Button>
  </div>
)
