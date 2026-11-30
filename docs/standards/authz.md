# Authorization

Apply these rules to endpoints and module operations that act on resources owned by users or tenants.

## A1. Check every input variant

Check the actor’s ownership or permissions in every branch of a discriminated union. Include a foreign-owner test for each branch.

## A2. Authorize every access

Check the resource and its owning scope on each read or mutation. A random identifier is insufficient authorization. Recheck ownership when resolving a parent or following a reference.

## A3. Scope updates by actor

Include the authorized actor or tenant in the predicates of adoption and binding updates. Inspect the affected row count before returning success.

## A4. Authorize before effects

Validate and authorize the request before writing data, dispatching work, or calling an external provider. Where access can change concurrently, enforce the authorization in the write or transaction.

## A5. Avoid disclosing resource existence

Use the same response for absent and unauthorized resources where a caller could use the difference to enumerate objects. Validate malformed IDs before querying.

## A6. Apply visibility in the query

Use a shared query predicate for every public read path, including related items and secondary listings. Apply visibility before pagination.

## Conformance

Test foreign ownership, missing records, and invalid identifiers. Preserve audited authorization logic and its regression tests when moving code.
