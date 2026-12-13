import { OpenAI } from "openai/client";
import type { Assistant, Model, Msg, Tool, ToolSpec } from "./types.ts";
import type {
  ChatCompletion,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";

process.loadEnvFile(".env");

function toProviderMessages(messages: Msg[]): ChatCompletionMessageParam[] {
  return messages.map((m) => {
    if (m.role === "toolResult")
      return {
        role: "tool",
        tool_call_id: m.toolCallId,
        content: m.content,
      };
    if (m.role === "assistant")
      return {
        role: "assistant",
        content: m.content,
        ...(m.toolCalls.length > 0 && {
          tool_calls: m.toolCalls.map((c) => ({
            id: c.id,
            type: "function",
            function: {
              name: c.name,
              arguments: JSON.stringify(c.args),
            },
          })),
        }),
      };
    return {
      role: "user",
      content: m.content,
    };
  });
}

const client = new OpenAI({
  apiKey: process.env.DEEPSEEK_API_KEY,
  baseURL: "https://api.deepseek.com",
});

export function deepseekModel(apiKey: string, model: string): Model {
  return async ({ messages, tools }) => {
    const completion = await client.chat.completions.create({
      model: "deepseek-flash",
      messages: toProviderMessages(messages),
      tools: tools.map((s) => ({
        type: "function",
        function: {
          name: s.name,
          description: s.description,
          parameters: s.parameters,
        },
      })),
    });
    const msg = completion.choices[0]?.message;
    console.log("deepseekModel", JSON.stringify(msg, null, 2));
    return {
      content: msg.content ?? "",
      toolCalls: (msg.tool_calls ?? []).map((c) => ({
        id: c.id,
        name: c.type,
      })),
    };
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
