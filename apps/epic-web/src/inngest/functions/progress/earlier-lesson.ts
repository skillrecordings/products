import {prisma} from '@skillrecordings/database'
import {getLessonIdsWithModule, getLessonWithModule} from 'lib/lessons'

/** How long `lessonCompleted` waits for another lesson before it runs. */
export const DEBOUNCE_HOURS = 12
const DEBOUNCE_MS = DEBOUNCE_HOURS * 60 * 60 * 1000

/**
 * The debounce keeps only a person's last lesson. When that one is in no Sanity
 * module, this is the last one before it that is. It stops at the first gap
 * longer than the debounce: `lessonCompleted` already ran for what is older.
 */
export const getEarlierLessonWithModule = async (
  userId: string,
  lastCompletedAt: number,
) => {
  const progress = await prisma.lessonProgress.findMany({
    where: {userId, completedAt: {lte: new Date(lastCompletedAt)}},
    orderBy: {completedAt: 'desc'},
    select: {lessonId: true, completedAt: true},
  })

  const lessonIds: string[] = []
  let next = lastCompletedAt
  for (const {lessonId, completedAt} of progress) {
    if (!completedAt || next - completedAt.getTime() > DEBOUNCE_MS) break
    next = completedAt.getTime()
    if (lessonId) lessonIds.push(lessonId)
  }
  if (lessonIds.length === 0) return null

  const idsWithModule = await getLessonIdsWithModule(lessonIds)
  const lastId = lessonIds.find((id) => idsWithModule.includes(id))
  const lesson = lastId && (await getLessonWithModule(lastId))
  return lesson && lesson.module ? lesson : null
}
