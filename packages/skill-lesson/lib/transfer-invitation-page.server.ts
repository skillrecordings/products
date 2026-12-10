import {prisma} from '@skillrecordings/database'
import type {GetServerSideProps} from 'next'
import {getToken} from 'next-auth/jwt'

export const getTransferInvitationPage: GetServerSideProps = async ({
  req,
  params,
}) => {
  const id = params?.purchaseUserTransferId
  if (typeof id !== 'string' || !id) return {notFound: true}

  const session = await getToken({req})
  if (!session?.sub) return {notFound: true}

  const transfer = await prisma.purchaseUserTransfer.findFirst({
    where: {
      id,
      OR: [{sourceUserId: session.sub}, {targetUserId: session.sub}],
    },
    select: {id: true, targetUserId: true},
  })
  if (!transfer) return {notFound: true}

  return {
    props: {
      purchaseUserTransfer: {id: transfer.id},
      signedInAsTargetUser: transfer.targetUserId === session.sub,
    },
  }
}
