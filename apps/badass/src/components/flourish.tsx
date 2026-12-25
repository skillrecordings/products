import * as React from 'react'
import cx from 'classnames'

type FlourishProps = {
  name: 'arrow' | 'bolts'
  /** Flourishes point right. Flip one to point it left. */
  flip?: boolean
  className?: string
}

const Flourish: React.FC<FlourishProps> = ({name, flip = false, className}) => (
  <span
    className={cx(
      'flourish',
      `flourish-${name}`,
      {'flourish-flip': flip},
      className,
    )}
    aria-hidden="true"
  />
)

export default Flourish
