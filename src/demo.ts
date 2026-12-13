import { deepseekModel } from "./deepseek.model.ts";
import { createWriteTool, writeSpec } from "./fake.model.ts";
import { run } from "./loop.ts";

// 加载环境变量
process.loadEnvFile(".env");

// .env is loaded by the runner: node --experimental-strip-types --env-file=.env src/demo.ts
const apiKey = process.env.DEEPSEEK_API_KEY;
if (!apiKey) throw new Error("缺少 DEEPSEEK_API_KEY，请用 --env-file=.env 运行");

const files = new Map<string, string>();
const model = deepseekModel(apiKey, "deepseek-chat");

const { answer, messages } = await run(
  model,
  { write: createWriteTool(files) },
  [writeSpec],
  "帮我在当前目录下创建 test.md 内容为 helloworld",
);

console.log("role 序列:", messages.map((m) => m.role).join(" -> "));
console.log("最终 answer:", answer);
console.log("内存 Map 里的文件:", [...files.keys()].join(", ") || "(无，磁盘上不产生文件)");
