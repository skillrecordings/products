import * as React from 'react'
import {fireEvent, render, screen} from '@testing-library/react'
import {useMuxPlayer} from '@skillrecordings/skill-lesson/hooks/use-mux-player'
import {useLesson} from '@skillrecordings/skill-lesson/hooks/use-lesson'
import {trpc} from 'trpc/trpc.client'
import {LessonBody} from './lesson-body'

jest.mock('@skillrecordings/skill-lesson/hooks/use-mux-player', () => ({
  useMuxPlayer: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({
  useLesson: jest.fn(),
}))
jest.mock('@skillrecordings/skill-lesson/markdown/mdx', () => ({contents}) => (
  <div>{contents.compiledSource}</div>
))
jest.mock('@skillrecordings/skill-lesson/portable-text', () => ({
  portableTextComponents: () => ({}),
}))
jest.mock('trpc/trpc.client', () => ({
  trpc: {exercises: {body: {useQuery: jest.fn()}}},
}))

const refetch = jest.fn()
const refetchAbility = jest.fn()

const show = (player, query, pageBody, exerciseId) => {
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
  render(
    <LessonBody
      exerciseId={exerciseId}
      body={pageBody}
      preview={{compiledSource: 'the preview'}}
    />,
  )
}
const asked = () => jest.mocked(trpc.exercises.body.useQuery).mock.calls[0]
const enabled = () => asked()[1].enabled
const lesson = {_id: 'lesson', _type: 'lesson', slug: 'lesson-slug'}
const mockLesson = (lesson) =>
  jest.mocked(useLesson).mockReturnValue({
    lesson,
    module: {moduleType: 'tutorial', title: 'Tutorial'},
  })
const body = {compiledSource: 'all of it'}
const offer = () => screen.queryByText(/Subscribe to unlock/)
const loading = () => screen.queryByRole('status')
const retry = () => screen.queryByText('Try again')

beforeEach(() => {
  jest.clearAllMocks()
  mockLesson(lesson)
})

test('shows someone with access all of it', () => {
  show({canShowVideo: true}, {data: body})
  expect(asked()[0]).toEqual({
    id: 'lesson',
    slug: 'lesson-slug',
    isSolution: false,
  })
  expect(enabled()).toBe(true)
  expect(screen.getByText('all of it')).toBeTruthy()
  expect(screen.queryByText('the preview')).toBeNull()
  for (const other of [offer, loading, retry]) expect(other()).toBeNull()
})

test('asks for a solution by the exercise it belongs to', () => {
  mockLesson({_key: 'key', _type: 'solution', slug: 'lesson-slug'})
  show({canShowVideo: true}, {data: body}, undefined, 'exercise')
  expect(asked()[0]).toEqual({
    id: 'exercise',
    slug: 'lesson-slug',
    isSolution: true,
  })
})

test('does not ask again on every return to the tab', () => {
  show({canShowVideo: true}, {data: body})
  expect(asked()[1].refetchOnWindowFocus).toBe(false)
})

test('shows someone without access the preview', () => {
  show({}, {})
  expect(enabled()).toBe(false)
  expect(screen.getByText('the preview')).toBeTruthy()
  expect(offer()).toBeTruthy()
  for (const other of [loading, retry]) expect(other()).toBeNull()
})

test.each([
  ['the rules', {loadingUserStatus: true}, {}],
  ['the text', {canShowVideo: true}, {isFetching: true}],
])('never looks locked while %s loads', (_name, player, query) => {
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

test.each([[{canShowVideo: true}], [{abilityRulesFailed: true}], [{}]])(
  'fetches nothing for a page that comes with all of it, %j',
  (player) => {
    show(player, {}, body)
    expect(enabled()).toBe(false)
    expect(retry()).toBeNull()
  },
)
