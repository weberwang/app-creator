import { GAME_STACKS } from './constants.mjs';
import { fileIdentityKey, WorkflowError } from './io.mjs';
import { isGameContentBatch, readBoundProductionScope } from './production-scope.mjs';
import { readReferenced, reviewStageRoot } from './stage5-review-records.mjs';
import { checkedReviewChoices, moduleReviewChoices } from './project-review-choices.mjs';
import { moduleGameplay } from './requirement-rounds.mjs';
import { renderWorkshopMarkdown } from './app-workshop-markdown.mjs';
import { isWorld2D, readWorld2DSpace } from './scene-design-contract.mjs';
import { isWorld3D, readWorld3DProductionEnvelope, world3dFile } from './world3d-contract.mjs';

/** 棋盘等玩法也能走 game-ui。只排除独立 HUD，不从画面维度或风险等级推导豁免。 */
export function needsGraybox(repo, work) {
  if (!GAME_STACKS.includes(work?.stack) || work.stageId !== 'scene-production'
    || work.visual?.designIntent === 'proposal') return false;
  if (work.workItemType === 'SCENE' && work.gameMount !== 'hud') return true;
  // 非视觉模块也可能承载独立玩法，不能以复用素材或工程增量为由绕过人工试玩。
  if (repo && work.workItemId && moduleGameplay(repo, work).length) return true;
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

/** 保存试玩时的独立副本，避免 V2 替换正式场景后破坏 V1 已确认的版本。 */
function evidence(repo, work, ref, label, limit) {
  const file = readReferenced(repo, ref, '灰盒' + label, limit);
  const root = fileIdentityKey(repo, reviewStageRoot(work, 'V1'));
  if (!fileIdentityKey(repo, file.path).startsWith(root + '/')) throw new WorkflowError('灰盒' + label + '须在本轮 V1 证据目录内');
  return file;
}

/** 运行记录或跳过申请须指向实际采纳的候选。已有玩法没有新选择时不增加字段。 */
function gameplaySummary(rows, ids) {
  if (!rows.length && ids === undefined) return [];
  if (!rows.length || !Array.isArray(ids) || ids.length !== rows.length || rows.some(row => !ids.includes(row.id))) {
    throw new WorkflowError('灰盒 gameplayIds 须与本批 V0 实选的核心玩法建议 ID 一致');
  }
  return rows.map(row => '已选玩法 · ' + row.gameplayGroup + ' · ' + (row.adjustment ?? row.design));
}

/** 运行记录只能证明这版可操作样本已实测，体验好坏仍由用户在卡片中判断。 */
function playtest(repo, work, graybox, gameplay) {
  const report = evidence(repo, work, graybox.runRef, '运行记录', 1024 * 1024);
  let run;
  try { run = JSON.parse(report.bytes); } catch { throw new WorkflowError('灰盒运行记录须为 JSON'); }
  const plan = work.visual?.modulePlanRef ?? work.modulePlanRef;
  if (run?.schemaVersion !== '1.0' || run.status !== 'PASS' || run.executionMode !== 'engine'
    || run.workItemId !== work.workItemId || run.projectId !== work.projectId || run.stack !== work.stack
    || run.productionBatchId !== work.productionBatchId || !plan || run.modulePlanRef?.path !== plan.path
    || run.modulePlanRef.sha256 !== plan.sha256) throw new WorkflowError('灰盒运行记录未通过或与当前工作项、方案、批次不一致');
  const sample = evidence(repo, work, run.sampleRef, '可玩样本');
  const log = evidence(repo, work, run.logRef, '运行输出');
  if (new Set([sample.sha256, report.sha256, log.sha256, plan.sha256]).size !== 4
    || /\.(png|jpe?g|gif|webp|mp4|mov|md|pdf)$/iu.test(sample.path)) {
    throw new WorkflowError('须分别提供可玩灰盒样本和独立运行输出，不能用截图、视频或方案代替');
  }
  const questions = Array.isArray(graybox.focus) ? graybox.focus : [graybox.focus];
  if (!questions.length || questions.length > 3) throw new WorkflowError('灰盒须列出 1～3 个体验重点');
  // 与正式试玩保持一致，去掉首尾空白后核对，避免重复追问同一件事。
  const focus = questions.map(item => note(item, '体验重点'));
  if (new Set(focus).size !== focus.length) throw new WorkflowError('灰盒体验重点不能重复');
  return [...gameplaySummary(gameplay, run.gameplayIds), '试玩入口 · ' + note(run.entry, '试玩入口'), '操作 · ' + note(run.controls, '操作说明'),
    ...focus.map(item => '重点体验 · ' + item), '已实现和占位内容 · ' + note(graybox.implementation, '实现与占位说明'),
    '实际操作与结果 · ' + note(run.result, '操作实测结果'), '样本 · ' + sample.path, '运行输出 · ' + log.path];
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
    if (ref?.path !== data[key]?.path || ref?.sha256 !== data[key]?.sha256) {
      throw new WorkflowError('灰盒 ' + key + ' 与当前关卡不符，请核对实际空间变化并重新确认');
    }
    if (ref && isWorld3D(work)) world3dFile(repo, ref, '灰盒空间依据 ' + key, work);
  }
}

