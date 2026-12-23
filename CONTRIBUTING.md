# Contributing

Run `pnpm gate` to check the workspace. Add a Changeset for changes that affect a published package. Select the affected packages and describe the change from the consumer’s perspective.

Give every package a `homepage` of `https://openprim.net/packages/<name>` and at least 6 `keywords` that people search npm for.

Run `pnpm gen:registry` after changing package descriptions, exports or dependency declarations. It also writes the package list in the README. The package versioning command refreshes the registry when applying Changesets.

Use typed inputs, outputs, and errors at package boundaries. Keep application policy in the host application and provider configuration in adapters. Include tests for behavior changes, including invalid inputs and failures where applicable.

Use reserved domains such as `example.com`, `example.test`, and `example.invalid` in examples and fixtures. Use infrastructure and credentials you control for deployment tests.

## npm releases

Build and run `pnpm gate` from the release commit. Pack the packages with `pnpm pack` and install the tarballs in a project outside the workspace to verify that npm resolves their dependencies and exports.

When publishing, use an npm account with write access to `@openprim` and complete the npm two-factor authentication prompts. Run the publish command from the workspace root.

```sh
pnpm -r --filter './packages/*' publish --access public
```
