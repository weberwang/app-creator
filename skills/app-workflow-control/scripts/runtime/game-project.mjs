import { sameFoundationProject } from './project-baseline-reuse.mjs';
import { projectReviewKey } from './project-review-storage.mjs';

import { isDeepStrictEqual } from 'node:util';
import { cameraSelection, readGameCamera } from './game-camera.mjs';
import { assertTechnicalRouteApproval } from './stage3-technical-routes.mjs';
import { checkedLanguageDecision, gameDisplay } from './stage2-languages.mjs';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { checkedInlineText, readReviewSlot, reviewLocation } from './project-review-storage.mjs';
import { projectReviewRevision } from './project-review-revision.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';
import { GAME_STACKS, STAGES, STAGE2_MONETIZATION_OPTIONS, VERSION } from './constants.mjs';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, requireFile, stackProfileLocation, WorkflowError } from './io.mjs';
import { response } from './responses.mjs';
import { progressCleanup } from './workflow-cleanup.mjs';
import { withWorkLock } from './work-lock.mjs';
import { bindGameCameraSource, bindGameDisplaySource, bindMonetizationSource, bindWechatOperations, bindWorkSource, getWorkSource } from './work-source.mjs';
import { approvedWechatOperations } from './wechat-operations-review.mjs';
import { gameCameraExemption, GDD_FINAL_REVIEW, productFinalSections, PRODUCT_REVIEW_TITLES, productMonetizationScope, productReviewSource } from './product-spec-review.mjs';
import { approvedPrototypeRef } from './game-playtest-prototype.mjs';
import { assertProjectGrilling } from './project-grilling.mjs';
import { gameContentPlan } from './game-content-plan.mjs';
import { readCoverageSource } from './system-coverage.mjs';

// 仅复用本轮已核验的上游对象，换绑或重新加载工作项后必须重新核验批次计划。
const contentPlans = new WeakMap();

const PROJECT_STAGES = STAGES.slice(0, 3);
const LAYERS = ['content', 'hud', 'popups', 'toasts', 'loading'];
const SCREEN_NODES = { hud: 'HudLayer', popups: 'PopupLayer', toasts: 'ToastLayer', loading: 'LoadingLayer' };
const WORK_ITEMS = '.workflow-control/work-items';

/** 判断工作项是否由从零游戏的三段产品与技术门推进。 */
export function isGameProject(work) {
  return work?.workItemType === 'PROJECT' && GAME_STACKS.includes(work.stack);
}

/** 计算游戏项目阶段回退，保留文件与其他工作项的历史记录。 */
export function planGameProjectReturn(repo, work, returnTo, reason) {
  const phase = PROJECT_STAGES.indexOf(work.stageId) + 1;
  if (!Number.isInteger(returnTo) || returnTo < 1 || returnTo > phase || !reason?.trim()) {
    throw new WorkflowError('回退须指定当前或更早的游戏阶段和真实原因');
  }
  const nextWork = structuredClone(work);
  for (let id = returnTo; id <= PROJECT_STAGES.length; id += 1) delete nextWork.gameStageRefs[id];
  nextWork.stageId = PROJECT_STAGES[returnTo - 1];
  nextWork.globalState = 'RETURN';
  delete nextWork.blockedRecord;
  nextWork.revision += 1;
  nextWork.gameReturnReason = reason;
  if (work.globalState === 'COMPLETE') {
    // 在旧阶段清单被覆盖前固定比较依据。重审完成前原基线始终不可用。
    (nextWork.transitionHistory ??= []).push({ from: 'COMPLETE', to: 'RETURN', revision: nextWork.revision,
    reason });
  }
  return nextWork;
}

/** 为进度查询提供当前游戏阶段的下一步，无需探测或构建工程。 */
function gameStageNext(work) {
  if (work.globalState === 'COMPLETE') return '按技术方案进入阶段 4';
  if (work.stageId === PROJECT_STAGES[0]) return '用 show_app_workshop（review 为 stage1_concept_review） 展示玩法题材构想，用户确认后完成一次 Grilling。构想有变时将关键决定与修订后的构想同卡确认，再提交 game-stage';
  if (work.stageId === PROJECT_STAGES[1]) return '同卡确认本版盈利模式、支持语言、回退语言和是否允许在设置中切换语言，分三组审阅 GDD。首组产品定位确认后，先由用户确认或跳过创意拓展，将已选创意写入 GDD。除固定平面豁免外，用 game-camera 卡确认游戏视角，再审阅核心玩法与流程。在末组统一确认版本范围、成长与验收，最后实际试玩完整 HTML 原型，再提交 game-stage';
  return '走查模块接口、全局数据权威、公共宿主和验证交接，在模块规划后填写内容扩展规划，用 show_app_workshop（review 为 stage3_review） 送审确认，再提交 game-stage';
}

/** 只检查已提交的上游事实，游戏 PROJECT 不使用生产工作项的工程门。 */
export function inspectGameProject(repo, work) {
  const blocking = [];
  const completedStageIds = [];
  const completed = work.globalState === 'COMPLETE';
  try { checkCompletedStages(repo, work, completed ? 3 : PROJECT_STAGES.indexOf(work.stageId), completedStageIds); }
  catch (error) { blocking.push(error.message); }
  if (work.globalState === 'BLOCKED' && work.blockedRecord?.reason) blocking.push(work.blockedRecord.reason);
  return { status: blocking.length ? 'BLOCKED' : 'PASS', blocking, next: [gameStageNext(work)], activeBatch: null, completedStageIds };
}

