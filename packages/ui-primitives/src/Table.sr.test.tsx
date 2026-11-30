import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { Table } from './Table'
import { spokenPhraseUntil } from './sr-test-utils'

describe('Table [SR]', () => {
  it('announces table name from caption and header text', async () => {
    render(
      <Table caption="Users">
        <Table.Head>
          <Table.Row>
            <Table.Th scope="col">Name</Table.Th>
            <Table.Th scope="col">Email</Table.Th>
          </Table.Row>
        </Table.Head>
        <Table.Body>
          <Table.Row>
            <Table.Td>Ada</Table.Td>
            <Table.Td>ada@example.com</Table.Td>
          </Table.Row>
        </Table.Body>
      </Table>,
    )

    const captionPhrase = await spokenPhraseUntil(document.body, (value) => value.toLowerCase().includes('users'))
    expect(captionPhrase.toLowerCase()).toContain('users')

    const namePhrase = await spokenPhraseUntil(document.body, (value) => value.toLowerCase().includes('name'))
    expect(namePhrase.toLowerCase()).toContain('name')
  })

  it('announces sortable header state', async () => {
    const onSort = vi.fn()
    render(
      <Table>
        <Table.Head>
          <Table.Row>
            <Table.Th sort="asc" onSort={onSort}>
              Name
            </Table.Th>
          </Table.Row>
        </Table.Head>
      </Table>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Name' }))
    expect(onSort).toHaveBeenCalledTimes(1)

    const sortPhrase = await spokenPhraseUntil(document.body, (value) => value.toLowerCase().includes('ascending'))
    expect(sortPhrase.toLowerCase()).toContain('ascending')
  })
})
