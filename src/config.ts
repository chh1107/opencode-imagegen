import { BUILTIN_MODELS, GENERIC_MODEL, type ModelSpec } from "./models.ts"

export interface ProviderConfig {
  name: string
  baseURL: string
  /** OpenCode integration whose active connection holds the key. */
  integration?: string
  /** Environment variable consulted when the integration has no usable key. */
  env?: string
  /** "saia" switches edits to SAIA's multipart dialect and raw-image responses. */
  dialect: "openai" | "saia"
  models: Record<string, ModelSpec>
  defaultModel: string
}

export interface Config {
  providers: Record<string, ProviderConfig>
  defaultProvider: string
  timeoutMs: number
}

const KNOWN: Record<string, Omit<ProviderConfig, "name" | "models" | "defaultModel"> & { defaultModel: string }> = {
  saia: {
    baseURL: "https://chat-ai.academiccloud.de/v1",
    integration: "saia",
    env: "SAIA_API_KEY",
    dialect: "saia",
    defaultModel: "flux",
  },
  requesty: {
    baseURL: "https://router.requesty.ai/v1",
    integration: "requesty",
    env: "REQUESTY_API_KEY",
    dialect: "openai",
    defaultModel: "azure/openai/gpt-image-2",
  },
}

const DEFAULT_TIMEOUT_MS = 180_000

type Raw = Record<string, unknown>

function isObject(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function str(value: unknown, where: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${where} must be a non-empty string`)
  return value
}

function url(value: string, where: string): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`${where} must be a URL`)
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error(`${where} must be http(s)`)
  if (parsed.search || parsed.hash) throw new Error(`${where} must not have a query or fragment`)
  return value.replace(/\/+$/, "")
}

function mergeSpec(base: ModelSpec, patch: unknown, where: string): ModelSpec {
  if (patch === undefined || patch === true) return base
  if (!isObject(patch)) throw new Error(`${where} must be an object or true`)
  const merged = { ...base, ...patch } as ModelSpec
  if (isObject(patch.generate)) merged.generate = { ...base.generate, ...(patch.generate as object) }
  if (patch.edit === false) delete merged.edit
  else if (isObject(patch.edit)) merged.edit = { ...(base.edit ?? GENERIC_MODEL.edit!), ...(patch.edit as object) }
  return merged
}

/**
 * Options shape (all optional):
 * {
 *   "default": "saia",
 *   "timeoutMs": 180000,
 *   "providers": {
 *     "saia": { "defaultModel": "flux" },
 *     "requesty": { "baseURL": "...", "defaultModel": "...", "models": { "<id>": true | { ...ModelSpec patch } } },
 *     "<custom>": { "baseURL": "...", "integration": "...", "env": "...", "models": { "<id>": true } }
 *   }
 * }
 * With no providers given, saia and requesty are both configured with their built-in models.
 */
export function parseConfig(options: unknown): Config {
  const raw: Raw = options === undefined ? {} : isObject(options) ? options : {}
  if (options !== undefined && !isObject(options)) throw new Error("plugin options must be an object")

  const rawProviders = raw.providers === undefined ? { saia: {}, requesty: {} } : raw.providers
  if (!isObject(rawProviders)) throw new Error("providers must be an object")

  const providers: Record<string, ProviderConfig> = {}
  for (const [name, entry] of Object.entries(rawProviders)) {
    if (entry === false) continue
    const where = `providers.${name}`
    const p: Raw = entry === true || entry === undefined ? {} : isObject(entry) ? entry : {}
    if (entry !== true && entry !== undefined && !isObject(entry)) throw new Error(`${where} must be an object`)
    const known = KNOWN[name]

    const baseURL = str(p.baseURL, `${where}.baseURL`) ?? known?.baseURL
    if (!baseURL) throw new Error(`${where}.baseURL is required`)
    const dialect = (str(p.dialect, `${where}.dialect`) ?? known?.dialect ?? "openai") as ProviderConfig["dialect"]
    if (dialect !== "openai" && dialect !== "saia") throw new Error(`${where}.dialect must be "openai" or "saia"`)

    const builtin = BUILTIN_MODELS[name] ?? {}
    const models: Record<string, ModelSpec> = { ...builtin }
    if (p.models !== undefined) {
      if (!isObject(p.models)) throw new Error(`${where}.models must be an object`)
      for (const [id, patch] of Object.entries(p.models)) {
        if (patch === false) {
          delete models[id]
          continue
        }
        models[id] = mergeSpec(models[id] ?? GENERIC_MODEL, patch, `${where}.models.${id}`)
      }
    }
    const ids = Object.keys(models)
    if (ids.length === 0) throw new Error(`${where} has no models; add some under ${where}.models`)
    const defaultModel = str(p.defaultModel, `${where}.defaultModel`) ?? known?.defaultModel ?? ids[0]!
    if (!models[defaultModel]) throw new Error(`${where}.defaultModel "${defaultModel}" is not one of: ${ids.join(", ")}`)

    providers[name] = {
      name,
      baseURL: url(baseURL, `${where}.baseURL`),
      integration: str(p.integration, `${where}.integration`) ?? known?.integration,
      env: str(p.env, `${where}.env`) ?? known?.env,
      dialect,
      models,
      defaultModel,
    }
  }

  const names = Object.keys(providers)
  if (names.length === 0) throw new Error("no providers configured")
  const defaultProvider = str(raw.default, "default") ?? names[0]!
  if (!providers[defaultProvider]) throw new Error(`default "${defaultProvider}" is not one of: ${names.join(", ")}`)

  const timeoutMs = raw.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(raw.timeoutMs)
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("timeoutMs must be a positive number")

  return { providers, defaultProvider, timeoutMs }
}

/** Resolves `"provider/model"`, a bare model ID, or a provider name to a configured model. */
export function resolveModel(
  config: Config,
  selector: string | undefined,
): { provider: ProviderConfig; modelID: string; spec: ModelSpec } {
  const pick = (provider: ProviderConfig, modelID: string) => ({ provider, modelID, spec: provider.models[modelID]! })
  if (!selector) {
    const provider = config.providers[config.defaultProvider]!
    return pick(provider, provider.defaultModel)
  }
  const asProvider = config.providers[selector]
  if (asProvider) return pick(asProvider, asProvider.defaultModel)

  const slash = selector.indexOf("/")
  if (slash > 0) {
    const provider = config.providers[selector.slice(0, slash)]
    const rest = selector.slice(slash + 1)
    if (provider?.models[rest]) return pick(provider, rest)
  }
  const matches = Object.values(config.providers).filter((p) => p.models[selector])
  if (matches.length === 1) return pick(matches[0]!, selector)
  if (matches.length > 1)
    throw new Error(`model "${selector}" exists in several providers; use one of: ${matches.map((p) => `${p.name}/${selector}`).join(", ")}`)
  throw new Error(`unknown model "${selector}". Available: ${listModels(config).join(", ")}`)
}

export function listModels(config: Config): string[] {
  return Object.values(config.providers).flatMap((p) => Object.keys(p.models).map((id) => `${p.name}/${id}`))
}
