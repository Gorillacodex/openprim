---
"@openprim/uploads": patch
---

- Object keys with `.` or `..` as a segment are refused.
- `checkStorageQuota` and `assertSizeLimit` refuse sizes that are negative or not a number.
- `parseImageDimensions` returns null for a JPEG with bytes it cannot place.
