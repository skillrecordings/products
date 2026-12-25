import * as React from 'react'
import {
  type MDXRemoteProps,
  type MDXRemoteSerializeResult,
} from 'next-mdx-remote'
import {useLesson} from '@skillrecordings/skill-lesson/hooks/use-lesson'
import {useMuxPlayer} from '@skillrecordings/skill-lesson/hooks/use-mux-player'
import {LessonDescription} from '@skillrecordings/skill-lesson/video/lesson-description'
import Spinner from 'components/spinner'
import {trpc} from 'trpc/trpc.client'

/**
 * A lesson's text. A page that shows it to everyone comes with all of it. One
 * that doesn't comes with a preview: the rest is fetched for someone who may
 * watch the video, and the preview stays up until it arrives.
 */
export const LessonBody: React.FC<{
  /** The exercise's id, on its solution page. */
  exerciseId?: string
  body?: MDXRemoteSerializeResult
  preview: MDXRemoteSerializeResult
  mdxComponents?: MDXRemoteProps['components']
}> = ({exerciseId, body: pageBody, preview, mdxComponents}) => {
  const {lesson, module} = useLesson()
  const {canShowVideo, abilityRulesFailed, refetchAbility} = useMuxPlayer()
  const {
    data: fetchedBody,
    isFetching,
    refetch,
  } = trpc.exercises.body.useQuery(
    {
      slug: lesson.slug,
      id: exerciseId || (lesson._id as string),
      isSolution: lesson._type === 'solution',
    },
    {enabled: canShowVideo && !pageBody, refetchOnWindowFocus: false},
  )
  const body = pageBody || fetchedBody

  const getStatus = () => {
    if (pageBody) return 'ready'
    if (abilityRulesFailed) return 'failed'
    if (!canShowVideo || body) return 'ready'
    return isFetching ? 'loading' : 'failed'
  }

  return (
    <LessonDescription
      lessonMDXBody={body || undefined}
      lessonBodyPreview={preview}
      lessonBodyStatus={getStatus()}
      onRetryLessonBody={abilityRulesFailed ? refetchAbility : refetch}
      mdxComponents={mdxComponents}
      productName={module.title}
      loadingIndicator={<Spinner />}
    />
  )
}
