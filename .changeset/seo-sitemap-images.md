---
"@openprim/seo": minor
---

Sitemap URL entries accept `images` (`{ loc }[]`, also through `buildUrlEntry(loc, { images })`). `renderUrlSet` writes each as `<image:image><image:loc>…</image:loc></image:image>` after the entry's `xhtml:link` alternates and declares the image sitemap namespace (`xmlns:image`) when any entry has images. More than 1000 images on one URL (`MAX_IMAGES_PER_URL`) throws `RangeError`. Output without images is unchanged.
