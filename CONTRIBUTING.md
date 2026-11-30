# Contributing

Run `pnpm gate` to check the workspace. Add a Changeset for changes that affect a published package. Select the affected packages and describe the change from the consumer’s perspective.

Use typed inputs, outputs, and errors at package boundaries. Keep application policy in the host application and provider configuration in adapters. Include tests for behavior changes, including invalid inputs and failures where applicable.

Use reserved domains such as `example.com`, `example.test`, and `example.invalid` in examples and fixtures. Use infrastructure and credentials you control for deployment tests.
