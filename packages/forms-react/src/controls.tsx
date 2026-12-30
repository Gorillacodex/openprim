import type { FieldDef } from '@openprim/forms'
import { Field, Input, Textarea, useFieldControl } from '@openprim/ui-primitives'
import { useId, type ReactNode } from 'react'
import type { FormComponents } from './components.js'

// The browser has all of these itself, so they also work without JavaScript, and what somebody chose before it came is not lost.

export interface ControlProps {
  field: FieldDef
  /** What is in it at first. */
  value: unknown
  error?: string
  components?: FormComponents
  clearError(): void
}

const listOf = (value: unknown) => (value === undefined || value === '' ? [] : [value].flat().map(String))
const isChecked = (value: unknown) => value !== false && listOf(value).length > 0

function Choose({ options, value }: { options: NonNullable<FieldDef['options']>; value: string }) {
  const field = useFieldControl()
  return (
    <select
      id={field?.id}
      name={field?.name}
      required={field?.required}
      defaultValue={value}
      aria-describedby={field?.describedBy}
      aria-invalid={field?.invalid || undefined}
      className="min-h-[var(--openprim-touch-min)] w-full rounded-md border border-border bg-surface px-3 py-2 text-base text-fg"
    >
      <option value="">Select…</option>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  )
}

/** One box, or several with a name for all of them. */
function Boxes({ field, value, error }: Omit<ControlProps, 'components' | 'clearError'>) {
  const id = useId()
  const chosen = listOf(value)
  const alone = field.type === 'checkbox'
  const star = field.required ? <span aria-hidden="true"> *</span> : null
  const about = { 'aria-describedby': error ? `${id}-error` : undefined, 'aria-invalid': error ? true : undefined }
  const box = (option: { value: string; label: string }, type: 'checkbox' | 'radio', checked: boolean) => (
    <label key={option.value} className="flex min-h-[var(--openprim-touch-min)] items-center gap-2 text-sm text-fg">
      <input type={type} name={field.name} value={option.value} defaultChecked={checked} required={field.type !== 'multiselect' && field.required} {...(alone ? about : {})} />
      <span>{option.label}{alone ? star : null}</span>
    </label>
  )
  const problem = error ? <span id={`${id}-error`} role="alert" className="text-sm text-danger">{error}</span> : null
  if (alone) return <div className="flex flex-col">{box({ value: 'on', label: field.label }, 'checkbox', isChecked(value))}{problem}</div>
  return (
    <fieldset role={field.type === 'radio' ? 'radiogroup' : undefined} aria-labelledby={`${id}-name`} {...about} className="flex flex-col">
      <legend id={`${id}-name`} className="text-sm font-medium text-fg">{field.label}{star}</legend>
      {(field.options ?? []).map((option) => box(option, field.type === 'radio' ? 'radio' : 'checkbox', chosen.includes(option.value)))}
      {problem}
    </fieldset>
  )
}

export function Control({ field, value, error, components: own = {}, clearError }: ControlProps) {
  const id = useId()
  const text = listOf(value)[0] ?? ''
  const { type, name, label, required = false, options = [] } = field
  const given = { id, name, label, required, invalid: Boolean(error), error, describedBy: error ? `${id}-error` : undefined, clearError }
  const boxes = <Boxes field={field} value={value} error={error} />
  const around = (control: ReactNode) => <Field label={label} name={name} required={field.required} error={error}>{control}</Field>
  switch (type) {
    case 'hidden':
      return <input type="hidden" name={name} value={text} />
    case 'checkbox':
      return own.Checkbox ? <own.Checkbox {...given} defaultChecked={isChecked(value)} /> : boxes
    case 'radio':
      return own.RadioGroup ? <own.RadioGroup {...given} options={options} defaultValue={text} /> : boxes
    case 'multiselect':
      return own.CheckboxGroup ? <own.CheckboxGroup {...given} options={options} defaultValue={listOf(value)} /> : boxes
    case 'textarea':
      return own.Textarea ? <own.Textarea {...given} defaultValue={text} /> : around(<Textarea required={field.required} defaultValue={text} />)
    case 'select':
      return own.Select ? <own.Select {...given} options={options} defaultValue={text} /> : around(<Choose options={options} value={text} />)
    default:
      return own.TextField
        ? <own.TextField {...given} type={type} defaultValue={text} />
        : around(<Input type={type} required={field.required} defaultValue={text} step={type === 'number' ? 'any' : undefined} />)
  }
}
