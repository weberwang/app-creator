import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { extname } from 'node:path';
import { TextDecoder } from 'node:util';
import { STAGES } from './constants.mjs';
import { fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { readAppWorkshop } from './app-workshop-state.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';

/** 限制单个输出和整次传输，避免大文件占满工坊消息。 */
const MAX_READ = 8 * 1024 * 1024;
const MAX_TEXT = 48 * 1024;
const MAX_TOTAL = 4 * 1024 * 1024;
const MAX_OUTPUTS = 30;
const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown']);

/** 限定读取项目内普通文件，冻结引用变化后不展示旧版本。 */
function readReference(repo, ref, invalidated) {
  const value = typeof ref === 'string' ? { path: ref } : ref;
  if (!value || typeof value.path !== 'string') return null;
  try {
    const path = repoPath(repo, value.path, '阶段输出路径');
    if (invalidated.has(fileIdentityKey(repo, path.relative))) return null;
    const stat = lstatSync(path.absolute);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    // 无法完整核验大文件，跳过该引用以维持读取预算。
    if (stat.size > MAX_READ) return null;
    const bytes = readFileSync(path.absolute);
    if (value.sha256 !== undefined && (!/^[a-f0-9]{64}$/.test(value.sha256)
      || createHash('sha256').update(bytes).digest('hex') !== value.sha256)) return null;
    return { path: path.relative, bytes };
  } catch {
    return null;
  }
}

/** 只解析关联当前工作项的 JSON 清单，避免跨对象引用成为当前阶段输出。 */
function manifestFor(file, work, stage) {
  if (!file.bytes || !file.path.toLowerCase().endsWith('.json') || file.bytes.length > MAX_TEXT) return null;
  try {
    const data = JSON.parse(file.bytes.toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    if ((data.workItemId !== undefined && data.workItemId !== work.workItemId)
      || (data.objectId !== undefined && data.objectId !== work.visual?.objectId)
      || (data.projectId !== undefined && data.projectId !== work.projectId)
      || (data.stack !== undefined && data.stack !== work.stack)) return false;
    if (stage !== undefined && data.stage !== stage) return null;
    return data;
  } catch {
    return null;
  }
}

/** 节点只读取当前项目工作项中已登记的阶段产物。 */
export function readAppWorkshopStage(repo, { stageId, workItemPath, ...other } = {}) {
  if (!STAGES.includes(stageId)) throw new WorkflowError('阶段标识无效');
  if (Object.keys(other).length) throw new WorkflowError('只接受当前目录内的工作项路径');
  const root = realpathSync(repo);
  const dashboard = readAppWorkshop(root, { workItemPath });
  const current = dashboard.current;
  if (!current) return { stageId, outputs: [], unavailableCount: 0 };
  const outputs = [];
  const seen = new Set();
  let unavailableCount = 0;
  let total = 0;
  let readCount = 0;

  /** 清单只用于定位关联文件，阶段预览只输出 Markdown。 */
  function add(ref, title, invalidated, work, phase) {
    const path = typeof ref === 'string' ? ref : ref?.path;
    if (typeof path !== 'string') return null;
    const extension = extname(path).toLowerCase();
    if (!MARKDOWN_EXTENSIONS.has(extension) && extension !== '.json') return null;
    // 重复和超量引用也消耗读取预算，防止畸形清单放大磁盘访问。
    if (readCount++ >= MAX_OUTPUTS * 3 || outputs.length >= MAX_OUTPUTS) { unavailableCount += 1; return null; }
    const file = readReference(root, ref, invalidated);
    if (!file) { unavailableCount += 1; return null; }
    const manifest = manifestFor(file, work, phase);
    if (manifest === false || (phase !== undefined && !manifest)) { unavailableCount += 1; return null; }
    const key = fileIdentityKey(root, file.path);
    if (seen.has(key)) return null;
    seen.add(key);
    if (extension === '.json') return manifest;
    let limit = Math.min(MAX_TEXT, file.bytes.length);
    do {
      const truncated = limit < file.bytes.length;
      let decoded;
      try {
        // 截断时允许末尾残缺的 UTF-8 字符，避免错误替换前面的正文。
        decoded = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes.subarray(0, limit), { stream: truncated });
      } catch {
        unavailableCount += 1;
        return null;
      }
      const html = renderWorkshopMarkdown(decoded);
      const size = Buffer.byteLength(html, 'utf8');
      if (total + size <= MAX_TOTAL) {
        outputs.push({ title, path: file.path, kind: 'markdown', html, truncated });
        total += size;
        return null;
      }
      // HTML 转义和标记会膨胀，缩短源内容后重新渲染以保持有效结构。
      limit = Math.floor(limit / 2);
    } while (limit > 0);
    unavailableCount += 1;
    return manifest;
  }

  /** 阶段记录只展开受合同约束的明确字段。 */
  function addChildren(manifest, work, invalidated) {
    for (const [name, title] of [
      ['conceptRef', '玩法题材构想'], ['productRef', '产品定义'], ['prototypeRef', '核心循环原型'],
      ['architectureRef', '技术架构'], ['referenceTarget', '参考目标'],
      ['designRef', '设计稿'], ['targetRef', '审阅目标'],
    ]) {
      const ref = manifest[name];
      if (!ref) continue;
      const target = name === 'targetRef' && typeof ref === 'string' && manifest.targetSha256
        ? { path: ref, sha256: manifest.targetSha256 } : ref;
      add(target, title, invalidated, work);
    }
    for (const item of Array.isArray(manifest.items) ? manifest.items.slice(0, MAX_OUTPUTS * 3) : []) {
      if (item?.path) add(item, item.category || item.title || '执行证据', invalidated, work);
    }
    for (const entry of Array.isArray(manifest.entries) ? manifest.entries.slice(0, MAX_OUTPUTS * 3) : []) {
      if (entry?.targetRef) add(entry.targetRef, entry.id || '设计目标', invalidated, work);
      if (entry?.designRef) add(entry.designRef, entry.id || '设计稿', invalidated, work);
    }
    for (const baseline of Array.isArray(manifest.baselines) ? manifest.baselines.slice(0, MAX_OUTPUTS) : []) {
      if (baseline?.ref) add(baseline.ref, '视觉基线', invalidated, work);
    }
    for (const target of Array.isArray(manifest.approvedTargetRefs) ? manifest.approvedTargetRefs.slice(0, MAX_OUTPUTS) : []) {
      if (target) add(target, '已确认目标', invalidated, work);
    }
  }

  for (const item of dashboard.workItems.filter((entry) => entry.projectId === current.projectId)) {
    let work;
    try { work = readJson(root, item.path, '工作项'); } catch { unavailableCount += 1; continue; }
    if (work?.workItemId !== item.id || work.projectId !== item.projectId || work.stageId !== item.stageId) {
      unavailableCount += 1;
      continue;
    }
    const invalidated = new Set();
    for (const ref of Array.isArray(work.invalidatedRefs) ? work.invalidatedRefs : []) {
      try { invalidated.add(fileIdentityKey(root, ref.path)); } catch { /* 忽略无效失效记录。 */ }
    }
    const phase = STAGES.indexOf(stageId) + 1;
    if (work.workItemType === 'PROJECT' && phase <= 3 && work.gameStageRefs?.[phase]) {
      const manifest = add(work.gameStageRefs[phase], `阶段 ${phase} 记录`, invalidated, work, phase);
      if (manifest) addChildren(manifest, work, invalidated);
    }
    if (work.stageId !== stageId) continue;
    for (const [ref, title] of [
      [work.planningRef, '实施计划'], [work.implementationPackageRef, '实施包'],
      [stageId === 'foundation-engineering' && work.globalVisualBaselineRef, '全局视觉基线'],
      [stageId === 'foundation-engineering' && work.foundationVisualRef, '基础视觉冻结清单'],
      [work.evidenceRef, '验收证据清单'], [work.integrationScopeRef, '集成范围'],
      [work.integrationEvidenceRef, '集成验收证据'],
      [work.assetReviewRef, '资源审阅记录'], [work.visual?.moduleRuntimeRef, '模块运行记录'],
      [work.visual?.modulePlanRef, '模块方案'], [work.visual?.moduleDesignRef, '模块设计清单'],
      [work.visual?.displayPlanDraftRef, '显示设计方案'], [work.visual?.domainEvidenceRef, '领域设计记录'],
      ...Object.entries(work.visual?.reviews ?? {}).map(([stage, review]) => [review, `${stage} 审阅记录`]),
    ]) {
      if (!ref) continue;
      const manifest = add(ref, title, invalidated, work);
      if (manifest) addChildren(manifest, work, invalidated);
    }
    for (const target of Array.isArray(work.visual?.targets) ? work.visual.targets.slice(0, MAX_OUTPUTS * 3) : []) {
      if (target?.referenceTarget) add(target.referenceTarget, target.targetId || '场景目标', invalidated, work);
    }
  }
  return { stageId, outputs, unavailableCount };
}