/** 载入本栈唯一交付模板及其明确版本号。 */
export function gameArchitectureTemplate(repo, stack) {
  const { absolute } = stackProfileLocation(repo, stack);
  const source = readFileSync(join(dirname(absolute), 'templates', 'game-architecture.json'));
  const template = JSON.parse(source);
  if (template.schemaVersion !== VERSION || template.stack !== stack || !template.templateVersion?.trim() ||
      !Array.isArray(template.project?.entryPoints) || !template.project.entryPoints.length ||
      template.project.entryPoints.some((entry) => typeof entry !== 'string' || !entry.trim()) ||
      !template.display?.host?.trim() || !template.display?.screenHost?.trim() || !template.display?.contentRoot?.trim() ||
      template.display.layers?.map((layer) => layer.id).join(',') !== LAYERS.join(',') ||
      template.display.layers.some((layer) => !['mount', 'owner', 'input', 'cleanup'].every((key) => Boolean(layer[key]?.trim())) || typeof layer.optional !== 'boolean') ||
      template.display.layers.find((layer) => layer.id === 'popups').optional) {
    throw new WorkflowError(`${stack} 游戏架构模板缺少固定入口或显示层`, 'PACKAGE_INVALID');
  }
  return { template };
}


/** 校验本阶段引用的真实、非空工件，并返回规范化身份。 */
function checkRef(repo, ref, label) {
  if (!ref?.path) throw new WorkflowError(label + ' 必须提供项目相对路径');
  requireFile(repo, ref.path, label);
  const file = repoPath(repo, ref.path, label);
  const content = readFileSync(file.absolute);
  if (!content.length) throw new WorkflowError(label + ' 内容为空');
  return { path: file.relative, content };
}

/** 只有独立说明可随卡片冻结，正式产品文档仍须核验实际文件。 */
function reviewSource(repo, ref, label) {
  if (ref?.inline !== true) return checkRef(repo, ref, label);
  if (ref.path !== undefined || !ref.text?.trim()) throw new WorkflowError(label + '正文引用无效');
  return ref;
}

/** 解码被校验过的同一份字节，避免提交阶段时发生读写竞态。 */
function decode(content, label) {
  try { return JSON.parse(content); }
  catch { throw new WorkflowError(`${label}不是有效 JSON`); }
}

/** 人工确认必须绑定当前实际目标，并保留真实用户消息和原文。 */
function checkApproval(approval, target, label) {
  const reviewed = approval?.targetRef;
  if (approval?.decision !== 'APPROVED' || !approval.userMessageRef?.trim() || !approval.userText?.trim() ||
      reviewed?.path !== target.path || reviewed?.text !== target.text) {
    throw new WorkflowError(`${label} 缺少对当前目标的明确人工通过`);
  }
}

/** 直接和间接引用的确认都要核对决定所属的阶段、项目、卡片及用户消息来源。 */
function readCardDecision(repo, work, decisionRef, label, { stage, directory, kind }) {
  if (!decisionRef) throw new WorkflowError(`${label}须提供实际卡片决定`);
  const cardLabel = `${label}的工坊卡片决定`;
  const ref = checkRef(repo, decisionRef, cardLabel);
  const prefix = `${repoPath(repo, work.evidenceRoot).relative}/${directory}/`;
  const record = decode(ref.content, cardLabel);
  if (!ref.path.startsWith(prefix) || record?.schemaVersion !== VERSION || record.stage !== stage || record.kind !== kind
    || record.workItemId !== work.workItemId || record.projectId !== work.projectId || record.stack !== work.stack
    || record.decision !== 'APPROVED' || !isReviewDecisionIdentity(record)) {
    throw new WorkflowError(`${cardLabel}与当前审阅对象或人工确认不匹配`);
  }
  return record;
}

/** 工坊确认额外复核实际决定文件，防止复制其他阶段、稿件或原型的答复。 */
function checkCardApproval(repo, work, approval, target, label, card) {
  checkApproval(approval, target, label);
  const record = readCardDecision(repo, work, approval.cardDecisionRef, label, card);
  if (target.inline) checkedInlineText(record.targetRef, record.inlineText);
  if (record.userMessageRef !== approval.userMessageRef || record.userText !== approval.userText
    || !isReviewDecisionIdentity(approval) || record.targetRef?.path !== target.path || record.targetRef?.text !== target.text) {
    throw new WorkflowError(`${label}的工坊卡片决定与当前审阅对象或人工确认不匹配`);
  }
  return record;
}

