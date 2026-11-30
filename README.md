# OpenPrim - Open Primitives

OpenPrim is a collection of reusable TypeScript packages for building applications. Install individual packages for capabilities such as authentication, billing, search, file uploads, and localization. Provider integrations live in adapter subpaths. React integrations are distributed as separate packages.

Browse the [module registry](docs/registry.json) for package names and capabilities. Package directories under [packages](packages/) contain the source, API exports, and tests.

## Quickstart

From a checkout, build the localization package and format the same price for two locales.

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@platform-modules/i18n
pnpm --filter @platform-modules/i18n exec node --input-type=module <<'JS'
import { formatCurrency } from '@platform-modules/i18n/format'

for (const locale of ['en-US', 'de-DE']) {
  console.log(formatCurrency(locale, 1234.50, 'EUR'))
}
JS
```

## Development

Use the Node.js version in `.nvmrc` and the pnpm version in `package.json`.
If you extracted a source archive, run `git init` in its root before running the checks.

The [consumer harness](tests/consumer/) builds a fixture site and checks that the packages work together. Install Chromium for the Playwright tests before running the gate.

```sh
pnpm --filter @openprim/consumer-tests exec playwright install chromium
pnpm gate
```

See [consuming packages](docs/consuming-packages.md) for local integration instructions and [contributing](CONTRIBUTING.md) for repository conventions.

## License

See [LICENSE](LICENSE) and the license files included with individual packages.
