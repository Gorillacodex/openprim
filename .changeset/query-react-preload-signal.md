---
"@openprim/query-react": patch
---

`createQueryPreloadTask` no longer makes every request abortable. Before, a request it had started was aborted when the last screen using the query closed, even if the query function never read `signal`. Moving from the only screen that showed a query to another one, while a link was refreshing it, sent the request twice. Now the request is aborted then only if the query function reads `signal`, as with any TanStack query. Clearing or disposing the preloader still cancels its own work.