/** 从玩法组回查独立视角卡，恢复实际选择、镜头参数与关联的定位决定。 */
function checkGameCamera(repo, work, text, positioningRef, cameraDecisionRef) {
  if (gameCameraExemption(text)) {
    if (cameraDecisionRef !== undefined) throw new WorkflowError('固定平面已豁免，核心玩法与流程不得引用游戏视角决定');
    return;
  }
  const record = readCardDecision(repo, work, cameraDecisionRef, '游戏视角', {
    stage: 2, directory: 'stage2-reviews', kind: 'game-camera',
  });
  if (typeof record.generation !== 'string' || !record.generation || !isDeepStrictEqual(record.basis?.positioningRef, positioningRef)) {
    throw new WorkflowError('游戏视角须在当前 GDD 产品方案确认后重新送审');
  }
  const source = checkRef(repo, record.targetRef, '游戏视角候选方案');
  // 对比图只供选定视角时使用，正式参数始终从候选清单和用户决定中核对。
  const json = new TextDecoder('utf-8', { fatal: true }).decode(source.content);
  const { camera, cameraRefs, options } = readGameCamera(repo, json, { preview: false, approvedRefs: record.basis.cameraRefs });
  if (!isDeepStrictEqual(record.basis.cameraRefs, cameraRefs)) throw new WorkflowError('游戏视角候选图片已变化，须重新确认');
  const { selectedId, decision } = record;
  const option = options.find(item => item.id === selectedId);
  const candidate = camera.candidates.find(item => item.id === selectedId);
  // 镜头参数可以在卡片上修改，不能把推荐方案的默认值当作用户确认值。
  const details = cameraSelection.normalize(record.selectionDetails, { variant: { camera }, decision, selectedId });
  if (!candidate || !option || !isDeepStrictEqual(details, record.selectionDetails)
    || record.userText !== [`确认游戏视角：${option.label}`, cameraSelection.describe(details, camera)].filter(Boolean).join('\n')) {
    throw new WorkflowError('游戏视角未绑定用户实际确认的候选和镜头参数');
  }
  const { dimension, scene } = camera;
  const { label, view, controls } = candidate;
  // 主视角用于默认机位。其他模式仅从本轮已勾选的候选恢复，不能把推荐项自动加入制作范围。
  const additionalViews = details.additionalViews?.map(({ id, settings }) => {
    const item = camera.candidates.find(candidate => candidate.id === id);
    return { id, label: item.label, view: item.view, controls: item.controls, settings };
  });
  return { record, summary: { dimension, scene, selectedId, label, view, controls, settings: details.settings,
    ...(additionalViews && { additionalViews }), cameraDecisionRef } };
}

/** 技术方案审阅和阶段提交均以冻结的阶段 2 产品定义为准。 */
export function reviewGameContentPlan(repo, project, text) {
  const stage = decode(checkRef(repo, project.gameStageRefs[2], '阶段 2 产品规格').content, '阶段 2 产品规格');
  const product = checkRef(repo, stage.productRef, '产品定义');
  const { inventory } = productReviewSource(GDD_FINAL_REVIEW, product.content.toString('utf8'), stage.productRef);
  return gameContentPlan(text, inventory);
}

/** 末组绑定全文及前两组，不能把其他轮次的章节决定拼进当前定稿。 */
function checkGameGddApprovals(repo, work, spec, product) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(product.content);
  const document = { path: product.path };
  const sectionDecisions = {};
  const kinds = [...Object.keys(productFinalSections(GDD_FINAL_REVIEW)), GDD_FINAL_REVIEW];
  if (Object.keys(spec.gddReviews ?? {}).some(key => !kinds.includes(key))) {
    throw new WorkflowError('GDD 须按产品方案、核心玩法与流程、版本范围及成长与验收三组提交');
  }
  let inventory;
  let camera;
  let finalCard;
  for (const kind of kinds) {
    const label = PRODUCT_REVIEW_TITLES[kind];
    const approval = spec.gddReviews?.[kind];
    if (!approval?.cardDecisionRef) throw new WorkflowError(`GDD 须分组确认「${label}」并附上卡片决定`);
    const source = productReviewSource(kind, text, document);
    const { ref } = source;
    if (kind === GDD_FINAL_REVIEW) inventory = source.inventory;
    const card = checkCardApproval(repo, work, approval, ref, `GDD「${label}」`, { stage: 2, directory: 'stage2-reviews', kind });
    if (card.basis?.monetizationRef?.path !== spec.monetizationReview?.cardDecisionRef?.path
     ) {
      throw new WorkflowError('盈利模式已变化，须重新确认 GDD');
    }
    if (kind === 'gdd-game-loop') {
      // 即使章节正文相同，玩家选择的方向也可能不同，不能拼接旧循环与新定位。
      if (!isDeepStrictEqual(card.basis?.positioningRef, sectionDecisions['gdd-positioning'])) {
        throw new WorkflowError('核心玩法选择已变化，请按当前产品定位重新确认玩法与流程');
      }
      camera = checkGameCamera(repo, work, text, sectionDecisions['gdd-positioning'], card.basis?.cameraDecisionRef);
    }
    if (kind === GDD_FINAL_REVIEW && JSON.stringify(card.basis?.sectionDecisions) !== JSON.stringify(sectionDecisions)) {
      throw new WorkflowError('版本范围、成长与验收须在前两组当前决定全部确认后重新送审');
    }
    if (kind === GDD_FINAL_REVIEW) finalCard = { card, text: source.text };
    sectionDecisions[kind] = approval.cardDecisionRef;
  }
  return { inventory, camera, finalCard };
}

/** 试玩绑定已确认的 GDD、原型和说明，盈利选择单独核对实际选项。 */
function checkProductApprovals(repo, work, spec, prototype) {
  const card = { stage: 2, directory: 'stage2-reviews' };
  if (!spec.approval?.cardDecisionRef) throw new WorkflowError('完整循环须在最后的实际 HTML 试玩卡取得人工确认');
  const loop = checkCardApproval(repo, work, spec.approval, prototype, '完整循环人工试玩', { ...card, kind: 'core-loop' });
  const gdd = spec.gddReviews[GDD_FINAL_REVIEW].cardDecisionRef;
  if (loop.basis?.gddDecisionRef?.path !== gdd.path) {
    throw new WorkflowError('完整循环须在当前 GDD 定稿确认后重新试玩');
  }
  const brief = reviewSource(repo, spec.approval.reviewRef, '核心循环审阅说明');
  if (brief.inline) checkedInlineText(loop.reviewRef, loop.inlineText);
  if (loop.reviewRef?.path !== brief.path) {
    throw new WorkflowError('核心循环卡片决定未绑定同一份试玩说明');
  }
  const approval = spec.monetizationReview;
  if (!approval?.cardDecisionRef) throw new WorkflowError('盈利模式须提供当前人工确认的卡片决定');
  const monetizationBrief = reviewSource(repo, approval.targetRef, '盈利模式审阅方案');
  const decision = checkCardApproval(repo, work, approval, monetizationBrief, '盈利模式确认', { ...card, kind: 'monetization' });
  if (!decision || decision.selectedId !== approval.selectedId
    || !STAGE2_MONETIZATION_OPTIONS.some(({ id }) => id === decision.selectedId)) {
    throw new WorkflowError('盈利模式未绑定用户在卡片中实际选择的选项');
  }
  const languages = checkedLanguageDecision(decision);
  if (JSON.stringify(languages) !== JSON.stringify(checkedLanguageDecision({ ...decision, selectionDetails: approval.selectionDetails }))) {
    throw new WorkflowError('阶段记录的界面语言或屏幕朝向与用户实际选择不一致');
  }
  return gameDisplay(languages.orientation);
}

