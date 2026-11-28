/**
 * Stored (uncompressed) zip writer.
 *
 * The archive is a Blob made of small header buffers and the original File
 * objects, so the file bytes are never copied into memory: the browser reads
 * them from disk when the Blob is sliced for upload. The only full read is the
 * CRC-32 pass, which the zip format requires up front.
 */

export type ZipEntry = {
  /** Path inside the archive, with `/` separators and no leading slash. */
  path: string
  file: File
}

const UINT16_MAX = 0xffff
const UINT32_MAX = 0xffffffff

const LOCAL_HEADER_SIGNATURE = 0x04034b50
const CENTRAL_HEADER_SIGNATURE = 0x02014b50
const END_SIGNATURE = 0x06054b50
const ZIP64_END_SIGNATURE = 0x06064b50
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50
const ZIP64_EXTRA_ID = 0x0001

const VERSION_DEFAULT = 20
const VERSION_ZIP64 = 45
/** General purpose bit 11: file names are UTF-8. */
const FLAG_UTF8 = 0x0800
/**
 * "Made by" Unix. Info-ZIP's `unzip` ignores the UTF-8 flag on archives that
 * claim an MS-DOS origin and decodes their names as CP437.
 */
const MADE_BY_UNIX = (3 << 8) | VERSION_ZIP64
/** Unix mode `-rw-r--r--` for a regular file, in the high 16 bits. */
const EXTERNAL_ATTRIBUTES = (0o100644 << 16) >>> 0

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  }
  return value
})

/** CRC-32 of a file, read as a stream so large files never sit in memory. */
async function crc32(
  file: File,
  onBytes: (count: number) => void
): Promise<number> {
  const reader = file.stream().getReader()
  let crc = UINT32_MAX

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break

    for (let index = 0; index < value.length; index++) {
      crc = CRC_TABLE[(crc ^ value[index]) & 0xff] ^ (crc >>> 8)
    }
    onBytes(value.length)
  }

  return (crc ^ UINT32_MAX) >>> 0
}

/** Little-endian writer over a fixed-size buffer; fields are written in order. */
function byteWriter(length: number) {
  const bytes = new Uint8Array(length)
  const view = new DataView(bytes.buffer)
  let offset = 0

  const writer = {
    bytes,
    u16(value: number) {
      view.setUint16(offset, value, true)
      offset += 2
      return writer
    },
    u32(value: number) {
      view.setUint32(offset, value, true)
      offset += 4
      return writer
    },
    u64(value: number) {
      view.setBigUint64(offset, BigInt(value), true)
      offset += 8
      return writer
    },
    raw(value: Uint8Array) {
      bytes.set(value, offset)
      offset += value.length
      return writer
    },
  }

  return writer
}

/** MS-DOS timestamp in local time, clamped to the range the format can hold. */
function dosDateTime(timestamp: number): { time: number; date: number } {
  const value = new Date(timestamp)
  const year = Math.min(Math.max(value.getFullYear(), 1980), 2107)

  return {
    time:
      (value.getHours() << 11) |
      (value.getMinutes() << 5) |
      (value.getSeconds() >> 1),
    date:
      ((year - 1980) << 9) | ((value.getMonth() + 1) << 5) | value.getDate(),
  }
}

/**
 * Lays out the archive. Header sizes do not depend on the CRCs, so the same
 * layout gives the final size before any file has been read.
 */
