import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cn } from './cva'

type SpaceToken = '1' | '2' | '3' | '4' | '5' | '6' | '8' | '10' | '12'
type ContainerSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl'
type CSSVars = React.CSSProperties & Record<`--${string}`, string>

export interface ContainerProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'style'> {
  asChild?: boolean
  gap?: SpaceToken
  size?: ContainerSize
  style?: React.CSSProperties
}

export const Container = React.forwardRef<HTMLDivElement, ContainerProps>(
  ({ asChild, className, gap = '6', size = '4xl', style, ...props }, ref) => {
    const Comp = asChild ? Slot : 'div'
    const containerStyle: CSSVars = {
      '--container-gap': `var(--openprim-space-${gap})`,
      marginInline: 'auto',
      maxInlineSize: `var(--container-${size})`,
      minWidth: 0,
      paddingInline: 'var(--container-gap)',
      width: '100%',
      ...style,
    }

    return <Comp ref={ref} className={cn('@container block', className)} style={containerStyle} {...props} />
  },
)

Container.displayName = 'Container'