/** 分阶段核实立项、核心循环和技术方案交接证据。 */
function checkStageSpec(repo, work, phase, spec, inventory) {
  if (spec?.schemaVersion !== VERSION || spec.workItemId !== work.workItemId || spec.projectId !== work.projectId ||
      spec.stack !== work.stack || spec.stage !== phase) throw new WorkflowError('游戏阶段记录与当前工作项、技术栈或阶段不匹配');
  if (phase === 1) {
    const concept = reviewSource(repo, spec.conceptRef, '已确定的玩法题材构想');
    const initial = reviewSource(repo, spec.approval?.targetRef, '初次人工确认的立项构想');
    const card = { stage: 1, directory: 'stage1-concept-reviews' };
    checkCardApproval(repo, work, spec.approval, initial, '立项人工确认', card);
    if (!isDeepStrictEqual(spec.approval.targetRef, spec.conceptRef)) {
      // 走查后的修订稿必须和关键决定来自同一张卡，不能用另一轮初次立项代替。
      const final = checkCardApproval(repo, work, spec.finalApproval, concept, '立项变更复核', { ...card, kind: 'critical-decisions' });
      if (!final.basis?.revisedConcept || final.basis.initialDecisionRef?.path !== spec.approval.cardDecisionRef.path
       ) {
        throw new WorkflowError('立项变更复核须绑定初次确认并同卡确认关键决定与修订后的构想');
      }
    } else if (spec.finalApproval) throw new WorkflowError('未修订的立项构想无需另附最终批准');
    assertProjectGrilling(repo, work, spec);
  } else if (phase === 2) {
    const product = checkRef(repo, spec.productRef, '产品定义');
    const prototype = approvedPrototypeRef(spec.prototypeRef);
    if (!['start', 'action', 'resolution', 'feedback', 'result', 'next'].every((key) => typeof spec.gameLoop?.[key] === 'string' && spec.gameLoop[key].trim())) {
      throw new WorkflowError('游戏循环须记录开始、动作、判定、反馈、结果和结算后的下一步');
    }
    const { inventory: items, camera, finalCard } = checkGameGddApprovals(repo, work, spec, product);
    const display = checkProductApprovals(repo, work, spec, prototype);
    // 先校验实际卡片选择，防止调用方改写模式跳过某个渠道的评估。
    const channels = productMonetizationScope(GDD_FINAL_REVIEW, product.content.toString('utf8'), spec.monetizationReview.selectedId);
    const wechat = approvedWechatOperations(channels, finalCard.text, finalCard.card);
    return { inventory: items, channels, camera, display, wechat };
  } else {
    const architecture = checkRef(repo, spec.architectureRef, '项目架构方案');
    const { template } = gameArchitectureTemplate(repo, work.stack);
    if (spec.templateVersion !== template.templateVersion) {
      throw new WorkflowError('阶段 3 必须绑定当前技术栈的架构模板版本');
    }
    if (!spec.approval) throw new WorkflowError('阶段 3 必须取得当前技术方案的人工确认');
    const card = checkCardApproval(repo, work, spec.approval, architecture, '技术方案人工确认',
      { stage: 3, directory: 'stage3-reviews', kind: 'technical-plan' });
    if (card.basis?.templateVersion !== spec.templateVersion) {
      throw new WorkflowError('技术方案卡片决定与当前固定架构模板不匹配');
    }
    if (card.basis.productStagePath !== work.gameStageRefs[2].path) {
      throw new WorkflowError('技术方案卡片决定未绑定当前阶段 2 产品基线');
    }
    if (card?.basis?.globalDataDraftRef) checkRef(repo, card.basis.globalDataDraftRef, '阶段 3 已审阅的全局数据实体草案');
    // 复验全套阶段时沿用本轮已确认的 GDD 清单，不重复读取产品定义。
    const text = architecture.content.toString('utf8');
    assertTechnicalRouteApproval(repo, card, text);
    return inventory ? gameContentPlan(text, inventory) : reviewGameContentPlan(repo, work, text);
  }
}

