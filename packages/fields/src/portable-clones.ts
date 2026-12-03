import { FieldValidationError } from './errors.js'
import type { AnyFieldDefinition, FieldDefinition, FieldGroup } from './schema.js'

const groupSelector = /^([a-z][a-z0-9_]*)@sha256:([a-f0-9]{64})$/
const fieldSelector = /^([a-z][a-z0-9_]*)@sha256:([a-f0-9]{64})\/([a-z][a-z0-9_]*)$/

export interface CloneSourcePin {
  readonly groupKey: string
  readonly canonicalHash: string
}

interface CloneSelection extends CloneSourcePin {
  readonly fieldKey?: string
}

function sources(field: FieldDefinition<'clone'>): readonly CloneSelection[] | undefined {
  const groupSelections = field.settings.sourceGroupKeys ?? []
  const fieldSelections = field.settings.sourceFieldKeys ?? []
  const selections = [...groupSelections, ...fieldSelections]
  if (!selections.some(selection => selection.includes('@sha256:'))) return undefined
  return selections.map((selector, index) => {
    const match = (index < groupSelections.length ? groupSelector : fieldSelector).exec(selector)
    if (!match) throw new FieldValidationError(field.key, 'contains a malformed pinned clone selector')
    return { groupKey: match[1]!, canonicalHash: match[2]!, ...(match[3] ? { fieldKey: match[3] } : {}) }
  })
}

export function cloneSourceKey(pin: CloneSourcePin): string {
  return `${pin.groupKey}@sha256:${pin.canonicalHash}`
}

export function portableClonePins(group: FieldGroup): readonly CloneSourcePin[] {
  const pins = new Map<string, CloneSourcePin>()
  function visit(fields: readonly AnyFieldDefinition[]) {
    for (const field of fields) {
      if (field.type === 'clone') {
        for (const { groupKey, canonicalHash } of sources(field) ?? []) {
          const pin = { groupKey, canonicalHash }
          pins.set(cloneSourceKey(pin), pin)
        }
      }
      if (field.type === 'group' || field.type === 'repeater') visit(field.settings.fields)
      if (field.type === 'flexible') for (const layout of field.settings.layouts) visit(layout.fields)
    }
  }
  visit(group.fields)
  return [...pins.values()]
}

/** Clone and group nodes have the same stored shape. Expand only for portable value operations. */
export function createPortableCloneProjector(versions: readonly (CloneSourcePin & { readonly definition: FieldGroup })[]) {
  const definitions = new Map(versions.map(version => [cloneSourceKey(version), version.definition]))
  const projected = new WeakMap<FieldGroup, FieldGroup>()
  return (group: FieldGroup): FieldGroup => {
    const known = projected.get(group)
    if (known) return known
    if (!portableClonePins(group).length) return group
    let count = 0
    const ancestors = new Set<string>()
    function walk(fields: readonly AnyFieldDefinition[], depth: number): readonly AnyFieldDefinition[] {
      count += fields.length
      if (!fields.length) return fields
      if (depth > 12 || count > 1_000) throw new FieldValidationError(group.key, 'pinned clones exceed field count or depth limits')
      if (new Set(fields.map(field => field.key)).size !== fields.length) {
        throw new FieldValidationError(group.key, 'pinned clones resolve duplicate sibling keys')
      }
      return fields.map(field => {
        if (field.type === 'group' || field.type === 'repeater') {
          return { ...field, settings: { ...field.settings, fields: walk(field.settings.fields, depth + 1) } }
        }
        if (field.type === 'flexible') return { ...field, settings: { ...field.settings,
          layouts: field.settings.layouts.map(layout => ({ ...layout, fields: walk(layout.fields, depth + 1) })) } }
        if (field.type !== 'clone') return field
        const selections = sources(field)
        if (!selections) return field
        const identity = JSON.stringify(selections)
        if (ancestors.has(identity)) throw new FieldValidationError(field.key, 'pinned clone graph contains a cycle')
        const children: AnyFieldDefinition[] = []
        for (const source of selections) {
          const definition = definitions.get(cloneSourceKey(source))
          if (!definition) throw new FieldValidationError(field.key, 'pinned clone source is unavailable')
          const selected = source.fieldKey ? definition.fields.filter(child => child.key === source.fieldKey) : definition.fields
          if (source.fieldKey && !selected.length) throw new FieldValidationError(field.key, 'pinned source field is unavailable')
          children.push(...selected)
          if (count + children.length > 1_000) throw new FieldValidationError(field.key, 'pinned clones exceed the field count limit')
        }
        const { settings, ...original } = field
        const prefixed = settings.prefixNames ? children.map(child => ({ ...child,
          key: `${field.key}_${child.key}`, name: `${field.name}_${child.name}` })) : children
        ancestors.add(identity)
        const expanded = walk(prefixed, depth + 1)
        ancestors.delete(identity)
        return { ...original, type: 'group', settings: { fields: expanded } }
      })
    }
    const definition = { ...group, fields: walk(group.fields, 1) }
    projected.set(group, definition)
    return definition
  }
}
