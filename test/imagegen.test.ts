import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import { parseConfig } from "../src/config.ts"
import type { CredentialSource } from "../src/credentials.ts"
import { runImagegen } from "../src/imagegen.ts"

const FIXTURES = path.join(import.meta.dir, "fixtures")
const fixture = (name: string) => Bun.file(path.join(FIXTURES, name)).text()

const KEYS: Record<string, string> = { saia: "saia-secret", requesty: "requesty-secret" }
const credentials: CredentialSource = { integrationKey: async (id) => KEYS[id], env: () => undefined }

interface Call {
  url: string
  headers: Headers
  body: BodyInit | null | undefined
}

function mockFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = []
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), headers: new Headers(init?.headers), body: init?.body }
    calls.push(call)
    return respond(call)
  }) as typeof fetch
  return { fn, calls }
}

const json = (text: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(text, { status, headers: { "content-type": "application/json", ...headers } })

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "imagegen-test-"))
  await fs.copyFile(path.join(FIXTURES, "tiny.png"), path.join(dir, "in.png"))
  await fs.copyFile(path.join(FIXTURES, "tiny-rgba.png"), path.join(dir, "mask.png"))
})
afterEach(() => fs.rm(dir, { recursive: true, force: true }))

const config = parseConfig(undefined)

describe("SAIA", () => {
  test("generation: JSON body, b64_json requested, no background/format sent, key only to SAIA", async () => {
    const { fn, calls } = mockFetch(async () => json(await fixture("saia-generate.json"), 200, { "x-ratelimit-remaining-requests-day": "1162" }))
    const result = await runImagegen(config, { prompt: "lantern", out: "out.png", size: "1536x1024" }, { directory: dir, credentials, fetch: fn })

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe("https://chat-ai.academiccloud.de/v1/images/generations")
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer saia-secret")
    expect(JSON.parse(calls[0]!.body as string)).toEqual({ prompt: "lantern", model: "flux", size: "1536x1024", response_format: "b64_json" })
    expect(result.saved[0]!.path).toBe(path.join(dir, "out.png"))
    expect(result.saved[0]!.width).toBe(4)
    expect(result.message).toContain("Remaining requests: day=1162")
  })

  test("generation: data: URL responses are decoded", async () => {
    const { fn } = mockFetch(async () => json(await fixture("saia-generate-url.json")))
    const result = await runImagegen(config, { prompt: "x", out: "u.png" }, { directory: dir, credentials, fetch: fn })
    expect(result.saved[0]!.mime).toBe("image/png")
  })

  test("edit: multipart with repeated `image` fields, no trailing slash, raw image/png response", async () => {
    const png = await Bun.file(path.join(FIXTURES, "tiny.png")).bytes()
    const { fn, calls } = mockFetch(() => new Response(png, { headers: { "content-type": "image/png" } }))
    await fs.copyFile(path.join(FIXTURES, "tiny.png"), path.join(dir, "in2.png"))
    const result = await runImagegen(
      config,
      { prompt: "watercolor", out: "edit.png", images: ["in.png", "in2.png"] },
      { directory: dir, credentials, fetch: fn },
    )

    expect(calls[0]!.url).toBe("https://chat-ai.academiccloud.de/v1/images/edits")
    expect(calls[0]!.headers.get("inference-service")).toBe("image-edit-2511")
    const form = calls[0]!.body as FormData
    expect(form.getAll("image")).toHaveLength(2)
    expect(form.getAll("image[]")).toHaveLength(0)
    expect(form.get("model")).toBe("image-edit-2511")
    expect(form.get("size")).toBeNull()
    expect(result.mode).toBe("edit")
  })

  test("422 detail errors become one readable line", async () => {
    const { fn } = mockFetch(async () => json(await fixture("saia-error-422.json"), 422))
    // 1608x944 passes local checks (multiples of 8) so the request reaches the mocked provider.
    expect(runImagegen(config, { prompt: "x", out: "e.png", size: "1608x944" }, { directory: dir, credentials, fetch: fn })).rejects.toThrow(
      "422: size: Both width and height must be multiples of 8",
    )
  })
})

