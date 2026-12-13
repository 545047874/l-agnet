import { OpenAI } from "openai/client";
import type {
  ChatCompletion,
  ChatCompletionAssistantMessageParam,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import type { Assistant, Model, Msg, ToolCall, ToolSpec } from "./types.ts";

const DEEPSEEK_BASE_URL = "https://api.deepseek.com";

/** The narrow part of the OpenAI SDK we depend on; lets offline tests inject a fake client. */
export type CompletionClient = {
  chat: {
    completions: {
      create(params: ChatCompletionCreateParamsNonStreaming): Promise<ChatCompletion>;
    };
  };
};

/** apiKey is used here, not read from the environment. Loading .env belongs to the entry script. */
export function createDeepseekClient(apiKey: string): OpenAI {
  return new OpenAI({ apiKey, baseURL: DEEPSEEK_BASE_URL });
}

/** Our Msg[] -> Chat Completions wire format. toolResult becomes a `tool` message with tool_call_id. */
export function toProviderMessages(messages: Msg[]): ChatCompletionMessageParam[] {
  return messages.map((m): ChatCompletionMessageParam => {
    if (m.role === "toolResult") {
      return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    }
    if (m.role === "assistant") {
      const assistant: ChatCompletionAssistantMessageParam = {
        role: "assistant",
        content: m.content,
      };
      if (m.toolCalls.length > 0) {
        assistant.tool_calls = m.toolCalls.map(
          (c): ChatCompletionMessageToolCall => ({
            id: c.id,
            type: "function",
            function: { name: c.name, arguments: JSON.stringify(c.args) },
          }),
        );
      }
      return assistant;
    }
    return { role: "user", content: m.content };
  });
}

export function toProviderTools(specs: ToolSpec[]): ChatCompletionTool[] {
  return specs.map(
    (s): ChatCompletionTool => ({
      type: "function",
      function: {
        name: s.name,
        description: s.description,
        parameters: s.parameters,
      },
    }),
  );
}

/**
 * Wire boundary for one tool call.
 * - `c.type !== "function"`: throw. We only declare function tools, so any other type is a
 *   protocol mismatch; silently turning it into a `{}` call would just produce a misleading
 *   "unknown tool" result and hide the real problem.
 * - Unparsable / non-object `arguments`: throw with the raw text. Never fall back to `{}` or
 *   hand half-parsed data to a tool (cf. Pi's `argumentsError`, which our ToolCall has no
 *   field for, so failing fast is the honest equivalent).
 */
export function toToolCall(c: ChatCompletionMessageToolCall): ToolCall {
  if (c.type !== "function") {
    throw new Error(
      `unsupported tool_calls type "${c.type}" (id=${c.id}): only "function" tools are declared`,
    );
  }

  let args: unknown;
  try {
    args = JSON.parse(c.function.arguments);
  } catch (error) {
    throw new Error(
      `invalid JSON arguments for tool "${c.function.name}" (id=${c.id}): ${(error as Error).message}; raw=${c.function.arguments}`,
    );
  }
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    throw new Error(
      `arguments for tool "${c.function.name}" (id=${c.id}) must be a JSON object, got ${JSON.stringify(c.function.arguments)}`,
    );
  }

  return { id: c.id, name: c.function.name, args: args as Record<string, unknown> };
}

export function toAssistant(completion: ChatCompletion): Assistant {
  const msg = completion.choices[0]?.message;
  if (!msg) {
    throw new Error("DeepSeek completion 缺少 choices[0].message，无法构造 assistant 回复");
  }
  const toolCalls = msg.tool_calls ?? [];
  if (!Array.isArray(toolCalls)) {
    throw new Error(
      `DeepSeek completion 的 choices[0].message.tool_calls 必须是数组，实际为 ${typeof toolCalls}`,
    );
  }
  return {
    content: msg.content ?? "",
    toolCalls: toolCalls.map(toToolCall),
  };
}

/**
 * Real model. `apiKey` builds the SDK client, `model` is sent on every request.
 * The optional `client` is an injection seam for offline tests; no .env is loaded here.
 */
export function deepseekModel(
  apiKey: string,
  model: string,
  client: CompletionClient = createDeepseekClient(apiKey),
): Model {
  return async ({ messages, tools }) => {
    const completion = await client.chat.completions.create({
      model,
      messages: toProviderMessages(messages),
      tools: toProviderTools(tools),
    });
    return toAssistant(completion);
  };
}
