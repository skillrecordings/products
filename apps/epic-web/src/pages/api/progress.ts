import {NextApiRequest, NextApiResponse} from 'next'
import {getToken} from 'next-auth/jwt'
import {loadUserForToken} from 'lib/users'
import {getSdk, prisma} from '@skillrecordings/database'
import {getWorkshopAppLesson} from 'lib/workshop-app-lesson'
import {inngest} from 'inngest/inngest.server'
import {LESSON_COMPLETED_EVENT} from '@skillrecordings/skill-lesson/inngest/events'

const lesson = async (req: NextApiRequest, res: NextApiResponse) => {
  const deviceToken = req.headers.authorization?.split(' ')[1]
  const token = await getToken({req})
  const user = await loadUserForToken({token, deviceToken})

  if (req.method === 'GET') {
    if (user) {
      const {getLessonProgressForUser} = getSdk()
      const lessonProgress =
        (await getLessonProgressForUser(user.id as string)) || []
      res.json(
        lessonProgress.map((progress) => {
          return {
            lessonId: progress.lessonId,
            completedAt: progress.completedAt,
          }
        }),
      )
    } else {
      res.status(403).end()
    }
  } else if (req.method === 'POST') {
    if (user) {
      const lessonSlug = req.body.lessonSlug
      const lesson = await getWorkshopAppLesson(lessonSlug, user.id as string, {
        isUnticking: Boolean(req.body.remove),
      })
      if (req.body.remove) {
        const lessonProgress = await prisma.lessonProgress.findFirst({
          where: {
            lessonId: lesson._id,
            userId: user.id,
          },
        })
        if (lessonProgress) {
          await prisma.lessonProgress.delete({
            where: {
              id: lessonProgress.id,
            },
          })
          res.status(200).end()
        } else {
          res.status(404).end()
        }
      } else {
        const {completeLessonProgressForUser} = getSdk()
        const progress = await completeLessonProgressForUser({
          userId: user.id,
          lessonId: lesson._id,
        })

        await inngest.send({
          name: LESSON_COMPLETED_EVENT,
          data: {
            lessonSanityId: lesson._id,
            lessonSlug: lesson.slug,
          },
          user,
        })

        res.status(200).json({
          lessonId: progress.lessonId,
          completedAt: progress.completedAt,
        })
      }
    } else {
      res.status(403).end()
    }
  } else {
    res.status(200).end()
  }
}

export default lesson
