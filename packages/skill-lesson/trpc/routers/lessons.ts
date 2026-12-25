import {z} from 'zod'
import {type SanityDocument} from '@sanity/client'
import find from 'lodash/find'
import indexOf from 'lodash/indexOf'
import {publicProcedure, router} from '../trpc.server'
import {getModule, getModuleWithResources} from '../../lib/modules'
import {getSection} from '../../lib/sections'
import {getLesson} from '../../lib/lesson-resource'
import {findInModule} from '../../utils/find-in-module'
import {LessonResourceSchema} from '../../schemas/lesson'
import flatMap from 'lodash/flatMap'
import {getOverlayCtaBody, OverlayCtaSlugSchema} from '../../lib/overlay-cta'

/** Enough to name the next lesson or solution and link to it, no more. */
const NextLessonSchema = LessonResourceSchema.pick({
  _key: true,
  _type: true,
  title: true,
  slug: true,
}).extend({_id: z.string().optional()})

export const lessonsRouter = router({
  overlayCta: publicProcedure
    .input(z.object({slug: OverlayCtaSlugSchema}))
    .query(({input}) => getOverlayCtaBody(input.slug)),
  getNextLesson: publicProcedure
    .input(
      z.object({
        type: z.string(),
        slug: z.string().optional(),
        section: z.string().optional(),
        module: z.string().nullish(),
        isModuleWithResources: z.boolean().optional(),
      }),
    )
    .query(async ({input}) => {
      if (input.module === 'tips' || !input.slug) return null

      const module = input.module && (await getModule(input.module))
      const {sectionId, lessonId} = findInModule(module, {
        section: input.section,
        lesson: input.slug,
      })
      const lesson = await getLesson(input.slug, lessonId)
      const section =
        input.section && (await getSection(input.section, sectionId))
      const moduleWithResources =
        input.module && (await getModuleWithResources(input.module))

      // lessons when we use resources
      const allLessons = flatMap(moduleWithResources?.resources, (resource) => {
        if (resource._type === 'lesson') {
          return resource
        } else if (
          resource._type === 'section' &&
          Array.isArray(resource.lessons)
        ) {
          return resource.lessons
        }
        return []
      })

      if (input.type === 'exercise') {
        // The player only links to the solution. What it teaches stays on its
        // own page.
        return NextLessonSchema.parse(lesson.solution)
      }

      const lessons =
        input.isModuleWithResources === true
          ? allLessons
          : section
          ? section?.lessons
          : module?.lessons || module?.resources

      if (!lessons) {
        console.log('[getNextLesson] No lessons found', {
          module: input.module,
          section: input.section,
          hasSection: !!section,
          hasModule: !!module,
          sectionLessons: section?.lessons?.length,
          moduleLessons: module?.lessons?.length,
        })
        return null
      }

      let currentLesson

      switch (input.type) {
        case 'exercise':
          //exercises have solutions, that's what makes them exercises
          //so we match the solution key to identify the exercise
          const exerciseForSolution = lessons.find(
            (resource: SanityDocument) => {
              return resource.solution?._key === lesson.solution?._key
            },
          )
          currentLesson = find(lessons, {_id: exerciseForSolution._id})
          break
        default:
          currentLesson = find(lessons, (l: any) => {
            const lessonSlug =
              typeof l.slug === 'string' ? l.slug : l.slug?.current || l.slug
            return lessonSlug === input.slug
          })
      }

      if (!currentLesson) {
        console.log('[getNextLesson] Current lesson not found', {
          slug: input.slug,
          availableSlugs: lessons.map((l: any) =>
            typeof l.slug === 'string' ? l.slug : l.slug?.current || l.slug,
          ),
        })
        return null
      }

      const nextLessonIndex = indexOf(lessons, currentLesson) + 1

      if (lessons[nextLessonIndex]) {
        const parsedLesson = NextLessonSchema.safeParse(
          lessons[nextLessonIndex],
        )
        if (parsedLesson.success) {
          return parsedLesson.data
        }
      }

      return null
    }),
})
