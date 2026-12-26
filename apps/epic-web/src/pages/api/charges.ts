import {fetchCharges, FetchChargesSchema} from 'lib/transactions'
import {NextApiRequest, NextApiResponse} from 'next'
import {getSignedInUser} from '@skillrecordings/skill-lesson/lib/signed-in-user'

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const ROLES_WITH_ACCESS = ['ADMIN', 'SUPERADMIN']
  const user = await getSignedInUser(req)

  if (!ROLES_WITH_ACCESS.includes(user?.role as string)) {
    res.status(404).end()
    return
  }

  try {
    const {range, start, end} = FetchChargesSchema.parse(req.query)
    const charges = await fetchCharges({range, start, end})
    res.status(200).json(charges)
  } catch (error) {
    console.error('Error fetching Stripe charges:', error)
    res
      .status(500)
      .json({error: 'An error occurred while fetching Stripe charges'})
  }
}
