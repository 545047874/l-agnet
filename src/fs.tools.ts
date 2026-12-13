import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { resolveSafePath } from "./path-utils.ts";
import type { Tool, ToolSpec } from "./types.ts";

/** 单次 read 输出（含行号前缀）的字符上限。 */
export const READ_OUTPUT_LIMIT = 20000;

type ToolOutcome = { content: string; isError: boolean };

function ok(content: string): ToolOutcome {
  return { content, isError: false };
}

function fail(content: string): ToolOutcome {
  return { content, isError: true };
}

function describeFsError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: string }).code;
    return code ? `${error.message} (${code})` : error.message;
  }
  return String(error);
}

function pathArg(args: Record<string, unknown>): string | null {
  const path = args.path;
  return typeof path === "string" && path.trim() !== "" ? path : null;
}

export const writeSpec: ToolSpec = {
  name: "write",
  description:
    "Write UTF-8 content to a file inside the working directory. Creates the file and its parent directories if needed, overwrites if it exists. The path must stay inside the working directory; symlink targets are refused.",
  parameters: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description:
          "Path of the file to write, relative to the working directory or absolute. Must stay inside the working directory.",
      },
      content: {
        type: "string",
        description: "Complete UTF-8 text content to write to the file.",
      },
    },
    required: ["path", "content"],
  },
};

export const readSpec: ToolSpec = {
  name: "read",
  description:
    "Read a UTF-8 text file inside the working directory and return its content with line numbers. Output is truncated when it exceeds the single-call character limit; the path must stay inside the working directory.",
  parameters: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description:
          "Path of the file to read, relative to the working directory or absolute. Must stay inside the working directory.",
      },
    },
    required: ["path"],
  },
};

/** 真实写盘工具：参数校验 -> 路径解析 -> 边界判定 -> mkdir + writeFile。 */
export function createFsWriteTool(cwd: string): Tool {
  return async (args): Promise<ToolOutcome> => {
    try {
      const path = pathArg(args);
      if (path === null) return fail("参数错误：path 必须是非空字符串");
      if (typeof args.content !== "string") {
        return fail("参数错误：content 缺失或不是字符串");
      }

      const safe = await resolveSafePath(path, cwd);
      if (!safe.ok) return fail(safe.reason);
      if (safe.isSymlink) return fail(`拒绝写入符号链接：${path}`);

      await mkdir(dirname(safe.path), { recursive: true });
      await writeFile(safe.path, args.content, "utf-8");
      return ok(`Successfully wrote to ${path}`);
    } catch (error) {
      return fail(`写入失败：${describeFsError(error)}`);
    }
  };
}

/** 真实读盘工具：参数校验 -> 路径解析 -> 边界判定 -> readFile -> 带行号输出（可截断）。 */
export function createFsReadTool(cwd: string): Tool {
  return async (args): Promise<ToolOutcome> => {
    try {
      const path = pathArg(args);
      if (path === null) return fail("参数错误：path 必须是非空字符串");

      const safe = await resolveSafePath(path, cwd);
      if (!safe.ok) return fail(safe.reason);

      const text = await readFile(safe.path, "utf-8");
      const lines = text.split("\n");
      if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
      const numbered = lines.map((line, i) => `${i + 1}: ${line}`).join("\n");
      if (numbered.length <= READ_OUTPUT_LIMIT) return ok(numbered);

      const marker = `\n[输出已截断：带行号内容共 ${numbered.length} 字符，超过单次输出上限 ${READ_OUTPUT_LIMIT} 字符，以下内容不完整]`;
      return ok(numbered.slice(0, Math.max(0, READ_OUTPUT_LIMIT - marker.length)) + marker);
    } catch (error) {
      return fail(`读取失败：${describeFsError(error)}`);
    }
  };
}
