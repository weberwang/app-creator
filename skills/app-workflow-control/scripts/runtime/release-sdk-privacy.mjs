import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { repoPath, WorkflowError } from './io.mjs';
import { releaseFileCurrent } from './platform-release-files.mjs';

/** 混合渠道按实际宿主判定，回填时再按包类型兜底，防止错填宿主跳过核对。 */
export function signedRelease(spec, item, extension) {
  if (['apk', 'aab', 'ipa', 'pkg'].includes(extension)) return true;
  if (['google-play', 'app-store'].includes(spec.id)) return true;
  const fields = item.modes.release;
  return spec.modes.release?.artifactExtensions.includes('apk')
    && Boolean(fields.keystore || /android|安卓|apk|aab/i.test(fields['target-host']?.value ?? ''));
}

/** 只在现有 SDK 检查和构建证据中提取摘要所对应的记录，不创建额外文件。 */
function report(repo, evidence, spec, requestId) {
  if (!evidence || evidence.bytes > 4 * 1024 * 1024) throw new WorkflowError('需要不超过 4 MiB 的 SDK 隐私检查证据');
  const bytes = readFileSync(repoPath(repo, evidence.path).absolute);
  if (createHash('sha256').update(bytes).digest('hex') !== evidence.sha256) throw new WorkflowError('SDK 隐私检查证据已变化');
  let data;
  try { data = JSON.parse(bytes.toString('utf8'))?.sdkPrivacy; }
  catch { throw new WorkflowError('请在 JSON 证据中提供 sdkPrivacy 检查结果'); }
  if (!data || data.requestId !== requestId || data.platformId !== spec.id || data.mode !== 'release'
    || data.inventoryChecked !== true) throw new WorkflowError('SDK 隐私检查须核对本次 Release 请求、平台和实际依赖清单');
  return data;
}

/** 检查与当前签名配置和 SDK 开关绑定，修改构建配置后不能沿用旧结论。 */
function configuration(item) {
  return createHash('sha256').update(JSON.stringify([item.modes.release, item.sdks])).digest('hex');
}

/** 授权后的初始化与功能调用分开判定，拒绝时按用途限制属于预期行为。 */
export function verifySdkPrivacy(repo, spec, item, request, evidence) {
  const data = report(repo, evidence, spec, request.id);
  if (!Array.isArray(data.sdks)) throw new WorkflowError('须列出所有第三方 SDK，确认没有依赖时填空数组');
  const ids = new Set();
  const checks = { initialization: '允许后初始化', usage: '允许后实际调用', coldStart: '已允许冷启动',
    undecided: '未决定', denied: '拒绝', revoked: '撤回', autoStart: '自动启动' };
  for (const row of data.sdks) {
    if (typeof row?.id !== 'string' || !row.id.trim() || row.id.trim() !== row.id || ids.has(row.id)) {
      throw new WorkflowError('SDK 隐私检查标识无效或重复');
    }
    ids.add(row.id);
    for (const [key, label] of Object.entries(checks)) {
      if (row[key] !== 'pass') throw new WorkflowError(`${row.id} 的${label}未通过 SDK 隐私检查，请排查误阻塞或越权启动`);
    }
    if (typeof row.observation !== 'string' || !row.observation.trim()) throw new WorkflowError(`${row.id} 缺少初始化与业务调用的实际观察记录`);
  }
  for (const entry of spec.sdks) {
    if (item.sdks[entry.id]?.enabled && !ids.has(entry.id)) throw new WorkflowError(`SDK 隐私检查遗漏 ${entry.label}`);
  }
  return { evidence, requestId: request.id, config: configuration(item), ids: [...ids].sort() };
}

/** 未验证、被替换或配置过期都不允许作为正式签名依据。 */
export function sdkPrivacyCurrent(repo, item, strict) {
  const check = item.sdkPrivacy;
  return Boolean(check && check.config === configuration(item) && releaseFileCurrent(repo, check.evidence, strict));
}

/** 最终包必须与导出摘要、预检查 SDK 清单一致，防止合并清单或裁剪改变启动行为。 */
export function verifySignedPackage(repo, spec, item, request) {
  if (!sdkPrivacyCurrent(repo, item, true)) throw new WorkflowError('正式上传包须先完成 Release SDK 隐私检查');
  const data = report(repo, request.evidence, spec, request.id);
  if (data.packageSha256 !== request.output.sha256 || data.signatureChecked !== true || data.autoStartChecked !== true
    || !Array.isArray(data.sdkIds) || !data.sdkIds.every((id) => typeof id === 'string')
    || JSON.stringify([...data.sdkIds].sort()) !== JSON.stringify(item.sdkPrivacy.ids)) {
    throw new WorkflowError('正式上传包摘要、签名、SDK 清单或自动启动配置未核验通过');
  }
}
