import { useState } from 'react'
import { Table as OurTable } from '@openprim/ui-primitives'
import { Action, type SubmissionsTableComponents, type TableProps } from './components.js'
import { useSubmissions } from './useSubmissions.js'
import type { SubmissionClient } from './seams.js'

export interface SubmissionsTableProps {
  client: SubmissionClient
  formId: string
  /**
   * Render a stored `createdAt` ISO string for display. The host owns date
   * presentation (locale, ordering) — a CMS bound to a day-month-year
   * convention passes its own `Intl.DateTimeFormat` here. Defaults to the
   * runtime locale via `toLocaleString` (never a raw ISO string).
   */
  formatDate?: (iso: string) => string
  /** Your own table and buttons, such as those of another UI library. */
  components?: SubmissionsTableComponents
}

function defaultFormatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString()
  } catch {
    return iso
  }
}

function previewData(data: Record<string, unknown>): string {
  const email = data.email
  if (typeof email === 'string' && email) return email
  const first = Object.values(data).find((v) => typeof v === 'string' && v)
  return typeof first === 'string' ? first : '—'
}

function PlainTable({ caption, columns, rows }: TableProps) {
  return (
    <OurTable caption={caption}>
      <OurTable.Head>
        <OurTable.Row>{columns.map((column) => <OurTable.Th key={column} scope="col">{column}</OurTable.Th>)}</OurTable.Row>
      </OurTable.Head>
      <OurTable.Body>
        {rows.map(({ id, cells }) => <OurTable.Row key={id}>{cells.map((cell, index) => <OurTable.Td key={index}>{cell}</OurTable.Td>)}</OurTable.Row>)}
      </OurTable.Body>
    </OurTable>
  )
}

export function SubmissionsTable({ client, formId, formatDate = defaultFormatDate, components: { Table = PlainTable, Button } = {} }: SubmissionsTableProps) {
  const [includeSpam, setIncludeSpam] = useState(false)
  const { items, loading, error, hasMore, loadMore, remove } = useSubmissions(client, formId, { includeSpam })

  return (
    <div>
      <label className="flex items-center gap-2 mb-4 text-sm">
        <input
          type="checkbox"
          checked={includeSpam}
          onChange={(e) => setIncludeSpam(e.target.checked)}
          aria-label="Show spam"
        />
        Show spam
      </label>

      {error ? (
        <div role="alert" className="text-sm text-danger mb-2">
          {error.message}
        </div>
      ) : null}

      {loading && items.length === 0 ? <p>Loading…</p> : null}

      <Table
        caption="Form submissions"
        columns={['Created', 'Data', 'Status', 'Actions']}
        rows={items.map((row) => ({
          id: row.id,
          cells: [
            formatDate(row.createdAt),
            previewData(row.data),
            <span>{row.spam ? 'Spam' : 'OK'}</span>,
            <Action own={Button} type="button" onClick={() => void remove(row.id)}>Delete</Action>,
          ],
        }))}
      />

      {hasMore ? (
        <Action own={Button} type="button" onClick={() => void loadMore()} className="mt-4">
          Load more
        </Action>
      ) : null}
    </div>
  )
}
