import { Button, Field, Input } from '@openprim/ui-primitives/radix'

export default function UiRadixCapabilityHarness() {
  return (
    <section aria-labelledby="radix-capability-title" data-testid="radix-capability">
      <h1 id="radix-capability-title">Radix capability</h1>
      <Field label="Radix project name">
        <Input defaultValue="Platform" />
      </Field>
      <Button>Radix action</Button>
    </section>
  )
}
