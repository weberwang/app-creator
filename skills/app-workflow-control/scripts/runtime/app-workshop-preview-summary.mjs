import { currentImpactPlan } from './impact-recheck.mjs';
import { fileIdentityKey } from './io.mjs';
import { assertUIPlan, summarizeUIPlan } from './module-ui.mjs';
import { getLevelPlan } from './level-production.mjs';
import { readRevisionImpact } from './change-assessment.mjs';
import { readReferenced } from './stage5-review-records.mjs';
import { GAME_STACKS } from './constants.mjs';
import { feedbackSummary } from './app-workshop-feedback.mjs';

/** 摘要只投影可供人工复核的字段，限制长文本和清单，避免把运行记录重新铺满预览。 */
const MAX_TEXT = 240;
const MAX_ITEMS = 6;
/** 大型清单仍核对摘要，只为能直接预览的分组生成工坊短文。 */
export const MAX_VISUAL_MANIFEST = 256 * 1024;

/** 对已登记的短文本做截断，界面按纯文本呈现。 */
function brief(value, limit = MAX_TEXT) {
  if (typeof value !== 'string') return '';
  const text = value.trim().replace(/\s+/gu, ' ');
  return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
}

/** 从已校验的工作项投影本轮未结变更。登记后版本仍会推进，是否待处理由状态决定。 */
export function workshopModuleChanges(work, stage, repo) {
  const impactPlan = repo && currentImpactPlan(repo, work, stage);
  const decisions = [];
  const sync = [];
  const reasons = new Set();
  const verification = new Set();
  for (const row of work.moduleChanges ?? []) {
    if (row?.status !== 'pending' || !['L0', 'L1', 'L2'].includes(row.level)) continue;
    const { object, before, after, reason, consumers } = row;
    // 只传审阅所需的文字，不把来源路径、内部编号或版本记录带进卡片。
    const items = row.level === 'L2' && row.phase === 'V1' && !row.resolution && !work.moduleIncrementRef ? decisions : sync;
    items.push({ object, before, after, consumers });
    if (reason) reasons.add(reason);
    for (const check of row.verification) verification.add(check);
  }
  if (!decisions.length && !sync.length && !impactPlan) return;
  const groups = [];
  // 方案只在 V1 决定一次，设计稿和最终验收保留上下文，不再发起方案确认。
  if (decisions.length) groups.push({ title: stage === 'V1' ? '待确认' : '方案变更', items: decisions });
  if (sync.length) groups.push({ title: '自动同步', items: sync });
  return { title: '本轮差异', ...(impactPlan && { impactPlan }), groups, reasons: [...reasons], verification: [...verification] };
}

/** 概览和详情只投影当前批次的计划，不将计划数量归入运行证据或审阅结果。 */
export function workshopLevelPlan(repo, work) {
  if (!work.productionScopeRef) return '';
  try {
    const key = fileIdentityKey(repo, work.productionScopeRef.path);
    if (work.invalidatedRefs?.some((ref) => ref?.path && fileIdentityKey(repo, ref.path) === key)) return '';
    return brief(getLevelPlan(repo, work)?.summary);
  } catch {
    // 失效的生产范围只隐藏该摘要，仍允许用户查看其余材料和审阅记录。
    return '';
  }
}

/** 界面、操作预期与生产事件共用已登记的 V1 来源，不能跨对象或宿主拼接预期。 */
function workshopModulePlan(repo, work, source) {
  const ref = work.visual?.modulePlanRef;
  if (!ref?.sha256) return null;
  try {
    const key = fileIdentityKey(repo, ref.path);
    if (work.invalidatedRefs?.some(row => row?.path && fileIdentityKey(repo, row.path) === key)) return null;
    const plan = source === undefined ? JSON.parse(readReferenced(repo, ref, '模块方案', MAX_VISUAL_MANIFEST).bytes) : source;
    if (plan?.schemaVersion !== '1.0' || plan.workItemId !== work.workItemId || plan.objectId !== work.visual.objectId
        || (plan.projectId !== undefined && plan.projectId !== work.projectId)
        || (plan.stack !== undefined && plan.stack !== work.stack)
        || (work.workItemType === 'DISPLAY_LAYER' && plan.hostId !== work.visual.hostId)) return null;
    return plan;
  } catch {
    // 源文件失效或过大时仍可查看其他预览，阶段放行单独校验完整方案。
    return null;
  }
}

