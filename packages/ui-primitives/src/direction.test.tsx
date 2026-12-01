import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { DirectionProvider, useDirection } from './direction'
import { Tabs, TabsList, TabsTrigger } from './Tabs'

function ReadDirection() {
  return <output>{useDirection()}</output>
}

it.each(['ltr', 'rtl'] as const)('shares %s direction with Radix consumers', async direction => {
  render(
    <DirectionProvider dir={direction}>
      <ReadDirection />
      <Tabs defaultValue="first">
        <TabsList aria-label="Sections">
          <TabsTrigger value="first">First</TabsTrigger>
          <TabsTrigger value="second">Second</TabsTrigger>
          <TabsTrigger value="third">Third</TabsTrigger>
        </TabsList>
      </Tabs>
    </DirectionProvider>,
  )
  expect(screen.getByRole('status')).toHaveTextContent(direction)
  expect(screen.getByRole('tablist').closest('[dir]')).toHaveAttribute('dir', direction)
  const first = screen.getByRole('tab', { name: 'First' })
  first.focus()
  fireEvent.keyDown(first, { key: 'ArrowRight' })
  const next = direction === 'rtl' ? 'Third' : 'Second'
  await waitFor(() => expect(screen.getByRole('tab', { name: next })).toHaveFocus())
})
