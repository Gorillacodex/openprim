import { startNativeProofDatabase } from './native-financial-proof-db.mjs'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { withTransactionIdentity } from '@platform-modules/db'
import {
  accountsDbSchema, openAccount, getAccountBalance, creditAccount, reverseAccountCredit,
  reserveAccountFunds, restoreAccountFunds, consumeAccountReservation,
  matureAccountCredits, assertAccountPayoutReady, setAccountStatus, pushAccountsSchema,
} from '@platform-modules/ledger/accounts'

const past = new Date('2020-01-01T00:00:00.000Z')
const future = new Date('2090-01-01T00:00:00.000Z')
const target = account => ({ accountId: account.id, ownerRef: account.ownerRef })
function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}


const harness = await startNativeProofDatabase(accountsDbSchema, pushAccountsSchema)
const { db, pool } = harness
const open = (purpose = 'seller', currency = 'USD', kind = 'cash') => db.transaction(tx => openAccount(tx, { ownerRef: crypto.randomUUID(), purpose, currency, kind }))
const inputFor = (account, amountMinor = 100n, matureAt = past, withdrawableAt = past) => ({
  ...target(account), operationId: crypto.randomUUID(), amountMinor, currency: account.currency,
  sourceType: 'sale', sourceId: crypto.randomUUID(), matureAt, withdrawableAt,
})
const earn = (account, amountMinor = 100n, matureAt = past, withdrawableAt = past) => db.transaction(tx => creditAccount(tx, inputFor(account, amountMinor, matureAt, withdrawableAt)))
const spending = (account, amountMinor, use = 'purchase') => ({ ...target(account), operationId: crypto.randomUUID(), amountMinor, currency: account.currency, use })
const balance = account => getAccountBalance(db, target(account))

