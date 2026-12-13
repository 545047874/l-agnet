import assert from "node:assert/strict";
import test from "node:test";
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionMessageToolCall,
} from "openai/resources/chat/completions";
import {
  createDeepseekClient,
  deepseekModel,
  toAssistant,
  type CompletionClient,
} from "./deepseek.model.ts";
import { createWriteTool, writeSpec } from "./fake.model.ts";
import { run } from "./loop.ts";

function fakeCompletion(
  toolCalls?: ChatCompletionMessageToolCall[],
  content: string | null = null,
): ChatCompletion {
  return {
    id: "chatcmpl-offline",
    object: "chat.completion",
    created: 0,
    model: "offline-model",
    choices: [
      {
        index: 0,
        finish_reason: toolCalls ? "tool_calls" : "stop",
        logprobs: null,
        message: {
          role: "assistant",
          content,
          refusal: null,
          ...(toolCalls ? { tool_calls: toolCalls } : {}),
        },
      },
    ],
  };
}

function fakeClient(replies: ChatCompletion[]) {
  const calls: ChatCompletionCreateParamsNonStreaming[] = [];
  let index = 0;
  const client: CompletionClient = {
    chat: {
      completions: {
        async create(params) {
          calls.push(params);
          const reply = replies[Math.min(index, replies.length - 1)];
          index += 1;
          if (!reply) throw new Error("fakeClient 没有配置回复");
          return reply;
        },
      },
    },
  };
  return { client, calls };
}

const callWrite: ChatCompletionMessageToolCall = {
  id: "call_1",
  type: "function",
  function: { name: "write", arguments: '{"path":"test.md","content":"helloworld"}' },
};

test("apiKey 用于构造 client，baseURL 指向 DeepSeek（不联网）", () => {
  const client = createDeepseekClient("offline-key");
  assert.equal(client.apiKey, "offline-key");
  assert.equal(client.baseURL, "https://api.deepseek.com");
});

test("(a) 发出的 messages 里 tool_calls[].id 与 tool_call_id 对齐，tools[].parameters 来自 writeSpec", async () => {
  const { client, calls } = fakeClient([
    fakeCompletion([callWrite]),
    fakeCompletion(undefined, "已创建 test.md"),
  ]);
  const files = new Map<string, string>();

  const { answer, messages } = await run(
    deepseekModel("offline-key", "offline-model", client),
    { write: createWriteTool(files) },
    [writeSpec],
    "创建 test.md",
  );

  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.model, "offline-model");
  assert.equal(calls[1]?.model, "offline-model");
  assert.deepEqual(calls[0]?.tools, [
    {
      type: "function",
      function: {
        name: writeSpec.name,
        description: writeSpec.description,
        parameters: writeSpec.parameters,
      },
    },
  ]);

  const sent = calls[1]?.messages ?? [];
  const assistantMsg = sent.find((m) => m.role === "assistant");
  const toolMsg = sent.find((m) => m.role === "tool");
  if (assistantMsg?.role !== "assistant" || toolMsg?.role !== "tool") {
    throw new Error("第二轮请求里缺少 assistant/tool 消息");
  }
  const ids = (assistantMsg.tool_calls ?? []).map((c) => c.id);
  assert.deepEqual(ids, ["call_1"]);
  assert.equal(toolMsg.tool_call_id, ids[0]);
  assert.equal(toolMsg.content, "Successfully wrote to test.md");
  assert.deepEqual(
    (assistantMsg.tool_calls ?? [])[0],
    {
      id: "call_1",
      type: "function",
      function: { name: "write", arguments: '{"path":"test.md","content":"helloworld"}' },
    },
  );

  assert.equal(files.get("test.md"), "helloworld");
  assert.equal(answer, "已创建 test.md");
  assert.deepEqual(
    messages.map((m) => m.role),
    ["user", "assistant", "toolResult", "assistant"],
  );
});

test("(b) 响应里的 arguments 字符串还原成对象，name 取自 function.name", async () => {
  const { client } = fakeClient([
    fakeCompletion([
      {
        id: "call_9",
        type: "function",
        function: { name: "write", arguments: '{"path":"a.md","content":"A"}' },
      },
    ]),
  ]);

  const reply = await deepseekModel("offline-key", "offline-model", client)({
    messages: [{ role: "user", content: "写文件" }],
    tools: [writeSpec],
  });

  assert.deepEqual(reply, {
    content: "",
    toolCalls: [{ id: "call_9", name: "write", args: { path: "a.md", content: "A" } }],
  });
});

test("(c) 半截 JSON 的 arguments 在 wire 边界被拒绝，不把 {} 或半截数据交给工具", async () => {
  const { client } = fakeClient([
    fakeCompletion([
      {
        id: "call_bad",
        type: "function",
        function: { name: "write", arguments: '{"path":"test.md"' },
      },
    ]),
  ]);
  const files = new Map<string, string>();

  await assert.rejects(
    run(
      deepseekModel("offline-key", "offline-model", client),
      { write: createWriteTool(files) },
      [writeSpec],
      "创建 test.md",
    ),
    /invalid JSON arguments for tool "write" \(id=call_bad\)/,
  );
  assert.equal(files.size, 0);
});

test("arguments 不是 JSON object 时明确报错", async () => {
  const { client } = fakeClient([
    fakeCompletion([
      { id: "call_arr", type: "function", function: { name: "write", arguments: "[]" } },
    ]),
  ]);

  await assert.rejects(
    deepseekModel("offline-key", "offline-model", client)({
      messages: [{ role: "user", content: "写文件" }],
      tools: [writeSpec],
    }),
    /arguments for tool "write" \(id=call_arr\) must be a JSON object/,
  );
});

test("c.type !== function 时按协议不匹配处理：直接抛错，不伪装成工具调用", async () => {
  const { client } = fakeClient([
    fakeCompletion([
      { id: "call_custom", type: "custom", custom: { name: "write", input: "{}" } },
    ]),
  ]);

  await assert.rejects(
    deepseekModel("offline-key", "offline-model", client)({
      messages: [{ role: "user", content: "写文件" }],
      tools: [writeSpec],
    }),
    /unsupported tool_calls type "custom" \(id=call_custom\)/,
  );
});

test("(Q1) tool_calls 为畸形非数组时明确报错，不出现 .map is not a function", () => {
  const completion = fakeCompletion();
  const wire = completion as unknown as {
    choices: { message: { tool_calls: unknown } }[];
  };
  wire.choices[0].message.tool_calls = "not-an-array";

  assert.throws(() => toAssistant(completion), /tool_calls 必须是数组，实际为 string/);
});

test("completion 缺少 choices[0].message 时明确报错", async () => {
  const empty: ChatCompletion = { ...fakeCompletion(), choices: [] };
  const { client } = fakeClient([empty]);

  await assert.rejects(
    deepseekModel("offline-key", "offline-model", client)({
      messages: [{ role: "user", content: "写文件" }],
      tools: [writeSpec],
    }),
    /缺少 choices\[0\]\.message/,
  );
});
