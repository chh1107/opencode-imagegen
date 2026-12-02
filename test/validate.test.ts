import { describe, expect, test } from "bun:test"
import { parseConfig } from "../src/config.ts"
import { BUILTIN_MODELS } from "../src/models.ts"
import { resolveSettings } from "../src/validate.ts"

const flare = BUILTIN_MODELS.requesty!["openai/gpt-image-2.5-flare"]!
const openai2 = BUILTIN_MODELS.requesty!["openai/gpt-image-2"]!
const flux = BUILTIN_MODELS.saia!.flux!
const gemini = BUILTIN_MODELS.requesty!["vertex/google/gemini-3.1-flash-image"]!

describe("resolveSettings", () => {
  test("gpt-image models always get explicit quality and background (flare defaults to xhigh+transparent)", () => {
    const settings = resolveSettings(flare, { prompt: "x", out: "a.png" }, "m")
    expect(settings.quality).toBe("medium")
    expect(settings.background).toBe("opaque")
  })

  test("models that ignore quality/background get none sent", () => {
    const settings = resolveSettings(gemini, { prompt: "x", out: "a.png" }, "m")
    expect(settings.quality).toBeUndefined()
    expect(settings.background).toBeUndefined()
  })

  test("rejects settings a model silently ignores, all problems at once", () => {
    expect(() =>
      resolveSettings(flux, { prompt: "x", out: "a.png", background: "transparent", format: "webp", size: "1672x941" }, "saia/flux"),
    ).toThrow(/multiples of 8.*background is not supported.*format is not supported/)
  })

  test("rejects transparency where the provider would 400", () => {
    expect(() => resolveSettings(openai2, { prompt: "x", out: "a.png", background: "transparent" }, "m")).toThrow(/background must be one of/)
    expect(() => resolveSettings(flare, { prompt: "x", out: "a.png", background: "transparent", format: "jpeg" }, "m")).toThrow(/png or webp/)
  })

  test("xhigh only where supported", () => {
    expect(resolveSettings(flare, { prompt: "x", out: "a.png", quality: "xhigh" }, "m").quality).toBe("xhigh")
    expect(() => resolveSettings(openai2, { prompt: "x", out: "a.png", quality: "xhigh" }, "m")).toThrow(/quality must be one of/)
  })

  test("n and mask limits", () => {
    expect(() => resolveSettings(gemini, { prompt: "x", out: "a.png", n: 2 }, "m")).toThrow(/n must be 1/)
    expect(() => resolveSettings(flux, { prompt: "x", out: "a.png", images: ["a.png"], mask: "m.png" }, "m")).toThrow(/mask is not supported/)
    expect(() => resolveSettings(flare, { prompt: "x", out: "a.png", mask: "m.png" }, "m")).toThrow(/mask requires/)
  })

  test("SAIA edits reject a size other than 1024x1024", () => {
    expect(() => resolveSettings(flux, { prompt: "x", out: "a.png", images: ["a.png"], size: "512x512" }, "m")).toThrow(/always 1024x1024/)
  })
})

describe("parseConfig", () => {
  test("defaults configure saia and requesty with built-in models", () => {
    const config = parseConfig(undefined)
    expect(Object.keys(config.providers)).toEqual(["saia", "requesty"])
    expect(config.defaultProvider).toBe("saia")
    expect(config.providers.requesty!.defaultModel).toBe("azure/openai/gpt-image-2")
    expect(config.providers.saia!.integration).toBe("saia")
  })

  test("custom provider with an unknown model gets the generic spec", () => {
    const config = parseConfig({ providers: { mine: { baseURL: "https://img.example/v1/", models: { "x-1": true } } } })
    expect(config.providers.mine!.baseURL).toBe("https://img.example/v1")
    expect(config.providers.mine!.models["x-1"]!.family).toBe("generic")
  })

  test("models can be removed and patched", () => {
    const config = parseConfig({
      providers: { requesty: { models: { "openai/gpt-image-2": false, "vertex/google/gemini-3-pro-image": { edit: false } } } },
    })
    expect(config.providers.requesty!.models["openai/gpt-image-2"]).toBeUndefined()
    expect(config.providers.requesty!.models["vertex/google/gemini-3-pro-image"]!.edit).toBeUndefined()
  })

  test("rejects bad input", () => {
    expect(() => parseConfig({ providers: { mine: { models: { a: true } } } })).toThrow(/baseURL is required/)
    expect(() => parseConfig({ providers: { saia: { baseURL: "https://x/v1?k=1" } } })).toThrow(/query/)
    expect(() => parseConfig({ default: "nope" })).toThrow(/default "nope"/)
    expect(() => parseConfig({ providers: { requesty: { defaultModel: "nope" } } })).toThrow(/defaultModel/)
  })
})
