import {getStaticProps as interview} from '../pages/interviews/[interview]'
import {getStaticProps as lesson} from '../pages/lessons/[lesson]'
import {getStaticProps as playlist} from '../pages/playlists/[module]'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import {getLesson} from './lessons'
import {getPlaylist} from './playlists'

jest.mock('./lessons', () => ({getLesson: jest.fn()}))
jest.mock('./playlists', () => ({getPlaylist: jest.fn()}))
jest.mock('@skillrecordings/skill-lesson/utils/sanity-client', () => ({
  sanityClient: {fetch: jest.fn()},
}))
jest.mock('@/components/layout', () => () => null)
jest.mock('@/templates/interview-template', () => () => null)
jest.mock('@/templates/lesson-template', () => () => null)
jest.mock('@/templates/workshop-template', () => () => null)
jest.mock('@/utils/module-progress', () => ({}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-lesson', () => ({}))
jest.mock('@skillrecordings/skill-lesson/hooks/use-video-resource', () => ({}))

test.each([
  ['lesson', lesson, getLesson],
  ['playlist', playlist, getPlaylist],
  ['interview', interview, sanityClient.fetch],
])('a made-up %s is not found', async (_name, page, read) => {
  read.mockResolvedValue(null)
  const params = {lesson: 'made-up', module: 'made-up', interview: 'made-up'}
  await expect(page({params})).resolves.toEqual({
    notFound: true,
    revalidate: 60,
  })
  read.mockRejectedValue(new Error('busy'))
  await expect(page({params})).rejects.toThrow('busy')
})

test('an interview answer with no result is an error', async () => {
  sanityClient.fetch.mockResolvedValue(undefined)
  await expect(interview({params: {interview: 'real'}})).rejects.toThrow(
    'no result',
  )
})
