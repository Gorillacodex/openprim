import { describe, expect, it } from 'vitest'
import { MultipartStorageError, isMultipartStorageError } from './multipart-storage'

describe('multipart storage error contract', () => {
  it('carries a stable operation/code and normal Error message', () => {
    const error = new MultipartStorageError('invalid_part', 'uploadPart', 'Part number is invalid')
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('MultipartStorageError')
    expect(error.code).toBe('invalid_part')
    expect(error.operation).toBe('uploadPart')
    expect(error.message).toBe('Part number is invalid')
    expect(isMultipartStorageError(error)).toBe(true)
  })
  it('recognizes a structurally valid copy without relying on constructor identity', () => {
    expect(isMultipartStorageError({ isMultipartStorageError: true, code: 'backend', operation: 'complete', message: 'No acknowledgement' })).toBe(true)
    expect(isMultipartStorageError({ isMultipartStorageError: true, code: 'capacity_exceeded', operation: 'create', message: 'Bound reached' })).toBe(true)
  })
  it.each([null, undefined, 0, 'error', {}, new Error('other'),
    { isMultipartStorageError: true },
    { isMultipartStorageError: true, code: 'other', operation: 'create', message: 'invalid' },
    { isMultipartStorageError: true, code: 'backend', operation: 'deleteEverything', message: 'invalid' },
    { isMultipartStorageError: true, code: 'backend', operation: 'abort', message: 1 },
  ])('rejects incomplete or unrelated errors: %s', value => {
    expect(isMultipartStorageError(value)).toBe(false)
  })
})
