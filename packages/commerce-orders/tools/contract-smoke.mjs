import assert from 'node:assert/strict'
import * as contract from '@platform-modules/commerce-orders/contract'
import * as root from '@platform-modules/commerce-orders'
import * as returns from '@platform-modules/commerce-orders/returns'

const original = { ...root, ...returns }
assert.equal(contract.ORDER_STATUSES, root.ORDER_STATUSES)
assert.equal(contract.isOrderStatus, root.isOrderStatus)
for (const key of Object.keys(contract).filter(key => key.startsWith('is'))) assert.equal(contract[key], original[key])
for (const status of root.ORDER_STATUSES) assert.equal(contract.isOrderStatus(status), true)
assert.equal(contract.isOrderStatus('invented'), false)
assert.equal(contract.isOrderNotFoundError(new root.OrderNotFoundError('example')), true)
assert.equal(contract.isReturnTransitionError(new returns.ReturnTransitionError({ from: 'rejected', command: 'approve' })), true)
console.log('SMOKE PASS: orders/contract compiled public identity, original status and structural guards shared with root/returns')
