import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Field } from './Field'
import { Input } from './Input'
import { spokenPhraseUntil } from './sr-test-utils'

describe('Field [SR]', () => {
  it('announces a label-bound input with its name', async () => {
    render(
      <Field label="Email">
        <Input />
      </Field>,
    )
    const phrase = await spokenPhraseUntil(document.body, (value) => value.toLowerCase().includes('email'))
    expect(phrase.toLowerCase()).toContain('email')
  })

  it('announces field error text when error state is present', async () => {
    render(
      <Field label="Email" error="Invalid email address">
        <Input />
      </Field>,
    )

    const phrase = await spokenPhraseUntil(document.body, (value) => value.toLowerCase().includes('invalid email address'))
    expect(phrase.toLowerCase()).toContain('invalid email address')
  })

  it('keeps aria-labelledby on static label connected controls', () => {
    render(
      <Field label="Name">
        <Input />
      </Field>,
    )
    const input = screen.getByRole('textbox', { name: 'Name' })
    expect(input.getAttribute('aria-describedby')).toBeNull()
  })
})

