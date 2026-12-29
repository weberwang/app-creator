import { readBoundProductionScope } from './production-scope.mjs';
import { productionAnalysisSummary, readProductionAnalysis } from './production-analysis.mjs';
import { sameContentRef, staticContentProgress } from './game-content-status.mjs';
import { WorkflowError } from './io.mjs';
import { isLightModule } from './task-policy.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';

/** 各阶段沿用同一份范围，早期只分析和提示，不新增阶段或强制用户逐项确认。 */
const guidance = {
  'commercial-initiation': '识别重复内容、模板、数据来源与持续扩充需求，沿用立项卡，不另开生产分析卡。',
  'requirements-scope': '分别说明操作能力和内容集合。标明固定数量、最低承诺、估算、来源及由谁决定补充，示例数据不算正式交付。',
  'global-baseline': '按通用机制、模板、独立行为和内容实例划分职责，说明哪些变化只需数据、资源、组合或需要改代码，勿按实例拆模块。',
  'foundation-engineering': '冻结共用规范和资源接口，用代表性样本检查模板适配、数据校验和资源加载。明确后续复用边界。',
  'cross-module-integration': '按实际依赖验证跨模块组合、保存恢复和异常。全量核对内容编号与资源引用，只复用输入、环境和版本一致的有效证据。',
  'global-integration-validation': '交付总览分列已验收、缺口、暂缓和取消。核对最低承诺和未决定的可扩充集合，不重复确认有效决定。',
  release: '核对候选与已验收代码、配置、资源和内容清单的版本。按变更影响复验，实际发布仍须单独授权。',
};

/** V0 的生产分析由助手自动完成，需求推荐另行展示。正式可提交的成员由审阅工具在锁内判断。 */
export function productionAnalysis(repo, work, phase, exploration) {
  if (!work || ['RETURN', 'BLOCKED'].includes(work.globalState)) return;
  if (isLightModule(work)) {
    if (work.globalState === 'COMPLETE') return;
    const card = repo && readProductionAnalysis(repo, work, { exploration });
    return { ...(card && { card: { ...productionAnalysisSummary(card), issues: card.issues } }),
      ...(!work.planningRef && { instruction: '轻量模块也必须执行 V0。完成需求分析与待选项处理后，按 skills/app-workflow-control/references/content-production.md 在实施计划填写 productionAnalysis，functionIds 对应唯一执行单元的 unitId，再用 plan 冻结。' }) };
  }
  if (work.workflowMode === 'light') return;
  const archived = work.globalState === 'COMPLETE';
  if (work.stageId !== 'scene-production') {
    if (guidance[work.stageId] && ['INTAKE', 'BASELINE', 'PROPOSAL'].includes(work.globalState)) {
      return { instruction: guidance[work.stageId] };
    }
    return;
  }
  if (!['V1', 'V2', 'V3', 'V4'].includes(phase)) return;
  const analysis = {};
  const card = repo && readProductionAnalysis(repo, work, { exploration });
  if (phase === 'V3' && !card?.delta) return;
  const archivedScope = phase === 'V4' && !work.gameProjectRef && work.productionScopeRef;
  if (repo && work.productionScopeRef && work.productionBatchId && phase !== 'V3' && (!archived || archivedScope)) {
    const result = readBoundProductionScope(repo, work);
    const group = result.batch.reviewGroup;
    if (group) {
      analysis.reviewGroup = group;
      analysis.batchIds = [...result.batches.values()].filter(batch => batch.reviewGroup === group).map(batch => batch.batchId);
    }
    if (result.collections) analysis.collections = phase === 'V4'
      ? staticContentProgress(repo, work, result) : result.collections;
  }
  if (archived && !analysis.collections && !card?.delta) return;
  const instructions = [];
  if (card && (phase === 'V1' || card.delta)) analysis.card = { ...productionAnalysisSummary(card), issues: card.issues };
  if (card?.delta) {
    instructions.push('V0 已同步本轮规则和依赖，按变化复验，沿用既有讨论与未改决定。');
    if (card.status === 'ready' && !card.quality && (work.moduleIncrementRef ?? work.visual?.modulePlanRef ?? work.modulePlanRef)) {
      instructions.push('评分开启时按 content-production.md 依据当前分析补评，单独提交 analysisBasis 和 productionAnalysisQuality，不等待用户确认。');
    }
  }
  if (phase === 'V1' && work.visual?.designIntent === 'proposal') {
    instructions.push('设计提案也必须执行 V0。完成需求分析并处理待选项，按 skills/app-workflow-control/references/content-production.md 在 visual.modulePlanRef 引用的方案中填写 entries 和 productionAnalysis。完成后再进入 V2 交付设计提案。');
  } else if (phase === 'V1') {
    instructions.push('按 skills/app-workflow-control/references/content-production.md 核对 V0 项目与模块推荐已向用户展示。沿用有效结论，不重复确认。自动完成 productionAnalysis 和适用的专项评分，绑定 modulePlanRef 后查看独立 V0 卡片，补齐缺口再送审或冻结 V1。先验通用能力，合并同类内容，分别划分生产、审阅和验证。已有前置 V4 且行为范围未变时可用 content-delta 复用方案图。');
  }
  if (phase === 'V2') instructions.push('先核实已确认母稿能否复用。仅内容对象变化时用 content-design 集中审阅对象图，纯配置用清单；新机制、新布局和关键视觉差异仍按原合同送审。');
  if (phase === 'V4' && analysis.collections?.some(row => row.mode === 'expandable' && !row.confirmed)) {
    instructions.push('按集合列出数量、缺口及补充建议。请用户一次指出仍需补充的类别，按意见追加并只复审变化，已明确完整的集合不重复询问。');
  }
  if (!archived && analysis.batchIds?.length > 1) instructions.push('同组同阶段已就绪的工作项用 deliveryManifests 集中送审，每项独立确认或退修。');
  if (instructions.length || Object.keys(analysis).length) return { ...analysis, instruction: instructions.join(' ') };
}

