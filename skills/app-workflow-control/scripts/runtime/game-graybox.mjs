import { GAME_STACKS } from './constants.mjs';
import { readReference, WorkflowError } from './io.mjs';
import { isGameContentBatch, readBoundProductionScope } from './production-scope.mjs';
import { evaluateGraybox, verifyGraybox } from './graybox-verification.mjs';
import { grayboxScope, incomplete } from './graybox-scope.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';
import { checkedReviewChoices, moduleReviewChoices } from './project-review-choices.mjs';
import { moduleGameplay } from './requirement-rounds.mjs';
import { isWorld2D, readWorld2DSpace } from './scene-design-contract.mjs';
import { isWorld3D, readWorld3DProductionEnvelope, world3dFile } from './world3d-contract.mjs';

/** 棋盘等玩法也能走 game-ui。只排除独立 HUD，不从画面维度或风险等级推导豁免。 */
export function needsGraybox(repo, work) {
  if (work?.stageId !== 'scene-production' || work.visual?.designIntent === 'proposal') return false;
  const plan = work.visual?.modulePlanRef ?? work.modulePlanRef;
  const game = GAME_STACKS.includes(work.stack) || work.gameProjectRef || work.gameMount === 'content';
  // 自定义宿主可由玩法方案显式声明游戏职责，不依赖引擎或画面维度枚举。
  const file = repo && plan?.path && readReference(repo, plan, new Set());
  let explicit = false;
  if (file) {
    try { explicit = Boolean(JSON.parse(file.bytes)?.grayboxScope); }
    catch { /* 无效方案由方案门报告，不能影响无关工作项的状态读取。 */ }
  }
  if (!game || explicit) return explicit;
  if (work.workItemType === 'SCENE' && work.gameMount !== 'hud') return true;
  // 非视觉模块也可能承载独立玩法，不能以复用素材或工程增量为由绕过人工试玩。
  if (repo && work.workItemId && moduleGameplay(repo, work).length) return true;
  if (work.gameProjectRef && work.workItemType === 'MODULE' && work.productionScopeRef) return true;
  if (!work.productionBatchId || !work.productionScopeRef) return false;
  return isGameContentBatch(readBoundProductionScope(repo, work).batch);
}

/** 说明文字直接展示给用户，不能仅登记布尔值或空白占位。 */
function note(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1500 || /^(待定|待验证|TODO|TBD)$/iu.test(value.trim())) {
    throw new WorkflowError('灰盒须提供' + label + '（1 至 1500 字）');
  }
  return value.trim();
}

/** 运行记录或跳过申请须指向实际采纳的候选。已有玩法没有新选择时不增加字段。 */
function gameplaySummary(rows, ids) {
  if (!rows.length && ids === undefined) return [];
  if (!rows.length || !Array.isArray(ids) || ids.length !== rows.length || rows.some(row => !ids.includes(row.id))) {
    throw new WorkflowError('灰盒 gameplayIds 须与本批 V0 实选的核心玩法建议 ID 一致');
  }
  return rows.map(row => '已选玩法 · ' + row.gameplayGroup + ' · ' + (row.adjustment ?? row.design));
}

/** 只跟踪试玩依赖的空间和关卡文件。更换美术方向、机位稿或审批附件不改变这些依据。 */
function assertGrayboxSpace(repo, work, data) {
  // 正式装配会替换占位文件，V2 起沿用已冻结的 V1 基线和独立试玩样本。
  if (work.visual?.stage !== 'V1') return;
  let space;
  if (isWorld3D(work) && work.visual.domainEvidenceRef) {
    const { spatialSpecRef, blockoutRef } = readWorld3DProductionEnvelope(repo, work);
    space = { spatialSpecRef, blockoutRef };
  } else if (isWorld2D(work) && work.visual.sceneDesignRef) {
    const { spatialSpecRef, layoutRef } = readWorld2DSpace(repo, work);
    space = { spatialSpecRef, layoutRef };
  }
  for (const key of ['spatialSpecRef', 'layoutRef', 'blockoutRef']) {
    const ref = space?.[key];
    if (ref?.path !== data[key]?.path) {
      throw new WorkflowError('灰盒 ' + key + ' 与当前关卡不符，请核对实际空间变化并重新确认');
    }
    if (ref && isWorld3D(work)) world3dFile(repo, ref, '灰盒空间依据 ' + key, work);
  }
}

