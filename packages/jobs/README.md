# Jobs

The root entrypoint provides a typed Standard Schema job registry. Host queue adapters live
at `/cf-queues`, `/do-runner`, `/outbox` and `/db-poll`. Domain handlers own idempotency and
provider interactions; this package does not turn a retried external call into exactly-once
delivery or authenticate HTTP requests.

## Optional database leases

`@platform-modules/jobs/db-poll/leases` composes the existing native database poller with
renewable worker ownership and expired-attempt recovery. Register `leasedJobsSchema`, install
the original jobs table, then run `pushJobLeasesSchema` during explicit database setup.
It adds only `job_lease`; original job storage and old entrypoints are unchanged. Imports of
only `/db-poll` do not include the optional lease runtime.

Claim with `claimJobLeases(tx, {workerId, limit, leaseSeconds})` in an authentic Platform
transaction. It returns each actual native job plus its token, worker identity and expiry.
Run the handler only AFTER that transaction commits. Renew using `renewJobLease` while work
is active. Complete with `completeLeasedJob` or report a known safe code to `failLeasedJob`,
each in a new authentic transaction. Failure uses the original poller's attempt counting,
backoff and failure limit. Lease duration is5..3600seconds and batch limit1..100.

The worker must retain the ORIGINAL job/token/worker tuple. Do not treat a worker name alone
as authority after restart. A stale, expired or replaced token produces `JOB_LEASE_LOST`;
it cannot complete, retry or revive another attempt. Repeated completion/failure with a
released tuple is also lost. Renewal cannot shorten its current valid expiry.

Use `recoverExpiredJobLeases(tx,{limit})` to charge an abandoned attempt through native
failure/retry. Recovery preserves backoff rather than immediately retrying indefinitely.
It skips actually locked jobs and ignores processing rows that have no lease. The host must
consistently use leased APIs for leased work; unguarded legacy completion is not a supported
concurrent ownership mechanism. Existing unleased consumers remain unchanged.

Lease expiry does NOT cancel an already-running provider call. Handlers must keep their
original source/provider idempotency keys and reconcile uncertain outcomes through their
native owners. Losing a lease means stop dispatching further work and do not mark that old
attempt complete. The host's timer/connection/worker lifecycle remains explicit and must
be tested independently. No provider call belongs inside the job claim transaction.

Inputs are copied before awaits. Job rows claimed here require finite native dates,
attempts below the configured maximum, and maxAttempts1..32. Failure codes accept only
bounded uppercase identifiers; raw errors, payloads and credentials are never copied into
lease error messages. Unknown persistence failures become `JOB_LEASE_INTEGRITY`; do not
catch a failed nested effect inside an outer transaction and attempt to commit other work.

The root registry retains its documented malformed-message acknowledgement semantics.
A worker requiring durable failure visibility should validate its known envelope before
registry dispatch, rather than infer success solely because a malformed dispatch returned.
The lease capability does not silently change that existing registry contract.

## Explicit review of a terminal failure

`retryFailedJob(tx, { jobId, expectedAttempts })` from `/db-poll/leases` queues the same
failed job for exactly one further attempt. Keep the actual observed attempt count and
check operator authority first. It preserves original payload/ID and failure history and
does not run a handler, reset attempts or revive a stale lease. Normal automatic backoff
and current worker fencing are unchanged. Missing/currently nonfailed jobs return null;
a later failure with a different attempt count is a conflict. At32 lifetime attempts, the
explicit retry limit fails closed. Investigate the original source instead of resetting it.
Pass the host's real transaction when an atomic administrator audit is required.
