import { describe, expect, it } from 'vitest'
import { parseImageDimensions } from './image-dimensions'

const PNG_2X3 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x03,
])

const JPEG_4X5 = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b,
  0x08, 0x00, 0x05, 0x00, 0x04, 0x01, 0x01, 0x11, 0x00,
])

const WEBP_VP8X_6X7 = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  0x56, 0x50, 0x38, 0x58, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x05, 0x00, 0x00, 0x06, 0x00, 0x00,
])

describe('@openprim/uploads/image-dimensions', () => {
  it('parses PNG dimensions', () => {
    expect(parseImageDimensions(PNG_2X3)).toEqual({ width: 2, height: 3 })
  })

  it('parses JPEG dimensions', () => {
    expect(parseImageDimensions(JPEG_4X5)).toEqual({ width: 4, height: 5 })
  })

  it('is not misled about the size of a JPEG by a second header hidden in a comment', () => {
    const sof = (size: number) => [0xff, 0xc0, 0x00, 0x11, 0x08, size >> 8, size & 0xff, size >> 8, size & 0xff, 0x03]
    const comment = (length: number, at: number) => {
      const segment = new Array<number>(length + 2).fill(0)
      segment.splice(0, 4, 0xff, 0xfe, length >> 8, length & 0xff)
      segment.splice(at, 10, ...sof(1))
      return segment
    }
    const tail = [...sof(6000), ...new Array<number>(20).fill(0)]
    // A fill byte turns the comment's own marker into a length of 0xFFFE for a parser that does not skip it.
    const filled = new Uint8Array([0xff, 0xd8, 0xff, ...comment(65_400, 65_280), ...tail])
    // TEM has no length; read as one it is 0x0100 here.
    const temporary = new Uint8Array([0xff, 0xd8, 0xff, 0x01, ...comment(400, 256), ...tail])
    for (const file of [filled, temporary]) expect(parseImageDimensions(file)).toEqual({ width: 6000, height: 6000 })
    expect(parseImageDimensions(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, ...sof(1), ...tail]))).toBeNull()
  })

  it('parses WebP VP8X dimensions', () => {
    expect(parseImageDimensions(WEBP_VP8X_6X7)).toEqual({ width: 6, height: 7 })
  })

  it('returns null for truncated headers', () => {
    expect(parseImageDimensions(PNG_2X3.subarray(0, 8))).toBeNull()
  })
})

function webpHeader(chunk: 'VP8 ' | 'VP8L', width: number, height: number, length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  bytes.set([0x52, 0x49, 0x46, 0x46], 0)
  bytes.set([0x57, 0x45, 0x42, 0x50], 8)
  bytes.set([...chunk].map(character => character.charCodeAt(0)), 12)
  if (chunk === 'VP8L') {
    bytes[20] = 0x2f
    const bits = (width - 1) | ((height - 1) << 14)
    new DataView(bytes.buffer).setUint32(21, bits, true)
  } else {
    bytes.set([0x9d, 0x01, 0x2a], 23)
    new DataView(bytes.buffer).setUint16(26, width, true)
    new DataView(bytes.buffer).setUint16(28, height, true)
  }
  return bytes
}

describe('image dimension adoption regressions', () => {
  it.each([25, 30, 40])('reads VP8L little-endian packed dimensions from %i bytes', length => {
    expect(parseImageDimensions(webpHeader('VP8L', 513, 257, length))).toEqual({ width: 513, height: 257 })
  })
  it('reads VP8 14-bit little-endian dimensions', () => {
    expect(parseImageDimensions(webpHeader('VP8 ', 513, 257, 30))).toEqual({ width: 513, height: 257 })
  })
  it('rejects a missing VP8L signature and truncated packed dimensions', () => {
    const bytes = webpHeader('VP8L', 513, 257, 25)
    expect(parseImageDimensions(bytes.subarray(0, 24))).toBeNull()
    bytes[20] = 0
    expect(parseImageDimensions(bytes)).toBeNull()
  })
  it('rejects zero PNG and VP8 dimensions', () => {
    const png = PNG_2X3.slice()
    png.fill(0, 16, 20)
    expect(parseImageDimensions(png)).toBeNull()
    expect(parseImageDimensions(webpHeader('VP8 ', 0, 257, 30))).toBeNull()
  })
  it('does not treat an isolated SOF-like sequence as JPEG', () => {
    const spoof = JPEG_4X5.slice()
    spoof[0] = 0
    expect(parseImageDimensions(spoof)).toBeNull()
  })
  it('requires complete PNG signature and IHDR', () => {
    const png = PNG_2X3.slice()
    png[7] = 0
    expect(parseImageDimensions(png)).toBeNull()
    const wrongChunk = PNG_2X3.slice()
    wrongChunk[12] = 0
    expect(parseImageDimensions(wrongChunk)).toBeNull()
  })
  it('respects offset views without changing bytes', () => {
    const frame = webpHeader('VP8L', 513, 257, 25)
    const backing = new Uint8Array(frame.length + 8)
    backing.set(frame, 3)
    const before = backing.slice()
    expect(parseImageDimensions(backing.subarray(3, 3 + frame.length))).toEqual({ width: 513, height: 257 })
    expect(backing).toEqual(before)
  })
})
