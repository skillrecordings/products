import {format} from 'date-fns'
import {
  setConvertkitSubscriberFields,
  tagSubscriber,
} from '@skillrecordings/convertkit-sdk'
import {Purchase} from '@skillrecordings/database'
import {liveSanityClient} from '../../../lib/sanity-client'
import groq from 'groq'
import {postToSlack} from '../../../server'
import {WebClient} from '@slack/web-api'

type SanityProduct = {
  slug?: string | null
  convertkitPurchasedTagId?: string | null
}

// Products once lived inside workshops, and some may still.
const productQuery = groq`{
  "hasContent": count(*[!(_id in path("_.**"))][0...1]) > 0,
  "product": *[_type == "product" && productId == $productId][0] {
    "slug": slug.current,
    convertkitPurchasedTagId,
  },
  "workshopProduct": *[_type == "module" && moduleType == 'workshop' && $productId in resources[].productId][0] {
    "slug": resources[@._type == 'product'][0].slug.current,
    "convertkitPurchasedTagId": resources[@._type == 'product'][0].convertkitPurchasedTagId,
  }
}`

/**
 * No product is a real answer, and the buyer gets the default tag. So a read
 * that can see nothing at all must fail instead of looking like one.
 */
async function getSanityProduct(
  productId: string,
): Promise<SanityProduct | null> {
  const {hasContent, product, workshopProduct} = await liveSanityClient.fetch(
    productQuery,
    {productId},
  )
  if (!hasContent) throw new Error('Sanity returned no content at all')
  return product ?? workshopProduct
}

/**
 * Throws when the product can't be read, because the wrong tag would follow.
 * Tagging twice does no harm, so callers can run it again.
 */
export async function convertkitTagPurchase(email: string, purchase: Purchase) {
  // skip CK tagging in development
  if (process.env.SKIP_CK_TAGGING === 'true')
    return {tagged: false, reason: 'SKIP_CK_TAGGING is true'}

  const sanityProduct = await getSanityProduct(purchase.productId)

  try {
    const convertkitPurchasedTagId: string | undefined =
      sanityProduct?.convertkitPurchasedTagId ||
      process.env.CONVERTKIT_PURCHASED_TAG_ID

    if (!convertkitPurchasedTagId) {
      if (process.env.NODE_ENV === 'production') {
        await postToSlack({
          webClient: new WebClient(process.env.SLACK_TOKEN),
          channel: process.env.SLACK_ANNOUNCE_CHANNEL_ID,
          text: `process.env.CONVERTKIT_PURCHASED_TAG_ID is not set for ${purchase.productId}`,
          attachments: [],
        })
      }

      // no tagging is going to happen (unless we want to lookup by email), so return early
      return {
        tagged: false,
        reason: 'convertkitPurchasedTagId is not set',
      }
    }

    let subscriber = await tagSubscriber(email, convertkitPurchasedTagId)

    if (subscriber) {
      const productSlug =
        sanityProduct?.slug === 'epic-react-pro'
          ? 'epic_react-pro-v2'
          : sanityProduct?.slug
      const purchasedOnFieldName = productSlug
        ? `purchased_${productSlug.replace(/-/gi, '_')}_on`
        : process.env.CONVERTKIT_PURCHASED_ON_FIELD_NAME || 'purchased_on'

      await setConvertkitSubscriberFields(subscriber, {
        [purchasedOnFieldName]: format(
          new Date(purchase.createdAt),
          'yyyy-MM-dd HH:mm:ss z',
        ),
      })

      return {
        tagged: true,
        details: {
          body: subscriber,
          headers: [{key: 'Cache-Control', value: 'max-age=10'}],
        },
      }
    } else {
      return {
        tagged: false,
        reason: 'subscriber not found',
      }
    }
  } catch (e) {
    console.log(e)

    return {tagged: false, reason: `error: ${e}`}
  }
}