/** V1 与 V4 共用同一份已登记方案。先核对来源，再投影为人可读的简短提示。 */
export function workshopUIPlan(repo, work) {
  const plan = workshopModulePlan(repo, work);
  if (!plan) return null;
  try {
    assertUIPlan(plan);
    return summarizeUIPlan(plan);
  } catch {
    // 界面信息缺失只影响本项摘要，不影响其他业务投影。
    return null;
  }
}

/** 显示层检查项用同一组名称，方便对照生产方案和复验卡。 */
const DISPLAY_LABELS = { layout: '布局', size: '尺寸', position: '位置', input: '命中区域', adaptation: '适配', appearance: '可见内容与外观' };

/** 同一段文字既在详情以纯文本展示，又要进入复验卡的 Markdown。隐藏文件信息，阻止嵌入链接。 */
function impactText(value, limit = 80) {
  if (typeof value !== 'string' || /[\\/]|[a-f0-9]{64}|\.[a-z]\w{0,11}\b/iu.test(value)) return '';
  return brief(value.replace(/[\[\]<>&*_~\x60\p{Cf}]/gu, ''), limit);
}

/** 生产修改会撤回旧分组，名称只取自归档所绑定的原版本。超出预览上限仍保留分组计数。 */
function previousGroupNames(repo, ref) {
  try {
    const { bytes } = readReferenced(repo, ref, '修改前的生产分组', MAX_VISUAL_MANIFEST);
    return new Map(JSON.parse(bytes).groups.map(group => [group.id, impactText(group.name, 24)]));
  } catch {
    return new Map();
  }
}

/** 只展示已核验的修订计划。分组多时摘录首批样例，关联工作项只汇总数量，不暴露工作路径。 */
export function workshopRevisionImpact(repo, work) {
  try {
    const impact = readRevisionImpact(repo, work);
    if (!impact) return null;
    const archiveKey = fileIdentityKey(repo, impact.archiveRef.path);
    if (work.invalidatedRefs?.some(ref => ref?.path && fileIdentityKey(repo, ref.path) === archiveKey)) return null;
    const { directGroupIds, decisions, relatedWorkItems, display, noDisplayReason } = impact.assessment;
    const names = previousGroupNames(repo, impact.previousGroupsRef);
    const scope = impact.scope === 'production' ? 'V2 生产调整' : 'V3 实现调整';
    const text = [scope, '影响 ' + impact.stateIds.length + ' 个状态', impactText(impact.reason)].filter(Boolean).join(' · ');
    /** 样例只从同一条决定中选取，避免把一组的理由套到其他组。 */
    function groupLine(label, rows) {
      const count = rows.reduce((sum, row) => sum + row.groupIds.length, 0);
      const sample = rows[0]?.groupIds.slice(0, 3).map(id => names.get(id)).filter(Boolean) ?? [];
      const examples = sample.length && sample.length < count ? '例如' : '';
      const reason = impactText(rows[0]?.reason);
      return [label + ' ' + count + ' 组', examples + sample.join('、'), reason && (rows.length > 1 ? '示例依据 · ' : '') + reason]
        .filter(Boolean).join(' · ');
    }
    const items = [
      groupLine('直接修改', [{ groupIds: directGroupIds }]),
      groupLine('同步修改', decisions.filter(row => row.action === 'modify')),
      groupLine('仅复验', decisions.filter(row => row.action === 'verify')),
    ];
    const kept = decisions.filter(row => row.action === 'keep');
    if (kept.length) items.push(groupLine('无需处理', kept));
    if (display) {
      /** 没有调整项或保留项时省略该分句，避免空清单被误解为遗漏评估。 */
      const checks = keys => keys.map(key => DISPLAY_LABELS[key]).join('、');
      items.push([display.adjust.length && '需调整' + checks(display.adjust),
        display.verify.length && '保持并复验' + checks(display.verify), impactText(display.reason)].filter(Boolean).join(' · '));
    } else {
      items.push(['不涉及显示层', impactText(noDisplayReason)].filter(Boolean).join(' · '));
    }
    if (relatedWorkItems.length) {
      const modify = relatedWorkItems.filter(row => row.action === 'modify').length;
      const keep = relatedWorkItems.filter(row => row.action === 'keep').length;
      items.push('关联工作项 · 同步修改 ' + modify + ' 项，仅复验 ' + (relatedWorkItems.length - modify - keep) + ' 项' + (keep ? '，无需处理 ' + keep + ' 项' : ''));
    }
    return { title: '本轮修改影响', text, items };
  } catch {
    // 归档失效时仅隐藏本轮计划，不影响查看其他材料，也不回退到未验证的工作项字段。
    return null;
  }
}

