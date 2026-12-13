import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { deepseekModel } from "./deepseek.model.ts";
import { createFsReadTool, createFsWriteTool, readSpec, writeSpec } from "./fs.tools.ts";
import { run } from "./loop.ts";

// .env is loaded by the runner: node --experimental-strip-types --env-file=.env src/cli.ts "<问题>"
const apiKey = process.env.DEEPSEEK_API_KEY;
if (!apiKey) throw new Error("缺少 DEEPSEEK_API_KEY，请用 --env-file=.env 运行");

const question = process.argv.slice(2).join(" ").trim();
console.log("arg:", process.argv);
if (!question) {
  console.log('用法: node --experimental-strip-types --env-file=.env src/cli.ts "<问题>"');
  process.exit(1);
}

// 路径边界仍由 resolveSafePath 独立负责；CLI 只把工作目录交给工具，不参与判定。
const cwd = resolve("sandbox");
await mkdir(cwd, { recursive: true });

try {
  const { answer } = await run(
    deepseekModel(apiKey, "deepseek-chat"),
    { write: createFsWriteTool(cwd), read: createFsReadTool(cwd) },
    [writeSpec, readSpec],
    question,
  );
  console.log(answer);
} catch (error) {
  console.error(`运行失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
