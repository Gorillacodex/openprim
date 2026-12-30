import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { HttpError } from '@openprim/util/calls/browser'
import type { ButtonProps, FormComponents } from './components.js'
import { FormRenderer } from './FormRenderer.js'
import type { FormDef } from '@openprim/forms'
import type { SubmitFn } from './seams.js'

const form: FormDef = {
  id: 'contact',
  antispam: { honeypot: 'nickname' },
  fields: [
    { name: 'email', type: 'email', label: 'Email', required: true },
    { name: 'msg', type: 'textarea', label: 'Message' },
    { name: 'topic', type: 'select', label: 'Topic', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
    { name: 'tags', type: 'multiselect', label: 'Tags', options: [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }] },
    { name: 'pick', type: 'radio', label: 'Pick', options: [{ value: 'p', label: 'P' }, { value: 'q', label: 'Q' }] },
    { name: 'agree', type: 'checkbox', label: 'Agree' },
    { name: 'age', type: 'number', label: 'Age' },
  ],
}

describe('FormRenderer', () => {
  it('renders a labelled control for each field type', () => {
    render(<FormRenderer form={form} submit={vi.fn<SubmitFn>(async () => ({ ok: true, id: '1' }))} />)
    expect(screen.getByLabelText(/email/i)).toBeTruthy()
    expect(screen.getByLabelText(/message/i)).toBeTruthy()
    expect(screen.getByLabelText(/topic/i)).toBeTruthy()
    // group controls get a bound accessible NAME (not a dangling label)
    expect(screen.getByRole('group', { name: /tags/i })).toBeTruthy()
    expect(screen.getByRole('radiogroup', { name: /pick/i })).toBeTruthy()
  })

  it('renders the honeypot hidden + aria-hidden, and what formToken gave', () => {
    const { container } = render(<FormRenderer form={form} token={{ _renderToken: 'tok-123', _key: 'key-1' }} submit={vi.fn<SubmitFn>(async () => ({ ok: true, id: '1' }))} />)
    const honeypot = container.querySelector('[name="nickname"]') as HTMLElement
    expect(honeypot).toBeTruthy()
    expect(honeypot.getAttribute('aria-hidden')).toBe('true')
    expect(honeypot.getAttribute('tabindex')).toBe('-1')
    for (const value of ['tok-123', 'key-1', 'contact']) expect(container.querySelector(`input[type="hidden"][value="${value}"]`)).toBeTruthy()
  })

  it('sends what somebody chose', async () => {
    const submit = vi.fn<SubmitFn>(async () => ({ ok: true, id: '1' }))
    render(<FormRenderer form={form} submit={submit} token={{ _key: 'key-1' }}><input name="captcha-answer" defaultValue="a human" /></FormRenderer>)
    fireEvent.change(screen.getByLabelText('Age'), { target: { value: '42' } })
    for (const choice of ['Y', 'Q', 'Agree']) fireEvent.click(screen.getByLabelText(choice))
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))
    await waitFor(() => expect(submit).toHaveBeenCalled())
    expect(submit).toHaveBeenCalledWith('contact', {
      email: '', msg: '', topic: '', tags: ['y'], pick: 'q', agree: true, age: 42, nickname: '', _key: 'key-1', 'captcha-answer': 'a human',
    })
  })

  it('calls onSuccess with the id on a successful submit', async () => {
    const onSuccess = vi.fn()
    const submit = vi.fn<SubmitFn>(async () => ({ ok: true, id: 's9' }))
    render(<FormRenderer form={form} submit={submit} onSuccess={onSuccess} />)
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('s9'))
  })

  it('maps server field errors to the input via aria-describedby', async () => {
    const submit = vi.fn<SubmitFn>(async () => ({ ok: false, errors: [{ field: 'email', code: 'required', message: 'Email required' }] }))
    render(<FormRenderer form={form} submit={submit} />)
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))
    await waitFor(() => expect(screen.getByText('Email required')).toBeTruthy())
    const email = screen.getByLabelText(/email/i)
    expect(email.getAttribute('aria-describedby')).toBeTruthy()
  })

  it('renders a focusable error-summary region on validation failure', async () => {
    const submit = vi.fn<SubmitFn>(async () => ({ ok: false, errors: [{ field: 'email', code: 'required', message: 'Email required' }] }))
    render(<FormRenderer form={form} submit={submit} />)
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))
    // a focusable (tabIndex=-1) summary region is rendered among the alert regions
    await waitFor(() => {
      const focusable = screen.getAllByRole('alert').filter((el) => el.getAttribute('tabindex') === '-1')
      expect(focusable.length).toBe(1)
    })
  })

  it('shows an error of the server at its field, until somebody changes it', async () => {
    const submit = vi.fn<SubmitFn>(async () => { throw new HttpError('Please check the form.', 'INVALID', 422, [{ field: 'email', code: 'taken', message: 'We know this one.' }]) })
    render(<FormRenderer form={form} submit={submit} />)
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))
    expect(await screen.findByText('We know this one.')).toBeTruthy()
    expect(screen.getByText('Please check the form.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: 'other@example.com' } })
    expect(screen.queryByText('We know this one.')).toBeNull()
  })

  it('shows what came back only in the form that it belongs to', () => {
    const back = { form: 'newsletter', errors: [{ field: 'email', code: 'type' as const, message: 'Not an address' }], values: { email: 'nobody' } }
    const submit = vi.fn<SubmitFn>(async () => ({ ok: true, id: '1' }))
    const { container, unmount } = render(<FormRenderer form={form} submit={submit} back={back} />)
    expect(screen.queryByText('Not an address')).toBeNull()
    expect(container.querySelector<HTMLInputElement>('[name="email"]')!.value).toBe('')
    unmount()
    render(<FormRenderer form={{ ...form, id: 'newsletter' }} submit={submit} back={back} />)
    expect(screen.getByText('Not an address')).toBeTruthy()
  })

  it('shows an error that belongs to no field', async () => {
    render(<FormRenderer form={form} submit={async () => { throw new HttpError('That was too often.', 'RATE_LIMITED', 429) }} />)
    fireEvent.click(screen.getByRole('button', { name: /submit/i }))
    expect(await screen.findByText('That was too often.')).toBeTruthy()
  })

  it('shows the fields of the app with their label, value and error, and ours for the rest', async () => {
    const TextField: FormComponents['TextField'] = ({ id, name, label, type, required, invalid, error, describedBy, defaultValue }) => (
      <p className="own">
        <label htmlFor={id}>{label}</label>
        <input id={id} name={name} type={type} required={required} defaultValue={defaultValue} aria-invalid={invalid} aria-describedby={describedBy} />
        {error ? <em id={describedBy}>{error}</em> : null}
      </p>
    )
    const submit = vi.fn<SubmitFn>(async () => ({ ok: false, errors: [{ field: 'email', code: 'type', message: 'We know this one.' }] }))
    const { container } = render(<FormRenderer form={form} submit={submit} components={{ TextField }} />)
    expect(container.querySelectorAll('.own')).toHaveLength(2)
    expect([...container.querySelectorAll('.own input')].map((input) => input.getAttribute('type'))).toEqual(['email', 'number'])
    expect(screen.getByLabelText('Message').tagName).toBe('TEXTAREA')

    const email = screen.getByLabelText<HTMLInputElement>('Email')
    expect([email.required, email.getAttribute('aria-invalid'), email.getAttribute('aria-describedby')]).toEqual([true, 'false', null])
    fireEvent.change(email, { target: { value: 'ann@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    const error = await screen.findByText('We know this one.')
    expect([email.value, email.getAttribute('aria-invalid'), email.getAttribute('aria-describedby')]).toEqual(['ann@example.com', 'true', error.id])
    expect(submit).toHaveBeenCalledWith('contact', expect.objectContaining({ email: 'ann@example.com', age: '' }))
    fireEvent.change(email, { target: { value: 'other@example.com' } })
    expect(screen.queryByText('We know this one.')).toBeNull()
  })

  it('gives each kind of field its choices and what was chosen', () => {
    const got: Record<string, unknown> = {}
    const note = ({ name, options, defaultValue, defaultChecked }: { name: string; options?: unknown; defaultValue?: unknown; defaultChecked?: boolean }) => {
      got[name] = [options, defaultValue ?? defaultChecked]
      return null
    }
    const values = { msg: 'Hello', topic: 'b', tags: ['x', 'y'], pick: 'q', agree: 'on' }
    const components = { Textarea: note, Select: note, RadioGroup: note, CheckboxGroup: note, Checkbox: note }
    render(<FormRenderer form={form} submit={vi.fn<SubmitFn>()} back={{ errors: [], values }} components={components} />)
    const [, , topic, tags, pick] = form.fields
    expect(got).toEqual({
      msg: [undefined, 'Hello'], topic: [topic!.options, 'b'], tags: [tags!.options, ['x', 'y']], pick: [pick!.options, 'q'], agree: [undefined, true],
    })
  })

  it('sends a control that fires no event, and takes its error away when it says so', async () => {
    const Select: FormComponents['Select'] = ({ name, label, error, clearError }) => {
      const [value, setValue] = useState('')
      return (
        <div>
          <input type="hidden" name={name} value={value} />
          <button type="button" onClick={() => { setValue('b'); clearError() }}>{label}</button>
          {error}
        </div>
      )
    }
    const submit = vi.fn<SubmitFn>(async () => ({ ok: false, errors: [{ field: 'topic', code: 'required', message: 'Choose one.' }] }))
    render(<FormRenderer form={form} submit={submit} components={{ Select }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await screen.findByText('Choose one.')
    fireEvent.click(screen.getByRole('button', { name: 'Topic' }))
    expect(screen.queryByText('Choose one.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(submit).toHaveBeenLastCalledWith('contact', expect.objectContaining({ topic: 'b' })))
  })

  it('sends with the button of the app, which gets none of our classes', async () => {
    const Button = (props: ButtonProps) => <button data-own="" {...props} />
    const submit = vi.fn<SubmitFn>(() => new Promise(() => {}))
    render(<FormRenderer form={form} submit={submit} components={{ Button }} />)
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Submit' })
    expect([button.hasAttribute('data-own'), button.type, button.className]).toEqual([true, 'submit', ''])
    fireEvent.click(button)
    await waitFor(() => expect(submit).toHaveBeenCalled())
    expect([button.disabled, button.textContent]).toEqual([true, 'Submitting…'])
  })
})
