import { describeSizes, type ModelSpec } from "./models.ts"
import type { Config } from "./config.ts"

function capsLine(spec: ModelSpec, edit: boolean): string {
  const caps = edit ? spec.edit : spec.generate
  if (!caps) return "no edits"
  const parts = [`size: ${describeSizes(caps.sizes)}`]
  if (caps.quality) parts.push(`quality: ${caps.quality.join("|")}`)
  if (caps.background) parts.push(`background: ${caps.background.join("|")}`)
  if (caps.formats) parts.push(`format: ${caps.formats.join("|")}`)
  parts.push(`n <= ${caps.maxN}`)
  return parts.join("; ")
}

function editLine(spec: ModelSpec): string {
  if (!spec.edit) return "not supported"
  const extra = [`images <= ${spec.edit.maxImages}`, ...(spec.edit.mask ? ["mask"] : [])].join("; ")
  const settings = capsLine(spec, true)
  return settings === capsLine(spec, false) ? `same settings; ${extra}` : `${settings}; ${extra}`
}

export function describeTool(config: Config): string {
  const lines = [
    "Generate a raster image from a text prompt, or edit/combine existing images when `images` are given.",
    "Use for AI-created bitmaps such as photos, illustrations, textures, sprites and mockups. Do not use when the result is better made as SVG, HTML/CSS or code.",
    "Reference images go in `images`; describe each image's role in the prompt (e.g. 'Image 1: the character, Image 2: the background').",
    "The image is saved to `out` (relative to the project). Existing files are never overwritten: a free name like `-v2` is used and reported. The extension follows the actual image type.",
    "Settings a model does not support are rejected, not ignored. The tool reports the actual output size, which can differ from the request.",
    "",
    `Models (pass as \`model\`; default: ${config.defaultProvider}/${config.providers[config.defaultProvider]!.defaultModel}):`,
  ]
  for (const provider of Object.values(config.providers)) {
    for (const [id, spec] of Object.entries(provider.models)) {
      const tag = id === provider.defaultModel ? " (provider default)" : ""
      lines.push(`- ${provider.name}/${id}${tag}${spec.note ? `: ${spec.note}` : ""}`)
      lines.push(`  generate: ${capsLine(spec, false)}`)
      lines.push(`  edit: ${editLine(spec)}`)
    }
  }
  return lines.join("\n")
}

export function inputSchema(config: Config) {
  const models = Object.values(config.providers).flatMap((p) => Object.keys(p.models).map((id) => `${p.name}/${id}`))
  return {
    type: "object",
    properties: {
      prompt: { type: "string", description: "Detailed description of the image, or of the edit to make." },
      out: { type: "string", description: "Output file path, relative to the project directory unless absolute." },
      model: { type: "string", enum: models, description: "Model to use. Omit for the default." },
      size: { type: "string", description: 'Output size as "WIDTHxHEIGHT" (or "auto" where supported). See the model list for allowed sizes.' },
      quality: { type: "string", description: "Quality level, if the model supports it." },
      background: { type: "string", enum: ["opaque", "transparent", "auto"], description: "Background, if the model supports it." },
      format: { type: "string", enum: ["png", "jpeg", "webp"], description: "Output format, if the model supports it." },
      n: { type: "integer", minimum: 1, description: "Number of images. Default 1." },
      images: { type: "array", items: { type: "string" }, description: "Input image paths for edits or as references." },
      mask: { type: "string", description: "PNG mask with alpha; transparent pixels mark the area to change. Needs exactly the images to edit." },
    },
    required: ["prompt", "out"],
    additionalProperties: false,
  } as const
}
