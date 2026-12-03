import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { axe } from 'vitest-axe'
import {
  DataTable,
  withColumnResizing,
  withPagination,
  withSearch,
  withSelection,
  withSorting,
  type DataTableCapability,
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
    expect(screen.queryByRole('checkbox')).toBeNull()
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
        capabilities={[
          withSorting(),
          withSearch({ manual: true, resultCount: 12, onSubmit() {} }),
          withColumnResizing(),
          withPagination({ pageSize: 2, showBoundaryControls: true }),
          withSelection<Row>({ getRowLabel: (row) => `Select ${row.name}` }),
        ]}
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
    const forged = { kind: 'sorting' } as DataTableCapability<Row>
    render(
      <DataTable
        caption="People"
        columns={columns}
        rows={rows}
        getRowId={(r) => r.id}
        capabilities={[withSearch({ label: 'First' }), withSearch({ label: 'Last' }), forged]}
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

  it('submits the draft separately and announces only the server count or current async state', () => {
    const onQueryChange = vi.fn()
    const onSubmit = vi.fn()
    const search = withSearch({ manual: true, resultCount: 47, onQueryChange, onSubmit, submitLabel: 'Search posts' })
    const renderTable = (options: { loading?: boolean; error?: string } = {}) => (
      <DataTable caption="People" columns={columns} rows={rows} getRowId={(row) => row.id} capabilities={[search]} {...options} />
    )
    const { rerender } = render(renderTable())
    const input = screen.getByRole('searchbox')
    const button = screen.getByRole('button', { name: 'Search posts' })
    const status = screen.getByRole('status')

    fireEvent.change(input, { target: { value: 'alice' } })
    expect(onQueryChange).toHaveBeenCalledWith('alice')
    expect(onSubmit).not.toHaveBeenCalled()
    expect(bodyCellTexts()).toEqual(['Charlie', 'alice', 'Bob'])
    expect(status).toHaveTextContent('47 results')

    const form = input.closest('form')
    expect(form).not.toBeNull()
    if (!form) throw new Error('Expected a search form')
    expect(button).toHaveAttribute('type', 'submit')
    fireEvent.submit(form)
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('alice')

    rerender(renderTable({ loading: true }))
    expect(input).toBeDisabled()
    expect(button).toBeDisabled()
    expect(status.closest('[aria-busy="true"]')).toBeNull()
    expect(status).toHaveTextContent('Loading results')
    expect(status).not.toHaveTextContent('47')
    fireEvent.submit(form)
    expect(onSubmit).toHaveBeenCalledTimes(1)

    rerender(renderTable({ error: 'The search failed.' }))
    expect(screen.getAllByRole('status')).toEqual([status])
    expect(status).toHaveTextContent('The search failed.')
    expect(status).not.toHaveTextContent('47')
  })
})

