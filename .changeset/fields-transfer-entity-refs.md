---
"@openprim/fields": patch
---

Native Fields export lists each immutable group version once when a pinned clone source is also pinned directly by exported values, including a source group whose current definition was deleted, so the manifest parses on import. Import remapping reads and writes entity and relationship values in their stored `{ entityType, id }` shape; the host remapper still receives and returns `{ entityType, entityId }`.
