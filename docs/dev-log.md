# Development log

## 2026-12-02: M2/M3

Built generation and edits for SAIA and Requesty.

### End-to-end checks through OpenCode

Run with `opencode run --standalone` in a temporary folder whose `.opencode/opencode.json`
loads the plugin and denies all other tools:

| Run | Result |
|---|---|
| `saia/flux`, 512x512 | PNG 512×512, attached to the tool result, rate limit reported |
| `requesty/azure/openai/gpt-image-2`, 1024x1024, quality low, transparent | RGBA PNG; provider reported quality/background/tokens |
| `saia/flux` edit of the first image ("watercolor") | raw-PNG edit response handled; 1024×1024 |
| `saia/flux` with size 1672x941 + transparent | rejected locally with one combined message; no request, no file |

### Noted while testing

- The agent's summary of the watercolor edit claimed the edit "added" a stand, a box lantern
  and a stamp. All three were in the source image. The tool output was correct, the agent's
  commentary wasn't. Nothing to fix in the plugin.

### Open items

- Optional: an e2e test script that repeats the runs above (costs a little on Requesty).
- Optional: a V1 adapter (not needed on this machine).
- Optional: packaging (`bun build` → `dist`) and npm publishing; needs npm.
- Unknowns from `provider-findings.md`: sunburst with explicit `xhigh`; whether Gemini uses masks.
