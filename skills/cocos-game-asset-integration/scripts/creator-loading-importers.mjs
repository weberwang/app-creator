import { posix } from "node:path";

/** 只在输出路径求值中保留未知片段，运行时资源键不使用此占位符。 */
export const unknownSegment = "\u0000";

/** 输出根须直接指向特殊目录，分类目录或单个文件不能证明统一导入。 */
function isRoot(value) {
  return typeof value === "string" && /(?:^|\/)assets\/resources\/?$/iu.test(
    posix.normalize(value.replaceAll("\\", "/")),
  );
}

/** 建目录不等于统一写入；只有上层确认缺少合法动态规划时才需要处理该提示。 */
function reportCreation(result, file, line, method, paths) {
  if (paths.some(isRoot)) result.push({ file, line, kind: "create-root", reason: method + " 预先创建 assets/resources 根目录" });
}

/** 识别输出配置和批量写入目标，排除仅读取、特殊目录检查以及单个文件写入。 */
function reportRoot(result, file, line, name, paths, write = false) {
  const key = name.replaceAll("_", "").toLowerCase();
  const tool = /(?:^|[\/_.-])(?:tools?|import\w*|generat\w*|convert\w*|migrat\w*|export\w*|copy\w*)/iu.test(file);
  const output = /^(?:asset|assets|resource|resources|runtime|project)?(?:out|output|dest|destination|dst|target|export|import)(?:asset|assets|resource|resources)?(?:root|dir|directory|path|folder|base)?$/u.test(key);
  const root = /^(?:asset|assets|resource|resources|res|base)?(?:root|dir|directory|path|folder)$/u.test(key);
  const matched = paths.some((path) => {
    if (!write) return (output || (tool && root)) && isRoot(path);
    if (typeof path !== "string") return false;
    // 仅将直接拼入未知文件名的目标视为批量输出，避免误伤已按业务域分组的导入。
    const normalized = posix.normalize(path.replaceAll("\\", "/"));
    return isRoot(normalized) || (posix.basename(normalized).includes(unknownSegment) && isRoot(posix.dirname(normalized)));
  });
  if (matched) result.push({ file, line, reason: name + " 将 assets/resources 用作" + (write ? "批量写入目标" : "资源输出根目录") });
}

/** 区分写入目标与复制、移动时的源文件参数。 */
function targetIndex(method) {
  if (/^(?:writeFile|appendFile|createWriteStream|outputFile|writeJson|save|write|open)(?:Sync)?$/u.test(method)) return 0;
  if (/^(?:cp|copy|copy2|copyfile|copytree|copyFile|move|rename|replace)(?:Sync)?$/u.test(method)) return 1;
  return -1;
}

/** 读取 Node 工具中的赋值和真实写入调用，复用加载分析器的常量与路径求值。 */
export function inspectOutputNode(result, file, node, values) {
  const line = node.loc.start.line;
  if (node.type === "CallExpression") {
    const method = node.callee.property?.name ?? node.callee.name;
    if (/^(?:mkdir|mkdirp|ensureDir)(?:Sync)?$/u.test(method) && node.arguments[0]) {
      reportCreation(result, file, line, method, values(node.arguments[0]));
      return;
    }
    const index = targetIndex(method);
    if (index < 0 || !node.arguments[index]) return;
    if (method === "open" && !/^[awx]/u.test(node.arguments[1]?.value)) return;
    reportRoot(result, file, line, method, values(node.arguments[index]), true);
    return;
  }
  const id = node.id ?? node.key ?? node.left;
  const name = id?.property?.name ?? id?.name ?? id?.value;
  if (typeof name !== "string" || !/(?:root|dir|path|base|folder|out|dest|dst|target|import|export)/iu.test(name)) return;
  reportRoot(result, file, line, name, values(node.init ?? node.value ?? node.right));
}

/** 配置只认明确的输出字段，路径字符串本身不构成导入器证据。 */
export function inspectOutputConfig(result, file, text, config) {
  const pending = [config];
  while (pending.length) {
    const object = pending.pop();
    if (!object || typeof object !== "object") continue;
    for (const [key, value] of Object.entries(object)) {
      if (value && typeof value === "object") pending.push(value);
      else if (isRoot(value)) {
        const line = text.slice(0, text.indexOf(JSON.stringify(key))).split("\n").length;
        reportRoot(result, file, line, key, [value]);
      }
    }
  }
}

