import type { FieldDef } from '@openprim/forms'
import type { ComponentType, ReactNode } from 'react'

type Option = NonNullable<FieldDef['options']>[number]

/** What every field of yours gets. It shows the label, the control and the error. */
export interface FormFieldProps {
  /** For the control. No other field on the page has it. */
  id: string
  /** The control needs it in the HTML, because the form sends what has a name. */
  name: string
  label: string
  required: boolean
  invalid: boolean
  /** What is wrong, for the person. */
  error?: string
  /** The `id` for the element with the error, and the `aria-describedby` of the control. Only there with an error. */
  describedBy?: string
  /** The error goes by itself when the browser says `change` for an input with this name. Call this when your control doesn't cause that. */
  clearError(): void
}
export interface TextFieldProps extends FormFieldProps {
  type: 'text' | 'email' | 'url' | 'tel' | 'number' | 'date'
  defaultValue: string
}
export interface TextareaProps extends FormFieldProps {
  defaultValue: string
}
export interface ChoiceProps extends FormFieldProps {
  options: Option[]
  /** Empty when nothing is chosen. A `<select>` needs an `<option value="">` for that, or the browser sends the first of the options. */
  defaultValue: string
}
export interface ChoicesProps extends FormFieldProps {
  options: Option[]
  defaultValue: string[]
}
export interface CheckboxProps extends FormFieldProps {
  defaultChecked: boolean
}

/** The same as in `@openprim/notifications-react`, so one button fits both. */
export interface ButtonProps {
  type: 'submit' | 'button'
  /** The name for a screen reader, where the text alone doesn't say enough. */
  'aria-label'?: string
  disabled?: boolean
  onClick?(): void
  children: ReactNode
}

export interface TableProps {
  caption: string
  columns: string[]
  /** Each with a cell for every column. */
  rows: { id: string; cells: ReactNode[] }[]
}

/** Your own parts for `FormRenderer`. What you leave out is ours. Make them once, outside your components, or a field loses what somebody typed. */
export interface FormComponents {
  TextField?: ComponentType<TextFieldProps>
  Textarea?: ComponentType<TextareaProps>
  Select?: ComponentType<ChoiceProps>
  RadioGroup?: ComponentType<ChoiceProps>
  /** For `multiselect`. */
  CheckboxGroup?: ComponentType<ChoicesProps>
  Checkbox?: ComponentType<CheckboxProps>
  Button?: ComponentType<ButtonProps>
}

/** Your own parts for `SubmissionsTable`. What you leave out is ours. Make them once, outside your components. */
export interface SubmissionsTableComponents {
  Table?: ComponentType<TableProps>
  Button?: ComponentType<ButtonProps>
}

/** The button of the app, or a plain one with our classes. */
export function Action({ own: Own, className, ...props }: ButtonProps & { own?: ComponentType<ButtonProps>; className?: string }) {
  return Own ? <Own {...props} /> : <button className={className} {...props} />
}
