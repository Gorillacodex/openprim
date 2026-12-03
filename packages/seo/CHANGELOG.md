# @openprim/seo

## 0.2.0

### Minor Changes

- a5751e8: `buildHrefLangs` now declares the same `x-default` for every locale of a page, as Google expects. **Behaviour change:** `x-default` used to point at the `current` locale's URL; it now points at `locales[0]`, or at the locale passed as the new optional fourth argument `{ xDefault }`. The `current` argument no longer affects the result and is kept only for compatibility.
- 30abce6: `buildRobotsTxt` accepts `groups`, per-agent groups (`{ userAgents, allow, disallow }`) written after the `User-agent: *` group, each after a blank line, and `comments`, lines written first as `# text`. A host can now give crawlers such as AI search or training bots their own rules. Line breaks, invalid crawler identifiers or rule paths, empty groups, and attempts to configure the wildcard group through `groups` throw `RangeError`. Without the new options the output is unchanged, except that a line break in `sitemapUrl` or `disallowPaths` now throws `RangeError` instead of being written into the file.
- f3c6eb6: Sitemap URL entries accept `images` (`{ loc }[]`, also through `buildUrlEntry(loc, { images })`). `renderUrlSet` writes each as `<image:image><image:loc>…</image:loc></image:image>` after the entry's `xhtml:link` alternates and declares the image sitemap namespace (`xmlns:image`) when any entry has images. Image locations containing characters forbidden in XML and entries exceeding 1000 images (`MAX_IMAGES_PER_URL`) throw `RangeError`. Output without images is unchanged.

## 0.1.0

- Initial npm release under the `@openprim` scope.

## Before the npm release

### 0.0.1

#### Patch Changes

- d72b1ba: Initial publish — first versioned release.