/** 复验保存过的阶段记录及其来源，失效时要求退回受影响阶段。 */
function checkCompletedStages(repo, work, count, completedStageIds) {
  bindGameCameraSource(work, undefined);
  bindGameDisplaySource(work, undefined);
  bindWechatOperations(work, undefined);
  let wechat;
  let camera;
  let display;
  let monetizationId;
  let channels;
  let languages;
  let inventory;
  let plan;
  for (let phase = 1; phase <= count; phase += 1) {
    const ref = checkRef(repo, work.gameStageRefs?.[phase], `第 ${phase} 阶段记录`);
    const spec = decode(ref.content, `第 ${phase} 阶段记录`);
    const checked = checkStageSpec(repo, work, phase, spec, inventory);
    // 阶段记录与签署卡片已核对一致，复用同一轮的盈利和语言选择，避免下游重复读盘。
    if (phase === 2) {
      ({ inventory, channels, display, wechat } = checked);
      camera = checked.camera?.summary;
      monetizationId = spec.monetizationReview.selectedId;
      languages = spec.monetizationReview.selectionDetails.languages;
    }
    if (phase === 3) plan = checked;
    completedStageIds?.push(PROJECT_STAGES[phase - 1]);
  }
  bindGameCameraSource(work, camera);
  bindGameDisplaySource(work, display);
  bindWechatOperations(work, wechat);
  return { monetizationId, channels, languages, inventory, plan, camera, display, wechat };
}

/** 取已绑定项目的整版内容清单，单独检查生产范围时也要从真实上游恢复。 */
export function currentGameContentPlan(repo, work) {
  if (!contentPlans.has(work.gameProjectRef)) currentGameProject(repo, work);
  return contentPlans.get(work.gameProjectRef);
}

/** V0 只投影已核验的本版约定和首批编号，不把首批清单当成已经完成的内容。 */
export function gameContentBrief(repo, work, resolvePlan) {
  if (!work.gameProjectRef) return;
  // 进度栏和模块分页只复用当前校验结果。用户进入 V0 后才允许按绑定恢复产品与技术方案。
  const plan = resolvePlan ? currentGameContentPlan(repo, work) : contentPlans.get(work.gameProjectRef);
  if (!plan) return;
  const first = new Map();
  for (const [id, { category }] of plan.first) {
    if (!first.has(category)) first.set(category, []);
    first.get(category).push(id);
  }
  return Array.from(plan.inventory, ([category, { scale, unlock }]) =>
    ({ category, scale, unlock, firstIds: first.get(category) ?? [] }));
}

/** 返工和单卡重置后只接受受影响审阅的当前决定，已冻结的上游继续读取原确认。 */
function checkCurrentReturnApprovals(repo, work, phase, spec, camera) {
  const source = getWorkSource(work);
  if (!source) throw new WorkflowError('回退审阅缺少当前工作项来源');
  const workKey = projectReviewKey(repo, source);
  const approvals = phase === 1 ? [[spec.approval, 'stage1-concept-reviews', ''],
    ...(spec.finalApproval ? [[spec.finalApproval, 'stage1-concept-reviews', 'critical-decisions-']] : [])]
    : phase === 2 ? [[spec.approval, 'stage2-reviews', 'core-loop-'],
      [spec.monetizationReview, 'stage2-reviews', 'monetization-'],
      ...(camera ? [[{ cardDecisionRef: camera.summary.cameraDecisionRef }, 'stage2-reviews', 'game-camera-']] : []),
      ...[...Object.keys(productFinalSections(GDD_FINAL_REVIEW)), GDD_FINAL_REVIEW].map((kind) => [spec.gddReviews[kind], 'stage2-reviews', `${kind}-`])]
      : [[spec.approval, 'stage3-reviews', 'technical-plan-']];
  const tables = new Map();
  for (const [approval, directory, prefix] of approvals) {
    const ref = approval?.cardDecisionRef;
    const location = reviewLocation(`${repoPath(repo, work.evidenceRoot).relative}/${directory}`, workKey, phase, prefix.slice(0, -1) || undefined);
    const slot = readReviewSlot(repo, location, tables);
    if (!slot) {
      throw new WorkflowError('须重新确认当前阶段的审阅卡');
    }
    if (prefix === 'monetization-') {
      // 产品返工可沿用未变化的选择，但新一轮待审、退回或重置不能沿用旧决定。
      const decision = ref && checkRef(repo, ref, '盈利模式确认的工坊卡片决定');
      const record = decision && decode(decision.content, '盈利模式确认的工坊卡片决定');
      if (!ref || slot.schemaVersion !== VERSION || slot.workItemId !== work.workItemId
        || slot.projectId !== work.projectId || slot.stack !== work.stack
        || slot.decisionRef?.path !== ref.path
        || slot.generation !== record?.generation || slot.reviewRef?.path !== approval.targetRef?.path
        || slot.reviewRef?.text !== approval.targetRef?.text) {
        throw new WorkflowError('盈利模式已变化或重置后须重新确认当前决定');
      }
      continue;
    }
    // 原型文件可清理，仍须对照活动槽，防止同时改写阶段规格和决定中的试玩路径或说明。
    if (prefix === 'core-loop-' && (!isDeepStrictEqual(slot.prototypeRef, approval.targetRef)
      || !isDeepStrictEqual(slot.reviewRef, approval.reviewRef))) {
      throw new WorkflowError('完整循环试玩与当前卡片登记的原型或说明不匹配');
    }
    // 视角没有单独的阶段字段，提交时还要对照活动表，拒绝旧轮次或已替换的候选。
    if (prefix === 'game-camera-' && (slot.schemaVersion !== VERSION || slot.workItemId !== work.workItemId
      || slot.projectId !== work.projectId || slot.stack !== work.stack || slot.generation !== camera.record.generation
      || !isDeepStrictEqual(slot.reviewRef, camera.record.targetRef) || !isDeepStrictEqual(slot.basis, camera.record.basis))) {
      throw new WorkflowError('游戏视角已变化或重置，须重新确认当前决定');
    }
    const revision = projectReviewRevision(work);
    if (!ref?.path || slot.revision !== revision
      || slot.decisionRef?.path !== ref.path) {
      throw new WorkflowError(work.gameReturnReason ? '回退后须重新确认当前阶段的审阅卡' : '当前决定缺失或重置后须重新确认当前阶段的审阅卡');
    }
  }
}

