import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { axe } from 'vitest-axe'
import {
  DataTable,
  withColumnResizing,
  withPagination,
  withSearch,
  withSorting,
  type DataTableColumn,
} from './DataTable'

interface Row {
  id: string
  name: string
  amount: number | null
}

const rows: Row[] = [
  { id: '1', name: 'Charlie', amount: 30 },
  { id: '2', name: 'alice', amount: 10 },
  { id: '3', name: 'Bob', amount: null },
]

const columns: Array<DataTableColumn<Row>> = [
  { id: 'name', header: 'Name', sortable: true, resizable: true },
  { id: 'amount', header: 'Amount', sortable: true },
]

function bodyCellTexts(column = 0): string[] {
  const table = screen.getByRole('table')
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[column]?.textContent ?? '')
}

describe('DataTable core', () => {
  it('renders rows as given with zero capability surface (no search, plain headers, no handles, no pagination)', () => {
    render(<DataTable caption="People" columns={columns} rows={rows} getRowId={(r) => r.id} />)
    expect(screen.getByRole('table', { name: 'People' })).toBeDefined()
    expect(bodyCellTexts()).toEqual(['Charlie', 'alice', 'Bob'])
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(within(screen.getByRole('columnheader', { name: 'Name' })).queryByRole('button')).toBeNull()
    expect(screen.queryByRole('separator')).toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('renders loading skeleton with aria-busy, error with working retry, and empty state (edge: each exclusive)', () => {
    const onRetry = vi.fn()
    const { rerender, container } = render(
      <DataTable caption="People" columns={columns} rows={rows} getRowId={(r) => r.id} loading />,
    )
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(screen.queryByRole('table')).toBeNull()

    rerender(
      <DataTable caption="People" columns={columns} rows={rows} getRowId={(r) => r.id} error="boom" onRetry={onRetry} />,
    )
    expect(screen.getByText('boom')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    rerender(<DataTable caption="People" columns={columns} rows={rows.slice(0, 0)} getRowId={(r) => r.id} emptyState="Nothing here." />)
    expect(screen.getByText('Nothing here.')).toBeDefined()
  })

  it('has no axe violations with all capabilities enabled', async () => {
    const { container } = render(
      <DataTable
        caption="People"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        capabilities={[withSorting(), withSearch(), withColumnResizing(), withPagination({ pageSize: 2 })]}
      />,
    )
    await expect(axe(container)).resolves.toHaveNoViolations()
  })
})

describe('withSorting', () => {
  it('cycles asc → desc → none via the header button, aria-sort tracks, nulls sort last (edge: case-insensitive compare, null amount)', () => {
    render(
      <DataTable caption="People" columns={columns} rows={rows} getRowId={(r) => r.id} capabilities={[withSorting()]} />,
    )
    const nameButton = within(screen.getByRole('columnheader', { name: 'Name' })).getByRole('button')

    fireEvent.click(nameButton)
    expect(screen.getByRole('columnheader', { name: 'Name' }).getAttribute('aria-sort')).toBe('ascending')
    expect(bodyCellTexts()).toEqual(['alice', 'Bob', 'Charlie'])

    fireEvent.click(nameButton)
    expect(screen.getByRole('columnheader', { name: 'Name' }).getAttribute('aria-sort')).toBe('descending')
    expect(bodyCellTexts()).toEqual(['Charlie', 'Bob', 'alice'])

    fireEvent.click(nameButton)
    expect(screen.getByRole('columnheader', { name: 'Name' }).getAttribute('aria-sort')).toBe('none')
    expect(bodyCellTexts()).toEqual(['Charlie', 'alice', 'Bob'])

    const amountButton = within(screen.getByRole('columnheader', { name: 'Amount' })).getByRole('button')
    fireEvent.click(amountButton)
    expect(bodyCellTexts(1)).toEqual(['10', '30', ''])
  })

  it('sorts nulls last in BOTH directions and keeps equal keys stable (edge: descending null-last)', () => {
    const dup: Row[] = [...rows, { id: '4', name: 'Charlie', amount: 20 }]
    render(
      <DataTable caption="People" columns={columns} rows={dup} getRowId={(r) => r.id} capabilities={[withSorting()]} />,
    )
    const amountButton = within(screen.getByRole('columnheader', { name: 'Amount' })).getByRole('button')
    fireEvent.click(amountButton)
    fireEvent.click(amountButton)
    expect(bodyCellTexts(1)).toEqual(['30', '20', '10', ''])

    const nameButton = within(screen.getByRole('columnheader', { name: 'Name' })).getByRole('button')
    fireEvent.click(nameButton)
    expect(bodyCellTexts()).toEqual(['alice', 'Bob', 'Charlie', 'Charlie'])
    expect(bodyCellTexts(1).slice(2)).toEqual(['30', '20'])
  })

  it('ignores a hand-forged capability object and applies the last duplicate capability (edge: forged {kind} without factory internals)', () => {
    render(
      <DataTable
        caption="People"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        capabilities={[withSearch({ label: 'First' }), withSearch({ label: 'Last' }), { kind: 'sorting' }]}
      />,
    )
    expect(screen.getByRole('searchbox', { name: 'Last' })).toBeDefined()
    expect(within(screen.getByRole('columnheader', { name: 'Name' })).queryByRole('button')).toBeNull()
  })

  it('manual mode never reorders rows but emits onSortChange (server-side sorting)', () => {
    const onSortChange = vi.fn()
    render(
      <DataTable
        caption="People"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        capabilities={[withSorting({ manual: true, onSortChange })]}
      />,
    )
    fireEvent.click(within(screen.getByRole('columnheader', { name: 'Name' })).getByRole('button'))
    expect(onSortChange).toHaveBeenCalledWith({ columnId: 'name', direction: 'asc' })
    expect(bodyCellTexts()).toEqual(['Charlie', 'alice', 'Bob'])
  })
})

describe('withSearch', () => {
  it('filters across columns case-insensitively and announces the result count (edge: no matches shows empty state)', () => {
    render(
      <DataTable caption="People" columns={columns} rows={rows} getRowId={(r) => r.id} capabilities={[withSearch()]} />,
    )
    const input = screen.getByRole('searchbox', { name: 'Search' })

    fireEvent.change(input, { target: { value: 'ali' } })
    expect(bodyCellTexts()).toEqual(['alice'])
    expect(screen.getByRole('status').textContent).toBe('1 results')

    fireEvent.change(input, { target: { value: 'zzz' } })
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('No results.')).toBeDefined()
  })

  it('manual mode leaves rows untouched and emits onQueryChange; searchValue "" opts a column out', () => {
    const onQueryChange = vi.fn()
    const { rerender } = render(
      <DataTable
        caption="People"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        capabilities={[withSearch({ manual: true, onQueryChange })]}
      />,
    )
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ali' } })
    expect(onQueryChange).toHaveBeenCalledWith('ali')
    expect(bodyCellTexts()).toEqual(['Charlie', 'alice', 'Bob'])

    const optOut: Array<DataTableColumn<Row>> = [
      { id: 'name', header: 'Name', searchValue: () => '' },
      { id: 'amount', header: 'Amount' },
    ]
    rerender(
      <DataTable caption="People" columns={optOut} rows={rows} getRowId={(r) => r.id} capabilities={[withSearch({ defaultQuery: 'alice' })]} />,
    )
    expect(screen.queryByRole('table')).toBeNull()
  })
})

describe('withColumnResizing', () => {
  it('resizes via keyboard arrows on the separator handle, clamps at minWidth, reports widths (WCAG 2.5.7 dragging alternative)', () => {
    const onWidthsChange = vi.fn()
    render(
      <DataTable
        caption="People"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        capabilities={[withColumnResizing({ defaultWidths: { name: 120 }, onWidthsChange })]}
      />,
    )
    const handle = screen.getByRole('separator', { name: 'Resize Name column' })
    expect(handle.getAttribute('aria-valuenow')).toBe('120')

    const rtl = document.documentElement.dir === 'rtl'
    fireEvent.keyDown(handle, { key: rtl ? 'ArrowLeft' : 'ArrowRight' })
    expect(onWidthsChange).toHaveBeenCalledWith({ name: 136 })
    expect(screen.getByRole('separator', { name: 'Resize Name column' }).getAttribute('aria-valuenow')).toBe('136')

    for (let i = 0; i < 10; i++) fireEvent.keyDown(handle, { key: rtl ? 'ArrowRight' : 'ArrowLeft' })
    expect(screen.getByRole('separator', { name: 'Resize Name column' }).getAttribute('aria-valuenow')).toBe('48')

    const table = screen.getByRole('table')
    const col = table.querySelector('colgroup col')
    expect((col as HTMLElement).style.width).toBe('48px')
    expect(table.className).toContain('table-fixed')
  })

  it('resizes with pointer movement toward inline end and clamps at the minimum', () => {
    const onWidthsChange = vi.fn()
    render(
      <DataTable
        caption="People"
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        capabilities={[withColumnResizing({ defaultWidths: { name: 120 }, onWidthsChange })]}
      />,
    )
    const handle = screen.getByRole('separator', { name: 'Resize Name column' })
    expect(handle).toHaveClass('end-0')
    const towardsEnd = document.documentElement.dir === 'rtl' ? -1 : 1

    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 100 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 100 + 32 * towardsEnd })
    expect(handle).toHaveAttribute('aria-valuenow', '152')
    expect(onWidthsChange).toHaveBeenCalledWith({ name: 152 })

    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 100 - 88 * towardsEnd })
    expect(handle).toHaveAttribute('aria-valuenow', '48')
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 100 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 100 })
    expect(handle).toHaveAttribute('aria-valuenow', '48')
  })

  it('resizes according to local layout direction and keeps that direction during a drag', () => {
    const rtl = document.documentElement.dir === 'rtl'
    render(
      <div data-testid="resize-layout" dir={rtl ? 'ltr' : 'rtl'}>
        <DataTable
          caption="People"
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          capabilities={[withColumnResizing({ defaultWidths: { name: 120 } })]}
        />
      </div>,
    )
    const handle = screen.getByRole('separator', { name: 'Resize Name column' })
    fireEvent.keyDown(handle, { key: rtl ? 'ArrowRight' : 'ArrowLeft' })
    expect(handle).toHaveAttribute('aria-valuenow', '136')

    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 100 })
    screen.getByTestId('resize-layout').dir = rtl ? 'rtl' : 'ltr'
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: rtl ? 116 : 84 })
    expect(handle).toHaveAttribute('aria-valuenow', '152')
  })

  it('only columns flagged resizable get a handle; without the capability none do', () => {
    const { rerender } = render(
      <DataTable caption="People" columns={columns} rows={rows} getRowId={(r) => r.id} capabilities={[withColumnResizing()]} />,
    )
    expect(screen.getAllByRole('separator')).toHaveLength(1)

    rerender(<DataTable caption="People" columns={columns} rows={rows} getRowId={(r) => r.id} />)
    expect(screen.queryByRole('separator')).toBeNull()
  })
})

