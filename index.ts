import { Plugin } from "@opencode/plugin"
import { parseConfig } from "./src/config.ts"
import { describeTool, inputSchema } from "./src/describe.ts"
import { runImagegen } from "./src/imagegen.ts"
import type { ToolArgs } from "./src/validate.ts"

export default Plugin.define({
  id: "imagegen",
  async setup(ctx) {
    const config = parseConfig(ctx.options)

    const credentials = {
      async integrationKey(integrationID: string) {
        const connection = await ctx.integration.connection.active(integrationID).catch(() => undefined)
        const credential = connection ? await ctx.integration.connection.resolve(connection).catch(() => undefined) : undefined
        return credential?.type === "key" ? credential.key : undefined
      },
      env: (name: string) => process.env[name],
    }

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "imagegen",
        description: describeTool(config),
        input: inputSchema(config),
        options: { codemode: false },
        async execute(input, context) {
          const session = await ctx.session.get({ sessionID: context.sessionID })
          const directory = session.location.directory
          const ask = (action: string) => async (paths: string[]) =>
            ctx.permission.assert({
              sessionID: context.sessionID,
              agent: context.agent,
              source: { type: "tool", messageID: context.messageID, id: context.id },
              action,
              resources: paths,
            })

          await context.progress({ status: "generating image" })
          const result = await runImagegen(config, input as ToolArgs, {
            directory,
            credentials,
            fetch,
            signal: context.signal,
            allowExternalRead: ask("external_directory"),
            allowExternalWrite: ask("external_directory"),
          })

          return {
            content: [
              { type: "text", text: result.message },
              ...result.saved.map((image) => ({
                type: "file" as const,
                uri: `data:${image.mime};base64,${Buffer.from(image.bytes).toString("base64")}`,
                mime: image.mime,
                name: image.path.split("/").at(-1),
              })),
            ],
            metadata: { model: result.model, mode: result.mode, paths: result.saved.map((s) => s.path) },
          }
        },
      })
    })
  },
})
