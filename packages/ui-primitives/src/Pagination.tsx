import * as React from 'react'
import { cn } from './cva'

export interface PaginationProps {
  page: number
  pageCount: number
  onPageChange(p: number): void
  showBoundaryControls?: boolean
  label?: string
  className?: string
}

const btn =
  'rounded-md border border-border bg-surface px-2 py-1 text-sm text-fg disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-accent'
const boundaryTarget = 'min-h-[var(--openprim-touch-min)] min-w-[var(--openprim-touch-min)]'

export function Pagination({
  page,
  pageCount,
  onPageChange,
  showBoundaryControls = false,
  label = 'Pagination',
  className,
}: PaginationProps) {
  const canPrev = page > 1
  const canNext = page < pageCount
  const buttonClass = cn(btn, showBoundaryControls && boundaryTarget)
  return (
    <nav aria-label={label} className={cn('flex flex-wrap items-center gap-2', className)}>
      {showBoundaryControls ? (
        <button
          type="button"
          aria-label="First page"
          className={buttonClass}
          disabled={!canPrev}
          onClick={() => canPrev && onPageChange(1)}
        >
          First
        </button>
      ) : null}
      <button type="button" className={buttonClass} disabled={!canPrev} onClick={() => canPrev && onPageChange(page - 1)}>
        Previous
      </button>
      <span aria-current="page" className="text-sm text-fg">
        {page} / {pageCount}
      </span>
      <button type="button" className={buttonClass} disabled={!canNext} onClick={() => canNext && onPageChange(page + 1)}>
        Next
      </button>
      {showBoundaryControls ? (
        <button
          type="button"
          aria-label="Last page"
          className={buttonClass}
          disabled={!canNext}
          onClick={() => canNext && onPageChange(pageCount)}
        >
          Last
        </button>
      ) : null}
      {showBoundaryControls ? (
        <span role="status" aria-atomic="true" className="sr-only">Page {page} of {pageCount}</span>
      ) : null}
    </nav>
  )
}
