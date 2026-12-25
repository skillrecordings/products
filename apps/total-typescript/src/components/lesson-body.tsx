import * as React from 'react'
import {type MDXRemoteSerializeResult} from 'next-mdx-remote'
import {useLesson} from '@skillrecordings/skill-lesson/hooks/use-lesson'
import {useMuxPlayer} from '@skillrecordings/skill-lesson/hooks/use-mux-player'
import {LessonDescription} from '@skillrecordings/skill-lesson/video/lesson-description'
import Spinner from '@/components/spinner'
import {trpc} from '@/trpc/trpc.client'

/**
 * A lesson's text. The page comes with a preview; the rest is fetched for
 * someone who may watch the video, and the preview stays up until it arrives.
 */
export const LessonBody: React.FC<{
  /** The exercise's id, on its solution page too. */
  exerciseId: string
  /** Null when the lesson has no text. */
  preview: MDXRemoteSerializeResult | null
}> = ({exerciseId, preview}) => {
  const {lesson, module} = useLesson()
  const {canShowVideo, abilityRulesFailed, refetchAbility} = useMuxPlayer()
  const {
    data: body,
    isFetching,
    refetch,
  } = trpc.exercises.body.useQuery(
    {id: exerciseId, isSolution: lesson._type === 'solution'},
    {enabled: canShowVideo && Boolean(preview), refetchOnWindowFocus: false},
  )

  const getStatus = () => {
    if (abilityRulesFailed) return 'failed'
    if (!canShowVideo || !preview || body) return 'ready'
    return isFetching ? 'loading' : 'failed'
  }

  return (
    <LessonDescription
      lessonMDXBody={body || undefined}
      lessonBodyPreview={preview || undefined}
      lessonBodyStatus={getStatus()}
      onRetryLessonBody={abilityRulesFailed ? refetchAbility : refetch}
      productName={module?.product?.name || module.title}
      loadingIndicator={<Spinner />}
    />
  )
}