/** 由控制器追加必答项。普通方案题、推荐值、同名描述和其他批次的批准均不能代签。 */
export function grayboxChoices(repo, work, manifest, choices, reader) {
  if (manifest.kind !== 'module-plan') return choices;
  const data = manifest.graybox;
  const required = needsGraybox(repo, work);
  if (!data && !required) return choices;
  if (!['play', 'partial', 'skip'].includes(data?.mode) || (!required && !GAME_STACKS.includes(work.stack))) {
    incomplete('游戏 V1 须提交 graybox，默认 play，局部验证用 partial，申请跳过用 skip');
  }
  if (manifest.productionBatchId !== work.productionBatchId) throw new WorkflowError('灰盒确认须绑定当前 productionBatchId');
  assertGrayboxSpace(repo, work, data);
  const proposals = moduleGameplay(repo, work);
  if (proposals.some(row => row.decision === 'pending')) throw new WorkflowError('请先在 V0 选定核心玩法，再提交本批灰盒');
  const gameplay = proposals.filter(row => row.decision === 'accepted');
  const view = { mode: data.mode, scope: note(data.scope, '体验范围'), reason: note(data.reason, '判断依据'),
    risks: note(data.risks, '未验证内容与返工风险') };
  const partial = data.mode === 'partial', skip = data.mode === 'skip';
  const title = skip ? '跳过灰盒申请' : partial ? '局部验证授权' : '灰盒试玩确认';
  const label = skip ? '我明确同意本批跳过灰盒验证' : partial ? '我只授权本次局部验证，完整灰盒仍须补齐' : '我已从正常入口试玩并确认本版完整玩法灰盒';
  if (skip) {
    if (data.runRef !== undefined) throw new WorkflowError('跳过灰盒申请不能混用试玩运行记录');
    Object.assign(view, { gameplay: gameplaySummary(gameplay, data.gameplayIds), basis: note(data.basis, '跳过依据'),
      unverified: note(data.unverified, '未验证内容'), followUp: note(data.followUp, '后续补验安排') });
  } else {
    if (data.gameplayIds !== undefined) throw new WorkflowError('实际试玩须在灰盒运行记录内绑定 gameplayIds');
    if (partial) {
      view.basis = note(data.request, '用户明确指定的局部试玩原文');
      view.followUp = note(data.followUp, '局部验证后补齐安排');
    }
    const questions = Array.isArray(data.focus) ? data.focus : [data.focus];
    if (!questions.length || questions.length > 3) throw new WorkflowError('灰盒须列出 1～3 个体验重点');
    view.focus = questions.map(item => note(item, '体验重点'));
    if (new Set(view.focus).size !== view.focus.length) throw new WorkflowError('灰盒体验重点不能重复');
    note(data.implementation, '实现与占位说明');
    Object.assign(view, verifyGraybox(repo, work, data, ids => gameplaySummary(gameplay, ids)));
  }
  if (reader) return choices;
  const groups = choices?.groups ?? [];
  return { graybox: view, groups: [...groups, { id: 'q' + (groups.length + 1), graybox: data.mode, title,
    multiple: true, options: [{ id: 'o1', label }] }] };
}

/** 放行和回读共用真实决定。局部授权只属于当前展示，不得成为整版生产许可。 */
export function assertGrayboxAnswer(choices, decision, display = false) {
  if (!choices?.graybox) return;
  const { summary } = checkedReviewChoices(choices, decision.decision, decision.choiceAnswers);
  if (decision.decision !== 'APPROVED' || !isReviewDecisionIdentity(decision) || summary !== decision.userText
    || decision.inheritedFrom || decision.grayboxMode !== choices.graybox.mode) {
    incomplete('灰盒体验或跳过决定与当前审阅内容不匹配，请重新确认');
  }
  if (!display && decision.grayboxMode === 'partial') incomplete('局部试玩不能代替完整玩法灰盒');
}

