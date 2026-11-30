import assert from 'node:assert/strict'
import { connectInvoiceIssuer } from '@platform-modules/invoicing/issuers'
import { createMorningIssuerVerifier, MorningProvider } from '@platform-modules/invoicing/morning'
import { createMorningDocumentReader } from '@platform-modules/invoicing/morning/read'
import { prepareInvoiceDocument, issuePreparedInvoiceDocument, reconcilePreparedInvoiceDocument, getInvoiceDocument } from '@platform-modules/invoicing/documents'

/** Actual native issuer/document protocol, with external facts held independently by this offline HTTP source. */
export async function verifyOriginalMorningDocumentRecovery(db) {
  const baseUrl = 'https://sandbox.d.greeninvoice.co.il/api/v1', credentials = { apiUser: crypto.randomUUID(), apiPass: crypto.randomUUID() }
  const owner = { ownerRef: 'independent-morning-document-owner' }, requests = [], external = new Map()
  const keyring = { activeKeyId: 'original', keys: { original: btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))) } }
  let loseReply = true
  const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fetcher = async (input, init) => {
    const path = String(input), method = init?.method ?? 'GET'
    requests.push({ path, method })
    if (path === baseUrl + '/account/token') {
      assert.equal(method, 'POST')
      assert.deepEqual(JSON.parse(init.body), { id: credentials.apiUser, secret: credentials.apiPass })
      return response({ token: 'original-offline-native-bearer' })
    }
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer original-offline-native-bearer')
    if (path === baseUrl + '/documents') {
      assert.equal(method, 'POST')
      const data = JSON.parse(init.body)
      assert.equal(data.description, data.remarks)
      assert.equal(data.type, 320); assert.equal(data.currency, 'EUR'); assert.equal(data.lang, 'en')
      assert.equal(data.income[0].price, 24); assert.equal(data.payment[0].price, 24)
      assert.ok(!external.has(data.remarks), 'Original document must never be issued a second time')
      const id = crypto.randomUUID(), item = { id, type: data.type, currency: data.currency, amount: '24.00',
        remarks: data.remarks, description: data.description, number: 4201, url: { en: 'https://documents.fixture.example/' + id } }
      external.set(data.remarks, item)
      if (loseReply) { loseReply = false; throw new Error('Offline source committed but reply was lost') }
      return response(item)
    }
    if (path === baseUrl + '/documents/search') {
      assert.equal(method, 'POST')
      const query = JSON.parse(init.body), value = external.get(query.description)
      assert.deepEqual(query, { page: 1, pageSize: 50, description: value.remarks, type: [320] })
      return response({ page: 1, pageSize: 50, total: 1, pages: 1, from: 1, to: 1, items: [value] })
    }
    assert.equal(method, 'GET')
    const id = path.slice((baseUrl + '/documents/').length), item = [...external.values()].find(value => value.id === id)
    assert.ok(item)
    return response(item)
  }
  const issuer = await connectInvoiceIssuer(db, owner, keyring, createMorningIssuerVerifier({ baseUrl, fetch: fetcher }), {
    operationId: 'original-verified-morning', provider: 'morning', credentials, currencies: ['EUR'], languages: ['en'],
  })
  const prepared = await db.transaction(tx => prepareInvoiceDocument(tx, owner, { issuerId: issuer.id, sourceType: 'actual-offline-bank-payment',
    sourceId: crypto.randomUUID(), originalDocumentId: null, expectedTotalMinor: 2400n,
    document: { docType: 'invoice_receipt', lang: 'en', currency: 'EUR', customer: { name: 'Independent fixture buyer' },
      lineItems: [{ description: 'Original native purchase', quantity: 1, unitAmountMinor: 2400n, taxTreatment: 'exempt', vatRateBasisPoints: 0 }],
      payments: [{ method: 'bank_transfer', amountMinor: 2400n, currency: 'EUR', date: '2026-09-29', reference: 'independent-offline-payment-1' }] } }))
  const runtime = { keyring, provider: { name: 'morning', adapter: new MorningProvider({ baseUrl, fetch: fetcher }),
    reader: createMorningDocumentReader({ baseUrl, minorUnitDigits: { EUR: 2 }, fetch: fetcher }) } }
  const issued = await issuePreparedInvoiceDocument(db, owner, runtime, prepared.id)
  assert.equal(issued.document.state, 'reconciliation_required')
  assert.equal(external.size, 1)
  const beforeRead = requests.length
  const recovered = await reconcilePreparedInvoiceDocument(db, owner, runtime, prepared.id)
  assert.equal(recovered.state, 'issued')
  const original = [...external.values()][0]
  assert.deepEqual(recovered.result, { documentId: original.id, documentNumber: '4201', documentUrl: original.url.en })
  assert.deepEqual(requests.slice(beforeRead).map(value => [value.method, value.path]), [
    ['POST', baseUrl + '/account/token'], ['POST', baseUrl + '/documents/search'], ['GET', baseUrl + '/documents/' + original.id],
  ])
  const calls = requests.length
  assert.deepEqual(await reconcilePreparedInvoiceDocument(db, owner, runtime, prepared.id), recovered)
  assert.equal((await issuePreparedInvoiceDocument(db, owner, runtime, prepared.id)).document.state, 'issued')
  assert.equal(requests.length, calls)
  assert.equal(requests.filter(value => value.path === baseUrl + '/documents').length, 1)
  assert.equal(await getInvoiceDocument(db, { ownerRef: 'foreign-morning-owner' }, prepared.id), null)
  console.log('SMOKE PASS: original Morning public reader, actual native issuer token verification and lost issuance reply, bounded fresh GET recovery, unchanged original native source and zero repeated creates')
}
