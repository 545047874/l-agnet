import { lstat, readlink, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * 只做路径解析，不做边界拒绝（对应 Pi 的 resolveToCwd）：
 * - 绝对路径原样归一化
 * - `~` / `~/...` 展开为 homedir
 * - 其余按 cwd 解析为绝对路径
 */
export function resolveToCwd(input: string, cwd: string): string {
  let candidate = input;
  if (candidate === "~") {
    candidate = homedir();
  } else if (candidate.startsWith("~/") || candidate.startsWith("~\\")) {
    candidate = join(homedir(), candidate.slice(2));
  }
  return isAbsolute(candidate) ? resolve(candidate) : resolve(resolve(cwd), candidate);
}

/**
 * 纯字符串边界判定，独立于解析步骤。
 * relative(cwd, absPath) 为 ""（就是 cwd 本身）、".."、以 "..<sep>" 开头或绝对路径时拒绝。
 */
export function isInsideCwd(absPath: string, cwd: string): boolean {
  const rel = relative(resolve(cwd), resolve(absPath));
  if (rel === "" || isAbsolute(rel)) return false;
  if (rel === ".." || rel.startsWith(`..${sep}`)) return false;
  return true;
}

export type SafePath =
  | { ok: true; path: string; realPath: string; isSymlink: boolean }
  | { ok: false; reason: string };

function describe(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: string }).code;
    return code ? `${error.message} (${code})` : error.message;
  }
  return String(error);
}

function isMissing(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/**
 * 真实路径解析：目标不存在时向上找到最近的已存在祖先并 realpath，
 * 再把缺失的各级名字拼回去。这样父目录是符号链接、目标尚未创建时也能判越界。
 */
async function existingAncestorRealPath(absPath: string): Promise<string> {
  let current = absPath;
  const missing: string[] = [];
  for (;;) {
    try {
      const real = await realpath(current);
      return missing.reduce((acc, segment) => join(acc, segment), real);
    } catch (error) {
      if (!isMissing(error)) throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      missing.unshift(basename(current));
      current = parent;
    }
  }
}

/**
 * read/write 共用的单一安全入口：解析 -> 词法边界 -> realpath 边界 -> 符号链接目标边界。
 * 所有失败都以 { ok: false, reason } 返回，不抛异常。
 */
export async function resolveSafePath(input: string, cwd: string): Promise<SafePath> {
  const abs = resolveToCwd(input, cwd);
  if (!isInsideCwd(abs, resolve(cwd))) {
    return { ok: false, reason: `路径越界：${input} 不在工作目录内` };
  }

  let realCwd: string;
  try {
    realCwd = await realpath(cwd);
  } catch (error) {
    return { ok: false, reason: `无法解析工作目录真实路径：${describe(error)}` };
  }

  let real: string;
  try {
    real = await existingAncestorRealPath(abs);
  } catch (error) {
    return { ok: false, reason: `无法解析路径真实位置：${describe(error)}` };
  }
  if (!isInsideCwd(real, realCwd)) {
    return { ok: false, reason: `符号链接越界：${input} 的真实位置在工作目录之外` };
  }

  let isSymlink = false;
  try {
    isSymlink = (await lstat(abs)).isSymbolicLink();
  } catch (error) {
    if (!isMissing(error)) {
      return { ok: false, reason: `无法检查目标类型：${describe(error)}` };
    }
  }
  if (isSymlink) {
    // 悬空符号链接 realpath 会 ENOENT，单独解析链接目标再判一次边界。
    // 所有边界判定以 realCwd 为唯一基准：不使用词法 cwd 作为第二个放行条件，避免判定层误收。
    try {
      const link = await readlink(abs);
      // 相对链接必须从「链接自身所在目录」解析，而不是从链接真实目标所在目录（real）解析；
      // 用 realpath(dirname(abs)) 而非词法 dirname(abs)，因为父目录本身可能也是符号链接。
      const linkDirReal = isAbsolute(link) ? "" : await realpath(dirname(abs));
      const linkTarget = isAbsolute(link) ? resolve(link) : resolve(linkDirReal, link);
      // 目标（含绝对链接的字面路径）统一归一到真实路径后再与 realCwd 比较，避免 cwd
      // 处于 /var -> /private/var 之类的符号前缀下时把界内绝对链接误拒。
      const target = await existingAncestorRealPath(linkTarget);
      if (!isInsideCwd(target, realCwd)) {
        return { ok: false, reason: `符号链接越界：${input} 指向工作目录之外` };
      }
    } catch (error) {
      return { ok: false, reason: `无法读取符号链接目标：${describe(error)}` };
    }
  }

  return { ok: true, path: abs, realPath: real, isSymlink };
}