/** Python 使用有限词法分析，注释、文档字符串和字符串里的代码不会变成写入指令。 */
function pythonStatements(text) {
  const tokens = /#[^\n]*|'''[\s\S]*?'''|"""[\s\S]*?"""|(?:[rubf]{0,2})(?:"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|\\\r?\n|\n|\w+|[^\s]/giu;
  const statements = [];
  let line = 1;
  let depth = 0;
  let row = [];
  for (const [token] of text.matchAll(tokens)) {
    if (/^[([{]$/u.test(token)) depth++;
    if (/^[)\]}]$/u.test(token)) depth = Math.max(depth - 1, 0);
    if (!depth && (token === "\n" || token === ";")) {
      if (row.length) statements.push(row);
      row = [];
    } else if (!/^(?:#|\\\r?\n|\n|'''|""")/u.test(token)) row.push({ token, line });
    line += token.split("\n").length - 1;
  }
  if (row.length) statements.push(row);
  return statements;
}

/** 提取常见 Path、os.path.join、斜杠拼接与 f-string，不调用 Python 或读取项目环境。 */
function pythonPath(tokens, bindings) {
  let path = "";
  let concat = false;
  for (const { token } of tokens) {
    if (token === "+") { concat = true; continue; }
    if (/^(?:os|path|pathlib|join|joinpath|Path|resolve|abspath|dirname|[().,/])$/u.test(token)) continue;
    const literal = /^([rubf]{0,2})["'](.*)["']$/iu.exec(token);
    let part = bindings.get(token) ?? unknownSegment;
    if (literal) {
      part = literal[2];
      if (/f/iu.test(literal[1])) part = part.replace(/\{([^}]+)\}/gu, (_, name) => bindings.get(name) ?? unknownSegment);
    }
    path += (concat || !path ? "" : "/") + part;
    concat = false;
  }
  return path;
}

/** 拆分调用参数时保留嵌套的 join/Path 表达式，避免把复制源当成目标。 */
function pythonArguments(tokens) {
  const args = [[]];
  let depth = 0;
  for (const item of tokens) {
    if (item.token === ")" && !depth) break;
    if (item.token === "(") depth++;
    if (item.token === ")") depth--;
    if (item.token === "," && !depth) args.push([]);
    else args.at(-1).push(item);
  }
  return args;
}

/** Python 导入器仅记录可判定的输出根或批量写入目标。 */
export function inspectPythonOutputs(result, file, text) {
  const bindings = new Map();
  for (const row of pythonStatements(text)) {
    const start = row[0];
    const equal = row.findIndex((item) => item.token === "=");
    if (equal > 0 && (equal === 1 || row[1].token === ":") && row[equal + 1]?.token !== "=") {
      const value = pythonPath(row.slice(equal + 1), bindings);
      bindings.set(start.token, value);
      reportRoot(result, file, start.line, start.token, [value]);
    }
    for (const [i, item] of row.entries()) {
      if (["mkdir", "makedirs"].includes(item.token) && row[i + 1]?.token === "(") {
        // pathlib.Path.mkdir 的目标是接收对象，os.mkdir 与 os.makedirs 使用首个参数。
        const receiver = row[i - 1]?.token === "." && row[i - 2]?.token !== "os";
        const target = receiver ? row.slice(0, i - 1) : pythonArguments(row.slice(i + 2))[0];
        reportCreation(result, file, item.line, item.token, [pythonPath(target, bindings)]);
        continue;
      }
      const index = targetIndex(item.token);
      if (index < 0 || row[i + 1]?.token !== "(") continue;
      const args = pythonArguments(row.slice(i + 2));
      if (!args[index] || (item.token === "open" && !/^['"][wax]/u.test(args[1]?.[0]?.token))) continue;
      reportRoot(result, file, item.line, item.token, [pythonPath(args[index], bindings)], true);
    }
  }
}

/** Shell 与 PowerShell 只取单行的明确输出赋值，不解释子命令或脚本块。 */
export function inspectShellOutputs(result, file, text) {
  const bindings = new Map();
  const assignment = /^\s*(?:export\s+)?\$?(\w+)\s*=\s*(?:Join-Path\s+(\$\w+)\s+)?(?:"([^"]*)"|'([^']*)'|([^\s#;]+))\s*;?\s*(?:#.*)?$/iu;
  const mkdir = /^\s*(mkdir|md|New-Item\s+-ItemType\s+Directory)\s+(?:-(?:p|Path)\s+)?(?:"([^"]*)"|'([^']*)'|([^\s#;]+))(?:\s+-Force)?\s*;?\s*(?:#.*)?$/iu;
  let block = null;
  for (const [index, row] of text.split(/\r?\n/u).entries()) {
    if (block) {
      if (row.trim().endsWith(block)) block = null;
      continue;
    }
    if (/^\s*<#/u.test(row)) { if (!row.includes("#>")) block = "#>"; continue; }
    if (/=\s*@["']\s*$/u.test(row)) { block = row.trim().at(-1) + "@"; continue; }
    const create = mkdir.exec(row);
    if (create) {
      const [, method, double, single, bare] = create;
      const path = (double ?? single ?? bare).replace(/\$\{?(\w+)\}?/gu, (_, id) => bindings.get(id) ?? unknownSegment);
      reportCreation(result, file, index + 1, method, [path]);
      continue;
    }
    const match = assignment.exec(row);
    if (!match) continue;
    const [, name, base, double, single, bare] = match;
    const raw = (base ? base + "/" : "") + (double ?? single ?? bare);
    const value = raw.replace(/\$\{?(\w+)\}?/gu, (_, id) => bindings.get(id) ?? unknownSegment);
    bindings.set(name, value);
    reportRoot(result, file, index + 1, name, [value]);
  }
}
