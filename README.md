# opencode-imagegen

OpenCode V2 plugin that adds an image generation and editing tool backed by
OpenAI-compatible Images APIs. Built for two providers:

- **SAIA** (GWDG Chat AI): FLUX.1-schnell for generation, Qwen-Image-Edit for edits. Free with an academic account.
- **Requesty**: OpenAI gpt-image and Google Gemini image models. Paid.

Credentials come from OpenCode's own integration connections (`saia`, `requesty`).
A key is only ever sent to the base URL of its own provider.

Status: in development.

- Provider test results and design notes: [docs/provider-findings.md](docs/provider-findings.md)
- Probe script used for those tests: [docs/probe.sh](docs/probe.sh)

## Development

```bash
bun install
bun run check   # typecheck + unit tests
```

## Credits

Ideas and parts of the design come from two MIT-licensed plugins:
[opencode-gpt-imagegen](https://github.com/yuji-hatakeyama/opencode-gpt-imagegen) and
[opencode-image-generation](https://github.com/Krablante/opencode-image-generation).