/** 只从当前工作项的冻结材料投影。阶段详情和 V4 可传入刚核验的内容，读取失败时不另找替代来源。 */
export function workshopFeedbackPlan(repo, work, stage, source) {
  if (!GAME_STACKS.includes(work.stack) || work.visual?.designIntent === 'proposal') return null;
  try {
    if (stage === 'V1') {
      const plan = workshopModulePlan(repo, work, source);
      return plan && feedbackSummary(stage, plan);
    }
    const ref = work.productionGroupsRef;
    if (!ref?.sha256) return null;
    const key = fileIdentityKey(repo, ref.path);
    if (work.invalidatedRefs?.some(row => row?.path && fileIdentityKey(repo, row.path) === key)) return null;
    const data = source === undefined ? readReferenced(repo, ref, '反馈方案', MAX_VISUAL_MANIFEST).bytes : source;
    const manifest = Buffer.isBuffer(data) ? JSON.parse(data) : data;
    if (manifest?.schemaVersion !== '1.0' || manifest.workItemId !== work.workItemId
      || (manifest.projectId !== undefined && manifest.projectId !== work.projectId)
      || (manifest.stack !== undefined && manifest.stack !== work.stack)
      || (manifest.objectId !== undefined && manifest.objectId !== work.visual?.objectId)) return null;
    let plan;
    if (manifest.modulePlanRef) {
      const current = work.visual?.modulePlanRef ?? work.modulePlanRef;
      if (!current?.sha256 || manifest.modulePlanRef.sha256 !== current.sha256
        || fileIdentityKey(repo, manifest.modulePlanRef.path) !== fileIdentityKey(repo, current.path)) return null;
      // 复用事件没有本层生产行，V2 同样需要当前方案说明复用的触发条件与依据。
      plan = workshopModulePlan(repo, work);
    }
    return feedbackSummary(stage, manifest, plan);
  } catch {
    // 可选说明损坏不阻断审阅，原清单和必需输入仍由各阶段各自验签。
    return null;
  }
}

/** 从同类项目中挑选少量有名称的条目，保留提交时的顺序。 */
function labels(values, label) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map((value) => brief(label(value))).filter(Boolean))].slice(0, MAX_ITEMS);
}

/** 从模块方案显示目的和业务实体，避开实施命令与字段字典。 */
function moduleSummary(manifest) {
  const entities = manifest.dataLayer?.records;
  return {
    text: brief(manifest.purpose ?? manifest.summary ?? manifest.title),
    items: labels(entities, (entity) => entity?.name).map((name) => `数据实体 · ${name}`),
  };
}

/** 仅提取画布内的草图矩形，区域说明和审阅草稿留在独立送审卡。 */
function sketchPreview(sketch) {
  const title = brief(sketch?.name);
  const state = brief(sketch?.state);
  if ((!title && !state) || !Array.isArray(sketch?.regions)) return null;
  const regions = [];
  for (const region of sketch.regions.slice(0, 80)) {
    const { x, y, width, height, label } = region ?? {};
    if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0
      || width <= 0 || height <= 0 || x + width > 100 || y + height > 100) continue;
    regions.push({ label: brief(label), x, y, width, height });
  }
  if (!regions.length) return null;
  const { width, height } = sketch.viewport ?? {};
  const viewport = [width, height].every((size) => Number.isSafeInteger(size) && size >= 1 && size <= 8192)
    ? { width, height } : undefined;
  return { title: title || state, state, ...(viewport && { viewport }), regions };
}

