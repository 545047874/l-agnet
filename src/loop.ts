import type { Model, Msg, Tool, ToolSpec } from "./types.ts";

export type RunResult = { answer: string; messages: Msg[] };

/** Run until the model replies without tool calls, or the turn limit is hit. */
export async function run(
  model: Model,
  tools: Record<string, Tool>,
  specs: ToolSpec[],
  question: string,
  maxTurns = 8,
): Promise<RunResult> {
  const messages: Msg[] = [{ role: "user", content: question }];

  for (let turn = 0; turn < maxTurns; turn++) {
    const reply = await model({ messages, tools: specs });
    messages.push({ role: "assistant", content: reply.content, toolCalls: reply.toolCalls });

    if (reply.toolCalls.length === 0) return { answer: reply.content, messages };

    // Every tool call must get exactly one result, matched by id, in request order.
    for (const call of reply.toolCalls) {
      const tool = tools[call.name];
      let result: { content: string; isError: boolean };
      if (!tool) {
        result = { content: `unknown tool ${call.name}`, isError: true };
      } else {
        // Tool failures must not escape run(): every call gets an isError toolResult (cf. Pi agent-loop.ts).
        try {
          result = await tool(call.args);
        } catch (error) {
          result = {
            content: error instanceof Error ? error.message : String(error),
            isError: true,
          };
        }
      }
      messages.push({ role: "toolResult", ...result, toolCallId: call.id, name: call.name });
    }
  }

  throw new Error("turn limit exceeded");
}