describe('withPagination', () => {
  it('slices client pages, navigates, and search resets to page 1 (edge: page count from filtered rows)', () => {
    render(
      <DataTable
        caption="People"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        capabilities={[withSearch(), withPagination({ pageSize: 2 })]}
      />,
    )
    expect(bodyCellTexts()).toEqual(['Charlie', 'alice'])
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(bodyCellTexts()).toEqual(['Bob'])

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'b' } })
    expect(bodyCellTexts()).toEqual(['Bob'])
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('clamps the rendered page when a CONTROLLED query change shrinks the result set (edge: no false empty state)', () => {
    const { rerender } = render(
      <DataTable
        caption="People"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        capabilities={[withSearch({ query: '' }), withPagination({ pageSize: 2, defaultPage: 2 })]}
      />,
    )
    expect(bodyCellTexts()).toEqual(['Bob'])

    rerender(
      <DataTable
        caption="People"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        capabilities={[withSearch({ query: 'alice' }), withPagination({ pageSize: 2, defaultPage: 2 })]}
      />,
    )
    expect(bodyCellTexts()).toEqual(['alice'])
  })

  it('applies column.width via colgroup and as the resize handle starting value (edge: no width state yet)', () => {
    const widthColumns: Array<DataTableColumn<Row>> = [
      { id: 'name', header: 'Name', resizable: true, width: 200 },
      { id: 'amount', header: 'Amount' },
    ]
    render(
      <DataTable caption="People" columns={widthColumns} rows={rows} getRowId={(r) => r.id} capabilities={[withColumnResizing()]} />,
    )
    expect(screen.getByRole('separator', { name: 'Resize Name column' }).getAttribute('aria-valuenow')).toBe('200')
    const col = screen.getByRole('table').querySelector('colgroup col')
    expect((col as HTMLElement).style.width).toBe('200px')
  })

  it('manual mode renders rows as given, uses supplied pageCount, and emits onPageChange (server/cursor pagination)', () => {
    const onPageChange = vi.fn()
    render(
      <DataTable
        caption="People"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        capabilities={[withPagination({ manual: true, pageCount: 5, page: 2, onPageChange })]}
      />,
    )
    expect(bodyCellTexts()).toEqual(['Charlie', 'alice', 'Bob'])
    expect(screen.getByText('2 / 5')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(onPageChange).toHaveBeenCalledWith(3)
  })
})
