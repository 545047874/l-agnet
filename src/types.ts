export type ToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
};

/** Tool declaration sent to the model: name, description, and JSON Schema parameters. */
export type ToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

/** Executable tool. The model never calls this directly. */
export type Tool = (args: Record<string, unknown>) => Promise<{
  content: string;
  isError: boolean;
}>;

/** One assistant message: optional text plus zero or more tool requests. */
export type Assistant = { content: string; toolCalls: ToolCall[] };

export type Model = (input: { messages: Msg[]; tools: ToolSpec[] }) => Promise<Assistant>;

export type Msg =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls: ToolCall[] }
  | { role: "toolResult"; toolCallId: string; name: string; content: string; isError: boolean };
