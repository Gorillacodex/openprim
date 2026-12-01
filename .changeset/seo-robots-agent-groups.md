---
"@openprim/seo": minor
---

`buildRobotsTxt` accepts `groups`, per-agent groups (`{ userAgents, allow, disallow }`) written after the `User-agent: *` group, each after a blank line, and `comments`, lines written first as `# text`. A host can now give crawlers such as AI search or training bots their own rules. A value containing a line break, a group without user agents or rules, and a group naming `*` throw `RangeError`. Without the new options the output is unchanged, except that a line break in `sitemapUrl` or `disallowPaths` now throws `RangeError` instead of being written into the file.
