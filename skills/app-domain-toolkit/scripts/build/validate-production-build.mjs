#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';

// 类型决定纹理预算的核算方式，不能把 PNG 登记成许可文件来跳过内存检查。
const fontExtensions = {
  font: /\.(ttf|otf|woff2?|ttc)$/i,
  descriptor: /\.fnt$/i,
  texture: /\.png$/i,
  license: /\.txt$/i,
};

/** 报告中的映射须为 JSON 对象，不能用空数组绕过必填字段。 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 文件大小和预算均以非负整数字节表示。 */
function isSize(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/** 只接受生产器输出的小写 SHA-256。 */
function isDigest(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

/** 检查包内清单的自洽性。路径仅作目录遍历结果的匹配键，不用于读取文件。 */
function indexPack(name, pack) {
  if (!name.trim() || !Array.isArray(pack?.files) || !isSize(pack.bytes) || !isSize(pack.textureBytes)
    || !(isSize(pack.budgetBytes) || (name !== 'initial' && pack.budgetBytes === null))
    || !(isSize(pack.textureBudgetBytes) || pack.textureBudgetBytes === null)) {
    throw new Error('字体报告的文件清单或预算无效：' + name);
  }
  const files = new Map();
  const digests = new Set();
  let bytes = 0;
  for (const file of pack.files) {
    if (typeof file?.path !== 'string' || !file.path.startsWith('fonts/')
      || /[\\:\0]/.test(file.path)
      || file.path.split('/').some((part) => !part || part === '.' || part === '..')
      || !isSize(file.bytes) || !file.bytes || !isDigest(file.sha256) || typeof file.role !== 'string' || !file.role.trim()
      || typeof file.type !== 'string' || !Object.hasOwn(fontExtensions, file.type)
      || !fontExtensions[file.type].test(file.path)) {
      throw new Error('字体报告的文件记录无效：' + name);
    }
    if (files.has(file.path)) throw new Error('字体报告重复登记路径：' + file.path);
    if (digests.has(file.sha256)) throw new Error('字体报告重复登记同一资产：' + file.path);
    digests.add(file.sha256);
    files.set(file.path, file);
    bytes += file.bytes;
  }
  if (bytes !== pack.bytes || pack.files.some((file) => file.type === 'texture') !== (pack.textureBytes > 0)) {
    throw new Error('字体报告的字节总数与文件清单不一致：' + name);
  }
  return files;
}

/** 同时索引其他分包与原始字库的摘要，以识别改名、改扩展名后误带的文件。 */
function readFontReport(path, packName, directories) {
  const reportPath = realpathSync(path);
  for (const directory of directories) {
    const rel = relative(realpathSync(directory), reportPath);
    if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)) {
      throw new Error('字体报告必须放在公开目录之外');
    }
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  if (report?.schemaVersion !== 1 || !isRecord(report.sources)
    || !isRecord(report.packs) || !Object.hasOwn(report.packs, 'initial')) {
    throw new Error('字体报告格式无效');
  }
  const sources = new Set();
  for (const [id, source] of Object.entries(report.sources)) {
    if (!id.trim() || !isDigest(source?.sha256)) throw new Error('字体报告的原始字库摘要无效：' + id);
    sources.add(source.sha256);
  }
  const known = new Set();
  let files;
  for (const [name, pack] of Object.entries(report.packs)) {
    const indexed = indexPack(name, pack);
    if (name === packName) files = indexed;
    for (const file of indexed.values()) known.add(file.sha256);
  }
  if (!files) throw new Error('字体报告中找不到分包：' + packName);
  return { files, sources, known, pack: report.packs[packName] };
}

/** 仅读取 PNG 的 IHDR 尺寸，按 RGBA8 估算纹理内存，避免把压缩文件大小当成内存。 */
function textureSize(data) {
  if (data.length < 24 || data.toString('hex', 0, 16) !== '89504e470d0a1a0a0000000d49484452') return 0;
  const bytes = data.readUInt32BE(16) * data.readUInt32BE(20) * 4;
  return isSize(bytes) ? bytes : 0;
}

/** 每个候选独立计数，同一逻辑路径的压缩副本逐份核对、合计一次。 */
function createFontCheck({ files, sources, known, pack }, violations) {
  const seen = new Set();
  let bytes = 0;
  let textureBytes = 0;

  /** 摘要来自已解压的发布内容，只有正确登记的字体路径允许包含原始全量字库。 */
  function inspect(name, data) {
    const path = name.replace(/\.(gz|br)$/i, '');
    const file = files.get(path);
    const digest = createHash('sha256').update(data).digest('hex');
    if (sources.has(digest) && !(file?.type === 'font' && file.sha256 === digest)) {
      violations.push({ file: name, reason: '误带原始完整字体' });
    } else if (!file) {
      if (known.has(digest)) violations.push({ file: name, reason: '字体资产重复或分包错误' });
      else if (/^fonts\//i.test(path) || fontExtensions.font.test(path) || fontExtensions.descriptor.test(path)) {
        violations.push({ file: name, reason: '本包未登记的字体资产' });
      } else return;
    } else if (data.length !== file.bytes || digest !== file.sha256) {
      violations.push({ file: name, reason: '字体资产字节数或 SHA-256 与报告不符' });
    }
    // 未登记的字体和错包文件也占用候选包体，普通非字体资源已经提前返回。
    if (seen.has(path)) return;
    seen.add(path);
    bytes += data.length;
    if (file?.type === 'texture') {
      const size = textureSize(data);
      if (!size) violations.push({ file: name, reason: '字体纹理的 PNG 尺寸无效' });
      textureBytes += size;
    }
  }

  /** 缺失和超预算均阻断发布，不能用报告中的汇总值代替真实目录。 */
  function finish() {
    for (const path of files.keys()) {
      if (!seen.has(path)) violations.push({ file: path, reason: '缺少已登记的字体资产' });
    }
    if (pack.budgetBytes !== null && bytes > pack.budgetBytes) {
      violations.push({ file: 'fonts/', reason: '字体包超出预算：' + bytes + ' > ' + pack.budgetBytes });
    }
    if (textureBytes !== pack.textureBytes) {
      violations.push({ file: 'fonts/', reason: '字体纹理内存估算与报告不符' });
    }
    if (pack.textureBudgetBytes !== null && textureBytes > pack.textureBudgetBytes) {
      violations.push({ file: 'fonts/', reason: '字体纹理超出预算：' + textureBytes + ' > ' + pack.textureBudgetBytes });
    }
  }
  return { inspect, finish };
}

/** 保留供其他构建工具使用的单目录检查入口。 */
export function validateProductionBuild(directory) {
  return inspectDirectory(directory);
}

/** 只读检查解包后的公开目录；不跟随符号链接，也不修改候选产物。 */
function inspectDirectory(directory, fontReport) {
  const root = resolve(directory);
  const violations = [];
  const fonts = fontReport && createFontCheck(fontReport, violations);
  let checkedFiles = 0;

  /** 逐文件检查实际发布字节，包含渠道复制文件和预压缩副本。 */
  function inspect(path) {
    const name = relative(root, path).split(sep).join('/') || '.';
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) {
      violations.push({ file: name, reason: '符号链接无法证明最终发布字节，请先解引用打包后检查' });
      return;
    }
    if (stat.isDirectory()) {
      for (const child of readdirSync(path).sort()) inspect(join(path, child));
      return;
    }
    if (!stat.isFile()) {
      violations.push({ file: name, reason: '不是可检查的普通文件' });
      return;
    }
    checkedFiles++;
    if (/\.map(?:\.(?:gz|br))?$/i.test(name)) {
      violations.push({ file: name, reason: '公开产物包含 Source Map 文件' });
      return;
    }
    // 压缩副本可能与原文件不同，必须解码实际内容，不能只检查未压缩入口。
    let bytes = readFileSync(path);
    try {
      if (/\.gz$/i.test(name)) bytes = gunzipSync(bytes);
      else if (/\.br$/i.test(name)) bytes = brotliDecompressSync(bytes);
    } catch {
      violations.push({ file: name, reason: '预压缩副本无法解码' });
      return;
    }
    fonts?.inspect(name, bytes);
    const contents = bytes.toString('utf8');
    if (/(?:\/\/[#@]|\/\*[#@]|<!--[#@])\s*sourceMappingURL\s*=/i.test(contents)
      || /^\s*(?:SourceMap|X-SourceMap)\s*:/im.test(contents)) {
      violations.push({ file: name, reason: '包含外部或内联 Source Map 引用' });
    }
  }

  if (!lstatSync(root).isDirectory()) throw new Error('检查目标必须是已解包的公开产物目录');
  inspect(root);
  fonts?.finish();
  if (checkedFiles === 0) violations.push({ file: '.', reason: '公开目录为空，不能证明已生成发布候选' });
  return { ok: violations.length === 0, directory: root, checkedFiles, violations };
}

/** 命令行可同时核对 Web 输出和已解包渠道资源，失败时保留逐文件原因。 */
function main(args) {
  const usage = '用法：node validate-production-build.mjs [--font-report <外置报告> [--font-pack <分包名>]] <公开目录> [渠道资源目录 ...]';
  let reportPath;
  let packName = 'initial';
  if (args[0] === '--font-report') {
    args.shift();
    reportPath = args.shift();
    if (args[0] === '--font-pack') {
      args.shift();
      packName = args.shift();
    }
    if (!reportPath || reportPath.startsWith('-') || !packName || packName.startsWith('-')) throw new Error(usage);
  }
  if (!args.length || args.some((arg) => !arg || arg.startsWith('-'))) throw new Error(usage);
  const report = reportPath && readFontReport(reportPath, packName, args);
  const results = args.map((directory) => inspectDirectory(directory, report));
  console.log(JSON.stringify({ ok: results.every((result) => result.ok), results }, null, 2));
  if (results.some((result) => !result.ok)) process.exitCode = 1;
}

// npm bin 和模块导入共用同一入口，导入时不读取产物或执行外部命令。
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
