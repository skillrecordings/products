import * as React from 'react'
import {fireEvent, render, screen} from '@testing-library/react'
import {useMuxPlayer} from '@skillrecordings/skill-lesson/hooks/use-mux-player'
import {useVideoResource} from '@skillrecordings/skill-lesson/hooks/use-video-resource'
import {Video} from '@skillrecordings/skill-lesson/video/video'

jest.mock('@mux/mux-player-react/lazy', () => () => <div>player</div>)
jest.mock('@skillrecordings/skill-lesson/hooks/use-mux-player', () => ({
  useMuxPlayer: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({
  useVideoResource: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({
  useLesson: () => ({lesson: {_type: 'exercise', title: 'Lesson'}}),
}))
jest.mock('@skillrecordings/skill-lesson/video/video-overlays', () => ({
  OverlayWrapper: ({children}) => <div>{children}</div>,
}))
jest.mock(
  '@skillrecordings/skill-lesson/path-to-purchase/pricing-check-context',
  () => ({PriceCheckProvider: ({children}) => <>{children}</>}),
)

const refetchAbility = jest.fn()
const refetchVideoResource = jest.fn()

const show = (player = {}, video = {}) => {
  jest.mocked(useMuxPlayer).mockReturnValue({
    muxPlayerProps: {},
    displayOverlay: false,
    canShowVideo: false,
    abilityRulesFailed: false,
    refetchAbility,
    ...player,
  })
  jest.mocked(useVideoResource).mockReturnValue({
    videoResource: {_id: 'video', muxPlaybackId: null},
    videoResourceFailed: false,
    refetchVideoResource,
    ...video,
  })
  render(
    <Video
      loadingIndicator={<div>loading</div>}
      blockedOverlayRenderer={() => <div>buy this</div>}
      exerciseOverlayRenderer={() => <div>exercise</div>}
    />,
  )
}

beforeEach(() => jest.clearAllMocks())

test('offers to sell when the rules say no', () => {
  show()
  expect(screen.getByText('buy this')).toBeTruthy()
})

test.each([
  ['before the video', {}],
  ['on the exercise page', {displayOverlay: true, nextExercise: {}}],
])('offers to try again when the rules failed, %s', (_name, player) => {
  show({abilityRulesFailed: true, ...player})
  expect(screen.queryByText('buy this')).toBeNull()
  fireEvent.click(screen.getByText('Try again'))
  expect(refetchAbility).toHaveBeenCalledTimes(1)
  expect(refetchVideoResource).not.toHaveBeenCalled()
})

test('offers to try again when only the video failed', () => {
  show(
    {canShowVideo: true},
    {videoResource: undefined, videoResourceFailed: true},
  )
  fireEvent.click(screen.getByText('Try again'))
  expect(refetchVideoResource).toHaveBeenCalledTimes(1)
  expect(refetchAbility).not.toHaveBeenCalled()
})
