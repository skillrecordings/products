/** @jest-environment node */
import {prisma} from '@skillrecordings/database'
import {getWorkshopAppLesson} from 'lib/workshop-app-lesson'
import handler from 'pages/api/progress'

jest.mock('next-auth/jwt', () => ({getToken: jest.fn()}))
jest.mock('lib/users', () => ({loadUserForToken: async () => ({id: 'user'})}))
jest.mock('lib/workshop-app-lesson', () => ({getWorkshopAppLesson: jest.fn()}))
jest.mock('inngest/inngest.server', () => ({inngest: {send: jest.fn()}}), {
  virtual: true,
})
jest.mock('@skillrecordings/database', () => ({
  getSdk: () => ({
    completeLessonProgressForUser: async () => ({lessonId: 'lesson'}),
  }),
  prisma: {lessonProgress: {findFirst: jest.fn(), delete: jest.fn()}},
}))

const post = async (body: object) => {
  jest.mocked(getWorkshopAppLesson).mockResolvedValue({_id: 'lesson'} as any)
  jest
    .mocked(prisma.lessonProgress.findFirst)
    .mockResolvedValue({id: 'row'} as any)
  const res: any = {json: jest.fn(), end: jest.fn()}
  res.status = jest.fn(() => res)
  await handler(
    {method: 'POST', headers: {}, body: {lessonSlug: 'outro', ...body}} as any,
    res,
  )
  expect(res.status).toHaveBeenCalledWith(200)
}

test('the workshop app says whether it ticks or unticks', async () => {
  await post({})
  expect(getWorkshopAppLesson).toHaveBeenLastCalledWith('outro', 'user', {
    isUnticking: false,
  })
  expect(prisma.lessonProgress.delete).not.toHaveBeenCalled()

  await post({remove: true})
  expect(getWorkshopAppLesson).toHaveBeenLastCalledWith('outro', 'user', {
    isUnticking: true,
  })
  expect(prisma.lessonProgress.delete).toHaveBeenCalledWith({
    where: {id: 'row'},
  })
})
