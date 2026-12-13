import type { Assistant, Model, Tool, ToolSpec } from "./types.ts";

/**
 * Offline stand-in for a model: replays a scripted list of assistant replies in order.
 * When the script runs out, the last reply is repeated so the runner can hit its turn limit.
 */
export function scriptedModel(script: Assistant[]): Model {
  let index = 0;
  return async () => {
    const reply = script[Math.min(index, script.length - 1)];
    index += 1;
    return reply ?? { content: "", toolCalls: [] };
  };
}

/** In-memory write tool, standing in for the filesystem. */
export function createWriteTool(files: Map<string, string>): Tool {
  return async (args) => {
    const path = String(args.path);
    files.set(path, String(args.content));
    return {
      content: `Successfully wrote to ${path}`,
      isError: false,
    };
  };
}

export const writeSpec: ToolSpec = {
  name: "write",
  description:
    "Write content to a file. Creates the file if it doesn't exist, overwrites if it does.",
  parameters: {
    type: "object",
    properties: {
      path: {
        type: "string",
      },
      content: {
        type: "string",
      },
    },
    required: ["path", "content"],
  },
};