/** 逐段推进从零游戏，或有明确理由地撤销最早受影响阶段及其下游记录。 */
export async function advanceGameStage({ repo, workItem, specPath, returnTo, reason, loadWork }) {
  return withWorkLock(repo, workItem, async () => {
    let work = loadWork(repo, workItem);
    if (!isGameProject(work)) throw new WorkflowError('game-stage 只适用于游戏 PROJECT');
    const phase = PROJECT_STAGES.indexOf(work.stageId) + 1;
    const completed = work.globalState === 'COMPLETE';
    if (returnTo !== undefined) {
      work = bindWorkSource(planGameProjectReturn(repo, work, returnTo, reason), workItem);
    } else {
      if (completed) throw new WorkflowError('游戏技术方案已完成，变更前请先回退');
      const { inventory } = checkCompletedStages(repo, work, phase - 1);
      requireFile(repo, specPath, '阶段记录');
      const file = repoPath(repo, specPath, '阶段记录');
      const bytes = readFileSync(file.absolute);
      const spec = decode(bytes, '阶段记录');
      const checked = checkStageSpec(repo, work, phase, spec, inventory);
      checkCurrentReturnApprovals(repo, work, phase, spec, checked?.camera);
      if (phase === 2) {
        // 仅在本轮冻结前核对重开的创意选择，后续复验只读取已批准的 GDD。
        const { assertCurrentIdeas } = await import('./product-expansion.mjs');
        assertCurrentIdeas(repo, workItem, work);
        bindGameCameraSource(work, checked.camera?.summary);
        bindGameDisplaySource(work, checked.display);
        bindWechatOperations(work, checked.wechat);
      }
    work.gameStageRefs[phase] = { path: file.relative };
      work.stageId = PROJECT_STAGES[phase] ?? work.stageId;
      work.globalState = phase === PROJECT_STAGES.length ? 'COMPLETE' : 'INTAKE';
    }
    delete work.blockedRecord;
    if (returnTo === undefined) work.revision += 1;
    const metadata = returnTo !== undefined ? { reason } : {};
    if (returnTo !== undefined) work.gameReturnReason = reason;
    else if (phase === PROJECT_STAGES.length) {
      delete work.gameReturnReason;
    }
    await atomicWriteJson(repo, workItem, work);
    if (returnTo === undefined && phase < 3 && work.transitionHistory?.some(row => row.recheckStage)) {
      // 原卡复核在工作项锁内完成，正常创建和整阶段撤回都不会自动恢复批准。
      const { reconcileReviewStage } = await import('./project-review-card.mjs');
      await reconcileReviewStage(repo, workItem, work, undefined);
    }
    if (returnTo === undefined) Object.assign(metadata, progressCleanup(repo, workItem, work, PROJECT_STAGES[phase - 1]));
    return response({ repo, status: 'PASS', work, changed: true, metadata });
  });
}

/** 在工作流的工作项目录查找同项目记录，标准命令无需重复提供来源路径。 */
function findWork(repo, match) {
  const directory = resolve(repo, WORK_ITEMS);
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .flatMap(({ name }) => {
      const path = `${WORK_ITEMS}/${name}`;
      // 自动发现隔离损坏的旁支，显式绑定来源继续执行严格读取。
      try {
        const work = readJson(repo, path, '工作项');
        return match(work) ? [{ path, work }] : [];
      } catch (error) {
        if (!(error instanceof WorkflowError) || !['INVALID_INPUT', 'NOT_FOUND'].includes(error.code)) throw error;
        return [];
      }
    });
}

/** 确认用途不同的工作项仍引用同一份项目阶段基线。 */
export function assertSameGameProject(repo, work, source, label) {
  const expected = work.gameProjectRef;
  const actual = source.gameProjectRef;
  if (expected && (!actual || fileIdentityKey(repo, actual.path) !== fileIdentityKey(repo, expected.path))) {
    throw new WorkflowError(`${label}未绑定当前游戏阶段 1–3 的同一基线`);
  }
}

/** 判断标准目录中的项目是否管理此后续工作项。 */
function matchesGameProject(work, item) {
  return isGameProject(item) && item.stack === work.stack && item.projectId === work.projectId;
}

/** 独立发布工作项没有 gameProjectRef，按同项目同栈唯一来源复核阶段 2 的真实决定。 */
export function releaseWechatOperations(repo, context) {
  const projects = context.projectWorkPath
    ? [readJson(repo, context.projectWorkPath, '微信小游戏项目')]
    : findWork(repo, item => matchesGameProject(context, item)).map(entry => entry.work);
  if (projects.length > 1) throw new WorkflowError('当前项目存在多个游戏方案，无法确定微信运营范围');
  const project = projects[0];
  if (!project || !matchesGameProject(context, project) || !project.gameStageRefs?.[2]
    || PROJECT_STAGES.indexOf(project.stageId) < 2) return;
  return checkCompletedStages(repo, project, 2).wechat;
}

