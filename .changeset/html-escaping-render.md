---
"@openprim/util": minor
"@openprim/mail": minor
"@openprim/notifications": minor
---

Add `@openprim/util/template` with `render`, `renderHtml` and `escapeHtml`. `renderHtml` replaces `{{key}}` with the HTML-escaped value (`& < > " '`), so data such as a user-supplied name cannot inject markup into an HTML email. `render` stays for plain-text bodies and subjects. `@openprim/mail` and `@openprim/notifications` now re-export both from that one definition instead of each keeping a copy; `@openprim/mail` gains a dependency on `@openprim/util`.

**Behaviour change in `@openprim/notifications`:** `notify` now renders `template.html` with `renderHtml`, so markup inside `data` values arrives escaped in the HTML part. Put trusted markup in the template, not in `data`. `template.subject` and `template.body` are unchanged. Both renderers now ignore inherited properties of `data` (for example `{{constructor}}` renders empty).
