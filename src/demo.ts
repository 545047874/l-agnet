import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { deepseekModel } from "./deepseek.model.ts";
import { createFsReadTool, createFsWriteTool, readSpec, writeSpec } from "./fs.tools.ts";
import { run } from "./loop.ts";

// 加载环境变量
process.loadEnvFile(".env");

// .env is loaded by the runner: node --experimental-strip-types --env-file=.env src/demo.ts
const apiKey = process.env.DEEPSEEK_API_KEY;
if (!apiKey) throw new Error("缺少 DEEPSEEK_API_KEY，请用 --env-file=.env 运行");

// 固定沙箱目录：模型给出的 path 一律由 resolveSafePath 限制在这个目录内。
const cwd = resolve("sandbox");
await mkdir(cwd, { recursive: true });

const model = deepseekModel(apiKey, "deepseek-chat");

const { answer, messages } = await run(
  model,
  { write: createFsWriteTool(cwd), read: createFsReadTool(cwd) },
  [writeSpec, readSpec],
  "展示当前test.md内容，再增加一行123456",
);

console.log("role 序列:", messages.map((m) => m.role).join(" -> "));
console.log("最终 answer:", answer);
console.log("sandbox 目录:", cwd);
// 真模型可能只调 read 而不生成 test.md：展示层缺文件时应给出说明，不能让 demo 崩掉。
try {
  console.log("test.md 实际内容:", JSON.stringify(await readFile(join(cwd, "test.md"), "utf-8")));
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  console.log(`test.md 实际内容: (本次运行未生成或读取失败：${reason})`);
}
