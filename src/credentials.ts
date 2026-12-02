import type { ProviderConfig } from "./config.ts"

export interface CredentialSource {
  /** Returns the API key held by the integration's active connection, if any. */
  integrationKey(integrationID: string): Promise<string | undefined>
  env(name: string): string | undefined
}

export async function resolveKey(provider: ProviderConfig, source: CredentialSource): Promise<string> {
  if (provider.integration) {
    const key = await source.integrationKey(provider.integration)
    if (key) return key
  }
  if (provider.env) {
    const key = source.env(provider.env)
    if (key) return key
  }
  const where = [
    provider.integration && `connect "${provider.integration}" in OpenCode (/connect)`,
    provider.env && `set ${provider.env}`,
  ].filter(Boolean)
  throw new Error(`No API key for ${provider.name}: ${where.join(" or ") || "configure an integration or env variable"}.`)
}
