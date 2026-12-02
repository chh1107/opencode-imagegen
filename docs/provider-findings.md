# Provider findings

Live probes of the SAIA and Requesty image endpoints, run 2026-12-01/02 with the
user's own keys. These results drive the model table in `src/models.ts`. Where they
contradict the providers' documentation, the probe results win.

Raw probe artifacts (headers without auth, bodies, decoded images, probe script) were
kept in `/tmp/opencode/imagegen-probe/`. Small redacted excerpts used by the unit tests
live in `test/fixtures/`.

Docs consulted:

- Requesty: <https://docs.requesty.ai/features/image-generation>
- SAIA: <https://docs.hpc.gwdg.de/services/ai-services/saia/index.html>,
  <https://docs.hpc.gwdg.de/services/ai-services/image-ai/index.html>

## SAIA (`https://chat-ai.academiccloud.de/v1`)

Auth: `Authorization: Bearer <key>`, same key as the chat models.

### Generation: `POST /images/generations` (JSON)

| Test | Result |
|---|---|
| Documented request (`flux`, `1024x1024`, `standard`, `b64_json`) | 200, PNG 1024×1024 RGB, ~5.5 s |
| Minimal `{model, prompt}` | works; defaults to 1024×1024 |
| `size: 1536x1024` | exactly 1536×1024 |
| `size: 1672x941` | 422: *width and height must be multiples of 8* |
| `size: 2048x2048` | 422: *width must be between 1 and 1920* |
| `quality: high` | 422: only `standard` or `hd` |
| `quality: hd` | accepted, ~2× slower (~10.5 s) |
| `background: transparent` | accepted but **ignored**: still opaque RGB |
| `output_format: webp` | accepted but **ignored**: still PNG |
| `n: 2` | returns 2 images |
| `response_format: url` | the "url" is a `data:image/png;base64,…` URL |
| `model: flux.1-schnell` | 422: only `flux` is accepted |

### Edits: `POST /images/edits` (multipart only)

| Test | Result |
|---|---|
| Documented URL with trailing slash (`/images/edits/`) | **307 redirect** to the URL without the slash. Don't use the slash. |
| Without trailing slash | 200 |
| Response format | **raw `image/png` bytes, not JSON** |
| Without the `inference-service: image-edit-2511` header | still works |
| `model=image-edit-2511` form field | accepted |
| `image[]` field name | 422 *field `image` required*: must be `image` |
| Two `image` fields | both used |
| `size=512x512`, `response_format=b64_json` | ignored: output is raw 1024×1024 PNG, byte-identical to the run without them |
| JSON body `image: [{image_url}]` | 422: multipart only |
| Latency | 34–43 s |

### Other

- `/models` lists **neither `flux` nor the edit model**, only chat models. Image model
  IDs must be hardcoded or configured.
- Rate-limit headers differ from the docs: `x-ratelimit-{limit,remaining,reset}-requests-{10s,hour,day}`.
  Observed limits: 10 per 10 s, 600/h, 1200/day (probably account-specific).
- Bad key: **401** `{"detail":"Invalid API key"}`. Validation errors: **422**
  `{"detail":[{"loc":[...],"msg":"..."}]}`.

## Requesty (`https://router.requesty.ai/v1`, EU: `https://router.eu.requesty.ai/v1`)

Auth: `Authorization: Bearer <key>`. Models must be approved for the key in the Requesty
Model Library; unapproved models return **403** *"The requested model is not approved for
this API key"*. Unknown provider/model IDs return 404; bare IDs like `gpt-image-2` return 400.
`/v1/models` lists **no image models** (chat only), so image model IDs come from config.

Contrary to the docs:

- Without `response_format`, responses still contain `b64_json`, not a URL.
- Generation sizes aren't limited to the three documented ones (see per-model rules).

Every gpt-image response includes top-level `background`, `output_format`, `quality`,
`size` and `usage` (tokens). Gemini responses include only `usage`. No rate-limit headers.
Bad key: **403** `{"error":{"origin":"router","message":"Invalid authorization token"}}`.
Errors are `{"error":{"origin":"router"|"provider","message":"..."}}`.

### OpenAI gpt-image models

