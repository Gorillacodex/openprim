# Consuming OpenPrim packages

## Install from npm

After the release, install the primitives your application uses from the public npm registry. For example, add the localization package at version `0.1.0`.

```sh
npm install @openprim/i18n@0.1.0
```

```ts
import { formatCurrency } from '@openprim/i18n/format'

formatCurrency('en-US', 1234.50, 'USD')
```

## Develop from source

Clone the repository, install dependencies, and build the package and its workspace dependencies.

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@openprim/i18n...
```

Within this repository, declare packages as workspace dependencies.

```json
{
  "dependencies": {
    "@openprim/i18n": "workspace:^"
  }
}
```

## Integrate a package

Use the entry points listed in the package’s `exports` field. Select the adapter for your provider or runtime and install its peers. Your application supplies configuration, connects storage, and mounts routes.

For the UI package, choose a Radix or Astryx entry point and install its peers. [UI primitives installation](../packages/ui-primitives/README.md)
