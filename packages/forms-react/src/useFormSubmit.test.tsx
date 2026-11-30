import { describe, it, expect, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useFormSubmit } from './useFormSubmit.js'
import type { SubmitFn } from './seams.js'

describe('useFormSubmit', () => {
  it('resolves ok and clears fieldErrors on success', async () => {
    const submit = vi.fn<SubmitFn>(async () => ({ ok: true, id: 's1' }))
    const { result } = renderHook(() => useFormSubmit(submit))
    let res
    await act(async () => { res = await result.current.submit('f1', { a: 1 }) })
    expect(res).toEqual({ ok: true, id: 's1' })
    expect(result.current.fieldErrors).toEqual([])
    expect(result.current.pending).toBe(false)
  })

  it('captures field errors on {ok:false} AND resolves the result (not reject)', async () => {
    const errors = [{ field: 'email', code: 'required' as const, message: 'Required' }]
    const submit = vi.fn<SubmitFn>(async () => ({ ok: false, errors }))
    const { result } = renderHook(() => useFormSubmit(submit))
    let res
    await act(async () => { res = await result.current.submit('f1', {}) })
    expect(res).toEqual({ ok: false, errors })
    await waitFor(() => expect(result.current.fieldErrors).toEqual(errors))
  })

  it('rejects (awaitable) on transport throw', async () => {
    const submit = vi.fn<SubmitFn>(async () => { throw new Error('network') })
    const { result } = renderHook(() => useFormSubmit(submit))
    let rejected = false
    await act(async () => { await result.current.submit('f1', {}).catch(() => { rejected = true }) })
    expect(rejected).toBe(true)
    expect(result.current.pending).toBe(false)
  })
})