function assembleZip(
  entries: readonly ZipEntry[],
  crcs: readonly number[]
): Blob {
  const encoder = new TextEncoder()
  const parts: BlobPart[] = []
  const centralHeaders: Uint8Array<ArrayBuffer>[] = []
  let offset = 0

  entries.forEach((entry, index) => {
    const name = encoder.encode(entry.path)
    const size = entry.file.size
    const crc = crcs[index]
    const { time, date } = dosDateTime(entry.file.lastModified)

    // Values that do not fit in 32 bits move to a zip64 extra field.
    const largeSize = size >= UINT32_MAX
    const largeOffset = offset >= UINT32_MAX
    const version = largeSize || largeOffset ? VERSION_ZIP64 : VERSION_DEFAULT
    const size32 = largeSize ? UINT32_MAX : size

    const localExtraLength = largeSize ? 20 : 0
    const local = byteWriter(30 + name.length + localExtraLength)
      .u32(LOCAL_HEADER_SIGNATURE)
      .u16(version)
      .u16(FLAG_UTF8)
      .u16(0)
      .u16(time)
      .u16(date)
      .u32(crc)
      .u32(size32)
      .u32(size32)
      .u16(name.length)
      .u16(localExtraLength)
      .raw(name)
    if (largeSize) {
      local.u16(ZIP64_EXTRA_ID).u16(16).u64(size).u64(size)
    }

    const centralExtraDataLength = (largeSize ? 16 : 0) + (largeOffset ? 8 : 0)
    const centralExtraLength = centralExtraDataLength
      ? 4 + centralExtraDataLength
      : 0
    const central = byteWriter(46 + name.length + centralExtraLength)
      .u32(CENTRAL_HEADER_SIGNATURE)
      .u16(MADE_BY_UNIX)
      .u16(version)
      .u16(FLAG_UTF8)
      .u16(0)
      .u16(time)
      .u16(date)
      .u32(crc)
      .u32(size32)
      .u32(size32)
      .u16(name.length)
      .u16(centralExtraLength)
      .u16(0)
      .u16(0)
      .u16(0)
      .u32(EXTERNAL_ATTRIBUTES)
      .u32(largeOffset ? UINT32_MAX : offset)
      .raw(name)
    if (centralExtraLength) {
      central.u16(ZIP64_EXTRA_ID).u16(centralExtraDataLength)
      if (largeSize) central.u64(size).u64(size)
      if (largeOffset) central.u64(offset)
    }

    parts.push(local.bytes, entry.file)
    centralHeaders.push(central.bytes)
    offset += local.bytes.length + size
  })

  const centralOffset = offset
  const centralSize = centralHeaders.reduce(
    (total, header) => total + header.length,
    0
  )
  const count = entries.length
  parts.push(...centralHeaders)

  if (
    count >= UINT16_MAX ||
    centralOffset >= UINT32_MAX ||
    centralSize >= UINT32_MAX
  ) {
    parts.push(
      byteWriter(56 + 20)
        .u32(ZIP64_END_SIGNATURE)
        .u64(44)
        .u16(MADE_BY_UNIX)
        .u16(VERSION_ZIP64)
        .u32(0)
        .u32(0)
        .u64(count)
        .u64(count)
        .u64(centralSize)
        .u64(centralOffset)
        .u32(ZIP64_LOCATOR_SIGNATURE)
        .u32(0)
        .u64(centralOffset + centralSize)
        .u32(1).bytes
    )
  }

  parts.push(
    byteWriter(22)
      .u32(END_SIGNATURE)
      .u16(0)
      .u16(0)
      .u16(Math.min(count, UINT16_MAX))
      .u16(Math.min(count, UINT16_MAX))
      .u32(Math.min(centralSize, UINT32_MAX))
      .u32(Math.min(centralOffset, UINT32_MAX))
      .u16(0).bytes
  )

  return new Blob(parts, { type: "application/zip" })
}

/** Exact size of the archive `createZip` would produce, without reading files. */
export function zipSize(entries: readonly ZipEntry[]): number {
  return assembleZip(
    entries,
    entries.map(() => 0)
  ).size
}

/**
 * Builds the archive. `onProgress` receives the fraction (0–1) of bytes read
 * during the CRC pass.
 */
export async function createZip(
  entries: readonly ZipEntry[],
  onProgress?: (fraction: number) => void
): Promise<Blob> {
  const totalBytes = entries.reduce(
    (total, entry) => total + entry.file.size,
    0
  )
  const crcs: number[] = []
  let readBytes = 0

  for (const entry of entries) {
    try {
      crcs.push(
        await crc32(entry.file, (count) => {
          readBytes += count
          onProgress?.(readBytes / totalBytes)
        })
      )
    } catch (cause) {
      // The browser only reports a bare "network error" for a file that was
      // moved, deleted or changed after it was picked.
      throw new Error(`Could not read ${entry.path}`, { cause })
    }
  }

  return assembleZip(entries, crcs)
}
