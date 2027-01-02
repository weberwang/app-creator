import { editorGuidance, UI_COMPONENT_RULE, uiGuidance } from './module-ui.mjs';
import { canFreezeIncrement, engineeringIncrement } from './module-increment.mjs';
import { needsGraybox } from './game-graybox.mjs';
import { feedbackGuidance } from './module-feedback.mjs';
import { artRepairGuidance, moduleArtGuidance } from './module-art.mjs';
import { needsVisualTarget, readTargetJson, readTargetSteps, TARGET_STEPS } from './target-records.mjs';
import { targetReviewProgress } from './target-review.mjs';
import { APP_FRAME_RULE, APP_NAVIGATION_RULE, APP_STYLE_STACKS, APP_TASK_RULE, ASSET_LAYERING_RULE, GAME_BACKGROUND_RULE, GAME_FRAME_RULE, GAME_STACKS, GAME_STYLE_RULE, GAME_VISIBLE_STATE_RULE, STAGES, STAGE_LABELS } from './constants.mjs';
import { sceneOwner } from './v3-scene-routing.mjs';
import { persistentModuleInstruction, workflowMode } from './task-policy.mjs';
import { explorationInstruction, pendingExploration, requirementExploration } from './requirement-exploration.mjs';
import { moduleArtStatus } from './module-art-direction.mjs';
import { getWorkChannels, getWorkGameCamera, getWorkGameDisplay, getWechatOperations, getWorkMonetization, getWorkSource } from './work-source.mjs';
import { hasModulePlanReview } from './stage5-review-records.mjs';
import { gameSketchRule, loadingIdeation, loadingComponents, toastMotion } from './stage4-sketch-directions.mjs';
import { levelGuidance } from './level-production.mjs';
import { contentGuidance } from './game-content-review.mjs';
import { gameLiveOpsStep } from './game-live-ops.mjs';
import { gameAcceptancePlan } from './game-final-acceptance.mjs';
import { expansionStep } from './product-expansion-record.mjs';
import { currentIdeas } from './product-expansion.mjs';
import { productionAnalysis } from './content-production.mjs';
import { inspectUniTask } from '../../../app-skill-runtime/unity-sdk-async.mjs';

/** 区分本批交付、总范围集成和实际发布，避免任务完成被解释为产品整体完成。 */
function completionKind(work) {
  if (work.globalState !== 'COMPLETE') return null;
  if (work.workItemType === 'RELEASE') return 'release-' + (work.releaseIntent === 'prepare' ? 'prepared' : 'published');
  if (work.productionScopeRef) return work.workItemType === 'INTEGRATION' && work.integrationPurpose === 'final'
    ? 'production-scope-complete' : 'production-batch-complete';
  return 'task-complete';
}

/** 世界场景在 V1 向执行者交接设计任务，停在返修或阻断态时等恢复后再交接。 */
function sceneDesignTask(work) {
  const visual = work?.visual;
  if (work?.workItemType !== 'SCENE' || visual?.stage !== 'V1'
    || !['world-2d', 'world-3d'].includes(visual.designRoute)
    || ['COMPLETE', 'RETURN', 'BLOCKED'].includes(work.globalState)) return null;
  return { stage: 'V1', workItemId: work.workItemId, objectId: visual.objectId, designRoute: visual.designRoute };
}

/** 只在正式模块的方案阶段提示拆解，避免把后续验收或局部修复当作新方案。 */
function needsModuleComposition(work) {
  if (work?.stageId !== 'scene-production' || work.workflowMode === 'light' || work.visual?.designIntent === 'proposal'
    || !['INTAKE', 'BASELINE', 'PROPOSAL'].includes(work.globalState)) return false;
  return (work.workItemType === 'MODULE' && work.moduleStage === 'V1') || (['SCENE', 'PAGE', 'DISPLAY_LAYER'].includes(work.workItemType) && work.visual?.stage === 'V1');
}

/** 依据真实宿主分流，是否存在战斗、冷却等机制仍由执行者从需求推导。 */
function designFocus(work, isGame) {
  if (work.workItemType === 'MODULE') return '沿调用方、权威状态和依赖推导拒绝、重试与恢复，写入实施方案。';
  if (work.workItemType === 'DISPLAY_LAYER') return '沿宿主推导打开、输入拦截、并发、关闭和恢复，不重复设计宿主。';
  if (!isGame) return '按应用任务推导数据状态、权限、输入、取消和恢复。';
  return ['world-2d', 'world-3d'].includes(work.visual.designRoute)
    ? '结合玩法推导场景动线、镜头、遮挡、交互、数值、世界提示与 HUD 的分工。'
    : '从玩家决策推导界面交互、信息优先级与反馈，按实际玩法选专项。';
}