/** 草图在总览中按实际区域绘制，缺少几何时仍可从状态名称辨认。 */
function designSummary(manifest) {
  const source = Array.isArray(manifest.sketches) ? manifest.sketches.slice(0, 20) : [];
  const sketches = source.map(sketchPreview).filter(Boolean);
  const shown = new Set(sketches.map(({ state }) => state));
  // 概览只列同一布局下的变化，完整差异和反馈由草图审阅卡承载。
  const differences = source.flatMap((sketch) => Array.isArray(sketch?.variants)
    ? sketch.variants.map((item) => [brief(item?.state), brief(item?.difference)].filter(Boolean).join(' · ')) : []);
  return {
    text: brief(manifest.designSummary ?? manifest.summary),
    items: [...labels(source, (sketch) => sketch?.state || sketch?.name).filter((name) => !shown.has(name)),
      ...labels(differences, (item) => item)],
    ...(sketches.length && { sketches }),
  };
}

/** 摘要只列拆解或布局的可读名称，完整坐标及变换仍由专用审阅卡处理。 */
function layoutSummary(manifest) {
  const elements = manifest.v3?.elements ?? manifest.elements;
  const nodes = manifest.v3?.nodes ?? manifest.layout?.nodes ?? manifest.nodes;
  const items = [...labels(elements, (element) => element?.title || element?.name),
    ...labels(nodes, (node) => node?.title || node?.name)];
  return { text: brief(manifest.summary), items };
}

/** 只翻译已明确登记的验收状态，未知状态不能推断成通过。 */
const checkStatuses = new Map([['PASS', '通过'], ['FAIL', '未通过'], ['PENDING', '待确认'], ['NOT_REQUIRED', '无需确认']]);

/** 资源摘要给出接入检查状态和数量，截图仍沿已登记引用读取。 */
function assetSummary(manifest) {
  const technical = checkStatuses.get(manifest.technicalStatus);
  const human = checkStatuses.get(manifest.humanStatus);
  const assets = Array.isArray(manifest.assets) ? manifest.assets : null;
  const models = labels(assets?.filter((asset) => asset?.assetType === 'model'), (asset) => asset.title || asset.assetId);
  const items = [
    ...(assets ? [`已登记 ${assets.length} 项素材`] : []),
    ...(technical ? [`技术检查 · ${technical}`] : []),
    ...(human ? [`人工审阅 · ${human}`] : []),
    ...models.map((model) => `模型 · ${model}`),
  ];
  return { text: brief(manifest.summary), items };
}

/** 从运行记录汇总实际证据或检查结果，完整日志与清单保留在原始记录。 */
function runtimeSummary(manifest) {
  const reported = Array.isArray(manifest.items) ? manifest.items : [];
  const passed = reported.filter((item) => item?.status === 'PASS').length;
  const failed = reported.filter((item) => item?.status === 'FAIL').length;
  const items = [
    ...(Array.isArray(manifest.evidence) ? [`已冻结 ${manifest.evidence.length} 项运行证据`] : []),
    ...(reported.length ? [`${reported.length} 项证据 · ${passed} 项通过 · ${failed} 项未通过`] : []),
  ];
  return { text: brief(manifest.summary), items };
}

/** 设计、布局和素材归并到同一生产视图，以组件组列出跨状态复用范围。 */
function productionSummary(manifest) {
  const design = designSummary(manifest);
  const groups = labels(manifest.groups, (group) => {
    const name = brief(group?.name ?? group?.id);
    if (!name) return '';
    const count = Array.isArray(group.stateIds) ? group.stateIds.length : 0;
    return [brief(group.kind), name, count ? '覆盖 ' + count + ' 个状态' : ''].filter(Boolean).join(' · ');
  });
  return { ...design, items: [...groups, ...design.items, ...layoutSummary(manifest).items, ...assetSummary(manifest).items] };
}

/** 各阶段仅使用对应业务字段生成预览，空记录只保留文件路径。 */
const projectors = { V1: moduleSummary, V2: productionSummary, V3: runtimeSummary, V4: runtimeSummary };

/** 投影一个经阶段读取校验的清单，避免暴露原始内容。 */
export function summarizeWorkshopManifest(visualStage, title, manifest) {
  const { text, items, sketches } = projectors[visualStage](manifest);
  if (!text && !items.length && !sketches?.length) return null;
  return { title, text, ...(items.length && { items: items.slice(0, MAX_ITEMS) }), ...(sketches && { sketches }) };
}