describe('withSelection', () => {
  const getRowId = (row: Row) => row.id
  const getRowLabel = (row: Row) => `Select ${row.name}`
  const isRowDisabled = (row: Row) => row.amount === null

  it('selects only enabled rows on the visible page and clears on page changes', () => {
    const onSelectionChange = vi.fn()
    const selection = withSelection({ getRowLabel, isRowDisabled, onSelectionChange, selectAllLabel: 'Select this page' })
    render(
      <DataTable
        caption="People"
        columns={columns}
        rows={[rows[0]!, rows[2]!, rows[1]!]}
        getRowId={getRowId}
        capabilities={[selection, withPagination({ pageSize: 2 })]}
      />,
    )
    const header = screen.getByRole('checkbox', { name: 'Select this page' })
    expect(screen.getByRole('checkbox', { name: 'Select Bob' })).toBeDisabled()
    expect(screen.queryByRole('checkbox', { name: 'Select alice' })).toBeNull()

    fireEvent.click(header)
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set(['1']))
    expect(header).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Select Charlie' })).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set())
    expect(screen.getByRole('checkbox', { name: 'Select alice' })).not.toBeChecked()
  })

  it('keeps the controlled checkbox state until the caller accepts an ordinary change', () => {
    const onSelectionChange = vi.fn()
    function table(selectedRowIds: ReadonlySet<string>) {
      return (
        <DataTable
          caption="People"
          columns={columns}
          rows={rows}
          getRowId={getRowId}
          capabilities={[withSelection({ getRowLabel, isRowDisabled, onSelectionChange, selectedRowIds })]}
        />
      )
    }
    const { rerender } = render(table(new Set(['1'])))
    const header = screen.getByRole('checkbox', { name: 'Select all rows on this page' })
    const charlie = screen.getByRole('checkbox', { name: 'Select Charlie' })
    expect(header).toBePartiallyChecked()
    expect(header).toHaveAttribute('aria-checked', 'mixed')
    charlie.focus()
    expect(charlie).toHaveFocus()

    fireEvent.click(header)
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set(['1', '2']))
    expect(header).toBePartiallyChecked()
    rerender(table(new Set(['1', '2'])))
    expect(header).toBeChecked()
    fireEvent.click(header)
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set())
  })

  it('preserves selected IDs through same-scope sorting, prunes missing and disabled rows, and clears on scope change', () => {
    const onSelectionChange = vi.fn()
    const defaultSelectedRowIds = new Set(['1', '2', 'unknown'])
    function table(visibleRows: Row[], selectionScopeKey = 'posts') {
      return (
        <DataTable
          caption="People"
          columns={columns}
          rows={visibleRows}
          getRowId={getRowId}
          capabilities={[
            withSorting(),
            withSelection({ getRowLabel, isRowDisabled, onSelectionChange, defaultSelectedRowIds, selectionScopeKey }),
          ]}
        />
      )
    }
    const { rerender } = render(table(rows), { reactStrictMode: true })
    expect(onSelectionChange).toHaveBeenCalledExactlyOnceWith(new Set(['1', '2']))
    onSelectionChange.mockClear()
    fireEvent.click(within(screen.getByRole('columnheader', { name: 'Name' })).getByRole('button'))
    expect(screen.getByRole('checkbox', { name: 'Select alice' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Select Charlie' })).toBeChecked()
    expect(onSelectionChange).not.toHaveBeenCalled()

    rerender(table([{ ...rows[0]!, amount: null }, rows[1]!]))
    expect(screen.getByRole('checkbox', { name: 'Select Charlie' })).toBeDisabled()
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set(['2']))
    rerender(table(rows))
    expect(screen.getByRole('checkbox', { name: 'Select Charlie' })).not.toBeChecked()

    rerender(table([rows[0]!, rows[2]!]))
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set())
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Charlie' }))
    rerender(table(rows, 'drafts'))
    expect(screen.getByRole('checkbox', { name: 'Select Charlie' })).not.toBeChecked()
    expect(onSelectionChange).toHaveBeenLastCalledWith(new Set())
  })

  it('reports an invalid controlled selection once across equivalent rerenders', () => {
    const onSelectionChange = vi.fn()
    function table() {
      return (
        <DataTable
          caption="People"
          columns={columns}
          rows={rows}
          getRowId={getRowId}
          capabilities={[withSelection({ getRowLabel, isRowDisabled, onSelectionChange, selectedRowIds: new Set(['1', '3', 'unknown']) })]}
        />
      )
    }
    const { rerender } = render(table())
    expect(onSelectionChange).toHaveBeenCalledExactlyOnceWith(new Set(['1']))
    expect(screen.getByRole('checkbox', { name: 'Select Bob' })).not.toBeChecked()
    rerender(table())
    expect(onSelectionChange).toHaveBeenCalledTimes(1)
  })

  it('retains a same-scope selection while replacement rows are loading', () => {
    const onSelectionChange = vi.fn()
    const selection = withSelection({ getRowLabel, defaultSelectedRowIds: new Set(['1']), onSelectionChange })
    function table(loading = false) {
      return (
        <DataTable
          caption="People"
          columns={columns}
          rows={loading ? [] : rows}
          getRowId={getRowId}
          capabilities={[selection]}
          loading={loading}
        />
      )
    }
    const { rerender } = render(table())
    rerender(table(true))
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(onSelectionChange).not.toHaveBeenCalled()
    rerender(table())
    expect(screen.getByRole('checkbox', { name: 'Select Charlie' })).toBeChecked()
  })

  it('rejects duplicate row IDs before selection can target the wrong row', () => {
    expect(() => render(
      <DataTable
        caption="People"
        columns={columns}
        rows={[...rows, { ...rows[0]!, name: 'Another Charlie' }]}
        getRowId={getRowId}
        capabilities={[withSelection({ getRowLabel }), withPagination({ pageSize: 2 })]}
      />,
    )).toThrow(/duplicate row id/i)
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
  it('forwards opt-in boundary controls to server pagination and omits navigation for a zero-page response', () => {
    const onPageChange = vi.fn()
    function table(pageCount: number) {
      return (
        <DataTable
          caption="People"
          columns={columns}
          rows={pageCount === 0 ? [] : rows}
          getRowId={(row) => row.id}
          capabilities={[withPagination({ manual: true, pageCount, onPageChange, showBoundaryControls: true })]}
        />
      )
    }
    const { rerender } = render(table(4))
    fireEvent.click(screen.getByRole('button', { name: 'Last page' }))
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(4)
    rerender(table(0))
    expect(screen.queryByRole('navigation')).toBeNull()
  })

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
