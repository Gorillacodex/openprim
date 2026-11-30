import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { ProgramBindingState, ProgramProviderProps, ProgramWorkspace } from './types.js'
import { ProgramBindingError, isProgramBindingError, invalid } from './errors.js'
import { reviveProgramWorkspace } from './revive.js'
import { assertWorkspaceContinuity } from './continuity.js'
import * as input from './input.js'
import * as v from './value.js'

const Context = createContext<ProgramBindingState | null>(null)
interface Display { data: ProgramWorkspace | null; busy: boolean; needsRefresh: boolean; error: ProgramBindingError | null }
function owned(value: unknown, userId: string, previous: ProgramWorkspace | null): ProgramWorkspace {
  const data = reviveProgramWorkspace(value)
  if (data.ownerUserId !== userId) invalid()
  assertWorkspaceContinuity(previous, data)
  return data
}
function Session({ client, userId, initialData, children }: ProgramProviderProps): ReactElement {
  const [display, setDisplay] = useState<Display>(() => ({ data: initialData == null ? null : owned(initialData, userId, null), busy: false, needsRefresh: false, error: null }))
  const current = useRef(display), mounted = useRef(true), generation = useRef(0), running = useRef(false)
  const transport = useRef(client), settled = useRef(client), pendingIntent = useRef<string | null>(null)
  current.current = display
  if (transport.current !== client) { transport.current = client; generation.current++; running.current = false }
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; running.current = false } }, [])
  useEffect(() => {
    if (settled.current === client) return
    settled.current = client
    const next = { ...current.current, busy: false, needsRefresh: current.current.needsRefresh || current.current.data !== null || pendingIntent.current !== null, error: null }
    current.current = next; setDisplay(next)
  }, [client])
  const actions = useMemo<Omit<ProgramBindingState, 'data' | 'busy' | 'needsRefresh' | 'error'>>(() => {
    const reject = (code: 'PROGRAM_BINDING_INVALID_STATE' | 'PROGRAM_BINDING_INVALID_WIRE'): null => {
      const next = { ...current.current, error: new ProgramBindingError(code) }; current.current = next; setDisplay(next); return null
    }
    async function execute(invoke: () => Promise<unknown>, signature: string | null): Promise<ProgramWorkspace | null> {
      if (!mounted.current || transport.current !== client || settled.current !== client) return null
      if (running.current) return null
      if (signature !== null && (current.current.needsRefresh || (pendingIntent.current !== null && pendingIntent.current !== signature))) return reject('PROGRAM_BINDING_INVALID_STATE')
      running.current = true
      const ticket = ++generation.current
      if (signature !== null) pendingIntent.current = signature
      const started = { ...current.current, busy: true, error: null }; current.current = started; setDisplay(started)
      try {
        const raw = await invoke()
        if (!mounted.current || ticket !== generation.current || transport.current !== client) return null
        const data = owned(raw, userId, current.current.data)
        if (signature !== null) pendingIntent.current = null
        const next = { data, busy: false, needsRefresh: false, error: null }; current.current = next; setDisplay(next)
        return reviveProgramWorkspace(data)
      } catch (error) {
        if (!mounted.current || ticket !== generation.current || transport.current !== client) return null
        const safe = isProgramBindingError(error) ? error : new ProgramBindingError('PROGRAM_BINDING_TRANSPORT')
        const next = { ...current.current, busy: false, needsRefresh: current.current.needsRefresh || signature !== null, error: safe }
        current.current = next; setDisplay(next); return null
      } finally { if (mounted.current && ticket === generation.current && transport.current === client) running.current = false }
    }
    const attempt = async (work: () => Promise<ProgramWorkspace | null>): Promise<ProgramWorkspace | null> => {
      if (!mounted.current || transport.current !== client || settled.current !== client) return null
      try { return await work() } catch { return reject('PROGRAM_BINDING_INVALID_WIRE') }
    }
    return { refresh: value => attempt(() => { const request = input.read(value); return execute(() => client.read(request), null) }),
      enroll: value => attempt(() => { const request = input.enroll(value); return execute(() => client.enroll(request), v.serialized(['enroll', request])) }),
      createLink: value => attempt(() => {
        const request = input.link(value), data = current.current.data
        if (!data?.programs.some(item => item.programKey === request.programKey && item.kind === request.kind)
          || (request.kind === 'affiliate' && data.enrollment?.status !== 'active')) return Promise.resolve(reject('PROGRAM_BINDING_INVALID_STATE'))
        return execute(() => client.createLink(request), v.serialized(['link', request]))
      }),
      setLinkActive: value => attempt(() => { const request = input.active(value); return execute(() => client.setLinkActive(request), v.serialized(['active', request])) }),
      requestPayout: value => attempt(() => {
        const request = input.payout(value), data = current.current.data
        const policy = data?.programs.find(item => item.programKey === request.programKey && item.currency === request.currency && item.accountKind === 'cash')
        const account = policy && data?.balances.find(item => item.account.purpose === policy.accountPurpose && item.account.currency === policy.currency && item.account.kind === 'cash')
        if (!policy || !account || account.account.status !== 'active') return Promise.resolve(reject('PROGRAM_BINDING_INVALID_STATE'))
        return execute(() => client.requestPayout(request), v.serialized(['payout', request]))
      }),
      cancelPayout: value => attempt(() => { const id = v.uuid(value); return execute(() => client.cancelPayout(id), v.serialized(['cancel', id])) }),
      mature: (key, code) => attempt(() => {
        const programKey = v.id(key, 64), currency = v.currency(code)
        if (!current.current.data?.programs.some(item => item.programKey === programKey && item.currency === currency)) return Promise.resolve(reject('PROGRAM_BINDING_INVALID_STATE'))
        return execute(() => client.mature(programKey, currency), v.serialized(['mature', programKey, currency]))
      }),
    }
  }, [client, userId])
  const state = useMemo<ProgramBindingState>(() => {
    const unsettled = transport.current !== client || settled.current !== client
    return { ...actions, data: display.data === null ? null : reviveProgramWorkspace(display.data), busy: display.busy,
      needsRefresh: display.needsRefresh || (unsettled && (display.data !== null || pendingIntent.current !== null)), error: display.error }
  }, [display, client, actions])
  return <Context.Provider value={state}>{children}</Context.Provider>
}
/** Authenticated identity is supplied by the host; changing session scope discards private prior state. */
export function ProgramProvider(props: ProgramProviderProps): ReactElement {
  const userId = v.uuid(props.userId), scopeKey = v.text(props.scopeKey, 512)
  return <Session key={`${userId}:${scopeKey}`} {...props} userId={userId} />
}
export function usePrograms(): ProgramBindingState {
  const value = useContext(Context)
  if (!value) throw new ProgramBindingError('PROGRAM_BINDING_PROVIDER_MISSING')
  return value
}
