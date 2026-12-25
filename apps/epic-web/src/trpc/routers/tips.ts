import {
  adminProcedure,
  getCurrentAbility,
  publicProcedure,
  router,
  UserSchema,
} from '@skillrecordings/skill-lesson'
import {z} from 'zod'
import type {Tip} from 'lib/tips'
import {getAllTips, getTip, TipSchema} from 'lib/tips.server'
import {sanityWriteClient} from '@skillrecordings/skill-lesson/utils/sanity-server'
import {groupBy} from 'lodash'
import {getToken} from 'next-auth/jwt'
import {v4} from 'uuid'
import {inngest} from 'inngest/inngest.server'
import slugify from '@sindresorhus/slugify'
import {customAlphabet} from 'nanoid'

/** What staff see above a group of tips. `published` means anyone can find it. */
const getTipGroup = ({state, visibility}: Tip) =>
  state === 'published' && visibility && visibility !== 'public'
    ? visibility
    : state

export const tipsRouter = router({
  create: publicProcedure
    .input(
      z.object({
        s3Url: z.string(),
        fileName: z.string().nullable(),
        title: z.string(),
        contributorId: z.string().optional(),
      }),
    )
    .mutation(async ({ctx, input}) => {
      // create a video resource, which should trigger the process of uploading to
      // mux and ordering a transcript because of the active webhook
      const token = await getToken({req: ctx.req})
      const ability = getCurrentAbility({
        user: UserSchema.parse(token),
      })

      // use CASL rbac to check if the user can create content
      if (ability.can('create', 'Content')) {
        // create the video resource object in Sanity
        const newVideoResource = await sanityWriteClient
          .create({
            _id: `videoResource-${v4()}`,
            _type: 'videoResource',
            state: 'new',
            title: input.fileName,
            originalMediaUrl: input.s3Url,
          })
          .catch((err) => {
            console.log('error creating video resource', err)
            throw err
          })

        if (newVideoResource._id) {
          // control the id that is used so we can reference it immediately
          const id = v4()

          const nanoid = customAlphabet(
            '1234567890abcdefghijklmnopqrstuvwxyz',
            5,
          )

          // create the Tip resource in sanity with the video resource attached
          const tipResource = await sanityWriteClient.create({
            _id: `tip-${id}`,
            _type: 'tip',
            state: 'new',
            title: input.title,
            slug: {
              // since title is unique, we can use it as the slug with a random string
              current: `${slugify(input.title)}~${nanoid()}`,
            },
            resources: [
              {
                _key: v4(),
                _type: 'reference',
                _ref: newVideoResource._id,
              },
            ],
            ...(input.contributorId
              ? {
                  contributors: [
                    {
                      _key: v4(),
                      _type: 'contributor',
                      role: 'instructor',
                      contributor: {
                        _type: 'reference',
                        _ref: input.contributorId,
                      },
                    },
                  ],
                }
              : {}),
          })

          // load the complete tip from sanity so we can return it
          // we are reloading it because the query for `getTip` "normalizes"
          // the data and that's what we expect client-side
          const tip = await getTip(tipResource.slug.current)

          await inngest.send({
            name: 'tip/video.uploaded',
            data: {
              tipId: tip._id,
              videoResourceId: newVideoResource._id,
            },
          })

          return tip
        } else {
          throw new Error('Could not create video resource')
        }
      } else {
        throw new Error('Unauthorized')
      }
    }),
  update: publicProcedure
    .input(
      z.object({
        slug: z.string(),
        body: z.string().optional().nullable(),
        title: z.string().optional(),
        _id: z.string(),
        contributorId: z.string().optional(),
      }),
    )
    .mutation(async ({ctx, input}) => {
      const token = await getToken({req: ctx.req})
      const ability = getCurrentAbility({
        user: UserSchema.parse(token),
      })

      if (ability.can('create', 'Content')) {
        const tip = await sanityWriteClient
          .patch(input._id)
          .set({
            title: input.title,
            body: input.body,
            slug: {
              current: input.slug,
            },
            ...(input.contributorId
              ? {
                  contributors: [
                    {
                      _key: v4(),
                      _type: 'contributor',
                      role: 'instructor',
                      contributor: {
                        _type: 'reference',
                        _ref: input.contributorId,
                      },
                    },
                  ],
                }
              : {}),
          })
          .commit()
        return await getTip(tip.slug.current)
      }

      throw new Error('Unauthorized')
    }),

  /** Drafts included, so this and `bySlug` are for the people who make tips. */
  all: adminProcedure
    .input(
      z
        .object({
          grouped: z.boolean().optional(),
        })
        .optional(),
    )
    .query(async ({input}) => {
      const tips = await getAllTips(false)

      const tipGroups = groupBy(tips, getTipGroup)
      const tipGroupsArray = Object.entries(tipGroups).map(([key, value]) => {
        return {state: key, tips: value.map((t) => TipSchema.parse(t))}
      })
      return tipGroupsArray.reverse()
    }),
  bySlug: adminProcedure
    .input(
      z.object({
        slug: z.string(),
      }),
    )
    .query(async ({ctx, input}) => {
      return await getTip(input.slug, false)
    }),
})