/** 只在模块方案起草时推导具体盈利机会。独立增量和恢复会话先回查规格，不把缺少依据当成默认同意。 */
function moduleMonetizationGuidance(work) {
  const selectedId = getWorkMonetization(work);
  const guide = '按 skills/app-creator-workflow/references/domain-production.md#feature-monetization-impact ';
  if (selectedId === 'none') return guide + '核对本模块的免费路径和既有权益。本版暂无商业化，不新增收费或广告入口。';
  // 只列当前模块应交付的机会，其他模块仍沿真实业务路径独立评估。
  const assigned = [];
  for (const [channel, scope] of getWorkChannels(work) ?? []) {
    for (const item of scope.opportunities.values()) {
      if (item.decision === 'adopted' && item.owner === (work.visual?.objectId ?? work.workItemId)) assigned.push([channel, item.id]);
    }
  }
  const focus = {
    iap: '内购从用户主动选择增值内容或能力的时刻切入，明确商品、价格、购买确认、发放与恢复，已拥有永久权益时直接使用。',
    ads: '广告只选本渠道启用的形式。激励视频与插页互斥，同一任务只选一种。激励广告由用户主动选择，点击立即返回，确认后只发奖一次。插页限自然间隙，横幅避开关键操作。禁止为广告请求、回调和互斥状态建业务实体。明确频控、中断与失败后的恢复路径，区分模拟与真实接入。',
    hybrid: '混合模式按渠道评估内购和广告的价值、同场优先级、互斥和叠加。承诺移除全部广告时也撤下自愿激励并说明替代权益。',
    'paid-download': '付费下载的交易在商店完成。只在相关模块设计已购使用、重装与资格恢复，区分未购买和暂时无法核验，不在产品内再次收费。',
  }[selectedId];
  return guide + (focus ?? '先核对本版已确认的盈利模式与体验边界。暂无商业化时只验证免费路径，未确定时不擅自加入商业功能。')
    + '在 V1 沿本模块的实际操作或调用路径主动分析盈利机会。适用时把触发点、抑制条件、盈利功能点、用户所得、跳过或失败后的恢复及验收写入模块方案。'
    + '按 skills/app-workflow-control/references/monetization-placements.md 在已选商业模式下填写 monetizationAssessment，即使没有点位也写明理由。采用项按渠道和机会编号关联 placements，复核控件、共享权益和上限。'
    + (assigned.length ? '本模块负责的版本与渠道、机会编号为 ' + JSON.stringify(assigned) + '。' : '')
    + '仅间接影响时追踪资源和权益的消费方，无合适机会时保留原路径。';
}

/** 工坊和控制器命令共享状态文案，当前诊断优先显示阻断。 */
export function workflowStateLabel(globalState, status) {
  return status === 'BLOCKED' || globalState === 'BLOCKED' ? '阻断' : ({
    INTAKE: '进行中', BASELINE: '进行中', PROPOSAL: '进行中', REVIEW: '审查中',
    IMPLEMENTING: '进行中', VALIDATING: '验证中', PASSED: '已通过', INTEGRATING: '集成中',
    RETURN: '返工中', COMPLETE: '已完成', RELEASE_APPROVAL_REQUIRED: '待确认', RELEASING: '进行中',
  }[globalState] ?? '未登记');
}

/** 将控制状态和实际阶段压缩为一行。 */
function progress(work, status, target, analysis) {
  const index = STAGES.indexOf(work.stageId);
  if (index < 0) return '进度 未登记';
  // 本地平台候选属于阶段 8，实际发布继续沿用独立授权的进度标签。
  const phase = work.stageId === 'release' && work.releaseIntent !== 'prepare' ? '发布' : String(index + 1);
  // V0 属于当前模块的准备工作，不改写真实的 V1 或轻量工程状态。
  if (analysis?.card && (analysis.card.requirementsPending || analysis.card.status !== 'ready')
    && (work.visual?.stage ?? work.moduleStage ?? 'V1') === 'V1' && work.globalState !== 'COMPLETE') {
    return '进度 5/V0·分析中';
  }
  const visual = (work.visual?.stage ?? work.moduleStage) ? `/${work.visual?.stage ?? work.moduleStage}` : '';
  if (status === 'PASS' && ['PROPOSAL', 'REVIEW'].includes(work.globalState)) {
    if (target?.decision === 'PENDING') return '进度 5/V2.1·设计稿待确认';
    if (target?.decision === 'REJECTED') return '进度 5/V2.1·设计稿待修改';
  }
  return `进度 ${phase}${visual}·${workflowStateLabel(work.globalState, status)}`;
}

/** 全局视觉确定后，在基础工程交付两类加载显示，避免把公共设计推迟到业务模块。 */
function foundationLoadingStep(work) {
  if (work?.workItemType !== 'FOUNDATION' || work.stageId !== 'foundation-engineering'
    || work.stack === 'nodejs' || workflowMode(work) === 'light') return;
  // 预览稿和风格提案不代表全局视觉已确定。引用只用于指引下一步，确认仍按原基线校验。
  if (!work.foundationVisualRef?.path && !work.globalVisualBaselineRef?.path) return;
  const guide = '按 skills/app-domain-toolkit/references/reference-domain-display-ownership.md#加载显示任务拆解与交接 ';
  if (['INTAKE', 'BASELINE', 'PROPOSAL', 'REVIEW', 'IMPLEMENTING'].includes(work.globalState)) {
    return guide + '核实全局视觉确认，分析本项目场景内加载、前台远程请求和页面跳转。前台等待共用场景内等待层，导航用独立的跳转加载进度页。'
      + loadingIdeation + '适用的加载视图分别出设计稿，按 skills/app-workflow-control/references/stage5-review-cards.md#loading-design 与 Toast 同批送审。用户确认后在阶段 4 实现，将适用稿件和确认依据纳入 designRefs。';
  }
  if (work.globalState === 'VALIDATING') {
    return guide + loadingComponents + toastMotion + '对照确认稿回读场景内等待层和跳转加载进度页的正式源、统一服务、进度来源及输入交接。核对跳转优先、两者互斥和失败恢复。核对 Toast 提示层的非阻塞显示、同文案并发和自动退场。有广告时核对准备期间无显示状态、不阻断输入，实际展示时不被遮挡。运行及人工显示未验项单独交接。';
  }
}