describe("Requesty", () => {
  const model = "requesty/azure/openai/gpt-image-2"

  test("generation sends explicit quality/background and reports provider details", async () => {
    const { fn, calls } = mockFetch(async () => json(await fixture("requesty-generate-gptimage.json")))
    const result = await runImagegen(config, { prompt: "lantern", out: "r.png", model }, { directory: dir, credentials, fetch: fn })

    expect(calls[0]!.url).toBe("https://router.requesty.ai/v1/images/generations")
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer requesty-secret")
    expect(JSON.parse(calls[0]!.body as string)).toEqual({ prompt: "lantern", model: "azure/openai/gpt-image-2", quality: "medium", background: "opaque" })
    expect(result.message).toContain("quality: low")
    expect(result.message).toContain("output_tokens: 196")
  })

  test("edit: multipart image[] plus mask", async () => {
    const { fn, calls } = mockFetch(async () => json(await fixture("requesty-generate-gptimage.json")))
    await runImagegen(config, { prompt: "star", out: "m.png", model, images: ["in.png"], mask: "mask.png" }, { directory: dir, credentials, fetch: fn })
    const form = calls[0]!.body as FormData
    expect(calls[0]!.url).toBe("https://router.requesty.ai/v1/images/edits")
    expect(form.getAll("image[]")).toHaveLength(1)
    expect(form.get("mask")).toBeInstanceOf(Blob)
  })

  test("mask without alpha is rejected before any request", async () => {
    const { fn, calls } = mockFetch(() => json("{}"))
    expect(
      runImagegen(config, { prompt: "x", out: "m.png", model, images: ["in.png"], mask: "in.png" }, { directory: dir, credentials, fetch: fn }),
    ).rejects.toThrow(/alpha channel/)
    expect(calls).toHaveLength(0)
  })

  test("Gemini: only model, prompt and size are sent", async () => {
    const { fn, calls } = mockFetch(async () => json(await fixture("requesty-generate-gemini.json")))
    await runImagegen(
      config,
      { prompt: "x", out: "g.png", model: "vertex/google/gemini-3.1-flash-image", size: "1376x768" },
      { directory: dir, credentials, fetch: fn },
    )
    expect(JSON.parse(calls[0]!.body as string)).toEqual({ prompt: "x", model: "vertex/google/gemini-3.1-flash-image", size: "1376x768" })
  })

  test("returned size differing from the request is reported", async () => {
    const { fn } = mockFetch(async () => json(await fixture("requesty-generate-gemini.json")))
    const result = await runImagegen(
      config,
      { prompt: "x", out: "g.png", model: "vertex/google/gemini-3.1-flash-image", size: "1376x768" },
      { directory: dir, credentials, fetch: fn },
    )
    expect(result.message).toContain("1376x768 was requested, but the provider returned 4x4")
  })

  test("403 not-approved gets a hint", async () => {
    const { fn } = mockFetch(async () => json(await fixture("requesty-error-403-approval.json"), 403))
    expect(runImagegen(config, { prompt: "x", out: "e.png", model }, { directory: dir, credentials, fetch: fn })).rejects.toThrow(
      /Approve the model in the Requesty Model Library/,
    )
  })
})

describe("safety", () => {
  test("invalid settings fail before credentials are read or anything is sent", async () => {
    let read = false
    const spy: CredentialSource = { integrationKey: async () => ((read = true), "k"), env: () => undefined }
    const { fn, calls } = mockFetch(() => json("{}"))
    expect(runImagegen(config, { prompt: "x", out: "a.png", size: "1672x941" }, { directory: dir, credentials: spy, fetch: fn })).rejects.toThrow()
    expect(read).toBe(false)
    expect(calls).toHaveLength(0)
  })

  test("a custom provider gets only its own key", async () => {
    const custom = parseConfig({
      providers: { requesty: {}, mine: { baseURL: "https://img.example/v1", integration: "mine", models: { m: true } } },
    })
    const keys: CredentialSource = { integrationKey: async (id) => ({ requesty: "requesty-secret", mine: "mine-secret" })[id], env: () => undefined }
    const { fn, calls } = mockFetch(async () => json(await fixture("saia-generate.json")))
    await runImagegen(custom, { prompt: "x", out: "c.png", model: "mine/m" }, { directory: dir, credentials: keys, fetch: fn })
    expect(calls[0]!.url).toBe("https://img.example/v1/images/generations")
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer mine-secret")
  })

  test("a non-data image URL is downloaded without credentials", async () => {
    const custom = parseConfig({ providers: { mine: { baseURL: "https://img.example/v1", integration: "mine", models: { m: true } } } })
    const keys: CredentialSource = { integrationKey: async () => "mine-secret", env: () => undefined }
    const png = await Bun.file(path.join(FIXTURES, "tiny.png")).bytes()
    const { fn, calls } = mockFetch((call) =>
      call.url.startsWith("https://cdn.example/") ? new Response(png, { headers: { "content-type": "image/png" } }) : json('{"data":[{"url":"https://cdn.example/x.png"}]}'),
    )
    await runImagegen(custom, { prompt: "x", out: "d.png", model: "mine/m" }, { directory: dir, credentials: keys, fetch: fn })
    expect(calls[1]!.url).toBe("https://cdn.example/x.png")
    expect(calls[1]!.headers.get("authorization")).toBeNull()
  })

  test("never overwrites: -v2 for a taken name, -2 for extra images, extension follows the image type", async () => {
    await fs.writeFile(path.join(dir, "keep.png"), "old")
    const body = JSON.parse(await fixture("saia-generate.json"))
    body.data.push(body.data[0])
    const { fn } = mockFetch(() => json(JSON.stringify(body)))
    const result = await runImagegen(config, { prompt: "x", out: "keep.jpg", n: 2 }, { directory: dir, credentials, fetch: fn })
    expect(result.saved.map((s) => path.basename(s.path))).toEqual(["keep-v2.png", "keep-2.png"])
    expect(await Bun.file(path.join(dir, "keep.png")).text()).toBe("old")
  })

  test("reads and writes outside the directory need approval", async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "imagegen-outside-"))
    try {
      await fs.copyFile(path.join(FIXTURES, "tiny.png"), path.join(outside, "x.png"))
      const asked: string[] = []
      const { fn } = mockFetch(async () => json(await fixture("requesty-generate-gptimage.json")))
      await runImagegen(
        config,
        { prompt: "x", out: path.join(outside, "o.png"), model: "requesty/azure/openai/gpt-image-2", images: [path.join(outside, "x.png")] },
        {
          directory: dir,
          credentials,
          fetch: fn,
          allowExternalRead: async (p) => void asked.push(`read:${p}`),
          allowExternalWrite: async (p) => void asked.push(`write:${p}`),
        },
      )
      expect(asked).toEqual([`read:${path.join(outside, "x.png")}`, `write:${path.join(outside, "o.png")}`])
    } finally {
      await fs.rm(outside, { recursive: true, force: true })
    }
  })
})
