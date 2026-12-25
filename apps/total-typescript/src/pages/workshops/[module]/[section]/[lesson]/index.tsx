import React from 'react'
import ExerciseTemplate from '@/templates/exercise-template'
import {GetStaticPaths, GetStaticProps} from 'next'
import {getExercise} from '@/lib/exercises'
import {getAllWorkshops, getWorkshop} from '@/lib/workshops'
import {getSection} from '@/lib/sections'
import {VideoResourceProvider} from '@skillrecordings/skill-lesson/hooks/use-video-resource'
import {LessonProvider} from '@skillrecordings/skill-lesson/hooks/use-lesson'
import {ModuleProgressProvider} from '@skillrecordings/skill-lesson/video/module-progress'
import {getPageLesson, serializeBodyPreview} from '@/lib/lesson-body'
import {findInModule} from '@skillrecordings/skill-lesson/utils/find-in-module'

export const getStaticProps: GetStaticProps = async (context) => {
  const {params} = context
  const lessonSlug = params?.lesson as string
  const sectionSlug = params?.section as string

  const module = await getWorkshop(params?.module as string)
  const {sectionId, lessonId} = findInModule(module, {
    section: sectionSlug,
    lesson: lessonSlug,
  })
  const section = await getSection(sectionId || sectionSlug)
  const lesson = await getExercise(lessonId || lessonSlug, false)

  if (!lesson) {
    return {notFound: true, revalidate: 60}
  }

  return {
    props: {
      lesson: getPageLesson(lesson),
      lessonBodyPreview: await serializeBodyPreview(lesson.body),
      module,
      section,
      transcript: lesson.transcript || lesson.aiTranscript,
      videoResourceId: lesson.videoResourceId,
    },
    revalidate: 10,
  }
}

export const getStaticPaths: GetStaticPaths = async (context) => {
  const workshops = await getAllWorkshops()

  // flatMap to extract lessons in sections from workshops
  const paths = workshops.flatMap((workshop: any) => {
    return (
      workshop.sections?.flatMap((section: any) => {
        return (
          section.lessons?.map((lesson: any) => ({
            params: {
              module: workshop.slug.current,
              section: section.slug,
              lesson: lesson.slug,
            },
          })) || []
        )
      }) || []
    )
  })

  return {paths, fallback: 'blocking'}
}

const ExercisePage: React.FC<any> = ({
  lesson,
  lessonBodyPreview,
  module,
  section,
  transcript,
  videoResourceId,
}) => {
  return (
    <ModuleProgressProvider moduleSlug={module.slug.current}>
      <LessonProvider lesson={lesson} module={module} section={section}>
        <VideoResourceProvider videoResourceId={videoResourceId}>
          <ExerciseTemplate
            transcript={transcript}
            exerciseId={lesson._id}
            lessonBodyPreview={lessonBodyPreview}
          />
        </VideoResourceProvider>
      </LessonProvider>
    </ModuleProgressProvider>
  )
}

export default ExercisePage