/** 以已签发简报为准，防止续做时给原样复用稿或 Figma 节点下发生图任务。 */
function masterGuidance(stack, brief) {
  if (brief.mode === 'reuse') return '原样复用已确认稿，核对适用范围和来源，不重新设计。';
  if (brief.method === 'figma-direct') return '在 Figma 节点中落实信息分组、状态变体和内容重排，提交实际节点导出图。';
  if (GAME_STACKS.includes(stack)) return '新制整屏稿时，' + GAME_FRAME_RULE;
  return APP_STYLE_STACKS.includes(stack) ? APP_FRAME_RULE : '';
}

/** 进度取自工作项的真实链头，续做时只派发紧接的步骤，不把某个文件已存在视为一整步完成。 */
function productionStep(repo, work) {
  if (work?.visual?.stage !== 'V2' || !needsVisualTarget(work) || !['PROPOSAL', 'REVIEW'].includes(work.globalState)) return;
  try {
    const steps = repo ? readTargetSteps(repo, work) : {};
    const review = targetReviewProgress(repo, work, steps);
    if (review) return { target: review };
    const next = TARGET_STEPS.find(step => !steps[step]);
    if (next === 'master') {
      const brief = readTargetJson(repo, steps.brief.result.briefRef, 'V2.1 设计简报');
      return { target: { next }, masterGuide: masterGuidance(work.stack, brief)
        + (brief.mode === 'new' ? '交稿按 references/visual-fidelity.md 提供独立原稿 measurements，禁止从布局反推。' : '') };
    }
    return { target: next ? { next } : { next: 'V3', productionGroupsRef: steps.freeze.result.productionGroupsRef } };
  } catch (error) {
    // 诊断和回退本身仍须可用，错误收据不能在 next 中被误报为已冻结。
    return { target: { error: error.message } };
  }
}

