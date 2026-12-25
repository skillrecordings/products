import * as React from 'react'
import {fireEvent, render, screen} from '@testing-library/react'
import {useMuxPlayer} from '@skillrecordings/skill-lesson/hooks/use-mux-player'
import {trpc} from '@/trpc/trpc.client'
import {LessonBody} from './lesson-body'

jest.mock('@skillrecordings/skill-lesson/hooks/use-mux-player', () => ({
  useMuxPlayer: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({
  useLesson: () => ({
    lesson: {_type: 'solution'},
    module: {moduleType: 'workshop', title: 'Workshop'},
  }),
}))
jest.mock('@skillrecordings/skill-lesson/markdown/mdx', () => ({contents}) => (
  <div>{contents.compiledSource}</div>
))
jest.mock('@skillrecordings/skill-lesson/portable-text', () => ({
  portableTextComponents: () => ({}),
}))
jest.mock('@/trpc/trpc.client', () => ({
  trpc: {exercises: {body: {useQuery: jest.fn()}}},
}))

const refetch = jest.fn()
const refetchAbility = jest.fn()

const show = (player, query, preview = {compiledSource: 'the preview'}) => {
  jest.mocked(useMuxPlayer).mockReturnValue({
    canShowVideo: false,
    loadingUserStatus: false,
    abilityRulesFailed: false,
    refetchAbility,
    ...player,
  })
  jest
    .mocked(trpc.exercises.body.useQuery)
    .mockReturnValue({isFetching: false, refetch, ...query})
  render(<LessonBody exerciseId="exercise" preview={preview} />)
}
const enabled = () =>
  jest.mocked(trpc.exercises.body.useQuery).mock.calls[0][1].enabled
const body = {compiledSource: 'all of it'}
const offer = () => screen.queryByText(/can be unlocked/)
const loading = () => screen.queryByRole('status')
const retry = () => screen.queryByText('Try again')

beforeEach(() => jest.clearAllMocks())

test('shows a buyer all of it', () => {
  show({canShowVideo: true}, {data: body})
  expect(jest.mocked(trpc.exercises.body.useQuery).mock.calls[0][0]).toEqual({
    id: 'exercise',
    isSolution: true,
  })
  expect(enabled()).toBe(true)
  expect(screen.getByText('all of it')).toBeTruthy()
  expect(screen.queryByText('the preview')).toBeNull()
  for (const other of [offer, loading, retry]) expect(other()).toBeNull()
})

test('shows someone without access the preview and the offer', () => {
  show({}, {})
  expect(enabled()).toBe(false)
  expect(screen.getByText('the preview')).toBeTruthy()
  expect(offer()).toBeTruthy()
  for (const other of [loading, retry]) expect(other()).toBeNull()
})

test.each([
  ['the rules', {loadingUserStatus: true}, {}],
  ['the text', {canShowVideo: true}, {isFetching: true}],
])('never offers to sell while %s loads', (_name, player, query) => {
  show(player, query)
  expect(screen.getByText('the preview')).toBeTruthy()
  expect(loading()).toBeTruthy()
  for (const other of [offer, retry]) expect(other()).toBeNull()
})

test.each([
  ['the rules failed', {abilityRulesFailed: true}, {}, refetchAbility],
  ['the text failed', {canShowVideo: true}, {}, refetch],
  ['they disagree', {canShowVideo: true}, {data: null}, refetch],
])('offers to try again when %s', (_name, player, query, again) => {
  show(player, query)
  expect(screen.getByText('the preview')).toBeTruthy()
  for (const other of [offer, loading]) expect(other()).toBeNull()
  fireEvent.click(retry())
  expect(again).toHaveBeenCalledTimes(1)
  expect(refetch.mock.calls.length + refetchAbility.mock.calls.length).toBe(1)
})

test('keeps the text up while it is fetched again', () => {
  show({canShowVideo: true}, {data: body, isFetching: true})
  expect(screen.getByText('all of it')).toBeTruthy()
  expect(loading()).toBeNull()
})

test.each([[true], [false]])(
  'asks for nothing when a lesson has no text, access %s',
  (canShowVideo) => {
    show({canShowVideo}, {}, null)
    expect(enabled()).toBe(false)
    expect(Boolean(offer())).toBe(!canShowVideo)
    for (const other of [loading, retry]) expect(other()).toBeNull()
  },
)
