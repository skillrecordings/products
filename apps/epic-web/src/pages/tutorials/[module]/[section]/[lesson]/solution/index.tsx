import React from 'react'
import ExerciseTemplate from 'templates/exercise-template'
import {GetStaticPaths, GetStaticProps} from 'next'
import {Lesson} from '@skillrecordings/skill-lesson/schemas/lesson'
import {getListedExercise, Exercise} from 'lib/exercises'
import {serializeBodyPreview} from 'lib/lesson-body'
import {getPageLesson} from 'lib/page-lesson'
import {VideoResourceProvider} from '@skillrecordings/skill-lesson/hooks/use-video-resource'
import {LessonProvider} from '@skillrecordings/skill-lesson/hooks/use-lesson'
import {ModuleProgressProvider} from '@skillrecordings/skill-lesson/video/module-progress'
import {getSection} from 'lib/sections'
import {findInModule} from '@skillrecordings/skill-lesson/utils/find-in-module'
import * as Sentry from '@sentry/nextjs'
import {getAllTutorials, getTutorial} from 'lib/tutorials'

export const getStaticProps: GetStaticProps = async (context) => {
  const {params} = context
  const exerciseSlug = params?.lesson as string
  const sectionSlug = params?.section as string

  const module = await getTutorial(params?.module as string)
  const {sectionId, lessonId} = findInModule(module, {
    section: sectionSlug,
    lesson: exerciseSlug,
  })
  const section = await getSection(sectionSlug, sectionId)
  const exercise = await getListedExercise(exerciseSlug, lessonId)

  if (!exercise?.solution) {
    const msg = `Unable to find Exercise for slug (${exerciseSlug}). Context: module (${params?.module}) and section (${sectionSlug})`
    Sentry.captureMessage(msg)

    return {notFound: true, revalidate: 60}
  }

  const solution = exercise.solution

  return {
    props: {
      lesson: getPageLesson(exercise),
      solution: getPageLesson(solution),
      solutionBodyPreviewSerialized: await serializeBodyPreview(solution.body),
      module,
      section,
      transcript: solution.transcript,
      videoResourceId: solution.videoResourceId,
    },
    revalidate: 10,
  }
}

export const getStaticPaths: GetStaticPaths = async (context) => {
  const tutorials = await getAllTutorials()

  const paths = tutorials.flatMap((tutorial: any) => {
    return (
      tutorial.sections?.flatMap((section: any) => {
        return (
          section.lessons
            ?.filter(({_type}: Lesson) => _type === 'exercise')
            .map((exercise: Exercise) => ({
              params: {
                module: tutorial.slug.current,
                section: section.slug,
                lesson: exercise.slug,
              },
            })) || []
        )
      }) || []
    )
  })

  return {paths, fallback: 'blocking'}
}

const ExerciseSolution: React.FC<any> = ({
  lesson,
  solution,
  solutionBodyPreviewSerialized,
  module,
  section,
  transcript,
  videoResourceId,
}) => {
  return (
    <ModuleProgressProvider moduleSlug={module.slug.current}>
      <LessonProvider
        lesson={{...solution, slug: lesson.slug}}
        module={module}
        section={section}
      >
        <VideoResourceProvider videoResourceId={videoResourceId}>
          <ExerciseTemplate
            workshopApp={module.workshopApp}
            transcript={transcript}
            exerciseId={lesson._id}
            lessonBodyPreviewSerialized={solutionBodyPreviewSerialized}
          />
        </VideoResourceProvider>
      </LessonProvider>
    </ModuleProgressProvider>
  )
}

export default ExerciseSolution