/** 产出供 CLI 和工具稳定解析的结果，同时保留当前生产批次身份。 */
export function response({ status, work = null, changed = false, blocking = [], next = [], metadata = {}, repo }) {
  // 初始化和状态查询都从磁盘重新读取，补装后无需改写工作项来消除提醒。
  const uniTask = repo && work?.stack === 'unity' ? inspectUniTask(repo) : null;
  const levelTask = levelGuidance(repo, work);
  const content = status === 'PASS' && contentGuidance(repo, work, levelTask);
  const pendingBatch = levelTask?.pending || content?.pending;
  // 阻断和首关放行条件优先，不能用持续模式替代依赖或人工授权。
  // 专项只在 V1 确认后按需出现。已复用的资产不重复送审，失效来源不能继续发出母稿指令。
  let moduleArt;
  if (repo && work?.visual?.stage === 'V2' && status === 'PASS' && !pendingBatch) {
    try { moduleArt = moduleArtStatus(repo, work); }
    catch (error) { moduleArt = { error: error.message }; }
  }
  const artStep = moduleArt?.error ? '请先修复 V2.0 专项美术设定来源。' + moduleArt.error
    : moduleArt?.pending ? '按 skills/app-workflow-control/references/art-direction.md 制作 metadata.moduleArt.items 的 V2.0 专项设定，复用 references。'
      + '用 stage5_review 送审 stage=V2、kind 和 reviewId 均为 module-art-design 的整卡，确认后再做 V2.1。' : undefined;
  const { target, masterGuide = '' } = status === 'BLOCKED' || pendingBatch || artStep ? {} : productionStep(repo, work) ?? {};
  const pendingDesign = target?.decision === 'PENDING';
  const persistent = status === 'PASS' && !pendingBatch && persistentModuleInstruction(work);
  const task = pendingBatch ? null : sceneDesignTask(work);
  const isGame = GAME_STACKS.includes(work?.stack);
  const finalAcceptance = gameAcceptancePlan(work);
  // 仅当前定位已经签署时插入创意选择，离开需求阶段不再读取独立创意稿。
  const expansion = repo && status === 'PASS' && work?.stageId === 'requirements-scope'
    && work.globalState !== 'COMPLETE' ? currentIdeas(repo, getWorkSource(work), work) : undefined;
  const gameCamera = isGame && getWorkGameCamera(work);
  const gameDisplay = isGame && getWorkGameDisplay(work);
  const wechatOperations = isGame ? getWechatOperations(work) : undefined;
  const isApp = APP_STYLE_STACKS.includes(work?.stack);
  const direct = work?.visual?.designSource?.kind === 'figma-direct';
  // 只在方案准备阶段提示默认推荐，已进入审阅的方案继续按原决定推进。
  const drafting = ['INTAKE', 'BASELINE', 'PROPOSAL'].includes(work?.globalState);
  // 游戏与应用共用控件状态规则，只有应用规划 PRD 页面层级和平台路由。
  const projectUI = (isApp || isGame) && drafting && work.workItemType === 'PROJECT'
    ? {
      'requirements-scope': isApp && '有界面时，在 PRD 用户流程图标明默认入口、页面归属与返回路径。' + APP_NAVIGATION_RULE,
      'global-baseline': UI_COMPONENT_RULE + (isApp
        ? '采用底部导航时，在模块规划中标明唯一宿主、各标签的内容路由与返回策略。复用已有框架或平台原生导航，业务页不再各建底栏。' : ''),
    }[work.stageId] : undefined;
  const projectDraft = isGame && drafting && work.workItemType === 'PROJECT'
    ? {
      'commercial-initiation': '缺少具体设计要求时，按 skills/app-creator-workflow/references/workflow.md#game-recommended-design 给一套同类游戏的原创推荐构想。',
      'requirements-scope': '缺少具体设计要求时，按 skills/app-creator-workflow/references/workflow.md#game-recommended-design 给出一套原创推荐 GDD。按 skills/app-domain-toolkit/references/ui-game-copy.md#表达选择 设计安全的首次尝试和成败反馈。GDD 与 HTML 原型按同文档的「检查与返修」核对文字必要性，试玩说明留在工坊。先写定位与体验表达，创意确认或跳过后再完善同一份 GDD 的核心流程。在「内容与进程」用表格列出内容类别、本版规模和解锁条件。区分预计规模、待定和明确最低交付目标。首版渠道含微信小游戏时，在持续游玩设计另起一行写「微信运营类型：主玩法类型」，按 game-live-ops.md 选类型，末组自动生成运营多选题。',
      'global-baseline': '结合已确认玩法、试玩结果、目标平台和固定架构模板，形成一套推荐技术方案，已决定的路线直接沿用，未决路线在技术方案原卡选择。在「模块规划」后按 skills/app-workflow-control/references/game-content-plan.md 填写「内容扩展规划」，确认首批和扩展能力。后续编号在首批验收后确定。',
    }[work.stageId] : undefined;
  const foundationDraft = drafting && work.workItemType === 'FOUNDATION' && work.stageId === 'foundation-engineering'
    && work.workflowMode !== 'light' && !work.globalVisualBaselineRef && !work.foundationVisualRef;
  // 图片路线只在合成稿上确认基线，直接在 Figma 设计的应用沿用独立来源。
  const artSteps = '送审 global-style-sketches 三选一。按需将环境原画、造型色彩材质、角色风格示范、独立 UI 三选一和特效放入 global-art-boards 专项设定卡，禁止提前制作公共控件。'
    + '选定 UI 后实际读取所选原图与画风原稿，按 global-ui-standards.md 单独制作和确认 global-ui-standards。无 UI 须在专项说明 uiOmittedReason。按有效决定制作完整画面合成稿，单独送审 global-visual-baseline。正式角色默认在阶段 5 V2.0 制作，仅核心 IP、加载等确需提前使用时在专项确认后送审 global-character-design。';
  const styleGuide = isGame
    ? GAME_STYLE_RULE + '首次确定画法默认使用已有资料推理。需要用户提供搜索词时才用 show_app_workshop（review 为 stage4_style_review）省略 proposalPath 选择来源，再按 skills/app-creator-workflow/references/workflow.md#game-recommended-design 只推荐画法，确认后用三张草图探索不同的配色、光影和氛围组合。' + gameSketchRule + artSteps
    : isApp && direct ? '在 Figma 直接设计代表页。' + APP_TASK_RULE + '将取舍落实到可编辑节点和组件变体。用 stage4_app_style_review 确认风格与策略，导出真实节点原图参与相同审阅。' + artSteps
    : isApp
    ? '有界面的应用首次定调或实质改版采用图片路线时，根据 PRD、目标用户、竞品调研和核心任务推导界面策略。' + APP_TASK_RULE
      + '用 stage4_app_style_review 只推荐一种视觉风格和界面策略，说明依据，等待确认或修改意见。已有决定直接沿用。用同一核心任务的三张代表页草图探索构图、配色、光影和氛围，' + artSteps
    : undefined;
  const loadingStep = foundationLoadingStep(work);
  const composition = [];
  // 纯数据扩关已有完整的机制和实体方案，只交接新增内容与回归范围。
  const contentOnly = levelTask?.plan?.kind === 'content';
  // 扩关等内容批次也必须完成本批 V0，已分析的范围不自动重开讨论。
  const exploration = requirementExploration(repo, work, metadata.workItemPath);
  const operations = isGame && status === 'PASS' && gameLiveOpsStep(work, exploration);
  // 待用户确认时只给一个明确的下一步，避免同时提示直接冻结或自动推进。
  const waiting = status === 'PASS' && pendingExploration(exploration);
  const explore = !waiting && status === 'PASS' && !pendingBatch && !metadata.impact
    && explorationInstruction(exploration, work);
  const draftingModule = needsModuleComposition(work);
  // 只有已登记变更归档的工作项才走增量路径，首次立项仍提示原阶段要求。
  const increment = repo && work?.moduleChanges?.length && (work.visual?.stage ?? work.moduleStage) === 'V1' && canFreezeIncrement(repo, work);
  const verifyOnly = repo && work?.globalState === 'VALIDATING' && (work.visual?.stage ?? work.moduleStage) === 'V4' && engineeringIncrement(repo, work);
  if (increment) composition.push('先完成本批 V0，增量 V1 保留实体合同与用例检查。登记完整方案后直接 visual-stage --to V2，不重复开方案或实体卡。');
  if (verifyOnly) composition.push('沿用已确认的视觉范围，按本轮工程证据执行 transition --to PASSED，不重复开启 V4 整卡。');
  const composingModule = !contentOnly && draftingModule;
  const preparingPlan = draftingModule || (work?.stageId === 'scene-production' && (work.visual?.stage ?? work.moduleStage) === 'V1'
    && work.globalState === 'REVIEW' && work.workflowMode !== 'light' && work.visual?.designIntent !== 'proposal');
  const graybox = preparingPlan && !pendingBatch && needsGraybox(repo, work);
  if (graybox) {
    composition.push('先读确认的 GDD、试玩、技术分工、实体、共享能力、生产范围和用户变更，完成 V0 深化与生产分析，制定完整方案。执行 graybox-checklist，跨模块协作至统一入口，无需逐模块先验收。先核对 V0 实选的独立玩法。仅在 handoff 含 gameplayGroup 时把选中 ID 写入运行记录 gameplayIds，申请跳过则写在 graybox。1～3 个体验重点不缩减首版制作范围，必须覆盖独立玩法、变体与组合。运行自动化和实际操作，执行 graybox-checklist --manifest，缺失自动返回 V1 原工程补齐复验，适用项须 100%。局部 partial 不放行，评分不代替实测。V1 输出 stage5_review 的 module-plan 卡，等待本批人工确认，未答复不推进。');
    composition.push('按 skills/app-workflow-control/references/game-graybox.md 从玩法、输入、尺度和镜头出发搭建可玩灰盒。直接用简单几何、色块和临时控件试错，无需出稿，不按设计稿反推路线、尺寸、碰撞或节奏。在 module-plan 的 graybox 中提交试玩入口和实测依据，或说明跳过依据与风险。用户确认试玩或明确同意本批跳过前，不得进入相关正式资源生产。');
  }
  if (composingModule) {
    composition.push(`先读 skills/app-domain-toolkit/references/module-design/overview.md，从粗略需求递归推导隐含机制、边界、反馈与关联影响。${designFocus(work, isGame)}给一套有依据的方案，只复核本批变化及其消费者。`);
    if (status !== 'BLOCKED') composition.push(moduleMonetizationGuidance(work));
    composition.push('按 skills/app-creator-workflow/references/workflow.md#module-core-decisions 先确定模块目的和业务行为，再按 #module-data-layer 检查能否复用现有实体、归入现有实体的字段或按需计算。确需独立建模才新增实体并说明理由，交叉核对后向用户拷问未决取舍。按 #module-composition 核对制作边界。');
  }
  // 接手已进入审查的 V1 时也提示按差异送审，避免重新发起整份方案的审阅。
  if (preparingPlan && !contentOnly && !increment) {
    composition.push('使用同一张 module-plan 卡确认模块设计、适用的实体属性、技术取舍、数值和盈利设计。已有有效决定只确认差异，删除影响及待处理的数据请求须先解决。');
    if (isGame && work.visual?.stage === 'V1') {
      // 工作项顺序不能证明哪个场景承载核心玩法，按职责提示，避免要求每个场景重做首版方案。
      if (work.workItemType === 'SCENE' && (!levelTask?.plan || levelTask.plan.kind === 'first')) {
        composition.push('承载首版局内循环时，按 skills/app-creator-workflow/references/workflow.md#game-app-first-module 沿用阶段 2 试玩结论，直接设计 GDD 首版完整局内方案。闯关游戏明确关卡扩展方式，灰盒覆盖首版全部机制；正式关卡先实现首关和必要的正式玩法系统、关卡生产能力，首关全部场景完成 V4 人工验收并归档后再制后续关卡。代表路径用于内部开发和回归，不单独送审。保留适用的引擎风险验证和 V4 正式试玩。');
      }
      composition.push(GAME_VISIBLE_STATE_RULE);
    }
  }
  if (composingModule && !increment) {
    // 仅视觉工作项提示草图，新旧显示需求是否需要确认由本批范围决定。
    if (work.visual?.stage === 'V1') {
      if (!graybox) composition.push('按 skills/app-workflow-control/references/art-direction.md 用 art-library 核对共享美术资产。按需登记 artDirection，角色、场景、建筑、道具和 UI 的新制或差异设定在 V2.0 确认。');
      if (isGame) {
        composition.push('游戏模块缺少具体设计要求时，按 skills/app-creator-workflow/references/workflow.md#game-recommended-design 依据 GDD 和当前范围给一套原创推荐模块方案。');
      }
      composition.push('按 skills/app-creator-workflow/references/workflow.md#v1-display-requirements 核对同一显示对象的可见状态。按 #state-design-reuse 默认由 AI 判断哪些布局可共用。多状态用文字草图展示一次主体和逐态差异，同批送审。逐项保留业务状态、转换和验收条件。单状态需求直接写进方案。');
      composition.push('按 skills/app-creator-workflow/references/workflow.md#module-data-layer 优先复用现有实体、字段、计算规则和局部状态。仅登记确需独立建模的实体，并只引用实际使用的全局实体。实体和属性随 module-plan 统一确认。有待处理请求、删除或移交时使用 v1_entity 专用卡复核。没有需登记的实体时将 records 留空并填写 noDataReason。');
    }
  }
  // V2 出稿前仍可跨会话接手；沿用已有审查结论，已绑定模块稿后停止提示。
  const visual = work?.visual;
  const phase = visual?.stage ?? work?.moduleStage;
  const analysis = status === 'PASS' && !pendingBatch && !pendingDesign && productionAnalysis(repo, work, phase, exploration);
  if (work && ['PROPOSAL', 'REVIEW', 'IMPLEMENTING', 'VALIDATING'].includes(work.globalState)) {
    composition.push('以最新正式文档为准。初审流程图、示意图和早期原型批准后只供回看，不因过时或缺失重做或退回。修改前按 skills/app-workflow-control/references/change-impact.md 先查上下游。每项改动随做随同步引用、配置、文档和测试，立即核验消费者。显示变化检查宿主、布局、尺寸、位置、输入、适配和外观。'
      + (work.globalState === 'IMPLEMENTING' && !metadata.changePreview && !metadata.impact && !blocking.length
        ? '记录结果前主动运行不带 --spec 的 assess-change，按 metadata.changePreview 补查新增影响、修复缺项并复验。' : '')
      + (graybox ? '灰盒占位可直接修改并复玩。确认后由 V2 设计稿适配实测玩法。' : '新增或修改正式显示物体须先出设计稿并确认，再制作和实现。'));
  }
  if (work?.stageId === 'scene-production' && !['COMPLETE', 'BLOCKED', 'RETURN'].includes(work.globalState)) {
    // 独立于二维出图路线，直接原生实现和局部返修同样需要保存可编辑结构。
    const editor = !pendingDesign && !contentOnly && editorGuidance(work, phase);
    if (editor) composition.push(editor);
    // 正式素材与画风限制不约束 V1 临时表现，避免诱导执行者先做美术再试玩。
    const art = !graybox && !contentOnly && moduleArtGuidance(work, phase);
    if (art && !pendingDesign) composition.push(art);
    const feedback = feedbackGuidance(work, phase, levelTask?.plan);
    if (feedback && !pendingDesign) composition.push(feedback);
    const ui = uiGuidance(work, phase);
    if (ui && !pendingDesign) composition.push(ui);
    // 原生与外部建模场景共用环境要求，待审设计稿期间不提前推进生产。
    if (visual?.designRoute === 'world-3d' && !pendingDesign) {
      const environment = {
        V2: '先出覆盖本轮物体与空间范围的 worldViews 机位设计稿，用户确认后在生产分组顶层填写 environmentPlan，确定灯光、阴影、天空、反射、氛围、后处理及降级策略。',
        V3: '用 module-runtime.environmentRef 绑定实际配置和帧时间，登记代表机位截图供人工验收。',
        V4: '附本轮代表机位截图。启用评分时用 world3dEnvironment，前六项留给用户，末项按实际性能证据评分。',
      }[phase];
      if (environment) composition.push('按 skills/app-workflow-control/references/world3d-scenes.md#environment-rendering 核对三维环境。' + environment);
    }
    const prompt = {
      V2: (target ? '新设计稿和必要差异图由用户整批确认，仅显示内容完全不变时可原样复用确认稿。确认后推理父级、双轴停靠与适配，再' : '')
        + '按组整理 UI、HUD、游戏内容和业务能力，按依赖复用结构、局部变体及素材，无需逐组确认。',
      V3: '从正式入口逐态验证 V1 的操作、转换与恢复，记录各组的运行证据，修复后复验。',
      V4: '停止自主推进，向用户提供实际体验入口、覆盖清单和未验证项。修改意见合并到 changes，先 assess-change。局部修改用 revise-module 按组返修，其他变更按评估结果处理。最终显示与体验由用户确认。',
    }[phase];
    if (isGame && !verifyOnly && !metadata.impact && !pendingDesign) {
      if (phase === 'V3') composition.push('按同一输入对照实装与灰盒，检查判定时序、挑战窗口和失败重试。先修响应和规则，再调表现，保留候选前后工程证据。');
      if (phase === 'V4') composition.push('在 stage5_review 的 runtime-acceptance 卡用 playtest 给出实际入口、工程核对结果和 1～3 个试玩重点。输出后等待用户确认。收到自然语言反馈时按 app-experience-review/references/task-details.md#playtest-feedback 定位，必要时每轮只追问一个关键问题。');
    }
    // 已评估的变更由具体分流结果指引，避免再次要求评估或把新增组送入已有组返修。
    if (prompt && !verifyOnly && !contentOnly && !pendingDesign && !(phase === 'V4' && metadata.impact)) {
      composition.push('按 skills/app-domain-toolkit/references/module-design/design-completeness.md#handoff 交接。' + prompt);
      if (phase === 'V4' && getWorkChannels(work) && getWorkMonetization(work) !== 'none') {
        composition.push('沿连续操作核对免费与已购路径、广告和付费提示的密度与互斥、经济影响、取消恢复及跨页权益，把待体验项合并到本轮验收。');
      }
    }
    if (target?.next === 'brief' && visual?.modulePlanRef && !visual.moduleDesignRef) {
      if (isGame) composition.push('阶段 4 全局稿仅作美术参考。按全部适用要素独立设计玩法稿，明确程序化生成规则。首次制作提交一套原创推荐视觉设计，等待人工确认。'
        + '在 composition 写清当态焦点与低干扰区域，在 constraints 说明最小辨识特征、遮挡边界和独立变化部分。');
      if (isApp) composition.push('新设计按当前任务组织页面。' + APP_TASK_RULE
        + '在 composition 写清信息分组和当态操作，在 constraints 说明内容变化与输入限制。');
    }
    if (target && !levelTask?.pending) {
      const guide = '按 skills/app-workflow-control/references/visual-target.md ';
      if (pendingDesign) {
        composition.push(guide + '用 show_app_workshop（已有卡用 refresh_app_workshop）送审一次，review 为 stage5_review，传当前 workItemPath 和 manifestPath '
          + target.reviewManifestRef.path + '。停在 V2.1 等待用户整批确认，禁止提前拆解、生产或代签。');
      } else if (target.decision === 'REJECTED') {
        composition.push(guide + '设计稿已退回。先按 metadata.visualTarget.feedback 评估修改影响，修改主稿或差异图后重新执行 visual-target --step master 并整批送审。简报变化先重签 brief。'
          + artRepairGuidance(work.stack));
      } else composition.push(guide + (target.error ? '修复生产记录。' + target.error : target.next === 'V3'
        ? '执行 visual-stage --to V3 --groups ' + target.productionGroupsRef.path
        : '连续执行视觉生产，当前用 visual-target --step ' + target.next + '。'
          + masterGuide
          + (target.next === 'layout' ? ASSET_LAYERING_RULE + (isGame ? GAME_BACKGROUND_RULE : '') : '')));
    } else if (visual && needsVisualTarget(work) && ['V3', 'V4'].includes(phase)) {
      composition.push(phase === 'V3' ? '在 module-runtime.visualRestoration 写入实际采样和 runtime-capture，按 visual-fidelity.md 补 visibleBounds 和差异稿 variantNodes，核对主体、热区、实际文案与字库、逐例 cases 及逐态素材消费。'
        : '并排核对设计稿、素材预览与实际运行，按偏差来源填写 repairCause。原稿正确时保留批准，从测量、拆解、素材、预览或工程恢复。');
    }
  }
  // 自检属于起草收尾。恢复到已送审的方案时只处理原卡与差异，不再发起开放式优化。
  if (preparingPlan && !pendingBatch && !increment) {
    const first = status === 'PASS' && !hasModulePlanReview(repo, getWorkSource(work), work);
    if (first || !contentOnly) {
      composition.push('按 skills/app-domain-toolkit/references/module-design/design-completeness.md 从原始目标反查遗漏。'
        + (contentOnly ? '只核对本批数据增量和回归范围，沿用已确认的机制。'
          : visual ? '逐项核对 function 的 design 依据、边界、反馈、影响引用及适用参数。' : '')
        + (first ? 'V1 草案完成、首次送审前，结合上述反查在内部自检一次，问自己“是否完整？能否更好？”'
          + '从用户或调用方的具体情境找出遗漏和体验障碍，按本批范围做最小修正并同步验收。'
          + '新增功能、超出范围、改变核心体验或明显增加成本时，最多提一条可选建议，说明收益和代价，不自行采纳。'
          + '无实质改善就保留原案。不向用户重复提问，不循环自检，不加审阅。' : ''));
    }
    if (!contentOnly) composition.push('首次送审和返修送审前，按 skills/app-creator-workflow/references/workflow.md#v1-review-deduplication 合并业务含义相同的拆解项并更新引用。沿用有效确认，只提交新增、实质变更或缺少有效确认的内容。');
  }
  return {
    status,
    stage: work ? `${work.stageId}/${work.globalState}` : null,
    changed,
    blocking,
    next: expansion && expansion.status !== 'confirmed' ? [expansionStep(expansion)]
      : waiting ? [waiting] : artStep ? [artStep] : content?.pending ? [content.instruction] : levelTask?.pending ? [levelTask.instruction] : [
      ...(uniTask?.warning && !blocking.includes(uniTask.warning) ? [uniTask.warning] : []),
      ...(explore ? [explore] : []),
      ...(metadata.visualStandards?.length ? ['按 metadata.visualStandards 中的对象和范围读取 artRef、technicalRef 与 settingsRef。当前对象优先于模块、同类和全项目。同一属性只取首个适用值，沿用精调稿，不重复调色。V3 回写实际工程参数，V4 用真实运行结果复验。'] : []),
      ...(persistent ? [persistent] : []),
      ...(finalAcceptance && ['REVIEW', 'IMPLEMENTING', 'VALIDATING'].includes(work.globalState)
        ? ['按 skills/app-workflow-control/references/game-final-acceptance.md 核对 7.1 至 7.7。7.2 区分独立上手和提示后完成，7.4 按 skills/app-domain-toolkit/references/ui-game-copy.md#检查与返修 核对文字必要性、引导撤除和可玩空间。使用 metadata.finalAcceptance 和本轮用例证据，修复后按原条件复测，VALIDATING 时整卡送审一次，等待用户试玩确认。'] : []),
      // 游戏和非游戏都先确定路线，避免默认推荐覆盖尚未答复的选择。
      ...(work?.workItemType === 'PROJECT' && work.stageId === 'global-baseline' && work.globalState !== 'COMPLETE'
        ? ['按 skills/app-architecture/references/task-details.md#方案取舍与依赖 逐目标检查制作和运行方式。已决定的路线直接沿用。有多条可行路线且仍待决定时，按推荐实现编写正文，引用 [技术路线](./technical-routes.json) 的 technicalRoutes，直接送 stage3_review 同卡选择，无需先在聊天提问。ROUTES_SELECTED 时仅按已选实现同步 routeSyncRequired 对应章节并登记 applied，带 previousReview 调用 refresh_app_workshop 的 stage3_review。校验一致后沿用原决定自动 APPROVED，直接推进。仅新增选项、待决问题或超范围改动回原卡询问。只有 APPROVED 可冻结。'] : []),
      ...(projectDraft ? [projectDraft] : []),
      ...(projectUI ? [projectUI] : []),
      ...(wechatOperations?.selected.length ? ['按 metadata.wechatOperations.steps 交接微信小游戏已选能力。按 app-release/references/wechat-operations.md 落实入口、降级和核对记录，未选项不接入，禁止自动发布或发送消息。'] : []),
      ...(expansion ? [expansionStep(expansion)] : []),
      ...(operations ? [operations] : []),
      ...(isGame && drafting && work.stageId === 'requirements-scope'
        ? ['定位卡 gdd-positioning 按 game-project-stages.md#core-gameplay-choice 给 2～3 个核心玩法方向，等待用户单选。产品定位确认后先确认或跳过创意拓展，再按 skills/app-workflow-control/references/game-camera.md 处理游戏视角。固定平面豁免随定位确认，其他游戏先确认 game-camera，再送核心玩法与流程。三组定稿后输出 core-loop 试玩卡，等待人工确认再进入技术方案。'] : []),
      ...(gameDisplay ? [`沿用已确认的屏幕朝向与设计分辨率（${gameDisplay.label}）。按 metadata.gameDisplay 配置 orientationPolicy.allowed 和 designResolutionPolicy 对应分支，技术方案、原型、出图与工程回读均须一致。实际设备视口可沿另一轴展开或裁切。`] : []),
      ...(gameCamera ? ['沿用 metadata.gameCamera 的主视角与 additionalViews 中所有已选视角的操作和实签参数。技术方案、画风、V0 资产范围和 V1–V4 机位与可读性验证保持一致，逐项核对切换与恢复。实质变化先复核受影响的视角决定。'] : []),
      ...(analysis?.instruction ? [analysis.instruction] : []),
      ...(foundationDraft && styleGuide ? [styleGuide] : []),
      ...(loadingStep ? [loadingStep] : []),
      ...(content?.instruction ? [content.instruction] : []),
      ...(levelTask ? [levelTask.instruction] : []),
      ...(task ? [`由 ${sceneOwner(work)} 在 V1 完成本批正式场景／关卡设计。核实可复用部分，明确目标、路线、挑战节奏、胜负条件、场景衔接、生成规则和验收。`] : []),
      ...(task?.designRoute === 'world-3d' ? ['V1 按玩家实际视野调整镜头。进入 V2 后先确认机位稿再制作正式场景。在空间规格填写 spatialRisk，低风险免额外空间测试，中风险验证关键组件或搭建局部灰模，高风险运行分区或完整灰模。技术验证不替代灰盒体验确认。按 skills/app-workflow-control/references/world3d-scenes.md#environment-rendering 用 environment 冻结光照、阴影、天空目标和画质档位帧预算。沿用空间确认和 V4 正式验收。'] : []),
        ...composition, ...(!pendingDesign && target?.decision !== 'REJECTED' ? next : []),
        ...(metadata.documentSyncError ? [metadata.documentSyncError] : []),
    ],
    metadata: {
      ...(expansion && { productExpansion: expansion }),
      ...(gameCamera && { gameCamera }),
      ...(gameDisplay && { gameDisplay }),
      ...(wechatOperations && { wechatOperations }),
      ...(uniTask && { uniTask }),
      ...(content?.progress && { contentProgress: content.progress }),
      ...(analysis && { productionAnalysis: analysis }),
      ...(exploration && { requirementExploration: exploration }),
      ...(moduleArt && { moduleArt }),
      ...(content?.pending && { contentProductionBlocked: true }),
      ...(work?.moduleRevision && { moduleRevision: work.moduleRevision }),
      ...(work?.moduleChanges && { pendingChanges: work.moduleChanges.filter(row => row.status === 'pending') }),
      ...(target && { visualTarget: target }),
      ...(finalAcceptance && { finalAcceptance }),
      workflowView: work ? {
        phaseId: work.stageId, phaseLabel: isGame
          ? ({ 'commercial-initiation': '玩法与题材立项', 'requirements-scope': '产品定义', 'global-integration-validation': '整体验收' }[work.stageId] ?? STAGE_LABELS[work.stageId])
          : STAGE_LABELS[work.stageId],
        visualStage: phase ?? null, moduleStage: phase ?? null, workItemType: work.workItemType,
        ...(persistent && { requestedExecutionMode: 'persistent' }),
        workflowMode: workflowMode(work), releaseIntent: work.releaseIntent ?? null,
        completionKind: completionKind(work),
        ...(work.productionScopeRef ? { productionScopeRef: work.productionScopeRef, productionBatchId: work.productionBatchId ?? null } : {}),
      } : null,
      ...(task && { sceneDesignTask: task }),
      ...(levelTask?.plan && { levelPlan: levelTask.plan }),
      ...(levelTask?.pending && { levelProductionBlocked: true }),
      ...(!pendingBatch && sceneOwner(work) && ['V1', 'V2'].includes(visual.stage) && !['BLOCKED', 'RETURN', 'COMPLETE'].includes(work.globalState)
        && { sceneHandoff: { owner: sceneOwner(work), objectId: visual.objectId, stage: visual.stage } }),
      ...metadata,
        ...(work && { progress: progress(work, status, target, analysis) }),
    },
  };
}