/** 将用户看到的集合与清单路径关联。归档读取也核对引用，但不重写已签署的说明。 */
export function reviewCollections(repo, work, manifest, first, live) {
  const categories = manifest.completeCategories;
  if (!work.gameProjectRef && categories !== undefined && (!work.productionScopeRef || manifest.stage !== 'V4'
    || manifest.kind !== 'runtime-acceptance' || manifest.mode !== 'all' || !Array.isArray(categories)
    || !categories.length || new Set(categories).size !== categories.length)) {
    throw new WorkflowError('completeCategories 须随 V4 整卡验收绑定本批范围并提供不重复的类别');
  }
  if (work.gameProjectRef || !work.productionScopeRef
    || !['module-plan', 'runtime-acceptance', 'final-acceptance'].includes(manifest.kind)) return;
  const result = readBoundProductionScope(repo, work);
  if (categories && !result.batch?.collections) throw new WorkflowError('本批没有可确认的静态集合');
  if (!result.collections) return;
  const batches = result.batch ? [result.batch] : [...result.batches.values()];
  const rows = batches.flatMap(batch => batch.collections ?? []);
  if (!rows.length) return;
  if (!first.artifacts?.some(ref => sameContentRef(repo, ref, work.productionScopeRef))) {
    throw new WorkflowError('静态内容审阅须在首项 artifacts 绑定当前 productionScopeRef');
  }
  if (!live) return;
  const lines = rows.map(row => {
    const total = result.collections.find(item => item.category === row.category);
    const target = row.mode === 'fixed' ? '固定' : '至少';
    return `- ${row.category} · ${row.source} · 本批 ${row.itemIds.length} 项（${row.itemIds.join('、')}），本版计划 ${total.count} 项，${target} ${row.minimum} 项`;
  });
  if (categories) {
    const progress = staticContentProgress(repo, work, result, true);
    for (const category of categories) {
      if (!rows.some(row => row.category === category) || !progress.some(row => row.category === category && row.needsDecision)) {
        throw new WorkflowError('只能确认本批中已补齐最低数量且全部就绪的可扩充类别');
      }
      const ids = [...result.batches.values()].flatMap(batch => batch.collections?.find(row => row.category === category)?.itemIds ?? []);
      lines.push('', `**本次确认同时认可「${category}」已完整**（${ids.join('、')}）。仍需补充时请写明修改意见。`);
    }
  } else if (manifest.kind === 'runtime-acceptance' && rows.some(row => row.mode === 'expandable')) {
    lines.push('', '请核对本批可扩充内容。若还需补充，请在修改意见中写明类别和期望内容。确认仅验收本批列出的项目。');
  }
  first.description = ['**静态内容清单**', lines.join('\n'), first.description].filter(Boolean).join('\n\n');
  first.descriptionHtml = renderWorkshopMarkdown(first.description);
}
