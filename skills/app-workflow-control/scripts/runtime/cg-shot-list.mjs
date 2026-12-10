/** 校验正式 CG 镜头单的时间、依赖和交接身份。 */
import { resolve } from 'node:path';
import { isDirectEntry } from '../../../app-skill-runtime/direct-entry.mjs';
import { parseFlags } from '../../../app-domain-toolkit/scripts/verification/file-identities.mjs';
import { fileIdentityKey, WorkflowError } from './io.mjs';
import { GENERATION_DIGEST, inspectGenerationFile } from './generation-files.mjs';

const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

/** 将缺省的可选数组与类型错误分开处理。 */
function items(value, label) {
  if (!Array.isArray(value)) throw new WorkflowError(`${label} 必须是数组`);
  return value;
}

/** 维护同一镜头单中的唯一标识。 */
function addId(seen, id, label) {
  if (typeof id !== 'string' || !ID.test(id) || seen.has(id)) {
    throw new WorkflowError(`${label} 需要有效且唯一的标识：${id ?? ''}`);
  }
  seen.add(id);
}

/** 检查每个镜头的顺序、引用和对白，时长由下一镜头的起点推导。 */
function validateShots(data, speakers, references) {
  const ids = new Set();
  let previous = -1;
  const shots = items(data.shots, 'shots');
  if (shots.length === 0) throw new WorkflowError('镜头单至少需要一个镜头');
  for (const [index, shot] of shots.entries()) {
    addId(ids, shot?.id, '镜头 ID');
    if (!Number.isSafeInteger(shot.startMs) || shot.startMs <= previous ||
      shot.startMs >= data.durationMs || (index === 0 && shot.startMs !== 0)) {
      throw new WorkflowError(`镜头 ${shot.id} 的 startMs 必须从 0 开始、递增且小于总时长`);
    }
    previous = shot.startMs;
    if (typeof shot.description !== 'string' || !shot.description.trim()) {
      throw new WorkflowError(`镜头 ${shot.id} 缺少画面说明`);
    }
    const used = new Set();
    for (const id of items(shot.referenceIds ?? [], `镜头 ${shot.id} 的 referenceIds`)) {
      if (!references.has(id) || used.has(id)) throw new WorkflowError(`镜头 ${shot.id} 的参考重复或未登记：${id}`);
      used.add(id);
    }
    for (const line of items(shot.dialogue ?? [], `镜头 ${shot.id} 的 dialogue`)) {
      if (!speakers.has(line?.speakerId) || typeof line.text !== 'string' || !line.text.trim()) {
        throw new WorkflowError(`镜头 ${shot.id} 的对白需要已登记的说话人与非空台词`);
      }
    }
  }
  return shots.length;
}

/** 核对 CG 镜头单和实际参考文件内容，供独立预检与回执首次提交共用。 */
export function preflightCgShotList(repo, path, expectedSha256) {
  const input = inspectGenerationFile(repo, path, { maxBytes: MAX_MANIFEST_BYTES, keepBytes: true });
  if (expectedSha256 !== undefined && input.sha256 !== expectedSha256) throw new WorkflowError('生成输入摘要不匹配');
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input.bytes));
  } catch {
    throw new WorkflowError('CG 镜头单必须是 UTF-8 JSON');
  }
  if (data?.schemaVersion !== 'cg-shot-list-v1' || !Number.isSafeInteger(data.durationMs) || data.durationMs <= 0) {
    throw new WorkflowError('CG 镜头单需要 cg-shot-list-v1 和正整数 durationMs');
  }
  const speakers = new Set();
  for (const id of items(data.speakers ?? [], 'speakers')) addId(speakers, id, '说话人 ID');
  const references = items(data.references ?? [], 'references');
  const ids = new Set();
  const paths = new Set([fileIdentityKey(repo, input.path)]);
  for (const reference of references) {
    addId(ids, reference?.id, '参考 ID');
    if (!GENERATION_DIGEST.test(reference.sha256 ?? '')) throw new WorkflowError(`参考 ${reference.id} 需要 SHA-256`);
    const key = fileIdentityKey(repo, reference.path);
    if (paths.has(key)) throw new WorkflowError(`参考文件路径重复或指向镜头单：${reference.path}`);
    paths.add(key);
  }
  const shotCount = validateShots(data, speakers, ids);
  for (const reference of references) {
    if (inspectGenerationFile(repo, reference.path).sha256 !== reference.sha256) {
      throw new WorkflowError(`参考 ${reference.id} 的文件摘要不匹配：${reference.path}`);
    }
  }
  return { schemaVersion: data.schemaVersion, inputPath: input.path, inputSha256: input.sha256,
    durationMs: data.durationMs, shotCount, referenceCount: references.length };
}

/** 在独立命令中读取项目镜头单，供提交前调试及付费路线选择。 */
function main(tokens) {
  try {
    const flags = parseFlags(tokens, { single: ['repo', 'input'] });
    if (!flags.repo || !flags.input) throw new WorkflowError('必须提供 --repo 和 --input');
    console.log(JSON.stringify(preflightCgShotList(resolve(flags.repo), flags.input), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ error: error.message }));
    process.exitCode = 1;
  }
}

if (isDirectEntry(import.meta.url)) main(process.argv.slice(2));