| | `azure/openai/gpt-image-2` | `openai/gpt-image-2` | `openai/gpt-image-2.5-flare` | `openai/gpt-image-2.5-sunburst` |
|---|---|---|---|---|
| Transparent | yes | **no** (*"not supported for this model"*) | yes | yes |
| Formats | png, jpeg (webp → 400) | png, jpeg, webp | png, jpeg, webp | png, jpeg, webp |
| Quality | low/medium/high/auto (`standard` → 400) | low/medium/high/auto (`xhigh` → 400) | low/medium/high/auto/**xhigh** | `xhigh` reported for `auto`; explicit `xhigh` not tested |
| Defaults with nothing set | opaque | `low`, opaque | **`xhigh`, transparent** | **`xhigh`, transparent** |
| Sizes | multiples of 16, longest edge ≤ 3840, ratio ≤ 3:1, above a minimum pixel count, or `auto` (→ 1254×1254) | same | same | same (its own `auto` picked 1247×1261) |
| `n` | yes | yes | yes | yes |
| Edits: multipart `image[]`/`image`, JSON `image:[{image_url}]`, 2 images, mask | yes | yes | yes | yes |
| Masked-edit output | opaque | opaque | **RGBA** (outside of edit transparent) | **RGBA** |
| Typical time | 10–15 s | 7–43 s, once 93 s | 6–40 s | 9–88 s |

Rules that apply to all four:

- `256x256` → 400 *below the minimum pixel budget*. `4096x4096` → *longest edge ≤ 3840*.
  `2048x512` → *max aspect ratio 3:1*. `1672x941`/`1672x944` → *divisible by 16*.
- `background: transparent` + `output_format: jpeg` → 400 on every model that supports transparency.
- Mask without alpha channel → 400 *mask image missing alpha channel*.
- JSON edits with `images: [...]` (the Codex backend body) → 400 *missing parameter `image`*.
- `input_fidelity=high` on edits is accepted.
- flare and sunburst **default to `xhigh` quality and a transparent background**: with
  nothing set a 1024² image cost ~2,500–3,600 output tokens instead of ~200, and came back
  transparent. Always send `quality` and `background` explicitly.

### Gemini models (Vertex)

| | `vertex/google/gemini-3.1-flash-image` | `vertex/google/gemini-3-pro-image` |
|---|---|---|
| Sizes | only exact sizes from the table below (1K/2K/4K) | same sizes accepted, but **output capped at 1K** (2048² → 1024², 2752×1536 → 1376×768) |
| Other sizes | 400 *"Invalid request. See … api-reference"*, including `auto`, `1536x1024`, `16:9`, `1280x720` and `1408x768` (its own default output) | same |
| No `size` | 1408×768 | 1408×768 |
| `quality`, `background`, `output_format` | accepted but **ignored**: always opaque PNG | same |
| `n: 2` | accepted but **ignored**: always 1 image | same |
| Edits | multipart, JSON, 2 images, `size` from table; mask accepted, unclear if used | same |
| Time | 7–16 s (4K: 31 s) | 15–46 s |

Allowed Gemini sizes (from Requesty's docs, confirmed by the probes for 1K/2K/4K):

| Ratio | 1K | 2K | 4K |
|---|---|---|---|
| 1:1 | 1024x1024 | 2048x2048 | 4096x4096 |
| 2:3 | 848x1264 | 1696x2528 | 3392x5056 |
| 3:2 | 1264x848 | 2528x1696 | 5056x3392 |
| 3:4 | 896x1200 | 1792x2400 | 3584x4800 |
| 4:3 | 1200x896 | 2400x1792 | 4800x3584 |
| 4:5 | 928x1152 | 1856x2304 | 3712x4608 |
| 5:4 | 1152x928 | 2304x1856 | 4608x3712 |
| 9:16 | 768x1376 | 1536x2752 | 3072x5504 |
| 16:9 | 1376x768 | 2752x1536 | 5504x3072 |
| 21:9 | 1584x672 | 3168x1344 | 6336x2688 |

## SAIA vs Requesty

| | SAIA | Requesty (`azure/openai/gpt-image-2`) |
|---|---|---|
| Generate body | JSON, `model: "flux"` | JSON, `model` from config |
| Sizes | each edge 8–1920, multiples of 8 | multiples of 16, longest edge ≤ 3840, ratio ≤ 3:1, minimum pixel count, or `auto` |
| `quality` | `standard` / `hd` | `low` / `medium` / `high` / `auto` |
| Transparent | no (accepted but ignored) | yes |
| Formats | PNG only (others ignored) | png, jpeg |
| `n` | yes | yes |
| Generate response | JSON `b64_json` (or `data:` URL) | JSON `b64_json` |
| Edit body | multipart `image` (repeatable), no trailing slash | multipart `image[]`/`image` or JSON `image: [...]` |
| Edit options | none work; output always 1024×1024 | size, quality, background, format, mask, `input_fidelity` |
| Edit response | **raw `image/png` bytes** | JSON `b64_json` |
| Latency | gen ~5 s, edit 34–43 s | gen ~12–15 s, edit ~10 s |
| Errors | 401/422, `{detail}` | 400/403/404, `{error: {origin, message}}` |
| Limits | 10 per 10 s, 600/h, 1200/day (headers) | none reported |
| Cost | free | paid |

## Design implications

1. **Capabilities per model, not per provider.** The plugin ships a table for the tested
   models; config can override entries or add models. Unknown models get a conservative
   default: only `prompt`, `size` (unchecked) and `n`.
2. **Size checks per model family:**
   - gpt-image: multiples of 16, longest edge ≤ 3840, ratio ≤ 3:1, or `auto`.
   - gemini: exact sizes from the table only; pro limited to the 1K column.
   - flux (SAIA): multiples of 8, each edge ≤ 1920.
3. **Always send `quality` and `background`** where supported. Defaults: `quality: medium`,
   `background: opaque`, so flare/sunburst don't silently produce expensive transparent
   images. Reject `transparent` + `jpeg` before sending.
4. **Don't send settings a model ignores.** For Gemini send only `model`, `prompt`, `size`;
   for SAIA never send `background`/`output_format`. Only offer what the model can do.
5. **Response reader**: check `Content-Type` first. Raw image bytes → use as-is. JSON →
   `data[].b64_json`, else `data[].url` (`data:` URL decoded, real URL downloaded).
   Pass on `size`, `quality`, `usage` when present.
6. **Error reader**: handle `{error: {message}}` and `{detail: string | [{msg, loc}]}`.
   A 403 "not approved" should tell the user to approve the model in Requesty's Model Library.
7. **Mask check**: confirm the PNG has an alpha channel before sending (Requesty).
8. **Timeout** at least 180 s (two `auto`-size gpt-image requests took ~90 s).
9. **Report the actual output size** from the image header. Gemini returns no size and
   pro silently returns a smaller image than requested.
10. **SAIA edits can't set a size**: tell the agent the output is always 1024×1024.
11. **Rate limits**: on SAIA 429 or low remaining count, include `x-ratelimit-remaining-*`
    in the tool result.

## Still unknown

- Whether sunburst accepts an explicit `quality: "xhigh"` (probably).
- Whether Gemini actually uses the mask or just follows the prompt.
- What flare and sunburst are each best at; in simple tests they looked the same,
  sunburst was usually slower.
