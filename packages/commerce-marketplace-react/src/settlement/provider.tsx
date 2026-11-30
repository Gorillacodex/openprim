import { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback, type ReactElement } from 'react'
import type { SellerApplicationInput, SellerShippingInput, RequestSellerPayoutInput } from '@platform-modules/commerce-marketplace/settlement'
import type { SellerWorkspace, SellerWorkspaceBinding, SellerWorkspaceRequest, SellerSettlementProviderProps } from './types.js'
import { SellerBindingError, safeError, invalid } from './errors.js'
import { reviveSellerWorkspace } from './revive.js'
import * as input from './input.js'
import * as v from './value.js'

const Context = createContext<SellerWorkspaceBinding | null>(null)
interface Display { data: SellerWorkspace | null; busy: boolean; needsRefresh: boolean; error: SellerBindingError | null }
function owned(value: unknown, userId: string): SellerWorkspace {
  const data = reviveSellerWorkspace(value)
  if (data.profile !== null && data.profile.ownerUserId !== userId) invalid()
  return data
}
function Session(props: SellerSettlementProviderProps): ReactElement {
  const { client, userId, children } = props
  if (!client || ['read', 'apply', 'saveShipping', 'requestPayout', 'cancelPayout', 'mature'].some(key => typeof client[key as keyof typeof client] !== 'function')) invalid()
  const [display, setDisplay] = useState<Display>(() => ({ data: props.initialData == null ? null : owned(props.initialData, userId), busy: false, needsRefresh: false, error: null }))
  const current = useRef(display); current.current = display
  const mounted = useRef(true), generation = useRef(0), running = useRef(false)
  const transport = useRef(client), settledClient = useRef(client)
  if (transport.current !== client) { transport.current = client; generation.current++; running.current = false }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++ } }, [])
  useEffect(() => {
    if (settledClient.current === client) return
    settledClient.current = client
    const next = { ...current.current, busy: false, needsRefresh: true, error: null }
    current.current = next; setDisplay(next)
  }, [client])
  const fail = useCallback((error: unknown): null => {
    if (mounted.current) setDisplay(value => ({ ...value, error: safeError(error) }))
    return null
  }, [])
  const execute = useCallback(async (read: boolean, call: () => Promise<unknown>): Promise<SellerWorkspace | null> => {
    if (!mounted.current || transport.current !== client) return null
    if (running.current) return fail(new SellerBindingError('SELLER_BINDING_BUSY'))
    if (!read && (current.current.needsRefresh || settledClient.current !== client)) return fail(new SellerBindingError('SELLER_BINDING_REFRESH_REQUIRED'))
    running.current = true
    const epoch = ++generation.current
    const active = () => mounted.current && generation.current === epoch && transport.current === client
    setDisplay(value => ({ ...value, busy: true, error: null }))
    try {
      const value = await call()
      if (!active()) return null
      const data = owned(value, userId)
      const next = { data, busy: false, needsRefresh: false, error: null }
      current.current = next; setDisplay(next)
      return reviveSellerWorkspace(data)
    } catch (error) {
      if (!active()) return null
      const next = { ...current.current, busy: false, needsRefresh: !read || current.current.needsRefresh, error: safeError(error) }
      current.current = next; setDisplay(next)
      return null
    } finally { if (active()) running.current = false }
  }, [client, userId, fail])
  const refresh = useCallback(async (value: SellerWorkspaceRequest = {}) => {
    if (transport.current !== client || !mounted.current) return null
    try { const request = input.readInput(value); return execute(true, () => client.read(request)) } catch (error) { return fail(error) }
  }, [client, execute, fail])
  const apply = useCallback(async (value: SellerApplicationInput) => {
    if (transport.current !== client || !mounted.current) return null
    try { const request = input.application(value); return execute(false, () => client.apply(request)) } catch (error) { return fail(error) }
  }, [client, execute, fail])
  const saveShipping = useCallback(async (value: SellerShippingInput) => {
    if (transport.current !== client || !mounted.current) return null
    try { const request = input.shipping(value); return execute(false, () => client.saveShipping(request)) } catch (error) { return fail(error) }
  }, [client, execute, fail])
  const requestPayout = useCallback(async (value: RequestSellerPayoutInput) => {
    if (transport.current !== client || !mounted.current) return null
    try { const request = input.payout(value); return execute(false, () => client.requestPayout(request)) } catch (error) { return fail(error) }
  }, [client, execute, fail])
  const cancelPayout = useCallback(async (value: string) => {
    if (transport.current !== client || !mounted.current) return null
    try { const id = v.uuid(value); return execute(false, () => client.cancelPayout(id)) } catch (error) { return fail(error) }
  }, [client, execute, fail])
  const mature = useCallback(async (value: string) => {
    if (transport.current !== client || !mounted.current) return null
    try { const currency = v.currency(value); return execute(false, () => client.mature(currency)) } catch (error) { return fail(error) }
  }, [client, execute, fail])
  const value = useMemo<SellerWorkspaceBinding>(() => ({ ...display, needsRefresh: display.needsRefresh || settledClient.current !== client, data: display.data === null ? null : reviveSellerWorkspace(display.data),
    refresh, apply, saveShipping, requestPayout, cancelPayout, mature }), [display, client, refresh, apply, saveShipping, requestPayout, cancelPayout, mature])
  return <Context.Provider value={value}>{children}</Context.Provider>
}
export function SellerSettlementProvider(props: SellerSettlementProviderProps): ReactElement {
  const userId = v.uuid(props.userId), scopeKey = v.text(props.scopeKey, 256)
  return <Session key={JSON.stringify([userId, scopeKey])} {...props} userId={userId} />
}
export function useSellerSettlement(): SellerWorkspaceBinding {
  const value = useContext(Context)
  if (!value) throw new SellerBindingError('SELLER_BINDING_PROVIDER_MISSING')
  return value
}
