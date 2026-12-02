# Native D1 Content backup restore verification

1. Share immutable snapshot validation, current authority, destination hashing, ordered definition revisions, receipt, and event with the PostgreSQL callback.
2. Prepare bounded native preview and apply. Use exact content row and revision evidence, a compact SQLite entry write, and a current authorization contribution.
3. Qualify both exports on Miniflare D1 and the existing PostgreSQL lifecycle suite. Cover backed definition and entry data restore, null and omitted columns, larger entry sets, replay authorization revocation, stale destination and backup evidence, code ownership, and late-effect rollback.
4. Verify the corresponding authenticated PrimCMS preview, restore, and replay using the packed Content package.
5. Qualify live same-type parent recovery against the prospective graph on Miniflare and PostgreSQL. Exercise a cycle through an external ancestor, a simultaneous backed parent clear that makes the graph safe, and an ancestor change after preview and native preparation.
6. With two real PostgreSQL connections, pause restore after graph validation and attempt to change an ancestor into a cycle. Prove that the conflicting write waits on the held restore lock, the restored graph is safe, and the callback editor rejects the reciprocal edge. Keep transaction creation in the host.
