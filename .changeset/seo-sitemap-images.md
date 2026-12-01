---
"@openprim/seo": minor
---

Sitemap URL entries accept `images` (`{ loc }[]`, also through `buildUrlEntry(loc, { images })`). `renderUrlSet` writes each as `<image:image><image:loc>…</image:loc></image:image>` after the entry's `xhtml:link` alternates and declares the image sitemap namespace (`xmlns:image`) when any entry has images. Image locations containing characters forbidden in XML and entries exceeding 1000 images (`MAX_IMAGES_PER_URL`) throw `RangeError`. Output without images is unchanged.
