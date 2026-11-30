import assert from 'node:assert/strict'
import { createPgliteClient } from '@platform-modules/db/pglite'
import { pushSchema as catalogSchema, getProductById } from '@platform-modules/commerce-catalog'
import { pushSchema as inventorySchema, reserve } from '@platform-modules/commerce-inventory'
import { applyAsVendor, approveVendor, pushSchema as marketplaceSchema } from '@platform-modules/commerce-marketplace'
import { createVendorListing, getVendorListing, updateVendorListing, marketplaceListingDbSchema } from '@platform-modules/commerce-marketplace/listings'

const db = createPgliteClient({ schema: marketplaceListingDbSchema })
try {
  await catalogSchema(db); await inventorySchema(db); await marketplaceSchema(db)
  const owner = { userId: crypto.randomUUID() }, other = { userId: crypto.randomUUID() }
  for (const actor of [owner, other]) {
    const seller = await db.transaction(tx => applyAsVendor(tx, { ownerUserId: actor.userId, name: 'Smoke seller' }))
    await db.transaction(tx => approveVendor(tx, seller.id, { isAdmin: true }))
  }
  const product = await db.transaction(tx => createVendorListing(tx, owner, {
    product: { kind: 'physical', title: 'Independent listing', slug: 'independent-listing', status: 'active' },
    variants: [{ sku: 'ONE', status: 'active', attributes: { size: 'M' }, quantityTotal: 5,
      prices: [{ currency: 'JPY', amount: 1400n, priceMode: 'inclusive' }] }],
  }))
  const skuId = product.product.variants[0].id
  assert.equal(product.inventory[0].quantityTotal, 5)
  await assert.rejects(getVendorListing(db, other, product.product.id), { code: 'VENDOR_PRODUCT_NOT_FOUND' })
  await assert.rejects(db.transaction(tx => updateVendorListing(tx, other, product.product.id, { patch: { title: 'Foreign' } })), { code: 'VENDOR_PRODUCT_NOT_FOUND' })
  await db.transaction(tx => reserve(tx, { skuId, qty: 3, holderRef: 'smoke-buyer', now: new Date() }))
  await assert.rejects(db.transaction(tx => updateVendorListing(tx, owner, product.product.id, {
    patch: { title: 'Must roll back' }, variants: [{ ...product.product.variants[0], quantityTotal: 2 }],
  })), { code: 'INVENTORY_VALIDATION' })
  assert.deepEqual(await getVendorListing(db, owner, product.product.id), product)
  const archived = await db.transaction(tx => updateVendorListing(tx, owner, product.product.id, {
    patch: { status: 'archived' }, variants: [],
  }))
  assert.equal(archived.product.variants[0].id, skuId)
  assert.equal(archived.product.variants[0].status, 'archived')
  assert.deepEqual(archived.inventory, product.inventory)
  assert.equal(await getProductById(db, product.product.id, { audience: 'public' }), null)
  console.log('SMOKE PASS: commerce-marketplace/listings + commerce-catalog/variants + commerce-inventory/ownership, independent public-entrypoint composition')
} finally { await db.$client.close() }
