import { type Background, checkSize, type Format, type ModelSpec } from "./models.ts"

export interface ToolArgs {
  prompt: string
  out: string
  model?: string
  size?: string
  quality?: string
  background?: Background
  format?: Format
  n?: number
  images?: string[]
  mask?: string
}

export interface Settings {
  size?: string
  quality?: string
  background?: Background
  format?: Format
  n: number
}

/** Checks the arguments against the model and fills in defaults. Throws with all problems at once. */
export function resolveSettings(spec: ModelSpec, args: ToolArgs, modelLabel: string): Settings {
  const edit = (args.images?.length ?? 0) > 0
  const caps = edit ? spec.edit : spec.generate
  const problems: string[] = []
  if (!caps) throw new Error(`${modelLabel} cannot edit images; omit images or choose another model`)

  if (args.size !== undefined) {
    const problem = checkSize(caps.sizes, args.size)
    if (problem) problems.push(problem)
  }

  const quality = args.quality ?? (caps.quality ? spec.defaults?.quality : undefined)
  if (args.quality !== undefined) {
    if (!caps.quality) problems.push(`quality is not supported`)
    else if (!caps.quality.includes(args.quality)) problems.push(`quality must be one of: ${caps.quality.join(", ")}`)
  }

  const background = args.background ?? (caps.background ? spec.defaults?.background : undefined)
  if (args.background !== undefined) {
    if (!caps.background) problems.push(`background is not supported (output is always opaque)`)
    else if (!caps.background.includes(args.background)) problems.push(`background must be one of: ${caps.background.join(", ")}`)
  }

  if (args.format !== undefined) {
    if (!caps.formats) problems.push(`format is not supported (output is always PNG)`)
    else if (!caps.formats.includes(args.format)) problems.push(`format must be one of: ${caps.formats.join(", ")}`)
  }
  if (background === "transparent" && args.format === "jpeg") problems.push(`a transparent background needs png or webp, not jpeg`)

  const n = args.n ?? 1
  if (!Number.isInteger(n) || n < 1) problems.push(`n must be a positive integer`)
  else if (n > caps.maxN) problems.push(caps.maxN === 1 ? `n must be 1 for this model` : `n must be at most ${caps.maxN}`)

  if (edit && spec.edit && (args.images?.length ?? 0) > spec.edit.maxImages)
    problems.push(`at most ${spec.edit.maxImages} input images are supported`)
  if (args.mask !== undefined) {
    if (!edit) problems.push(`mask requires at least one input image`)
    else if (!spec.edit?.mask) problems.push(`mask is not supported`)
  }

  if (problems.length > 0) throw new Error(`Invalid request for ${modelLabel}: ${problems.join("; ")}.`)
  return { size: args.size, quality, background, format: args.format, n }
}
