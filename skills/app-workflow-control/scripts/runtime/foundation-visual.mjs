import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { productionIdentity } from './production-scope.mjs';
import { readReferenced } from './stage5-review-records.mjs';
import { requireArtDecision } from './stage4-art-review.mjs';
import { getWorkSource } from './work-source.mjs';
import { isFigmaApp } from './figma-app-contract.mjs';
import { sameFoundationProject } from './project-baseline-reuse.mjs';
import { assertProductProjectReady } from './product-stage-gates.mjs';
import { projectWorkItems } from './project-presence.mjs';
import { isStandardFoundation } from './foundation-handoff.mjs';

/** 从零游戏和客户端会交付正式画面。设备按实际登记的显示对象判定，纯服务端不设视觉门。 */
export function requiresFoundationVisual(repo, work) {
  if (!isStandardFoundation(work) || work.stack === 'nodejs') return false;
  if (work.gameProjectRef || work.visualBaselineRequired || work.globalVisualBaselineRef) return true;
  if (!work.productProjectRef) return false;
  if (['flutter', 'expo', 'taro'].includes(work.stack)) return true;
  return projectWorkItems(repo, work, ['PAGE', 'DISPLAY_LAYER']).some(({ work: item }) =>
    item.visual?.designIntent !== 'proposal' && sameFoundationProject(repo, work, item));
}

/** 比较冻结来源的项目内文件身份和内容摘要。 */
function sameRef(repo, left, right) {
  return Boolean(left?.path && right?.path && left.sha256 === right.sha256
    && fileIdentityKey(repo, left.path) === fileIdentityKey(repo, right.path));
}

/** 选择模块实际使用的基线路线，二维场景复用图片视觉基线。 */
function visualRoute(work) {
  if (work.visual?.designRoute === 'world-3d') return 'world-3d';
  return isFigmaApp(work) ? 'figma-app' : 'image';
}

/** 为基础工程的基线复核构造与基线路线相符的工作项上下文。 */
function baselineWork(foundation, baseline) {
  return {
    projectId: foundation.projectId,
    stack: foundation.stack,
    workItemType: baseline.route === 'figma-app' ? 'PAGE' : 'SCENE',
    globalVisualBaselineRef: baseline.ref,
    visual: {
      stage: 'V1',
      designRoute: baseline.route === 'image' ? 'image' : baseline.route,
      ...(baseline.designSource ? { designSource: baseline.designSource } : {}),
    },
  };
}

/** 将已签设计链中的记录、原图及任务列为只读依据。只展开明确的卡片关系，不扫描其他历史稿。 */
export function collectFoundationArtPaths(repo, root) {
  const paths = new Set();
  const seen = new Set();
  /** 控件与提前角色可能共同引用同一专项，仅展开一次。 */
  function visit(ref, depth) {
    if (!ref || seen.has(ref.path)) return;
    if (depth > 4) throw new WorkflowError('基础视觉审阅引用超出有效阶段');
    seen.add(ref.path);
    paths.add(ref.path);
    const decision = JSON.parse(readReferenced(repo, ref, '冻结美术决定', 1024 * 1024).bytes);
    const manifest = JSON.parse(readReferenced(repo, decision.manifestRef, '冻结美术清单', 1024 * 1024).bytes);
    paths.add(decision.manifestRef.path);
    for (const file of Object.values(decision.visualStandard ?? {})) if (file?.path) paths.add(file.path);
    for (const item of manifest.items) {
      for (const file of [item.image, item.generationRef, item.tuningRef, ...(item.artifacts ?? [])]) {
        if (file?.path) paths.add(file.path);
      }
    }
    if (manifest.styleDecisionRef?.path) paths.add(manifest.styleDecisionRef.path);
    for (const source of [manifest.artDecisionRef, manifest.sketchDecisionRef, manifest.uiStandardsDecisionRef]) visit(source, depth + 1);
  }
  visit(root, 0);
  return [...paths];
}

