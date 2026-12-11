const nativeExtensions = new Set(['.swift', '.m', '.mm', '.h']);
const scriptExtensions = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs']);
const tokens = /(?<comment>\/\*[\s\S]*?(?:\*\/|(?![\s\S]))|\/\/[^\n]*)|"""(?:\\[\s\S]|[^\\])*?(?:"""|(?![\s\S]))|'''(?:\\[\s\S]|[^\\])*?(?:'''|(?![\s\S]))|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|(?<backticks>`(?:\\[\s\S]|[^`\\])*(?:`|(?![\s\S])))/g;
const developmentFlag = '(?:__DEV__|kDebugMode)';
const developmentIf = new RegExp(`\\bif\\s*\\(\\s*(!?)\\s*${developmentFlag}\\s*(&&[^(){}]*)?\\)`, 'g');
const developmentTernary = new RegExp(`(!?)\\s*${developmentFlag}\\s*\\?(?![.?])`, 'g');
const developmentAnd = new RegExp(`(?<!!)${developmentFlag}\\s*&&`, 'g');
const previews = /#Preview\b[^{\n]*\{|\bstruct\s+\w+\s*:[^{]*\bPreviewProvider\b[^{]*\{/g;
const ignoreDirective = /preflight-ignore:\s*((?:(?:IOS-[A-Z]+-\d{3}|all|\*)[\s,]*)+)/u;
const commentOnly = /^\s*(?:\/\/|#(?!if|else|endif|Preview)|\/\*|\*|<!--)/u;

/** 把指定文本换成等长空格，保留行号和 UTF-16 位置。 */
function blank(text) {
  return text.replace(/[^\n]/g, ' ');
}

/** 返回去注释文本和进一步屏蔽字符串的结构文本，供规则检查和括号匹配使用。 */
export function stripComments(text, backticks = false) {
  const source = [];
  const syntax = [];
  let previousEnd = 0;
  for (const match of text.matchAll(tokens)) {
    if (match.groups.backticks && !backticks) continue;
    const gap = text.slice(previousEnd, match.index);
    const token = match[0];
    source.push(gap, match.groups.comment ? blank(token) : token);
    // 定位括号时只保留字符串定界符，字符串中的同形字符不会干扰嵌套计算。
    syntax.push(gap, match.groups.comment ? blank(token) : token.length > 1
      ? `${token[0]}${blank(token.slice(1, -1))}${token.at(-1)}` : token);
    previousEnd = match.index + token.length;
  }
  const tail = text.slice(previousEnd);
  return [source.join('') + tail, syntax.join('') + tail];
}

/** 按 Swift 和 ObjC 的条件编译分支隐藏仅在调试或模拟器中出现的代码。 */
function maskPreprocessor(source, syntax) {
  if (!syntax.includes('#if')) return [source, syntax];
  const lines = source.split('\n');
  const syntaxLines = syntax.split('\n');
  const frames = [];
  for (const [index, line] of syntaxLines.entries()) {
    const directive = line.trim();
    if (directive.startsWith('#if')) {
      const condition = directive.slice(3);
      const debug = /\bDEBUG\b|targetEnvironment\(simulator\)/u.test(condition);
      const negated = directive.startsWith('#ifndef') || /!\s*(?:defined\s*\(\s*)?(?:DEBUG\b|targetEnvironment)/u.test(condition);
      frames.push({ debug: debug && !negated, debugElse: debug && negated });
    } else if (directive.startsWith('#elseif') || directive.startsWith('#elif')) {
      if (frames.length) {
        const debug = /\bDEBUG\b/u.test(directive) && !/!\s*(?:defined\s*\(\s*)?DEBUG\b/u.test(directive);
        frames[frames.length - 1] = { debug, debugElse: false };
      }
    } else if (directive.startsWith('#else')) {
      if (frames.length) {
        const frame = frames.at(-1);
        frame.debug = frame.debugElse;
        frame.debugElse = false;
      }
    } else if (directive.startsWith('#endif')) {
      frames.pop();
    } else if (!frames.some((frame) => frame.debug)) {
      continue;
    }
    lines[index] = blank(lines[index]);
    syntaxLines[index] = blank(line);
  }
  return [lines.join('\n'), syntaxLines.join('\n')];
}

/** 返回匹配花括号的右边界，未闭合时保留到文件末尾。 */
function braceEnd(code, start) {
  let depth = 0;
  for (let index = start; index < code.length; index += 1) {
    if (code[index] === '{') depth += 1;
    if (code[index] === '}' && --depth === 0) return index + 1;
  }
  return code.length;
}

/** 找到单语句或表达式的边界，保留跨行的链式调用和条件表达式。 */
function statementEnd(code, start) {
  let depth = 0;
  let seen = false;
  for (let index = start; index < code.length; index += 1) {
    const character = code[index];
    if ('([{'.includes(character)) {
      depth += 1;
    } else if (')]}'.includes(character)) {
      if (depth === 0) return index;
      depth -= 1;
    } else if (depth === 0) {
      if (character === ';' || character === ',') return index;
      if (character === '\n' && seen && !/^[?:.&|]/u.test(code.slice(index, index + 200).trimStart())) return index;
    }
    if (!/\s/u.test(character)) seen = true;
  }
  return code.length;
}

/** 在嵌套条件表达式中找到与当前问号配对的冒号。 */
function ternaryColon(code, start) {
  let depth = 0;
  let nested = 0;
  for (let index = start; index < code.length; index += 1) {
    const character = code[index];
    if ('([{'.includes(character)) {
      depth += 1;
    } else if (')]}'.includes(character)) {
      if (depth === 0) return -1;
      depth -= 1;
    } else if (depth === 0) {
      if (character === ';') return -1;
      if (character === '?' && !['.', '?'].includes(code[index + 1]) && code[index - 1] !== '?') nested += 1;
      if (character === ':' && nested-- === 0) return index;
    }
  }
  return -1;
}

/** 跳过空白并返回调试分支的语句或代码块范围。 */
function blockAfter(code, start) {
  let index = start;
  while (index < code.length && /\s/u.test(code[index])) index += 1;
  if (code[index] === '{') return [index, braceEnd(code, index)];
  return [index, Math.min(code.length, statementEnd(code, index) + 1)];
}

/** 找出原生预览及 JavaScript、Dart 仅调试执行的代码范围。 */
function developmentRanges(code) {
  const ranges = [];
  if (code.includes('#Preview') || code.includes('PreviewProvider')) {
    for (const match of code.matchAll(previews)) ranges.push([match.index, braceEnd(code, match.index + match[0].length - 1)]);
  }
  if (!code.includes('__DEV__') && !code.includes('kDebugMode')) return ranges;
  for (const match of code.matchAll(developmentIf)) {
    if (match[1] && match[2]) continue;
    const block = blockAfter(code, match.index + match[0].length);
    if (!match[1]) {
      ranges.push(block);
      continue;
    }
    let index = block[1];
    while (index < code.length && /\s/u.test(code[index])) index += 1;
    if (code.startsWith('else', index)) ranges.push(blockAfter(code, index + 4));
  }
  for (const match of code.matchAll(developmentTernary)) {
    const start = match.index + match[0].length;
    const colon = ternaryColon(code, start);
    if (colon < 0) continue;
    ranges.push(match[1] ? [colon + 1, statementEnd(code, colon + 1)] : [start, colon]);
  }
  for (const match of code.matchAll(developmentAnd)) {
    const start = match.index + match[0].length;
    ranges.push([start, statementEnd(code, start)]);
  }
  return ranges;
}

/** 屏蔽注释与开发路径，保留可匹配到原文件行号的发布源码。 */
export function productionText(text, extension) {
  let [source, syntax] = stripComments(text, scriptExtensions.has(extension));
  if (nativeExtensions.has(extension)) [source, syntax] = maskPreprocessor(source, syntax);
  const ranges = developmentRanges(syntax).sort(([left], [right]) => left - right);
  if (!ranges.length) return source;
  const chunks = [];
  let originalEnd = 0;
  for (const [start, end] of ranges) {
    if (end <= originalEnd) continue;
    // 多层调试分支常互相覆盖，每个字符只屏蔽一次。
    const offset = Math.max(start, originalEnd);
    chunks.push(source.slice(originalEnd, offset), blank(source.slice(offset, end)));
    originalEnd = end;
  }
  return chunks.join('') + source.slice(originalEnd);
}

/** 移除依赖清单中的井号注释，保留原始行次。 */
export function stripHashComments(text) {
  return text.replace(/(?:^|[^\S\n])#[^\n]*$/gm, '');
}

/** 收集当前行和独立注释下一行的规则忽略标记。 */
export function ignoreMap(text) {
  const ignores = new Map();
  if (!text.includes('preflight-ignore')) return ignores;
  for (const [index, line] of text.split('\n').entries()) {
    const ignored = ignoreDirective.exec(line)?.[1];
    if (!ignored) continue;
    const ids = new Set(ignored.match(/IOS-[A-Z]+-\d{3}/gu) ?? []);
    if (/\ball\b|\*/u.test(ignored)) ids.add('*');
    for (const lineNumber of commentOnly.test(line) ? [index + 1, index + 2] : [index + 1]) {
      ignores.set(lineNumber, new Set([...(ignores.get(lineNumber) ?? []), ...ids]));
    }
  }
  return ignores;
}

/** 把文本偏移量换成从一开始计数的报告行号。 */
export function lineOf(text, offset) {
  let line = 1;
  for (let next = text.indexOf('\n'); next !== -1 && next < offset; next = text.indexOf('\n', next + 1)) line += 1;
  return line;
}

/** 取得第一个文本锚点的行号，无法定位时使用文件首行。 */
export function findLine(text, needle) {
  return lineOf(text ?? '', text?.indexOf(needle) ?? -1);
}
