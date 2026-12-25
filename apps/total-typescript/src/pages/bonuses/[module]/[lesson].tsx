import React from 'react'
import ExerciseTemplate from '@/templates/exercise-template'
import {GetStaticPaths, GetStaticProps} from 'next'
import {getExercise} from '@/lib/exercises'
import {VideoResourceProvider} from '@skillrecordings/skill-lesson/hooks/use-video-resource'
import {LessonProvider} from '@skillrecordings/skill-lesson/hooks/use-lesson'
import {ModuleProgressProvider} from '@skillrecordings/skill-lesson/video/module-progress'
import {getAllBonuses, getBonus} from '@/lib/bonuses'
import {findInModule} from '@skillrecordings/skill-lesson/utils/find-in-module'
import {cut, getPageLesson, serializeBodyPreview} from '@/lib/lesson-body'

export const getStaticProps: GetStaticProps = async (context) => {
  const {params} = context
  const exerciseSlug = params?.lesson as string

  const module = await getBonus(params?.module as string)
  const {lessonId} = findInModule(module, {lesson: exerciseSlug})
  const lesson = await getExercise(lessonId || exerciseSlug)

  if (!lesson) {
    return {notFound: true, revalidate: 60}
  }

  return {
    props: {
      lesson: getPageLesson(lesson),
      lessonBodyPreview: await serializeBodyPreview(lesson.body, cut),
      module,
      transcript: lesson.transcript,
      videoResourceId: lesson.videoResourceId,
    },
    revalidate: 10,
  }
}

export const getStaticPaths: GetStaticPaths = async (context) => {
  const tutorials = await getAllBonuses()

  const paths = tutorials.reduce((acc: any[], tutorial: any) => {
    return [
      ...acc,
      ...tutorial.lessons.map((exercise: any) => {
        return {
          params: {
            module: tutorial.slug.current,
            lesson: exercise.slug,
          },
        }
      }),
    ]
  }, [])

  return {paths, fallback: 'blocking'}
}

const VideoPage: React.FC<any> = ({
  lesson,
  lessonBodyPreview,
  module,
  transcript,
  videoResourceId,
}) => {
  return (
    <ModuleProgressProvider moduleSlug={module.slug.current}>
      <LessonProvider lesson={lesson} module={module}>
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

export default VideoPage
