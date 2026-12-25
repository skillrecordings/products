type Purchase = {productId?: string | null; status?: string}

/**
 * Who gets the Pro Testing extras: the printables and the interviews. The home
 * page and the printables download both ask here, so they always agree.
 */
export const hasProTesting = (
  canViewContent: boolean,
  purchases: Purchase[] = [],
) =>
  canViewContent &&
  purchases.some(
    ({productId, status = ''}) =>
      productId === process.env.NEXT_PUBLIC_DEFAULT_PRODUCT_ID &&
      ['Valid', 'Restricted'].includes(status),
  )
