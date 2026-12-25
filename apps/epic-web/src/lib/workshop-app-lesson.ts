import {getSdk} from '@skillrecordings/database'
import {getLesson} from '@skillrecordings/skill-lesson/lib/lesson-resource'
import {sanityClient} from '@skillrecordings/skill-lesson/utils/sanity-client'
import groq from 'groq'

const lessonsWithSlugQuery = groq`*[
  _type in ['lesson', 'exercise', 'explainer']
  && slug.current == $slug
  && !(_id in path('drafts.**') || _id in path('versions.**'))
]{
  _id,
  "modules": *[
    _type == 'module'
    && !(_id in path('drafts.**') || _id in path('versions.**'))
    && (^._id in resources[]._ref || ^._id in resources[]->resources[]._ref)
  ]{
    "lessonIds": resources[]._ref,
    "sectionLessonIds": resources[@->._type == 'section']->resources[]._ref
  }
}`

type LessonWithSlug = {
  _id: string
  modules: {lessonIds: string[] | null; sectionLessonIds: string[] | null}[]
}

/**
 * The lesson the workshop app means. It sends a slug and not the workshop, and
 * two workshops can share a slug. Take the one from the workshop this person
 * made progress in last: they have it open.
 */
export const getWorkshopAppLesson = async (slug: string, userId: string) =>
  await getLesson(slug, await findLastUsed(slug, userId))

const findLastUsed = async (slug: string, userId: string) => {
  try {
    const found: LessonWithSlug[] = await sanityClient.fetch(
      lessonsWithSlugQuery,
      {slug},
    )
    const lessons = found.filter(({modules}) => modules.length > 0)
    if (lessons.length < 2) return undefined

    const isOneOfThem = (id: string) => lessons.some(({_id}) => _id === id)
    const progress = (await getSdk().getLessonProgressForUser(userId)) || []
    // newest first
    for (const {lessonId} of progress) {
      // Earlier saves of these may be in the wrong workshop. They prove nothing.
      if (!lessonId || isOneOfThem(lessonId)) continue
      const lesson = lessons.find(({modules}) =>
        modules.some(({lessonIds, sectionLessonIds}) =>
          [...(lessonIds || []), ...(sectionLessonIds || [])].includes(
            lessonId,
          ),
        ),
      )
      if (lesson) return lesson._id
    }
  } catch (error) {
    // Saving matters more than telling the two apart.
    console.error('[getWorkshopAppLesson] failed:', error)
  }
  return undefined
}
