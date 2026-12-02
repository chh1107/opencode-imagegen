// Capabilities per model, from the live probes in docs/provider-findings.md.

export type Format = "png" | "jpeg" | "webp"
export type Background = "opaque" | "transparent" | "auto"

export type SizeRule =
  | {
      kind: "grid"
      multiple: number
      maxEdge: number
      maxRatio?: number
      auto: boolean
    }
  | { kind: "list"; sizes: readonly string[] }
  | { kind: "fixed"; size: string }
  | { kind: "any" }

export interface Caps {
  sizes: SizeRule
  quality?: readonly string[]
  background?: readonly Background[]
  formats?: readonly Format[]
  maxN: number
}

export interface EditCaps extends Caps {
  maxImages: number
  mask: boolean
  /** Model ID sent for edits when it differs from the generation model (SAIA). */
  model?: string
  headers?: Record<string, string>
}

export interface ModelSpec {
  family: "gpt-image" | "gemini" | "flux" | "generic"
  note?: string
  generate: Caps
  edit?: EditCaps
  /** Sent whenever the model accepts the field and the caller did not choose a value. */
  defaults?: { quality?: string; background?: Background }
}

// The provider also enforces a minimum and maximum pixel count; the probes didn't pin the exact
// values down, and its error message for them is readable, so those are left to the provider.
const GPT_SIZES: SizeRule = { kind: "grid", multiple: 16, maxEdge: 3840, maxRatio: 3, auto: true }
const GPT_QUALITY = ["low", "medium", "high", "auto"] as const

const GEMINI_1K = ["1024x1024", "848x1264", "1264x848", "896x1200", "1200x896", "928x1152", "1152x928", "768x1376", "1376x768", "1584x672"]
const GEMINI_2K = ["2048x2048", "1696x2528", "2528x1696", "1792x2400", "2400x1792", "1856x2304", "2304x1856", "1536x2752", "2752x1536", "3168x1344"]
const GEMINI_4K = ["4096x4096", "3392x5056", "5056x3392", "3584x4800", "4800x3584", "3712x4608", "4608x3712", "3072x5504", "5504x3072", "6336x2688"]

function gptImage(opts: { transparent: boolean; formats: readonly Format[]; quality?: readonly string[]; note?: string }): ModelSpec {
  const background: readonly Background[] = opts.transparent ? ["opaque", "transparent", "auto"] : ["opaque", "auto"]
  const caps: Caps = { sizes: GPT_SIZES, quality: opts.quality ?? GPT_QUALITY, background, formats: opts.formats, maxN: 4 }
  return {
    family: "gpt-image",
    note: opts.note,
    generate: caps,
    edit: { ...caps, maxImages: 16, mask: true },
    defaults: { quality: "medium", background: "opaque" },
  }
}

function gemini(sizes: readonly string[], note: string): ModelSpec {
  const caps: Caps = { sizes: { kind: "list", sizes }, maxN: 1 }
  return { family: "gemini", note, generate: caps, edit: { ...caps, maxImages: 16, mask: false } }
}

export const BUILTIN_MODELS: Record<string, Record<string, ModelSpec>> = {
  saia: {
    flux: {
      family: "flux",
      note: "Free. FLUX.1-schnell, ~5 s. Edits use Qwen-Image-Edit (~40 s) and always return 1024x1024.",
      generate: {
        sizes: { kind: "grid", multiple: 8, maxEdge: 1920, auto: false },
        quality: ["standard", "hd"],
        maxN: 4,
      },
      edit: {
        sizes: { kind: "fixed", size: "1024x1024" },
        maxN: 1,
        maxImages: 4,
        mask: false,
        model: "image-edit-2511",
        headers: { "inference-service": "image-edit-2511" },
      },
    },
  },
  requesty: {
    "azure/openai/gpt-image-2": gptImage({ transparent: true, formats: ["png", "jpeg"], note: "GPT Image 2 via Azure, ~10-15 s." }),
    "openai/gpt-image-2": gptImage({ transparent: false, formats: ["png", "jpeg", "webp"], note: "GPT Image 2, no transparency." }),
    "openai/gpt-image-2.5-flare": gptImage({
      transparent: true,
      formats: ["png", "jpeg", "webp"],
      quality: [...GPT_QUALITY, "xhigh"],
      note: "GPT Image 2.5 flare. Supports xhigh quality (slow, expensive).",
    }),
    "openai/gpt-image-2.5-sunburst": gptImage({
      transparent: true,
      formats: ["png", "jpeg", "webp"],
      quality: [...GPT_QUALITY, "xhigh"],
      note: "GPT Image 2.5 sunburst. Supports xhigh quality; usually slower than flare.",
    }),
    "vertex/google/gemini-3.1-flash-image": gemini(
      [...GEMINI_1K, ...GEMINI_2K, ...GEMINI_4K],
      "Gemini 3.1 Flash Image, fast, up to 4K. Only listed sizes; always opaque PNG.",
    ),
    "vertex/google/gemini-3-pro-image": gemini(
      GEMINI_1K,
      "Gemini 3 Pro Image, best Gemini quality, 1K sizes only; always opaque PNG.",
    ),
  },
}

export const GENERIC_MODEL: ModelSpec = {
  family: "generic",
  note: "Unknown model: settings are passed through unchecked.",
  generate: { sizes: { kind: "any" }, maxN: 4 },
  edit: { sizes: { kind: "any" }, maxN: 4, maxImages: 16, mask: true },
}

export function parseSize(size: string): { width: number; height: number } | undefined {
  const match = /^(\d{1,5})x(\d{1,5})$/.exec(size)
  if (!match) return undefined
  return { width: Number(match[1]), height: Number(match[2]) }
}

/** Returns an error message, or undefined when the size is acceptable. */
export function checkSize(rule: SizeRule, size: string): string | undefined {
  switch (rule.kind) {
    case "any":
      return undefined
    case "fixed":
      return size === rule.size ? undefined : `size cannot be chosen; the output is always ${rule.size}. Omit size.`
    case "list":
      return rule.sizes.includes(size) ? undefined : `size must be one of: ${rule.sizes.join(", ")}`
    case "grid": {
      if (size === "auto") return rule.auto ? undefined : `size "auto" is not supported; give WIDTHxHEIGHT`
      const parsed = parseSize(size)
      if (!parsed) return `size must be "WIDTHxHEIGHT"${rule.auto ? ' or "auto"' : ""}`
      const { width, height } = parsed
      if (width % rule.multiple || height % rule.multiple) return `width and height must be multiples of ${rule.multiple}`
      if (Math.max(width, height) > rule.maxEdge) return `the longest edge must be at most ${rule.maxEdge}`
      if (Math.min(width, height) < rule.multiple) return `width and height must be at least ${rule.multiple}`
      if (rule.maxRatio && Math.max(width, height) / Math.min(width, height) > rule.maxRatio)
        return `the aspect ratio must be at most ${rule.maxRatio}:1`
      return undefined
    }
  }
}

export function describeSizes(rule: SizeRule): string {
  switch (rule.kind) {
    case "any":
      return "any"
    case "fixed":
      return `always ${rule.size}`
    case "list":
      return rule.sizes.join(", ")
    case "grid": {
      const parts = [`WxH, multiples of ${rule.multiple}, longest edge <= ${rule.maxEdge}`]
      if (rule.maxRatio) parts.push(`ratio <= ${rule.maxRatio}:1`)
      if (rule.auto) parts.push(`or "auto"`)
      return parts.join(", ")
    }
  }
}
