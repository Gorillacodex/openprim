# Consuming OpenPrim packages

Packages use the `@platform-modules` scope. Check your registry for the version you intend to install. Install the packages and providers your application uses.

## Develop from source

Clone the repository, install dependencies, and build the package and its workspace dependencies.

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@platform-modules/i18n...
```

Within this repository, declare packages as workspace dependencies.

```json
{
  "dependencies": {
    "@platform-modules/i18n": "workspace:^"
  }
}
```

## Integrate a package

Use the entry points listed in the package’s `exports` field. Select the adapter for your provider or runtime and install its peers. Your application supplies configuration, connects storage, and mounts routes.
