import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import type { InputImage } from "./http.ts"
import { sniffMime } from "./http.ts"

export const MAX_INPUT_BYTES = 50 * 1024 * 1024
export const MAX_TOTAL_INPUT_BYTES = 100 * 1024 * 1024
const MAX_VERSION = 999

export function resolvePath(input: string, directory: string): string {
  const expanded = input === "~" ? os.homedir() : input.startsWith("~/") ? path.join(os.homedir(), input.slice(2)) : input
  return path.resolve(directory, expanded)
}

export function isInside(root: string, target: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(target))
  return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel))
}

export async function readInputImage(absolute: string): Promise<InputImage> {
  const real = await fs.realpath(absolute).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") throw new Error(`image not found: ${absolute}`)
    throw error
  })
  const info = await fs.stat(real)
  if (!info.isFile()) throw new Error(`not a regular file: ${absolute}`)
  if (info.size === 0) throw new Error(`image is empty: ${absolute}`)
  if (info.size > MAX_INPUT_BYTES) throw new Error(`image exceeds ${MAX_INPUT_BYTES / 1024 / 1024} MiB: ${absolute}`)
  const bytes = new Uint8Array(await fs.readFile(real))
  const mime = sniffMime(bytes)
  if (!mime) throw new Error(`unsupported image type (PNG, JPEG, WebP or GIF expected): ${absolute}`)
  return { bytes, mime, name: path.basename(real) }
}

/** PNG colour types 4 (grey+alpha) and 6 (RGBA), or a tRNS chunk, carry transparency. */
export function pngHasAlpha(bytes: Uint8Array): boolean {
  if (sniffMime(bytes) !== "image/png" || bytes.length < 26) return false
  const colorType = bytes[25]
  if (colorType === 4 || colorType === 6) return true
  const text = Buffer.from(bytes).toString("latin1")
  const trns = text.indexOf("tRNS")
  const idat = text.indexOf("IDAT")
  return trns > 0 && (idat < 0 || trns < idat)
}

export function pngSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (sniffMime(bytes) !== "image/png" || bytes.length < 24) return undefined
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

export function jpegSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  let offset = 2
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return undefined
    const marker = bytes[offset + 1]!
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[offset + 5]! << 8) | bytes[offset + 6]!, width: (bytes[offset + 7]! << 8) | bytes[offset + 8]! }
    }
    offset += 2 + length
  }
  return undefined
}

export function webpSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (sniffMime(bytes) !== "image/webp" || bytes.length < 30) return undefined
  const chunk = Buffer.from(bytes.subarray(12, 16)).toString("ascii")
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (chunk === "VP8X") return { width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(27, true) & 0xffffff) }
  if (chunk === "VP8 ") return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
  if (chunk === "VP8L") {
    const bits = view.getUint32(21, true)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  return undefined
}

export function imageSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  return pngSize(bytes) ?? webpSize(bytes) ?? (sniffMime(bytes) === "image/jpeg" ? jpegSize(bytes) : undefined)
}

export const EXTENSION: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" }

/**
 * Picks output paths for `count` images: `out` itself, then `-2`, `-3`, … for extra images,
 * and `-v2`…`-v999` when a name is taken. The extension follows the actual image type.
 */
export async function pickOutputPath(requested: string, mime: string, index: number, taken: Set<string>): Promise<string> {
  const ext = EXTENSION[mime] || path.extname(requested) || ".png"
  const dir = path.dirname(requested)
  const stem = path.basename(requested, path.extname(requested)) + (index > 0 ? `-${index + 1}` : "")
  for (let version = 1; version <= MAX_VERSION; version++) {
    const candidate = path.join(dir, `${stem}${version === 1 ? "" : `-v${version}`}${ext}`)
    if (taken.has(candidate)) continue
    const exists = await fs
      .access(candidate)
      .then(() => true)
      .catch(() => false)
    if (!exists) return candidate
  }
  throw new Error(`no free file name for ${path.join(dir, stem)}${ext} (tried up to -v${MAX_VERSION})`)
}

export async function writeExclusive(file: string, bytes: Uint8Array): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, bytes, { flag: "wx" })
}
