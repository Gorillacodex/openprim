---
"@openprim/fields": patch
---

`previewFieldBlockChange` now validates a patched template before it issues an impact token, and accepts the host's code blocks as an optional fourth argument, `{ codeBlocks }`. Pass the same code blocks you pass to `applyFieldBlockChange`. Without them, a template that nests a code block not stored in `field_block_definitions` is rejected with a `validation` error ("block template references missing definition"), where earlier versions previewed it without validating the template.