/** Prove actual PostgreSQL blocking, not Promise.all over a single connection. */
async function raceOnAccount(firstEffect, secondEffect) {
  const connections = []
  try {
    const connectionA = await pool.connect()
    connections.push(connectionA)
    const connectionB = await pool.connect()
    connections.push(connectionB)
    const a = withTransactionIdentity(drizzle(connectionA, { schema: accountsDbSchema }))
    const b = withTransactionIdentity(drizzle(connectionB, { schema: accountsDbSchema }))
    const firstPid = (await connectionA.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
    const secondPid = (await connectionB.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
    assert.notEqual(firstPid, secondPid)
    const ready = deferred(), release = deferred()
    let second
    const first = a.transaction(async tx => {
      const result = await firstEffect(tx)
      ready.resolve()
      await release.promise
      return result
    })
    try {
      await Promise.race([ready.promise, first.then(() => { throw new Error('First transaction completed without announcing its lock') })])
      second = b.transaction(secondEffect).then(value => ({ ok: true, value }), error => ({ ok: false, error }))
      const deadline = performance.now() + 5000
      let observed = false
      while (performance.now() < deadline) {
        const blockers = (await pool.query('SELECT pg_blocking_pids($1) AS blockers', [secondPid])).rows[0].blockers
        if (blockers.includes(firstPid)) { observed = true; break }
        await delay(10)
      }
      assert.equal(observed, true, 'The second real connection must block on the first account operation')
      release.resolve()
      return { first: await first, second: await second }
    } finally {
      release.resolve()
      await Promise.allSettled([first, ...(second ? [second] : [])])
    }
  } finally { for (const connection of connections) connection.release() }
}

try {
  const identity = { ownerRef: 'concurrent-seller', purpose: 'seller', currency: 'USD', kind: 'cash' }
  const opened = await raceOnAccount(tx => openAccount(tx, identity), tx => openAccount(tx, identity))
  assert.equal(opened.second.ok, true)
  assert.equal(opened.first.id, opened.second.value.id)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM ledger_account WHERE owner_ref=$1', [identity.ownerRef])).rows[0].n, 1)

  const account = await open(); await earn(account)
  const spendRace = await raceOnAccount(tx => reserveAccountFunds(tx, spending(account, 60n)), tx => reserveAccountFunds(tx, spending(account, 60n)))
  assert.equal(spendRace.second.ok, false)
  assert.equal(spendRace.second.error.code, 'ACCOUNT_INSUFFICIENT_FUNDS')
  assert.equal((await balance(account)).maturedMinor, 40n)

  const pending = await open(); const pendingCredit = await earn(pending, 100n, future)
  await pool.query('UPDATE ledger_entry_vesting SET mature_at=$1 WHERE entry_id=$2', [past, pendingCredit.id])
  const refundInput = { ...target(pending), creditId: pendingCredit.id, operationId: 'refund-pending', amountMinor: 40n, currency: 'USD' }
  const maturityRace = await raceOnAccount(tx => reverseAccountCredit(tx, refundInput), tx => matureAccountCredits(tx, target(pending), 10))
  assert.equal(maturityRace.second.ok, true)
  assert.deepEqual(maturityRace.second.value, { processed: 1, remainingDue: false })
  assert.equal((await balance(pending)).maturedMinor, 60n)
  assert.equal((await balance(pending)).pendingMinor, 0n)

  const matured = await open(); const futureCredit = await earn(matured, 100n, future)
  await pool.query('UPDATE ledger_entry_vesting SET mature_at=$1 WHERE entry_id=$2', [past, futureCredit.id])
  const reverseRace = await raceOnAccount(tx => matureAccountCredits(tx, target(matured), 10), tx => reverseAccountCredit(tx, { ...target(matured), creditId: futureCredit.id, operationId: 'refund-matured', amountMinor: 40n, currency: 'USD' }))
  assert.equal(reverseRace.second.ok, true)
  assert.equal((await balance(matured)).maturedMinor, 60n)
  assert.equal((await balance(matured)).pendingMinor, 0n)

  const restored = await open(); await earn(restored)
  const reservation = await db.transaction(tx => reserveAccountFunds(tx, spending(restored, 100n)))
  const restoration = operationId => ({ ...target(restored), reservationId: reservation.id, operationId, amountMinor: 60n, currency: 'USD' })
  const restoreRace = await raceOnAccount(tx => restoreAccountFunds(tx, restoration('restore-a')), tx => restoreAccountFunds(tx, restoration('restore-b')))
  assert.equal(restoreRace.second.ok, false)
  assert.equal(restoreRace.second.error.code, 'ACCOUNT_RESTORE_EXCEEDS_RESERVATION')
  assert.equal((await balance(restored)).maturedMinor, 60n)
  assert.equal((await balance(restored)).lifetimeEarnedMinor, 100n)

  const frozen = await open(); await earn(frozen)
  const freezeRace = await raceOnAccount(tx => setAccountStatus(tx, target(frozen), 'frozen'), tx => reserveAccountFunds(tx, spending(frozen, 10n)))
  assert.equal(freezeRace.second.ok, false)
  assert.equal(freezeRace.second.error.code, 'ACCOUNT_FROZEN')
  assert.equal((await balance(frozen)).maturedMinor, 100n)

  const payable = await open(); const eligible = await earn(payable)
  const payout = await db.transaction(tx => reserveAccountFunds(tx, spending(payable, 100n, 'payout')))
  await earn(payable, 50n, past, null)
  const readyRace = await raceOnAccount(tx => reverseAccountCredit(tx, { ...target(payable), creditId: eligible.id, operationId: 'refund-before-send', amountMinor: 50n, currency: 'USD' }), tx => assertAccountPayoutReady(tx, target(payable), payout.id))
  assert.equal(readyRace.second.ok, false)
  assert.equal(readyRace.second.error.code, 'ACCOUNT_FUNDS_CHANGED')
  assert.equal((await balance(payable)).carriedDebtMinor, 0n)

  const credit = await open('referral', 'JPY', 'credit'); await earn(credit, 1400n)
  await assert.rejects(db.transaction(tx => reserveAccountFunds(tx, spending(credit, 1n, 'payout'))), { code: 'ACCOUNT_CREDIT_CASHOUT' })
  const used = await db.transaction(tx => reserveAccountFunds(tx, spending(credit, 400n)))
  await db.transaction(tx => consumeAccountReservation(tx, target(credit), used.id))
  const usd = await open('referral', 'USD', 'credit')
  assert.equal((await balance(credit)).maturedMinor, 1000n)
  assert.equal((await balance(usd)).maturedMinor, 0n)
  await assert.rejects(getAccountBalance(db, { accountId: credit.id, ownerRef: 'foreign' }), { code: 'ACCOUNT_NOT_FOUND' })
  console.log('SMOKE PASS: ledger/accounts public-entrypoint composition, seven observed two-connection PostgreSQL interleavings, currency/purpose isolation and store-credit cashout refusal')
} finally { await harness.stop() }
