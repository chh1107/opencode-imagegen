import { describe, expect, test } from "bun:test"
import { BUILTIN_MODELS, checkSize } from "../src/models.ts"

const gpt = BUILTIN_MODELS.requesty!["azure/openai/gpt-image-2"]!.generate.sizes
const flux = BUILTIN_MODELS.saia!.flux!.generate.sizes
const geminiPro = BUILTIN_MODELS.requesty!["vertex/google/gemini-3-pro-image"]!.generate.sizes
const geminiFlash = BUILTIN_MODELS.requesty!["vertex/google/gemini-3.1-flash-image"]!.generate.sizes

describe("size rules match the probe results", () => {
  test.each([
    ["1024x1024", true],
    ["1536x1024", true],
    ["2048x1152", true],
    ["3840x2160", true],
    ["auto", true],
    ["1672x941", false], // not divisible by 16 (probe r26)
    ["4096x4096", false], // longest edge > 3840 (probe r31)
    ["2048x512", false], // ratio > 3:1 (probe r32)
    ["16:9", false],
  ])("gpt-image %s -> %p", (size, ok) => {
    expect(checkSize(gpt, size) === undefined).toBe(ok)
  })

  test.each([
    ["1024x1024", true],
    ["1536x1024", true],
    ["512x512", true],
    ["1672x941", false], // not a multiple of 8 (probe s05)
    ["2048x2048", false], // edge > 1920 (probe s12)
    ["auto", false],
  ])("flux %s -> %p", (size, ok) => {
    expect(checkSize(flux, size) === undefined).toBe(ok)
  })

  test("gemini accepts only listed sizes; pro only the 1K column", () => {
    expect(checkSize(geminiFlash, "2752x1536")).toBeUndefined()
    expect(checkSize(geminiFlash, "4096x4096")).toBeUndefined()
    expect(checkSize(geminiFlash, "1408x768")).toContain("must be one of") // its own default, rejected (probe gfs)
    expect(checkSize(geminiFlash, "auto")).toContain("must be one of")
    expect(checkSize(geminiPro, "1376x768")).toBeUndefined()
    expect(checkSize(geminiPro, "2048x2048")).toContain("must be one of")
  })

  test("SAIA edits have a fixed size", () => {
    const edit = BUILTIN_MODELS.saia!.flux!.edit!.sizes
    expect(checkSize(edit, "1024x1024")).toBeUndefined()
    expect(checkSize(edit, "512x512")).toContain("always 1024x1024")
  })
})