/** 新建后续任务时固定游戏方案来源和适用挂载点。 */
export function bindGameArchitecture(repo, work, { source, mount }) {
  if (!GAME_STACKS.includes(work.stack) || work.workItemType === 'PROJECT' || work.workItemType === 'RELEASE') {
    if (source !== undefined || mount !== undefined) throw new WorkflowError('游戏架构来源和挂载点仅适用于游戏研发的后续工作项');
    return;
  }
  const sameGame = (item) => matchesGameProject(work, item);
  const matches = source === undefined ? findWork(repo, sameGame) : [{ path: source, work: readJson(repo, source, '游戏项目方案') }];
  if (!matches.length && mount === undefined) return;
  if (matches.length !== 1 || !sameGame(matches[0].work)) throw new WorkflowError('请提供唯一且同项目、同技术栈的 --game-project');
  const project = matches[0].work;
  if (project.stageId !== PROJECT_STAGES.at(-1) || project.globalState !== 'COMPLETE') throw new WorkflowError('阶段 3 技术方案完成后才能绑定游戏工程');
  const { monetizationId, channels, languages, plan, camera, display, wechat } = checkCompletedStages(repo, project, PROJECT_STAGES.length);
  work.gameProjectRef = { path: repoPath(repo, matches[0].path, '游戏项目方案').relative };
  if (work.workItemType === 'FOUNDATION' && work.workflowMode === 'light') throw new WorkflowError('从零游戏的阶段 4 基础工程使用标准模式');
  if (work.workItemType === 'SCENE') {
    work.gameMount = mount ?? 'content';
    if (!['content', 'hud'].includes(work.gameMount)) throw new WorkflowError('SCENE 须挂到游戏内容或 HUD');
  } else if (work.workItemType === 'DISPLAY_LAYER') {
    work.gameMount = work.visual.layerType === 'toast' ? 'toasts' : 'popups';
    if (mount !== undefined && mount !== work.gameMount) throw new WorkflowError('瞬态显示层挂载点须匹配类型');
  } else if (mount !== undefined) throw new WorkflowError('只有可见模块需要指定 --mount-layer');
  bindMonetizationSource(work.gameProjectRef, monetizationId, channels, languages);
  bindGameCameraSource(work, camera);
  bindGameDisplaySource(work, display);
  bindWechatOperations(work, wechat);
  contentPlans.set(work.gameProjectRef, plan);
}

/** 先单独核验立项绑定，允许阶段 4 尚在制作时检查下游任务的来源。 */
export function assertGameProjectBinding(repo, work) {
  if (!work.gameProjectRef) {
    // 保留独立增量任务，但同项目开始使用阶段门后，旧任务不能以缺字段绕过。
    if (GAME_STACKS.includes(work.stack) && !['PROJECT', 'RELEASE'].includes(work.workItemType) &&
        findWork(repo, (item) => matchesGameProject(work, item)).length) throw new WorkflowError('当前游戏已有 PROJECT，后续工作项必须绑定游戏阶段基线，请用 rebind-upstream 重新绑定', 'UPSTREAM_CHANGED');
    return;
  }
  currentGameProject(repo, work);
}

/** 生产前核对项目上游未失效，并要求当前架构的基础工程已实际完成。 */
export function assertGameProjectReady(repo, work, verifyFoundation) {
  assertGameProjectBinding(repo, work);
  if (!work.gameProjectRef || work.workItemType === 'FOUNDATION') return;
  // 产品内容更新后，仍须对当前技术方案对应的基础工程逐项复验证据。
  const foundations = findWork(repo, (item) => item.globalState === 'COMPLETE' && sameFoundationProject(repo, item, work));
  if (!foundations.length) throw new WorkflowError('先完成同一技术方案的阶段 4 基础工程');
  for (const { work: foundation, path } of foundations) {
    try {
      verifyFoundation(repo, bindWorkSource(foundation, path));
      return;
    } catch (error) {
      if (foundations.length === 1) throw error;
    }
  }
  throw new WorkflowError('同一架构的阶段 4 工程证据已失效');
}

/** 核对本轮游戏项目的绑定，避免用已被重置的产品定义解释当前状态。 */
function currentGameProject(repo, work) {
  bindGameCameraSource(work, undefined);
  bindGameDisplaySource(work, undefined);
  bindWechatOperations(work, undefined);
  const project = readJson(repo, work.gameProjectRef.path, '游戏项目方案');
  // 重审期间暂缓生产，待项目重新完成后才能判断原绑定是否失效。
  if (matchesGameProject(work, project) && (project.stageId !== PROJECT_STAGES.at(-1) || project.globalState !== 'COMPLETE')) {
    throw new WorkflowError('当前工作项的阶段 3 方案尚未完成，请先完成项目审阅', 'UPSTREAM_PENDING');
  }
  if (!matchesGameProject(work, project)) {
    throw new WorkflowError('当前工作项的阶段 1–3 基线已变更，请用 rebind-upstream 重新绑定', 'UPSTREAM_CHANGED');
  }
  const { monetizationId, channels, languages, plan, camera, display, wechat } = checkCompletedStages(repo, project, PROJECT_STAGES.length);
  bindMonetizationSource(work.gameProjectRef, monetizationId, channels, languages);
  bindGameCameraSource(work, camera);
  bindGameDisplaySource(work, display);
  bindWechatOperations(work, wechat);
  contentPlans.set(work.gameProjectRef, plan);
  return project;
}

/** 工程恢复只有产品明确要求时才单独出稿。独立增量任务使用本轮计划绑定的需求来源。 */
export function readGameRequirements(repo, work) {
  if (work.gameProjectRef) {
    const project = currentGameProject(repo, work);
    const stage = decode(checkRef(repo, project.gameStageRefs[2], '阶段 2 产品规格').content, '阶段 2 产品规格');
    return checkRef(repo, stage.productRef, '产品定义').content.toString('utf8');
  }
  if (!work.planningRef) return '';
  const plan = decode(checkRef(repo, work.planningRef, '实施计划').content, '实施计划');
  return readCoverageSource(repo, plan.systemCoverage?.requirementsRef, '产品需求').toString('utf8');
}

