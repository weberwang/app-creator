/** 只读分析绑定候选的 Unity 构建日志和交付文件。 */
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';

/** 将 Unity 日志中的二进制单位换算为字节。 */
function bytes(value, unit) {
  return Math.round(Number(value) * 1024 ** ['b', 'kb', 'mb', 'gb'].indexOf(unit.toLowerCase()));
}

/** 校验输入身份，并保留摘要供已有候选证据引用。 */
function checkedFile(path, expected) {
  if (!/^[a-f0-9]{64}$/i.test(expected ?? '')) throw new Error('须提供完整 SHA-256');
  const descriptor = openSync(path, 'r');
  const hash = createHash('sha256');
  let size = 0;
  try {
    const initial = fstatSync(descriptor);
    if (!initial.isFile() || initial.size === 0) throw new Error(`文件为空或不是普通文件：${path}`);
    // 分块计算避免大型交付包占满内存，并检查读取期间文件是否变化。
    const buffer = Buffer.alloc(1024 * 1024);
    let count;
    while ((count = readSync(descriptor, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, count));
      size += count;
    }
    const final = fstatSync(descriptor);
    if (size !== initial.size || final.size !== initial.size || final.mtimeMs !== initial.mtimeMs || final.ctimeMs !== initial.ctimeMs) throw new Error(`读取时文件发生变化：${path}`);
  } finally {
    closeSync(descriptor);
  }
  const actual = hash.digest('hex');
  if (actual !== expected.toLowerCase()) throw new Error(`文件摘要不匹配：${path}`);
  return { bytes: size, sha256: actual };
}

/** 只接受单次完整报告，避免自动选择共享日志中的旧构建。 */
function parseReport(log) {
  const lines = log.split(/\r?\n/);
  const starts = lines.map((line, index) => line.trim() === 'Build Report' ? index : -1).filter(index => index >= 0);
  if (starts.length !== 1) throw new Error('须提供仅包含一次 Build Report 的本次构建日志');
  const categories = [];
  const assets = [];
  let completeBytes;
  let userAssetsBytes = null;
  let inAssets = false;
  for (const line of lines.slice(starts[0] + 1)) {
    if (/^-{20,}\s*$/.test(line)) break;
    if (line.startsWith('Used Assets and files')) { inAssets = true; continue; }
    const total = line.match(/^Complete build size\s+([\d.]+)\s+(b|kb|mb|gb)\s*$/i);
    if (total) { completeBytes = bytes(total[1], total[2]); continue; }
    const category = line.match(/^(.*?)\s+([\d.]+)\s+(b|kb|mb|gb)\s+([\d.]+)%\s*$/i);
    if (!inAssets && category) {
      if (category[1] === 'Complete size') completeBytes = bytes(category[2], category[3]);
      else if (category[1] === 'Total User Assets') userAssetsBytes = bytes(category[2], category[3]);
      else categories.push({ name: category[1], bytes: bytes(category[2], category[3]) });
    }
    const asset = line.match(/^\s*([\d.]+)\s+(b|kb|mb|gb)\s+[\d.]+%\s+(.+?)\s*$/i);
    if (inAssets && asset) assets.push({ path: asset[3], bytes: bytes(asset[1], asset[2]) });
  }
  if (completeBytes === undefined || categories.length === 0) throw new Error('构建报告缺少完整大小或分类，无法归因');
  return { completeBytes, userAssetsBytes, categories, assets, assetDetails: assets.length ? 'AVAILABLE' : 'NOT_AVAILABLE' };
}

try {
  const [logPath, logHash, artifactPath, artifactHash] = process.argv.slice(2);
  if (process.argv.length !== 6) throw new Error('用法：node build-size-report.mjs <构建日志> <日志SHA256> <交付文件> <交付文件SHA256>');
  const log = checkedFile(logPath, logHash);
  const artifact = checkedFile(artifactPath, artifactHash);
  const logData = readFileSync(logPath);
  if (createHash('sha256').update(logData).digest('hex') !== log.sha256) throw new Error('构建日志在解析前发生变化');
  const report = parseReport(logData.toString('utf8'));
  console.log(JSON.stringify({ status: 'PASS', log: { path: logPath, sha256: log.sha256 }, artifact: { path: artifactPath, sha256: artifact.sha256, bytes: artifact.bytes }, report, scope: '摘要只校验文件身份，构建日志与候选的因果绑定须由构建证据确认；未压缩报告大小与交付文件大小分别计量，assetDetails 为 NOT_AVAILABLE 时资产级归因未验证' }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ status: 'NOT_RUN', reason: error.message }));
  process.exitCode = 2;
}
