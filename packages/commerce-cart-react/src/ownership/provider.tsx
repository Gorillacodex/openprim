import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { OwnedCart, OwnedCartMutation, OwnedCartScope } from '@platform-modules/commerce-cart/ownership'
import type { OwnedCartBindingState, OwnedCartCommand, OwnedCartProviderProps } from './types.js'
import { OwnedCartBindingError, invalid, safeError } from './errors.js'
import { capturedCommand, capturedScope } from './input.js'
import { checkedData } from './continuity.js'
import { reviveOwnedCart } from './revive.js'
import { MAX_INTEGER } from './value.js'

interface Display { data: OwnedCart | null; busy: boolean; needsRefresh: boolean; error: OwnedCartBindingError | null }
interface Boundary { current: string }
const Context = createContext<OwnedCartBindingState | null>(null)
function Session(props: OwnedCartProviderProps & { boundary: Boundary; boundaryKey: string }): ReactElement {
  const { client, scope, children, boundary, boundaryKey } = props
  if (!client || typeof client.read !== 'function' || typeof client.mutate !== 'function') invalid()
  const [display, setDisplay] = useState<Display>(() => ({ data: props.initialData === undefined ? null
    : checkedData(props.initialData, scope, null, false), busy: false, needsRefresh: props.initialData === undefined, error: null }))
  const state = useRef(display), pending = useRef<OwnedCartMutation | null>(null)
  const mounted = useRef(true), generation = useRef(0), running = useRef(false)
  const transport = useRef(client), verifiedClient = useRef(client)
  if (transport.current !== client) {
    transport.current = client; generation.current++; running.current = false
    state.current = { ...state.current, busy: false, needsRefresh: true, error: null }
  }
  const publish = useCallback((value: Display) => { state.current = value; setDisplay(value) }, [])
  useEffect(() => {
    mounted.current = true
    setDisplay(current => state.current === current ? current : state.current)
    return () => {
      mounted.current = false; generation.current++
      if (running.current) state.current = { ...state.current, busy: false, needsRefresh: true }
      running.current = false
    }
    // Lifecycle only; data changes never create effects or automatically submit a request.
  }, [])
  const active = useCallback(() => mounted.current && transport.current === client && boundary.current === boundaryKey,
    [client, boundary, boundaryKey])
  const fail = useCallback((error: unknown): null => {
    if (active()) publish({ ...state.current, error: safeError(error) })
    return null
  }, [active, publish])
  const execute = useCallback(async (request: OwnedCartMutation | null): Promise<OwnedCart | null> => {
    if (!active()) return null
    if (running.current) return fail(new OwnedCartBindingError('OWNED_CART_BINDING_BUSY'))
    running.current = true
    const epoch = ++generation.current
    const current = () => active() && generation.current === epoch
    publish({ ...state.current, busy: true, error: null })
    try {
      // Neither the transport nor a consumer-held action can modify the retained retry copy.
      const raw = request === null ? await client.read() : await client.mutate(structuredClone(request))
      if (!current()) return null
      const data = checkedData(raw, scope, state.current.data, request !== null)
      if (request !== null && (data === null || data.revision <= request.expectedRevision)) invalid()
      verifiedClient.current = client
      if (request !== null) pending.current = null
      running.current = false
      publish({ data, busy: false, needsRefresh: false, error: null })
      return data === null ? null : reviveOwnedCart(data)
    } catch (value) {
      if (!current()) return null
      const error = safeError(value)
      if (request !== null && error.code === 'OWNED_CART_BINDING_CONFLICT') pending.current = null
      running.current = false
      publish({ ...state.current, busy: false, needsRefresh: true, error })
      return null
    } finally { if (current()) running.current = false }
  }, [active, client, fail, publish, scope])
  const refresh = useCallback((): Promise<OwnedCart | null> => execute(null), [execute])
  const mutate = useCallback(async (value: OwnedCartCommand): Promise<OwnedCart | null> => {
    if (!active()) return null
    if (running.current) return fail(new OwnedCartBindingError('OWNED_CART_BINDING_BUSY'))
    if (verifiedClient.current !== client || state.current.needsRefresh || pending.current !== null
      || (state.current.data?.revision ?? 0) >= MAX_INTEGER) return fail(new OwnedCartBindingError('OWNED_CART_BINDING_INVALID_STATE'))
    try {
      const input = capturedCommand(value)
      pending.current = { ...input, expectedRevision: state.current.data?.revision ?? 0 }
      return execute(pending.current)
    } catch (error) { return fail(error) }
  }, [active, client, execute, fail])
  const retry = useCallback(async (): Promise<OwnedCart | null> => {
    if (!active()) return null
    if (running.current) return fail(new OwnedCartBindingError('OWNED_CART_BINDING_BUSY'))
    if (verifiedClient.current !== client || state.current.needsRefresh || pending.current === null) {
      return fail(new OwnedCartBindingError('OWNED_CART_BINDING_INVALID_STATE'))
    }
    return execute(pending.current)
  }, [active, client, execute, fail])
  const value = useMemo<OwnedCartBindingState>(() => {
    const current = state.current, data = current.data === null ? null : reviveOwnedCart(current.data)
    const needsRefresh = current.needsRefresh || verifiedClient.current !== client
    return { data, busy: running.current, needsRefresh, error: current.error,
      canMutate: !running.current && !needsRefresh && pending.current === null && (data?.revision ?? 0) < MAX_INTEGER,
      pendingOperationId: pending.current?.operationId ?? null, refresh, mutate, retry }
  }, [display, client, refresh, mutate, retry])
  return <Context.Provider value={value}>{children}</Context.Provider>
}
/** Authentication is host-owned; a changed explicit display scope cannot inherit another owner's state. */
export function OwnedCartProvider(props: OwnedCartProviderProps): ReactElement {
  const original = capturedScope(props.scope), key = JSON.stringify([original.ownerRef, original.scopeKey, original.currency])
  const scope = useMemo<OwnedCartScope>(() => original, [key])
  const boundary = useRef(key)
  boundary.current = key
  return <Session key={key} {...props} scope={scope} boundary={boundary} boundaryKey={key} />
}
export function useOwnedCart(): OwnedCartBindingState {
  const value = useContext(Context)
  if (!value) throw new OwnedCartBindingError('OWNED_CART_BINDING_PROVIDER_MISSING')
  return value
}
