import * as React from 'react'
import {fireEvent, render, screen} from '@testing-library/react'
import {trpc} from 'trpc/trpc.client'
import EmbedTemplate from './embed-template'

const mockPassThrough = ({children}) => <>{children}</>

jest.mock('trpc/trpc.client', () => ({
  trpc: {
    progress: {add: {useMutation: () => ({})}},
    modules: {rules: {useQuery: jest.fn()}},
    videoResource: {byId: {useQuery: jest.fn()}},
  },
}))
jest.mock('@mux/mux-player-react', () => () => <div>player</div>)
jest.mock('next/router', () => ({useRouter: () => ({query: {}})}))
jest.mock('next-themes', () => ({useTheme: () => ({setTheme: () => {}})}))
jest.mock('next-auth/react', () => ({useSession: () => ({data: null})}))
jest.mock('components/spinner', () => () => <div>loading</div>)
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({
  VideoResourceProvider: (props) => mockPassThrough(props),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-mux-player', () => ({
  VideoProvider: (props) => mockPassThrough(props),
  useMuxPlayer: () => ({muxPlayerProps: {}}),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({
  LessonProvider: (props) => mockPassThrough(props),
}))
jest.mock('@skillrecordings/skill-lesson/video/module-progress', () => ({
  ModuleProgressProvider: (props) => mockPassThrough(props),
}))

const refetch = jest.fn()
const canWatch = [{action: 'view', subject: 'Content'}]
const video = {_id: 'video', muxPlaybackId: 'playback'}

const show = (rules) => {
  jest.mocked(trpc.modules.rules.useQuery).mockReturnValue({...rules, refetch})
  jest
    .mocked(trpc.videoResource.byId.useQuery)
    .mockReturnValue({data: video, status: 'success'})
  render(
    <EmbedTemplate
      module={{moduleType: 'workshop', slug: {current: 'workshop'}}}
      lesson={{_type: 'lesson', slug: 'lesson', title: 'Lesson'}}
      videoResourceId="video"
      theme="dark"
    />,
  )
}

test('keeps playing when a later request for the rules fails', () => {
  show({data: canWatch, status: 'error'})
  expect(screen.getByText('player')).toBeTruthy()
})

test.each([[undefined], [[]]])(
  'offers to try again, not to buy, when the rules fail with %j',
  (data) => {
    show({data, status: 'error'})
    expect(screen.queryByText('Get Access')).toBeNull()
    fireEvent.click(screen.getByText('Try again'))
    expect(refetch).toHaveBeenCalledTimes(1)
  },
)

test('offers to sell when the rules say no', () => {
  show({data: [], status: 'success'})
  expect(screen.getByText('Get Access')).toBeTruthy()
})
