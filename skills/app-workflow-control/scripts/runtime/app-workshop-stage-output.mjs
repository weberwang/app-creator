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
const MAX_IMAGE = 2 * 1024 * 1024;
const MAX_TEXT = 48 * 1024;
const MAX_TOTAL = 4 * 1024 * 1024;
const MAX_OUTPUTS = 30;
const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown']);
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/** 根据图片字节核对声明的类型，避免把其他文件作为图片传给页面。 */
function matchesImage(extension, bytes) {
  if (extension === '.png') return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (extension === '.jpg' || extension === '.jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return extension === '.webp' && bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
    && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
}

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
    if ((data.workItemId !== undefined && work.workItemId !== undefined && data.workItemId !== work.workItemId)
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

  /** 只从冻结清单读取小型 JSON，复用统一的项目边界、摘要和失效检查。 */
  function frozenManifest(ref, invalidated, work) {
    if (!ref || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '') || readCount++ >= MAX_OUTPUTS * 3) return null;
    const file = readReference(root, ref, invalidated);
    return file ? manifestFor(file, work) : null;
  }

  /** 从视觉基线与用户决定的同一冻结版本取得已选择的图片。 */
  function addSelectedBaseline(ref, invalidated, work) {
    const baseline = frozenManifest(ref, invalidated, work);
    if (!baseline || baseline.projectId !== work.projectId || baseline.stack !== work.stack
      || baseline.designRoute === 'world-3d' || !baseline.baselineId || !baseline.selectedCandidateId) return;
    const candidates = Array.isArray(baseline.candidates) ? baseline.candidates : [];
    const selected = baseline.designRoute === 'figma-app' && baseline.combination?.candidateId === baseline.selectedCandidateId
      ? [baseline.combination] : candidates.filter((candidate) => candidate?.candidateId === baseline.selectedCandidateId);
    if (selected.length !== 1 || typeof selected[0].path !== 'string') return;
    // 选择确认属于视觉基线，允许其来源工作项不同，并核对基线对象身份。
    const reviewContext = { ...work, workItemId: undefined, visual: { objectId: baseline.baselineId } };
    const review = frozenManifest(baseline.selectionReviewRef, invalidated, reviewContext);
    if (review?.decision !== 'APPROVED' || review.stage !== 'BASELINE' || review.purpose !== 'visual-baseline'
      || review.candidateId !== baseline.selectedCandidateId || review.objectId !== baseline.baselineId
      || typeof review.userMessageRef !== 'string' || !review.userMessageRef.trim()
      || typeof review.targetRef !== 'string' || !/^[a-f0-9]{64}$/.test(review.targetSha256 ?? '')) return;
    try {
      if (fileIdentityKey(root, review.targetRef) !== fileIdentityKey(root, selected[0].path)) return;
    } catch { return; }
    const file = readReference(root, { path: review.targetRef, sha256: review.targetSha256 }, invalidated);
    if (!file) return;
    const extension = extname(file.path).toLowerCase();
    const size = 4 * Math.ceil(file.bytes.length / 3);
    const key = fileIdentityKey(root, file.path);
    if (!IMAGE_TYPES[extension] || !matchesImage(extension, file.bytes) || seen.has(key)
      || file.bytes.length > MAX_IMAGE || total + size > MAX_TOTAL || outputs.length >= MAX_OUTPUTS) return;
    seen.add(key);
    total += size;
    outputs.push({ title: '全局视觉设计稿', path: file.path, kind: 'image', imageData: `data:${IMAGE_TYPES[extension]};base64,${file.bytes.toString('base64')}` });
  }

  /** 第四阶段的基础工程可能通过冻结清单引用不同路线的全局基线。 */
  function addFoundationDesigns(work, invalidated) {
    if (work.globalVisualBaselineRef) addSelectedBaseline(work.globalVisualBaselineRef, invalidated, work);
    const manifest = frozenManifest(work.foundationVisualRef, invalidated, work);
    if (!manifest || !Array.isArray(manifest.baselines)) return;
    for (const baseline of manifest.baselines.slice(0, MAX_OUTPUTS)) {
      if (['image', 'figma-app'].includes(baseline?.route)) addSelectedBaseline(baseline.ref, invalidated, work);
    }
  }

  /** 清单只用于定位关联文件，此入口只添加 Markdown 预览。 */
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

  const workItems = [];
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
    workItems.push({ work, invalidated });
  }
  // 在文本之前收集视觉稿，避免文档占满预览预算而遗漏主要交付物。
  if (stageId === 'foundation-engineering') {
    for (const { work, invalidated } of workItems) {
      if (work.stageId === stageId && work.workItemType === 'FOUNDATION') addFoundationDesigns(work, invalidated);
    }
  }
  for (const { work, invalidated } of workItems) {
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
