---
"@openprim/seo": minor
---

`buildRobotsTxt` accepts `groups`, per-agent groups (`{ userAgents, allow, disallow }`) written after the `User-agent: *` group, each after a blank line, and `comments`, lines written first as `# text`. A host can now give crawlers such as AI search or training bots their own rules. Line breaks, invalid crawler identifiers or rule paths, empty groups, and attempts to configure the wildcard group through `groups` throw `RangeError`. Without the new options the output is unchanged, except that a line break in `sitemapUrl` or `disallowPaths` now throws `RangeError` instead of being written into the file.
