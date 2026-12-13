import assert from "node:assert/strict";
import test from "node:test";
import { createWriteTool, scriptedModel, writeSpec } from "./fake.model.ts";
import { run } from "./loop.ts";

test("一次工具调用后结果回填，模型第二轮回答并停止", async () => {
  const files = new Map<string, string>();
  const model = scriptedModel([
    {
      content: "",
      toolCalls: [
        {
          id: "call_1",
          name: "write",
          args: {
            path: "test.md",
            content: "helloworld",
          },
        },
      ],
    },
    {
      content: "已创建 test.md",
      toolCalls: [],
    },
  ]);

  const {
    answer,
    messages,
  } = await run(
    model,
    {
      write: createWriteTool(files),
    },
    [writeSpec],
    "创建 test.md",
  );

  assert.equal(answer, "已创建 test.md");
  assert.equal(files.get("test.md"), "helloworld");
  assert.deepEqual(
    messages.map((m) => m.role),
    ["user", "assistant", "toolResult", "assistant"],
  );
  assert.deepEqual(messages[2], {
    role: "toolResult",
    toolCallId: "call_1",
    name: "write",
    content: "Successfully wrote to test.md",
    isError: false,
  });
});

test("一条消息里的两个工具请求，逐个回应且 ID 配对", async () => {
  const files = new Map<string, string>();
  const model = scriptedModel([
    {
      content: "",
      toolCalls: [
        {
          id: "call_1",
          name: "write",
          args: {
            path: "a.md",
            content: "A",
          },
        },
        {
          id: "call_2",
          name: "write",
          args: {
            path: "b.md",
            content: "B",
          },
        },
      ],
    },
    {
      content: "done",
      toolCalls: [],
    },
  ]);

  const {
    messages,
  } = await run(
    model,
    {
      write: createWriteTool(files),
    },
    [writeSpec],
    "写两个文件",
  );

  assert.equal(files.get("a.md"), "A");
  assert.equal(files.get("b.md"), "B");
  assert.equal(messages.filter((m) => m.role === "assistant").length, 2);
  assert.deepEqual(
    messages
      .filter((m) => m.role === "toolResult")
      .map((m) => m.role === "toolResult" && m.toolCallId),
    ["call_1", "call_2"],
  );
});

test("未知工具返回错误结果，不抛异常，模型仍能看到它", async () => {
  const model = scriptedModel([
    {
      content: "",
      toolCalls: [
        {
          id: "call_1",
          name: "missing",
          args: {},
        },
      ],
    },
    {
      content: "handled",
      toolCalls: [],
    },
  ]);

  const {
    answer,
    messages,
  } = await run(model, {}, [], "调用不存在的工具");

  assert.equal(answer, "handled");
  assert.deepEqual(messages[2], {
    role: "toolResult",
    toolCallId: "call_1",
    name: "missing",
    content: "unknown tool missing",
    isError: true,
  });
});

test("模型一直请求工具时，在轮数上限退出", async () => {
  const files = new Map<string, string>();
  const model = scriptedModel([
    {
      content: "",
      toolCalls: [
        {
          id: "call_1",
          name: "write",
          args: {
            path: "x.md",
            content: "X",
          },
        },
      ],
    },
  ]);

  await assert.rejects(
    run(
      model,
      {
        write: createWriteTool(files),
      },
      [writeSpec],
      "死循环",
      3,
    ),
    /turn limit exceeded/,
  );
});