/** 由控制器追加必答项。普通方案题、推荐值、同名描述和其他批次的批准均不能代签。 */
export function grayboxChoices(repo, work, manifest, items, choices, reader) {
  if (manifest.kind !== 'module-plan') return choices;
  const data = manifest.graybox;
  if (!data && !needsGraybox(repo, work)) return choices;
  if (!GAME_STACKS.includes(work.stack) || !['play', 'skip'].includes(data?.mode)) {
    throw new WorkflowError('游戏 V1 须分析灰盒体验并提交 graybox，默认 play，申请跳过用 skip 并等待人工明确同意');
  }
  if (manifest.productionBatchId !== work.productionBatchId) throw new WorkflowError('灰盒确认须绑定当前 productionBatchId');
  assertGrayboxSpace(repo, work, data);
  const proposals = moduleGameplay(repo, work);
  if (proposals.some(row => row.decision === 'pending')) throw new WorkflowError('请先在 V0 选定核心玩法，再提交本批灰盒');
  const gameplay = proposals.filter(row => row.decision === 'accepted');
  const play = data.mode === 'play';
  const title = play ? '灰盒试玩确认' : '跳过灰盒申请';
  const label = play ? '我已试玩并确认本批灰盒体验' : '我明确同意本批跳过灰盒验证';
  const details = ['范围 · ' + note(data.scope, '本批体验范围'), '判断依据 · ' + note(data.reason, '判断依据'),
    '未验证内容与返工风险 · ' + note(data.risks, '未验证内容与返工风险')];
  if (play) {
    if (data.gameplayIds !== undefined) throw new WorkflowError('实际试玩须在灰盒运行记录内绑定 gameplayIds');
    details.push(...playtest(repo, work, data, gameplay));
  } else {
    details.push(...gameplaySummary(gameplay, data.gameplayIds));
    if (data.runRef !== undefined) throw new WorkflowError('跳过灰盒申请不能混用试玩运行记录');
    details.push('已有依据 · ' + note(data.basis, '申请跳过的已有依据'), '如需先体验，请退回制作灰盒。');
  }
  if (reader) return choices;
  if (items) {
    const first = items[0];
    first.description = ['### ' + title, ...details, first.description].filter(Boolean).join('\n\n');
    first.descriptionHtml = renderWorkshopMarkdown(first.description);
  }
  const groups = choices?.groups ?? [];
  return { groups: [...groups, { id: 'q' + (groups.length + 1), graybox: data.mode, title,
    multiple: true, options: [{ id: 'o1', label }] }] };
}

/** 阶段推进重新从原清单生成题意，防止普通批准或同编号选项被解释成跳过授权。 */
export function assertGrayboxAnswer(choices, decision) {
  if (!choices?.groups.some(group => group.graybox)) return;
  const { summary } = checkedReviewChoices(choices, decision.decision, decision.choiceAnswers);
  if (summary !== decision.userText) throw new WorkflowError('灰盒体验或跳过决定与当前审阅内容不匹配，请重新确认');
}

/** 汇总批次时同样检查实际勾选和样本，避免只凭普通方案批准把该批纳入本版交付。 */
export function assertBatchGraybox(repo, work, manifest, decision) {
  const choices = moduleReviewChoices(manifest, structuredClone(manifest.items));
  assertGrayboxAnswer(grayboxChoices(repo, work, manifest, null, choices), decision);
}
