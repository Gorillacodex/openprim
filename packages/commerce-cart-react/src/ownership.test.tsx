import { StrictMode, useLayoutEffect, type ReactNode } from 'react'
import { act, render, renderHook, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { cartReduce, type CartAction } from '@platform-modules/commerce-cart'
import type { OwnedCart, OwnedCartMutation, OwnedCartScope } from '@platform-modules/commerce-cart/ownership'
import { OwnedCartProvider, useOwnedCart, reviveOwnedCart, OwnedCartBindingError, isOwnedCartBindingError,
  type OwnedCartBrowserClient } from './ownership.js'

const ID = '11111111-1111-4111-8111-111111111111'
const LINE = '22222222-2222-4222-8222-222222222222'
const SKU = '33333333-3333-4333-8333-333333333333'
const scope: OwnedCartScope = { ownerRef: 'authenticated-owner', scopeKey: 'selected-market', currency: 'USD' }
function data(revision = 1, qty = 1): OwnedCart {
  return { ...scope, revision, cart: { id: ID, currency: 'USD', subtotal: 101n * BigInt(qty),
    lines: [{ lineId: LINE, variantId: SKU, qty, price: { amount: 101n, currency: 'USD', priceMode: 'exclusive' }, vendorId: 'seller-a' }] } }
}
function command(operationId = 'original') {
  return { operationId, action: { type: 'setQty' as const, lineId: LINE, qty: 2 } }
}
function wire(value: unknown): unknown { return JSON.parse(JSON.stringify(value, (_key, item: unknown) => typeof item === 'bigint' ? item.toString() : item)) }
function client() { return { read: vi.fn(async (): Promise<unknown> => wire(data())), mutate: vi.fn(async (_input: OwnedCartMutation): Promise<unknown> => wire(data(2, 2))) } }
function setup(transport: OwnedCartBrowserClient, initialData: OwnedCart | null | undefined = data()) {
  return renderHook(useOwnedCart, { wrapper: ({ children }) => <OwnedCartProvider client={transport} scope={scope} initialData={initialData}>{children}</OwnedCartProvider> })
}
function Controls() {
  const state = useOwnedCart()
  return <section aria-label="Owned cart"><output aria-label="Total">{state.data?.cart.subtotal.toString() ?? 'absent'}</output>
    <button disabled={!state.canMutate} onClick={() => { void state.mutate(command()) }}>Update quantity</button>
    <button disabled={state.busy} onClick={() => { void state.refresh() }}>Refresh</button>
    <p role="status">{state.busy ? 'Working' : state.needsRefresh ? 'Refresh required' : 'Current'}</p></section>
}

describe('owned-cart browser seam', () => {
  it('revives the original cart without changing money or configured empty-scope semantics', () => {
    const source = data()
    expect(reviveOwnedCart(wire(source))).toEqual(source)
    const revived = reviveOwnedCart(source)
    revived.cart.lines[0]!.qty = 9
    expect(source.cart.lines[0]!.qty).toBe(1)
    const empty = { ...source, cart: cartReduce(source.cart, { type: 'clear' }) }
    expect(reviveOwnedCart(wire(empty))).toEqual(empty)
    expect(empty.currency).toBe('USD'); expect(empty.cart.currency).toBe('')
  })
  it('rejects invalid IDs, revisions, exact native totals, sparse data, currencies and oversized amounts', () => {
    const value = data()
    const malformed = [null, { ...value, revision: 0 }, { ...value, revision: 2147483648 },
      { ...value, currency: 'EUR' }, { ...value, ownerRef: '' }, { ...value, scopeKey: 'bad:key' },
      { ...value, cart: { ...value.cart, id: 'not-id' } }, { ...value, cart: { ...value.cart, subtotal: '1' } },
      { ...value, cart: { ...value.cart, lines: new Array(1) } },
      { ...value, cart: { ...value.cart, lines: [value.cart.lines[0], value.cart.lines[0]] } },
      { ...value, cart: { ...value.cart, subtotal: Number.MAX_SAFE_INTEGER + 1 } },
      { ...value, cart: { ...value.cart, subtotal: '9'.repeat(10000) } },
      { ...value, cart: { ...value.cart, subtotal: '01' } },
    ]
    for (const input of malformed) expect(() => reviveOwnedCart(input)).toThrow(OwnedCartBindingError)
  })
  it('rejects raw prototype/accessor and UTF-8 budget abuse before parser effects', () => {
    const value = data()
    let invoked = 0
    const accessor = Object.defineProperty({ ...value }, 'hidden', { enumerable: true, get() { invoked++; return 1 } })
    expect(() => reviveOwnedCart(accessor)).toThrow(OwnedCartBindingError)
    expect(invoked).toBe(0)
    expect(() => reviveOwnedCart(Object.assign(Object.create({ admin: true }), value))).toThrow(OwnedCartBindingError)
    expect(() => reviveOwnedCart({ ...value, ignored: Array.from({ length: 24 }, () => '界'.repeat(8192)) })).toThrow(OwnedCartBindingError)
    expect(() => reviveOwnedCart(JSON.parse('{"__proto__":{"admin":true}}'))).toThrow(OwnedCartBindingError)
  })
  it('renders SSR and StrictMode seeds without automatic reads, writes or browser storage', () => {
    const transport = client()
    const html = renderToString(<StrictMode><OwnedCartProvider client={transport} scope={scope} initialData={data()}><Controls /></OwnedCartProvider></StrictMode>)
    expect(html).toContain('101'); expect(html).toContain('Update quantity')
    render(<StrictMode><OwnedCartProvider client={transport} scope={scope} initialData={data()}><Controls /></OwnedCartProvider></StrictMode>)
    expect(screen.getByRole('button', { name: 'Update quantity' }).hasAttribute('disabled')).toBe(false)
    expect(transport.read).not.toHaveBeenCalled(); expect(transport.mutate).not.toHaveBeenCalled()
  })
  it('requires an explicit read when no seed exists but accepts a verified absent cart', async () => {
    const transport = client()
    const { result } = renderHook(useOwnedCart, { wrapper: ({ children }) => <OwnedCartProvider client={transport} scope={scope}>{children}</OwnedCartProvider> })
    expect(result.current.canMutate).toBe(false)
    expect(transport.read).not.toHaveBeenCalled()
    await act(async () => { await result.current.mutate(command()) })
    expect(transport.mutate).not.toHaveBeenCalled()
    transport.read.mockResolvedValueOnce(null)
    await act(async () => { await result.current.refresh() })
    expect(result.current.data).toBeNull(); expect(result.current.canMutate).toBe(true)
    const action: CartAction = { type: 'addLine', variantId: SKU, qty: 1, price: { amount: 101n, currency: 'USD', priceMode: 'exclusive' }, vendorId: 'seller-a' }
    transport.mutate.mockResolvedValueOnce(wire(data()))
    await act(async () => { await result.current.mutate({ operationId: 'first', action }) })
    expect(transport.mutate).toHaveBeenCalledWith({ operationId: 'first', expectedRevision: 0, action })
  })
  it('captures the original revision/action before awaiting and never optimistically changes the cart', async () => {
    let resolve!: (value: unknown) => void
    const transport = client(); transport.mutate.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const { result } = setup(transport), input = command()
    let pending!: Promise<OwnedCart | null>
    act(() => { pending = result.current.mutate(input); input.action.qty = 8; input.operationId = 'changed' })
    expect(result.current.data?.cart.subtotal).toBe(101n)
    expect(result.current.busy).toBe(true); expect(result.current.canMutate).toBe(false)
    expect(transport.mutate).toHaveBeenCalledWith({ operationId: 'original', expectedRevision: 1, action: { type: 'setQty', lineId: LINE, qty: 2 } })
    await act(async () => { resolve(wire(data(2, 2))); await pending })
    expect(result.current.data?.cart.subtotal).toBe(202n); expect(result.current.pendingOperationId).toBeNull()
  })
  it('does not queue another edit or refresh while a call is in flight', async () => {
    let resolve!: (value: unknown) => void
    const transport = client(); transport.mutate.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const { result } = setup(transport)
    act(() => { void result.current.mutate(command()); void result.current.mutate(command('duplicate')); void result.current.refresh() })
    expect(transport.mutate).toHaveBeenCalledTimes(1); expect(transport.read).not.toHaveBeenCalled()
    await act(async () => { resolve(wire(data(2, 2))) })
    expect(result.current.busy).toBe(false)
  })
  it('retains the exact pending request through unknown failure, a newer read and explicit retry', async () => {
    const transport = client(); transport.mutate.mockRejectedValueOnce(new Error('private backend details'))
    const { result } = setup(transport)
    await act(async () => { await result.current.mutate(command()) })
    expect(result.current.error?.message).toBe('OWNED_CART_BINDING_TRANSPORT')
    expect(result.current.pendingOperationId).toBe('original'); expect(result.current.needsRefresh).toBe(true)
    await act(async () => { await result.current.mutate(command('different')) })
    expect(transport.mutate).toHaveBeenCalledTimes(1)
    transport.read.mockResolvedValueOnce(wire(data(3, 5)))
    await act(async () => { await result.current.refresh() })
    expect(result.current.data?.revision).toBe(3); expect(result.current.canMutate).toBe(false)
    transport.mutate.mockResolvedValueOnce(wire(data(3, 5)))
    await act(async () => { await result.current.retry() })
    expect(transport.mutate.mock.calls[1]![0]).toEqual(transport.mutate.mock.calls[0]![0])
    expect(transport.mutate.mock.calls[1]![0].expectedRevision).toBe(1)
    expect(result.current.pendingOperationId).toBeNull(); expect(result.current.canMutate).toBe(true)
  })
  it('keeps the internal retry original even when the transport mutates its received request', async () => {
    const transport = client()
    transport.mutate.mockImplementationOnce(async input => {
      input.operationId = 'transport-mutated'
      input.expectedRevision = 999
      if (input.action.type === 'setQty') input.action.qty = 99
      throw new Error('lost response')
    })
    const { result } = setup(transport)
    await act(async () => { await result.current.mutate(command()) })
    expect(result.current.pendingOperationId).toBe('original')
    await act(async () => { await result.current.retry() })
    expect(transport.mutate).toHaveBeenCalledTimes(1)
    transport.read.mockResolvedValueOnce(wire(data(2, 2)))
    await act(async () => { await result.current.refresh() })
    transport.mutate.mockResolvedValueOnce(wire(data(2, 2)))
    await act(async () => { await result.current.retry() })
    expect(transport.mutate.mock.calls[1]![0]).toEqual({ operationId: 'original', expectedRevision: 1,
      action: { type: 'setQty', lineId: LINE, qty: 2 } })
  })

  it('rejects accessor-backed or extra named array entries without invoking them', () => {
    let invoked = 0
    const source = data(), lines = [source.cart.lines[0]]
    Object.defineProperty(lines, '0', { enumerable: true, configurable: true, get() { invoked++; return source.cart.lines[0] } })
    expect(() => reviveOwnedCart({ ...source, cart: { ...source.cart, lines } })).toThrow(OwnedCartBindingError)
    expect(invoked).toBe(0)
    expect(() => reviveOwnedCart({ ...source, cart: { ...source.cart, lines: Object.assign([...source.cart.lines], { ignored: true }) } })).toThrow(OwnedCartBindingError)
  })

  it('does not mistake an unchanged read revision for acknowledgement of a new mutation', async () => {
    const transport = client()
    transport.mutate.mockResolvedValueOnce(wire(data(1, 1)))
    const { result } = setup(transport)
    await act(async () => { await result.current.mutate(command()) })
    expect(result.current.error?.code).toBe('OWNED_CART_BINDING_INVALID_WIRE')
    expect(result.current.data?.revision).toBe(1)
    expect(result.current.pendingOperationId).toBe('original')
    expect(result.current.needsRefresh).toBe(true)
    transport.read.mockResolvedValueOnce(wire(data(2, 2)))
    await act(async () => { await result.current.refresh() })
    transport.mutate.mockResolvedValueOnce(wire(data(3, 3)))
    await act(async () => { await result.current.retry() })
    expect(transport.mutate.mock.calls[1]![0].expectedRevision).toBe(1)
    expect(result.current.data?.revision).toBe(3)
    expect(result.current.pendingOperationId).toBeNull()
  })

  it('treats definitive native conflict differently from uncertainty without retrying automatically', async () => {
    const transport = client(); transport.mutate.mockRejectedValueOnce(new OwnedCartBindingError('OWNED_CART_BINDING_CONFLICT'))
    const { result } = setup(transport)
    await act(async () => { await result.current.mutate(command()) })
    expect(result.current.pendingOperationId).toBeNull(); expect(result.current.needsRefresh).toBe(true)
    transport.read.mockResolvedValueOnce(wire(data(2, 4)))
    await act(async () => { await result.current.refresh() })
    transport.mutate.mockResolvedValueOnce(wire(data(3, 2)))
    await act(async () => { await result.current.mutate(command('new-explicit-operation')) })
    expect(transport.mutate.mock.calls[1]![0]).toEqual({ ...command('new-explicit-operation'), expectedRevision: 2 })
  })
  it('keeps initial ambiguous creation recoverable without knowing a cart ID', async () => {
    const transport = client(); transport.mutate.mockRejectedValueOnce(new Error('unknown'))
    const { result } = setup(transport, null)
    const action: CartAction = { type: 'addLine', variantId: SKU, qty: 1, price: { amount: 101n, currency: 'USD', priceMode: 'exclusive' } }
    await act(async () => { await result.current.mutate({ operationId: 'initial', action }) })
    transport.read.mockResolvedValueOnce(wire(data()))
    await act(async () => { await result.current.refresh() })
    transport.mutate.mockResolvedValueOnce(wire(data()))
    await act(async () => { await result.current.retry() })
    expect(transport.mutate.mock.calls[1]![0].expectedRevision).toBe(0)
    expect(transport.mutate.mock.calls[1]![0].operationId).toBe('initial')
    expect(result.current.data?.revision).toBe(1)
  })
  it('rejects inconsistent equal-revision, downgraded, foreign and disappearing source responses', async () => {
    const transport = client(), original = data(3, 3)
    const { result } = setup(transport, original)
    for (const response of [data(3, 9), data(2, 2), { ...data(4, 4), ownerRef: 'other-owner' },
      { ...data(4, 4), cart: { ...data(4, 4).cart, id: crypto.randomUUID() } }, null]) {
      transport.read.mockResolvedValueOnce(wire(response))
      await act(async () => { await result.current.refresh() })
      expect(result.current.error?.code).toBe('OWNED_CART_BINDING_INVALID_WIRE')
      expect(result.current.data).toEqual(original)
    }
  })
  it('permits stable line reordering at the same revision and actual native updates at newer revisions', async () => {
    const original = data(), second = { ...original.cart.lines[0]!, lineId: crypto.randomUUID(), variantId: crypto.randomUUID() }
    original.cart = { ...original.cart, lines: [...original.cart.lines, second], subtotal: 202n }
    const transport = client(), { result } = setup(transport, original)
    transport.read.mockResolvedValueOnce(wire({ ...original, cart: { ...original.cart, lines: [...original.cart.lines].reverse() } }))
    await act(async () => { await result.current.refresh() })
    expect(result.current.error).toBeNull()
    const emptied = { ...original, revision: 2, cart: cartReduce(original.cart, { type: 'clear' }) }
    transport.read.mockResolvedValueOnce(wire(emptied))
    await act(async () => { await result.current.refresh() })
    expect(result.current.data).toEqual(emptied)
  })
  it('does not expose a prior owner while a late original result resolves', async () => {
    let resolve!: (value: unknown) => void
    const transport = client(); transport.mutate.mockImplementationOnce(() => new Promise(done => { resolve = done }))
    function Hook() { const value = useOwnedCart(); return <output aria-label="Owner">{value.data?.ownerRef ?? 'absent'}</output> }
    let current!: ReturnType<typeof useOwnedCart>
    function Capture() { current = useOwnedCart(); return <Hook /> }
    const view = render(<OwnedCartProvider client={transport} scope={scope} initialData={data()}><Capture /></OwnedCartProvider>)
    act(() => { void current.mutate(command()) })
    view.rerender(<OwnedCartProvider client={transport} scope={{ ...scope, ownerRef: 'next-owner' }} initialData={null}><Capture /></OwnedCartProvider>)
    expect(screen.getByLabelText('Owner').textContent).toBe('absent')
    await act(async () => { resolve(wire(data(2, 2))) })
    expect(screen.getByLabelText('Owner').textContent).toBe('absent')
    expect(current.pendingOperationId).toBeNull()
  })
  it('blocks replacement-client mutations before passive effects and requires read before a new action', async () => {
    const first = client(), second = client()
    let current!: ReturnType<typeof useOwnedCart>
    function Child({ replacement }: { replacement: boolean }) {
      current = useOwnedCart()
      useLayoutEffect(() => { if (replacement) void current.mutate(command()) }, [replacement])
      return null
    }
    const view = render(<OwnedCartProvider client={first} scope={scope} initialData={data()}><Child replacement={false} /></OwnedCartProvider>)
    view.rerender(<OwnedCartProvider client={second} scope={scope} initialData={data()}><Child replacement /></OwnedCartProvider>)
    expect(second.mutate).not.toHaveBeenCalled(); expect(current.needsRefresh).toBe(true)
    await act(async () => { await current.refresh() })
    await act(async () => { await current.mutate(command()) })
    expect(second.mutate).toHaveBeenCalledTimes(1)
  })
  it('keeps consumer-mutated snapshots away from internal recovery state and captures typed command fields', async () => {
    const transport = client(), { result } = setup(transport)
    result.current.data!.revision = 100
    result.current.data!.cart.lines[0]!.qty = 50
    await act(async () => { await result.current.mutate(command()) })
    expect(transport.mutate.mock.calls[0]![0].expectedRevision).toBe(1)
    const wrong = { ...command('bad'), action: { ...command().action, isAdmin: true } }
    await act(async () => { await result.current.mutate(wrong) })
    expect(transport.mutate).toHaveBeenCalledTimes(1)
  })
  it('redacts malformed mutation replies while preserving the captured request for explicit recovery', async () => {
    const transport = client(); transport.mutate.mockResolvedValueOnce({ secret: 'provider-key', status: 'done' })
    const { result } = setup(transport)
    await act(async () => { await result.current.mutate(command()) })
    expect(result.current.error?.message).toBe('OWNED_CART_BINDING_INVALID_WIRE')
    expect(result.current.pendingOperationId).toBe('original'); expect(result.current.data).toEqual(data())
  })
  it('retains stable methods through a data update and returns safe typed missing-context errors', async () => {
    const transport = client(), { result } = setup(transport), refresh = result.current.refresh, retry = result.current.retry
    await act(async () => { await result.current.mutate(command()) })
    expect(result.current.refresh).toBe(refresh); expect(result.current.retry).toBe(retry)
    expect(() => renderToString(<Controls />)).toThrow(OwnedCartBindingError)
    const error = new OwnedCartBindingError('OWNED_CART_BINDING_TRANSPORT')
    expect(isOwnedCartBindingError(error)).toBe(true)
    expect(isOwnedCartBindingError({ name: error.name, code: error.code, message: error.message })).toBe(true)
    expect(isOwnedCartBindingError({ name: error.name, code: error.code, message: 'private value' })).toBe(false)
    expect(isOwnedCartBindingError(null)).toBe(false)
  })
})
