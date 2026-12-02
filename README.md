# opencode-imagegen

OpenCode V2 plugin that adds an `imagegen` tool for generating and editing images through
OpenAI-compatible Images APIs. Built for two providers:

- **SAIA** (GWDG Chat AI): FLUX.1-schnell for generation, Qwen-Image-Edit for edits. Free with an academic account.
- **Requesty**: OpenAI gpt-image and Google Gemini image models. Paid.

Credentials come from OpenCode's own integration connections (`saia`, `requesty`), with
`SAIA_API_KEY` / `REQUESTY_API_KEY` as a fallback. A key is only ever sent to the base URL
of its own provider, and never to image download URLs.

Status: in development (M2/M3 done: generation and edits on both providers).

## Features

- One tool, several models. The agent picks with `model` (e.g. `requesty/openai/gpt-image-2.5-flare`).
- Per-model capabilities from live probes: sizes, quality levels, transparency, formats, `n`,
  input image count and masks are checked **before** anything is sent. Settings a model
  would silently ignore are rejected with a clear message instead.
- gpt-image models always get explicit `quality` (default `medium`) and `background`
  (default `opaque`), because flare and sunburst otherwise default to expensive
  `xhigh` + transparent output.
- Handles all observed response shapes: JSON `b64_json`, `data:` URLs, real URLs, and
  SAIA's raw `image/png` edit responses.
- Never overwrites files: uses `-v2`, `-v3`, … and `-2`, `-3` for extra images; the file
  extension follows the actual image type.
- Reports the actual output size, provider-reported quality/background/tokens, and SAIA's
  remaining rate limit. The image is attached to the tool result so the agent can see it.
- Reading or writing outside the project directory asks for `external_directory` permission.

## Install (local)

Add the plugin directory to `plugins` in an `opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/home/oc/git/opencode-imagegen"]
}
```

Connect the providers in OpenCode (`/connect`) if they aren't already.

## Options

All optional. Without options, `saia` and `requesty` are both configured with their
built-in models, and `saia/flux` is the default.

```jsonc
{
  "plugins": [
    {
      "package": "/home/oc/git/opencode-imagegen",
      "options": {
        "default": "requesty",              // provider whose defaultModel is used when `model` is omitted
        "timeoutMs": 180000,
        "providers": {
          "saia": {},
          "requesty": {
            "baseURL": "https://router.eu.requesty.ai/v1",       // e.g. EU data residency
            "defaultModel": "vertex/google/gemini-3.1-flash-image",
            "models": {
              "openai/gpt-image-2": false,                       // hide a built-in model
              "some/new-model": true                             // add an unknown model (settings passed unchecked)
            }
          },
          "other": {                                             // any OpenAI-compatible Images API
            "baseURL": "https://images.example.com/v1",
            "integration": "other",
            "env": "OTHER_API_KEY",
            "models": { "model-x": true }
          }
        }
      }
    }
  ]
}
```

A model entry can also be an object that patches the built-in capabilities, e.g.
`{ "edit": false }` or `{ "generate": { "maxN": 1 } }`. See `src/models.ts` for the shape.

## Docs

- Provider test results and design notes: [docs/provider-findings.md](docs/provider-findings.md)
- Probe script used for those tests: [docs/probe.sh](docs/probe.sh)

## Development

```bash
bun install
bun run check   # typecheck + unit tests (no network, no keys)
```

## Credits

Ideas and parts of the design come from two MIT-licensed plugins:
[opencode-gpt-imagegen](https://github.com/yuji-hatakeyama/opencode-gpt-imagegen) and
[opencode-image-generation](https://github.com/Krablante/opencode-image-generation).