/** 核对基础工程冻结清单、用户确认及模块实际采用的视觉基线。 */
export function assertFoundationVisual(repo, work, { loadWork, validateGlobalBaseline }) {
  const isFoundation = work.workItemType === 'FOUNDATION';
  if (isFoundation && !work.foundationVisualRef) return null;
  if (!isFoundation && !work.visual) return null;
  if ((!isFoundation && typeof loadWork !== 'function') || typeof validateGlobalBaseline !== 'function') {
    throw new WorkflowError('基础视觉检查缺少工作项或基线检查器');
  }

  const manifestPath = productionIdentity(repo, work.foundationVisualRef, '基础视觉冻结清单');
  const manifest = readJson(repo, manifestPath, '基础视觉冻结清单');
  if (manifest?.schemaVersion !== '1.0' || manifest.projectId !== work.projectId || manifest.stack !== work.stack
    || !Array.isArray(manifest.baselines) || !manifest.baselines.length) {
    throw new WorkflowError('基础视觉冻结清单缺少当前项目、技术栈或视觉基线');
  }

  const sourcePath = getWorkSource(work);
  const foundation = isFoundation ? work : loadWork(repo, manifest.foundationWorkItemPath);
  const foundationPath = isFoundation ? sourcePath : getWorkSource(foundation);
  if (!foundation || !foundationPath || fileIdentityKey(repo, foundationPath) !== fileIdentityKey(repo, manifest.foundationWorkItemPath)
    || foundation.stageId !== 'foundation-engineering' || !sameFoundationProject(repo, foundation, work)
    || !sameRef(repo, foundation.foundationVisualRef, work.foundationVisualRef)) {
    throw new WorkflowError('基础视觉来源与当前项目的基础工程冻结清单不一致');
  }
  if (!isFoundation && foundation.globalState !== 'COMPLETE') {
    throw new WorkflowError('基础视觉来源尚未完成基础工程');
  }
  // 基础工程的执行记录不能替代其所依赖的产品方案版本。
  assertProductProjectReady(repo, foundation);

  const routes = new Map(), outputs = [];
  for (const entry of manifest.baselines) {
    if (!entry || !['image', 'figma-app', 'world-3d'].includes(entry.route) || routes.has(entry.route)) {
      throw new WorkflowError('基础视觉冻结清单的路线无效或重复');
    }
    const path = productionIdentity(repo, entry.ref, '基础视觉基线');
    const record = readJson(repo, path, '基础视觉基线');
    const context = baselineWork(foundation, entry);
    if ((entry.route === 'figma-app' && (!isFigmaApp(context) || record.designRoute !== 'figma-app'))
      || (entry.route === 'world-3d' && record.designRoute !== 'world-3d')
      || (entry.route === 'image' && ['world-3d', 'figma-app'].includes(record.designRoute))) {
      throw new WorkflowError('基础视觉基线登记路线与实际路线不一致');
    }
    // 使用现有基线校验器核对真实用户确认，摘要只能证明文件身份。
    validateGlobalBaseline(repo, context, { required: true });
    routes.set(entry.route, entry);
    // 技术路线可有多份，但每份最终视觉来源必须是同一张已签合成卡实际展示的图或三维方向附件。
    if (record.designRoute === 'world-3d') outputs.push({ direction: record.directionRef });
    else outputs.push({ image: record.candidates.find(row => row.candidateId === record.selectedCandidateId)?.path });
  }

  if (!isFoundation) {
    const entry = routes.get(visualRoute(work));
    if (!entry || !sameRef(repo, entry.ref, work.globalVisualBaselineRef)) {
      throw new WorkflowError('模块视觉基线与基础工程冻结来源不一致');
    }
    // 三维场景的 HUD 依然消费第 4 阶段独立确认的界面方向。
    if (work.visual.hud?.globalVisualBaselineRef
      && !sameRef(repo, routes.get('image')?.ref, work.visual.hud.globalVisualBaselineRef)) {
      throw new WorkflowError('HUD 视觉基线与基础工程冻结来源不一致');
    }
    validateGlobalBaseline(repo, work, { required: true });
  }
  if (!manifest.baselineDecisionRef) throw new WorkflowError('基础视觉冻结清单须绑定已确认完整画面的 baselineDecisionRef');
  const { manifest: composite } = requireArtDecision(repo, foundationPath, foundation, manifest.baselineDecisionRef, 'global-visual-baseline');
  for (const output of outputs) {
    const bound = composite.items.some(item => output.direction
      ? item.artifacts?.some(ref => sameRef(repo, ref, output.direction))
      : output.image && fileIdentityKey(repo, output.image) === fileIdentityKey(repo, item.image.path));
    if (!bound) throw new WorkflowError('基础视觉基线未采用已确认的完整画面或实际三维方向附件');
  }
  return { manifest, foundation, routes };
}
