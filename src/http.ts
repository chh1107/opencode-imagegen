import type { ProviderConfig } from "./config.ts"
import type { Background, Format, ModelSpec } from "./models.ts"

export interface InputImage {
  bytes: Uint8Array
  mime: string
  name: string
}

export interface ImageRequest {
  modelID: string
  spec: ModelSpec
  prompt: string
  size?: string
  quality?: string
  background?: Background
  format?: Format
  n: number
  images: InputImage[]
  mask?: InputImage
}

export interface DecodedImage {
  bytes: Uint8Array
  mime: string
}

export interface ImageResponse {
  images: DecodedImage[]
  /** Details the provider reports back, e.g. size, quality, background, usage. */
  details: Record<string, unknown>
  rateLimit?: Record<string, string>
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = "ProviderError"
  }
}

export interface Transport {
  fetch: typeof fetch
  signal?: AbortSignal
}

/** Builds the HTTP request for one image call. The key is added by the caller-supplied header only. */
export function buildRequest(provider: ProviderConfig, request: ImageRequest): { url: string; init: RequestInit } {
  const edit = request.images.length > 0
  const caps = edit ? request.spec.edit : request.spec.generate
  if (!caps) throw new Error(`${provider.name}/${request.modelID} cannot edit images`)
  const url = `${provider.baseURL}/images/${edit ? "edits" : "generations"}`

  const fields: Record<string, string | number> = { prompt: request.prompt }
  const model = edit ? (request.spec.edit?.model ?? request.modelID) : request.modelID
  fields.model = model
  if (request.size && caps.sizes.kind !== "fixed") fields.size = request.size
  if (request.n > 1) fields.n = request.n
  if (caps.quality && request.quality) fields.quality = request.quality
  if (caps.background && request.background) fields.background = request.background
  if (caps.formats && request.format) fields.output_format = request.format
  if (!edit && provider.dialect === "saia") fields.response_format = "b64_json"

  const headers: Record<string, string> = { Accept: "application/json, image/*", ...(edit ? request.spec.edit?.headers : {}) }

  if (!edit) {
    headers["Content-Type"] = "application/json"
    return { url, init: { method: "POST", headers, body: JSON.stringify(fields) } }
  }

  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.set(key, String(value))
  // SAIA only accepts repeated `image` fields; OpenAI-style APIs take `image[]` for any count.
  const imageField = provider.dialect === "saia" ? "image" : "image[]"
  for (const image of request.images) form.append(imageField, new Blob([image.bytes as BlobPart], { type: image.mime }), image.name)
  if (request.mask) form.set("mask", new Blob([request.mask.bytes as BlobPart], { type: request.mask.mime }), request.mask.name)
  return { url, init: { method: "POST", headers, body: form } }
}

const RATE_LIMIT_HEADER = /^x-ratelimit-remaining/i

export async function readResponse(response: Response, transport: Transport): Promise<ImageResponse> {
  const rateLimit: Record<string, string> = {}
  response.headers.forEach((value, key) => {
    if (RATE_LIMIT_HEADER.test(key)) rateLimit[key] = value
  })
  const extra = Object.keys(rateLimit).length > 0 ? { rateLimit } : {}

  const type = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase()
  if (!response.ok) throw new ProviderError(errorMessage(response.status, await response.text()), response.status)

  if (type.startsWith("image/")) {
    return { images: [{ bytes: new Uint8Array(await response.arrayBuffer()), mime: type }], details: {}, ...extra }
  }

  const text = await response.text()
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new ProviderError(`unexpected response (${type || "no content type"}): ${text.slice(0, 200)}`, response.status)
  }
  const data = (body as { data?: unknown }).data
  if (!Array.isArray(data)) throw new ProviderError(`response has no image data: ${text.slice(0, 200)}`, response.status)

  const images: DecodedImage[] = []
  for (const item of data as Array<{ b64_json?: unknown; url?: unknown }>) {
    if (typeof item?.b64_json === "string" && item.b64_json) {
      const bytes = Buffer.from(item.b64_json, "base64")
      images.push({ bytes, mime: sniffMime(bytes) ?? "image/png" })
    } else if (typeof item?.url === "string" && item.url) {
      images.push(await fromUrl(item.url, transport))
    }
  }
  if (images.length === 0) throw new ProviderError("the provider returned no image", response.status)

  const details: Record<string, unknown> = {}
  for (const key of ["size", "quality", "background", "output_format", "usage"]) {
    const value = (body as Record<string, unknown>)[key]
    if (value !== undefined && value !== null) details[key] = value
  }
  return { images, details, ...extra }
}

async function fromUrl(url: string, transport: Transport): Promise<DecodedImage> {
  const data = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url)
  if (data) {
    const bytes = data[2] ? Buffer.from(data[3]!, "base64") : Buffer.from(decodeURIComponent(data[3]!))
    return { bytes, mime: sniffMime(bytes) ?? data[1] ?? "image/png" }
  }
  if (!/^https:\/\//i.test(url)) throw new ProviderError(`refusing to download image from ${url.slice(0, 60)}`, 0)
  // No credentials are attached here: the URL may point to a third-party host.
  const response = await transport.fetch(url, { signal: transport.signal })
  if (!response.ok) throw new ProviderError(`image download failed (${response.status})`, response.status)
  const bytes = new Uint8Array(await response.arrayBuffer())
  return { bytes, mime: sniffMime(bytes) ?? response.headers.get("content-type") ?? "image/png" }
}

export function sniffMime(bytes: Uint8Array): string | undefined {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png"
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg"
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp"
  if (bytes.length >= 6 && (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a")) return "image/gif"
  return undefined
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end))
}

/** Turns both providers' error bodies into one readable line. */
export function errorMessage(status: number, text: string): string {
  let detail = text.trim().slice(0, 300)
  try {
    const body = JSON.parse(text) as { error?: { message?: unknown } | string; detail?: unknown }
    if (typeof body.error === "string") detail = body.error
    else if (typeof body.error?.message === "string") detail = body.error.message
    else if (typeof body.detail === "string") detail = body.detail
    else if (Array.isArray(body.detail))
      detail = body.detail
        .map((d: { loc?: unknown[]; msg?: unknown }) => {
          const field = Array.isArray(d.loc) ? d.loc.filter((part) => part !== "body").join(".") : ""
          const msg = String(d.msg ?? "").replace(/^Value error, /, "")
          return field ? `${field}: ${msg}` : msg
        })
        .join("; ")
  } catch {}
  let hint = ""
  if (/not approved for this API key/i.test(detail)) hint = " Approve the model in the Requesty Model Library, or pick another model."
  else if (status === 401 || /invalid (authorization token|api key)/i.test(detail)) hint = " Check the provider's API key in OpenCode (/connect)."
  else if (status === 429) hint = " Rate limit reached; wait before retrying."
  return `${status}: ${detail}${hint}`
}