/** 检查阶段 4 原生回读是否覆盖固定入口、必需挂载点和空的弹窗、提示层。 */
export function assertGameArchitectureStructure(repo, work, manifest) {
  if (!work.gameProjectRef) return;
  const { template } = gameArchitectureTemplate(repo, work.stack);
  for (const item of manifest.items.filter((entry) => entry?.category === 'architecture-structure' && entry.status === 'PASS')) {
    const report = readJson(repo, item.path, '游戏架构结构回读');
    const rows = report.layers;
    if (report.schemaVersion !== VERSION || report.workItemId !== work.workItemId || report.stack !== work.stack ||
        report.templateVersion !== template.templateVersion || JSON.stringify(report.entryPoints) !== JSON.stringify(template.project.entryPoints) ||
        !Array.isArray(rows) || new Set(rows.map((layer) => layer?.id)).size !== rows.length) continue;
    const ids = rows.map((layer) => layer?.id);
    const actual = template.display.layers.filter((layer) => !layer.optional || ids.includes(layer.id));
    if (actual.length !== rows.length || !actual.every((layer, index) => rows[index]?.id === layer.id && rows[index].mount === layer.mount &&
        typeof rows[index].nativePath === 'string' && rows[index].nativePath.trim()) ||
        rows[0].nativePath.split('/').at(-1) !== template.display.contentRoot) continue;
    // 模板已保证弹窗层必备、提示层可选。凡实际挂载的瞬态层都要显式回读为零，缺报不能视为空层。
    if (rows.some(({ id, childCount }) => (id === 'popups' || id === 'toasts') && childCount !== 0)) continue;
    const screen = rows.filter(({ id }) => id !== 'content').map(({ id, nativePath }) => ({ id, segments: nativePath.split('/') }));
    const parents = screen.map(({ segments }) => segments.slice(0, -1).join('/'));
    if (screen.some(({ id, segments }) => segments.length < 2 || segments.at(-1) !== SCREEN_NODES[id]) ||
        new Set(parents).size !== 1 || (parents[0] !== template.display.screenHost && !parents[0].endsWith(`/${template.display.screenHost}`))) continue;
    const source = checkRef(repo, report.nativeSourceRef, '已回读的正式场景或显示宿主来源');
    if (source.path === repoPath(repo, item.path).relative) throw new WorkflowError('架构回读不能把报告自身作为工程来源');
    // Studio 的入口由 Place 的原生路径表达，其余引擎还可以检查落盘源码。
    if (work.stack !== 'roblox') for (const entry of report.entryPoints) requireFile(repo, entry, '正式启动源码');
    return;
  }
  throw new WorkflowError('阶段 4 缺少与模板匹配的入口、显示层顺序、挂载点或空层回读，PopupLayer 和已挂载的 ToastLayer 必须声明 childCount 为 0');
}

/** 在 V4 通过原生对象路径核对实际挂载，防止只登记模板名称。 */
export function assertGameMount(repo, work, evidence) {
  if (!work.gameMount) return;
  const { template } = gameArchitectureTemplate(repo, work.stack);
  const host = work.stack === 'roblox' ? 'PlayerGui/GameUI' : template.display.screenHost;
  const node = SCREEN_NODES[work.gameMount];
  for (const item of evidence.filter(({ category }) => category === 'architecture-mount')) {
    const report = readJson(repo, item.path, '模块挂载回读');
    if (report.schemaVersion !== VERSION || report.workItemId !== work.workItemId || report.stack !== work.stack ||
        report.hostId !== (work.visual.hostId ?? work.visual.objectId) || report.layer !== work.gameMount ||
        typeof report.nativePath !== 'string' || !report.nativePath.trim()) continue;
    const path = `/${report.nativePath.replace(/^\/+|\/+$/g, '')}`;
    if (node ? !path.includes(`/${host}/${node}/`) : !`${path}/`.includes(`/${template.display.contentRoot}/`) ||
        Object.values(SCREEN_NODES).some((name) => `${path}/`.includes(`/${host}/${name}/`))) continue;
    const source = checkRef(repo, report.nativeSourceRef, '模块原生挂载来源');
    if (source.path === repoPath(repo, item.path).relative) throw new WorkflowError('挂载回读不能把报告自身作为来源');
    return;
  }
  throw new WorkflowError('V4 缺少当前模块在固定挂载点的 architecture-mount 回读');
}

/** V1 退出时冻结同一轮的唯一 Grilling，未发起也记录这一决定。 */
export function freezeGameGrilling(repo, work) {
  if (GAME_STACKS.includes(work.stack) && work.gameGrillingRef === undefined) {
    const path = work.grillingRef?.path ? requireFile(repo, work.grillingRef.path, 'V1 Grilling') : null;
    work.gameGrillingRef = path ? { path } : null;
  }
}

/** 防止 V2–V4 或回退到 V1 后把新问答登记成同一轮 Grilling。 */
export function assertGameGrilling(repo, work) {
  const frozen = work.gameGrillingRef;
  if (frozen === undefined && (!work.gameProjectRef || !work.visual || work.visual.stage === 'V1')) return;
  if (frozen === null && !work.grillingRef?.path) return;
  if (frozen && work.grillingRef?.path) {
    const current = repoPath(repo, work.grillingRef.path, 'Grilling 路径');
    if (current.relative === frozen.path) {
      checkRef(repo, frozen, 'V1 已冻结的 Grilling');
      return;
    }
  }
  throw new WorkflowError('阶段 5 的 Grilling 仅在 V1 启动时进行，后续单项变化按变更流程记录');
}
