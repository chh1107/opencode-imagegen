import { type Config, resolveModel } from "./config.ts"
import { type CredentialSource, resolveKey } from "./credentials.ts"
import {
  imageSize,
  isInside,
  pickOutputPath,
  pngHasAlpha,
  readInputImage,
  resolvePath,
  writeExclusive,
} from "./files.ts"
import { buildRequest, readResponse } from "./http.ts"
import { resolveSettings, type ToolArgs } from "./validate.ts"

export interface RunContext {
  directory: string
  credentials: CredentialSource
  fetch: typeof fetch
  signal?: AbortSignal
  /** Asked before reading files outside `directory`. Throw to deny. */
  allowExternalRead?: (paths: string[]) => Promise<void>
  /** Asked before writing outside `directory`. Throw to deny. */
  allowExternalWrite?: (paths: string[]) => Promise<void>
}

export interface SavedImage {
  path: string
  mime: string
  width?: number
  height?: number
  bytes: Uint8Array
}

export interface RunResult {
  model: string
  mode: "generate" | "edit"
  saved: SavedImage[]
  message: string
  details: Record<string, unknown>
}

export async function runImagegen(config: Config, args: ToolArgs, ctx: RunContext): Promise<RunResult> {
  if (typeof args.prompt !== "string" || args.prompt.trim() === "") throw new Error("prompt is required")
  if (typeof args.out !== "string" || args.out.trim() === "") throw new Error("out (output file path) is required")

  const { provider, modelID, spec } = resolveModel(config, args.model)
  const label = `${provider.name}/${modelID}`
  const settings = resolveSettings(spec, args, label)

  const imagePaths = (args.images ?? []).map((p) => resolvePath(p, ctx.directory))
  const maskPath = args.mask ? resolvePath(args.mask, ctx.directory) : undefined
  const outPath = resolvePath(args.out, ctx.directory)

  const reads = [...imagePaths, ...(maskPath ? [maskPath] : [])]
  const external = reads.filter((p) => !isInside(ctx.directory, p))
  if (external.length > 0) await ctx.allowExternalRead?.(external)
  if (!isInside(ctx.directory, outPath)) await ctx.allowExternalWrite?.([outPath])

  const images = await Promise.all(imagePaths.map(readInputImage))
  const mask = maskPath ? await readInputImage(maskPath) : undefined
  if (mask && !pngHasAlpha(mask.bytes)) throw new Error("mask must be a PNG with an alpha channel (transparent pixels mark the area to change)")

  // Resolve the key last, after all local validation, so a bad request never touches credentials.
  const key = await resolveKey(provider, ctx.credentials)
  const { url, init } = buildRequest(provider, { modelID, spec, prompt: args.prompt, ...settings, images, mask })
  const headers = new Headers(init.headers)
  headers.set("Authorization", `Bearer ${key}`)

  const timeout = AbortSignal.timeout(config.timeoutMs)
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, timeout]) : timeout
  let response: Response
  try {
    response = await ctx.fetch(url, { ...init, headers, signal })
  } catch (error) {
    if (timeout.aborted && !ctx.signal?.aborted)
      throw new Error(`${label} did not answer within ${Math.round(config.timeoutMs / 1000)} s`)
    throw error
  }
  const result = await readResponse(response, { fetch: ctx.fetch, signal })

  const saved: SavedImage[] = []
  const taken = new Set<string>()
  for (const [index, image] of result.images.entries()) {
    const file = await pickOutputPath(outPath, image.mime, index, taken)
    taken.add(file)
    await writeExclusive(file, image.bytes)
    saved.push({ path: file, mime: image.mime, bytes: image.bytes, ...imageSize(image.bytes) })
  }

  const mode = images.length > 0 ? "edit" : "generate"
  const details = { ...result.details, ...(result.rateLimit ? { rateLimit: result.rateLimit } : {}) }
  return { model: label, mode, saved, details, message: summarize(label, mode, outPath, saved, details, settings.size) }
}

function summarize(
  label: string,
  mode: string,
  requested: string,
  saved: SavedImage[],
  details: Record<string, unknown>,
  requestedSize: string | undefined,
): string {
  const lines = [`${mode === "edit" ? "Edited" : "Generated"} ${saved.length} image(s) with ${label}:`]
  for (const image of saved) {
    const size = image.width ? ` (${image.width}x${image.height})` : ""
    lines.push(`- ${image.path}${size}`)
  }
  if (saved[0] && saved[0].path !== requested && saved.length === 1)
    lines.push(`${requested} was taken or had another extension, so the image was saved under a new name.`)
  const first = saved[0]
  if (requestedSize && requestedSize !== "auto" && first?.width && `${first.width}x${first.height}` !== requestedSize)
    lines.push(`Note: ${requestedSize} was requested, but the provider returned ${first.width}x${first.height}.`)
  const reported = ["quality", "background", "output_format"].filter((k) => typeof details[k] === "string").map((k) => `${k}: ${details[k]}`)
  const usage = details.usage as { output_tokens?: unknown } | undefined
  if (typeof usage?.output_tokens === "number") reported.push(`output_tokens: ${usage.output_tokens}`)
  if (reported.length > 0) lines.push(`Provider reported ${reported.join(", ")}.`)
  if (details.rateLimit) {
    const remaining = Object.entries(details.rateLimit as Record<string, string>)
      .map(([k, v]) => `${k.replace(/^x-ratelimit-remaining-(requests-)?/, "")}=${v}`)
      .join(", ")
    lines.push(`Remaining requests: ${remaining}.`)
  }
  return lines.join("\n")
}
