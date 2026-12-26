/** @jest-environment ./src/purchase-transfer/jest-jsdom.cjs */
import React from 'react'
import {createRoot} from 'react-dom/client'
import {act} from 'react-dom/test-utils'
import {
  VideoProvider,
  useMuxPlayer,
} from '@skillrecordings/skill-lesson/hooks/use-mux-player'

const mockRules = {data: undefined, status: 'loading'}
const mockRefetchVideo = jest.fn()
const mockVideo = {}
const mockLesson = {_type: 'lesson', slug: 'lesson', title: 'Lesson'}
const mockRouter = {asPath: '/lesson', query: {}, push: jest.fn()}

jest.mock('next/router', () => ({useRouter: () => mockRouter}))
jest.mock('@skillrecordings/skill-lesson/utils/trpc-skill-lessons', () => ({
  trpcSkillLessons: {modules: {rules: {useQuery: () => mockRules}}},
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({
  useVideoResource: () => mockVideo,
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => {
  const module = {slug: {current: 'module'}, moduleType: 'tutorial'}
  return {useLesson: () => ({lesson: mockLesson, module})}
})
jest.mock('@skillrecordings/skill-lesson/hooks/use-next-lesson', () => ({
  useNextLesson: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-convertkit', () => ({
  useConvertkit: () => ({}),
}))
jest.mock(
  '@skillrecordings/skill-lesson/hooks/use-global-player-shortcut',
  () => ({useGlobalPlayerShortcuts: () => {}}),
)
jest.mock('@skillrecordings/skill-lesson/hooks/use-player-prefs', () => ({
  usePlayerPrefs: () => ({}),
}))
jest.mock('@skillrecordings/skill-lesson/utils/analytics', () => ({
  track: () => {},
}))

const canView = [{action: 'view', subject: 'Content'}]
const refused = {_id: 'v', muxPlaybackId: null, transcript: null}
const playable = {_id: 'v', muxPlaybackId: 'playback', transcript: 'words'}

let state
const Probe = () => {
  state = useMuxPlayer()
  return null
}
const muxPlayerRef = {current: null}

let root
let container
const show = () =>
  act(async () => {
    root.render(
      <VideoProvider muxPlayerRef={muxPlayerRef}>
        <Probe />
      </VideoProvider>,
    )
  })
const load = (videoResource, rules) => {
  Object.assign(mockVideo, {videoResource, loadingVideoResource: false})
  Object.assign(mockRules, {data: rules, status: 'success'})
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  mockLesson._type = 'lesson'
  mockRouter.asPath = '/lesson'
  Object.assign(mockRules, {data: undefined, status: 'loading'})
  Object.assign(mockVideo, {
    videoResource: undefined,
    loadingVideoResource: true,
    refetchingVideoResource: false,
    refetchVideoResource: mockRefetchVideo,
  })
  container = document.createElement('div')
  root = createRoot(container)
  await show()
})
afterEach(async () => {
  await act(async () => root.unmount())
})

it('asks for the video again, once, when a refused viewer gains access', async () => {
  expect(state.loadingUserStatus).toBe(true)

  load(refused, [])
  await show()
  expect(state.canShowVideo).toBe(false)
  expect(state.loadingUserStatus).toBe(false)
  expect(mockRefetchVideo).not.toHaveBeenCalled()

  load(refused, canView)
  await show()
  expect(mockRefetchVideo).toHaveBeenCalledTimes(1)

  mockVideo.refetchingVideoResource = true
  await show()
  expect(state.loadingUserStatus).toBe(true)

  // the server still refuses: show the locked state and leave it there
  mockVideo.refetchingVideoResource = false
  await show()
  await show()
  expect(state.loadingUserStatus).toBe(false)
  expect(mockRefetchVideo).toHaveBeenCalledTimes(1)
})

it('leaves a viewer who could always watch alone', async () => {
  load(playable, canView)
  await show()
  await show()
  expect(state.video).toEqual(playable)
  expect(mockRefetchVideo).not.toHaveBeenCalled()
})

it('does not loop when the page and the server disagree from the start', async () => {
  load(refused, canView)
  await show()
  await show()
  expect(state.loadingUserStatus).toBe(false)
  expect(mockRefetchVideo).not.toHaveBeenCalled()
})

it.each([
  ['/lesson', '/lesson/exercise'],
  ['/lesson?code=forty&from=mail', '/lesson/exercise'],
])('the end of an exercise video leads from %s to %s', async (from, to) => {
  mockLesson._type = 'exercise'
  mockRouter.asPath = from
  mockRouter.push.mockResolvedValue(true)
  await show()
  await act(async () => state.muxPlayerProps.onEnded())
  expect(mockRouter.push.mock.calls).toEqual([[to]])
})