/** 只有卡片真实提交能改变体验结论。自动化、运行、实现和方案质量不参与人工评分。 */
export function grayboxPanel(choices, decision) {
  const view = choices?.graybox;
  if (!view) return;
  const approved = decision?.decision === 'APPROVED';
  if (approved) assertGrayboxAnswer(choices, decision, true);
  const pending = '待验证', skip = view.mode === 'skip', partial = view.mode === 'partial';
  const statuses = skip ? ['尚未制作', approved ? '用户已授权跳过' : '等待跳过授权']
    : partial ? ['局部可玩', '仅局部自动验证'] : ['完整可玩', '自动验证通过'];
  if (decision?.decision === 'REJECTED') statuses.splice(0, statuses.length, '制作中', '已退回修改');
  else if (!skip) statuses.push(approved ? (partial ? '仅局部验证已授权' : '用户试玩通过') : '等待人工试玩');
  const loops = view.metrics?.at(-1);
  return { ...view, statuses, scores: [
    { label: '玩法方案质量', value: pending },
    { label: '灰盒功能实现完整度', value: skip ? pending : view.implementedCount + '/' + view.total },
    { label: '游戏循环完整度', value: skip ? pending : loops.passed + '/' + loops.total },
    { label: '工程运行验证结果', value: skip ? pending : partial ? '局部运行通过' : '运行通过' },
    { label: '用户实际体验评价', value: approved && !partial && !skip ? '用户试玩通过' : pending },
  ] };
}

/** 制作前输出全量清单，可用同一入口读取运行缺口。诊断不会写回完成或批准状态。 */
export function grayboxChecklist(repo, work, manifest) {
  if (!needsGraybox(repo, work)) throw new WorkflowError('仅对阶段 5 游戏玩法工作项生成灰盒清单');
  const data = manifest?.graybox;
  const verified = data?.runRef ? verifyGraybox(repo, work, data,
    ids => gameplaySummary(moduleGameplay(repo, work).filter(row => row.decision === 'accepted'), ids), true) : undefined;
  const scope = verified ?? grayboxScope(repo, work);
  const result = verified ?? evaluateGraybox(scope);
  const ready = !result.gaps.length;
  // 在原工作项组织补制和复验，不为每个局部另起人工等待。沿关联关系补入消费端。
  const affected = new Set(result.checklist.filter(item => item.missing).map(item => item.id));
  for (const id of affected) {
    for (const row of scope.features) {
      if (row.related.includes(id) || row.id === id) {
        affected.add(row.id);
        for (const other of row.related) affected.add(other);
      }
    }
  }
  const repair = ready ? undefined : { stage: 'V1', tasks: result.checklist.filter(item => affected.has(item.id))
    .map(item => ({ id: item.id, system: item.system, action: item.missing ? '补齐并复验' : '联动复验', reason: item.missing || '关联功能受影响' })),
    checks: result.results.filter(row => row.runtime !== '通过' || row.automation !== '通过').map(row => row.id),
    loops: scope.loops };
  return { status: ready ? 'PASS' : 'BLOCKED', changed: false, stage: 'V1', blocking: result.gaps,
    next: [ready ? '原卡提交完整灰盒，等待用户实际试玩确认。' : '留在 V1，按缺口协同制作，补齐后复验全部受影响内容和完整循环。'],
    metadata: { graybox: { ...scope, ...result, repair, statuses: [ready ? '完整可玩' : result.playableCount ? '局部可玩' : data ? '制作中' : '尚未制作'] } } };
}

/** 汇总批次时同样检查实际勾选和样本，避免只凭普通方案批准把该批纳入本版交付。 */
export function assertBatchGraybox(repo, work, manifest, decision) {
  const choices = moduleReviewChoices(manifest, structuredClone(manifest.items));
  assertGrayboxAnswer(grayboxChoices(repo, work, manifest, choices), decision);
}
