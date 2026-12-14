import { GAME_STACKS, GAME_VISIBLE_STATE_RULE, STAGES, STAGE_LABELS } from './constants.mjs';
import { sceneOwner } from './v3-scene-routing.mjs';
import { workflowMode } from './task-policy.mjs';
import { loadingIdeation } from './stage4-sketch-directions.mjs';
import { validateProductionScope } from './production-scope.mjs';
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

/** 只从冻结总范围读取关卡分工，不能按工作项顺序或名称猜测首批。 */
function levelBatchTask(repo, work) {
  if (!repo || !work?.productionScopeRef || !GAME_STACKS.includes(work.stack)
    || !['scene-production', 'global-integration-validation'].includes(work.stageId)
    || ['RETURN', 'BLOCKED', 'COMPLETE'].includes(work.globalState)) return null;
  const { batch, batches } = validateProductionScope(repo, work);
  if (!batch) {
    if (![...batches.values()].some((item) => item.levelContent)) return null;
    return '阶段 7 对照 GDD 核齐全部关卡批次及来源，按用例汇总 levelIds，验证跨批解锁、进度与续玩。';
  }
  const content = batch.levelContent;
  if (!content) return null;
  const guidance = {
    first: '走 V1–V5，交付正式玩法系统、关卡生产能力和首批正式关卡。后续批次可与其他就绪模块穿插推进。',
    content: '沿用已完成 V5 的正式场景，按非视觉 MODULE 扩关，无需重走 V1–V5。只改既有规则内的数据，验证全部新增关卡及相邻关卡衔接。新机制、资源或空间约束变化须另按影响范围处理。',
    scene: '沿用已验收的共用部分，按新增机制、空间或视觉差异更新正式场景及适用验收。',
  };
  return `按 skills/app-workflow-control/references/level-batches.md 推进关卡批次 ${batch.batchId}。${guidance[content.kind]}本批在 ${content.caseId} 核对 ${content.levelIds.length} 个关卡标识和实际运行证据。`;
}

/** 只在正式模块的方案阶段提示拆解，避免把后续验收或局部修复当作新方案。 */
function needsModuleComposition(work) {
  if (work?.stageId !== 'scene-production' || work.workflowMode === 'light'
    || !['INTAKE', 'BASELINE', 'PROPOSAL'].includes(work.globalState)) return false;
  return work.workItemType === 'MODULE' || (['SCENE', 'PAGE', 'DISPLAY_LAYER'].includes(work.workItemType) && work.visual?.stage === 'V1');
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

/** 工坊和控制器命令共享状态文案，当前诊断优先显示阻断。 */
export function workflowStateLabel(globalState, status) {
  return status === 'BLOCKED' || globalState === 'BLOCKED' ? '阻断' : ({
    INTAKE: '进行中', BASELINE: '进行中', PROPOSAL: '进行中', REVIEW: '审查中',
    IMPLEMENTING: '进行中', VALIDATING: '验证中', PASSED: '已通过', INTEGRATING: '集成中',
    RETURN: '返工中', COMPLETE: '已完成', RELEASE_APPROVAL_REQUIRED: '待确认', RELEASING: '进行中',
  }[globalState] ?? '未登记');
}

/** 将控制状态和实际阶段压缩为一行。 */
function progress(work, status) {
  const index = STAGES.indexOf(work.stageId);
  if (index < 0) return '进度 未登记';
  // 本地平台候选属于阶段 8，实际发布继续沿用独立授权的进度标签。
  const phase = work.stageId === 'release' && work.releaseIntent !== 'prepare' ? '发布' : String(index + 1);
  const visual = work.visual?.stage ? `/${work.visual.stage}` : '';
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
    return guide + '核实全局视觉确认，分析本项目场景内加载、广告、远程请求和页面跳转。前台等待共用场景内等待层，导航用独立的跳转加载进度页。'
      + loadingIdeation + '两者分别出设计稿，按 skills/app-workflow-control/references/stage5-review-cards.md#loading-design 同批送审。用户确认后在阶段 4 实现，将适用稿件和确认依据纳入 designRefs。';
  }
  if (work.globalState === 'VALIDATING') {
    return guide + '对照确认稿回读场景内等待层和跳转加载进度页的正式源、统一服务、进度来源及输入交接。核对跳转优先、两者互斥、失败恢复和广告接管；运行及人工显示未验项单独交接。';
  }
}

/** 产出供 CLI 和工具稳定解析的结果，同时保留当前生产批次身份。 */
export function response({ status, work = null, changed = false, blocking = [], next = [], metadata = {}, repo }) {
  // 初始化和状态查询都从磁盘重新读取，补装后无需改写工作项来消除提醒。
  const uniTask = repo && work?.stack === 'unity' ? inspectUniTask(repo) : null;
  const task = sceneDesignTask(work);
  const levelTask = levelBatchTask(repo, work);
  const isGame = GAME_STACKS.includes(work?.stack);
  // 只在游戏方案准备阶段提示默认推荐，已进入审阅的方案继续按原决定推进。
  const draftingGame = isGame && ['INTAKE', 'BASELINE', 'PROPOSAL'].includes(work.globalState);
  const projectDraft = draftingGame && work.workItemType === 'PROJECT'
    ? {
      'commercial-initiation': '缺少具体设计要求时，按 skills/app-creator-workflow/references/workflow.md#game-recommended-design 给一套同类游戏的原创推荐构想。',
      'requirements-scope': '缺少具体设计要求时，按 skills/app-creator-workflow/references/workflow.md#game-recommended-design 用已确认的构想和版本约束给一套原创推荐 GDD。',
      'global-baseline': '结合已确认玩法、试玩结果、目标平台和固定架构模板，把用户选定的路线汇总为一套推荐技术方案。',
    }[work.stageId] : undefined;
  const foundationDraft = draftingGame && work.workItemType === 'FOUNDATION' && work.stageId === 'foundation-engineering'
    && work.workflowMode !== 'light' && !work.globalVisualBaselineRef && !work.foundationVisualRef
    ? '首次确定画法默认使用已有资料推理。需要用户提供搜索词时才用 show_app_workshop（review 为 stage4_style_review）省略 proposalPath 选择来源，再按 skills/app-creator-workflow/references/workflow.md#game-recommended-design 只推荐画法，确认后用三张草图探索不同的配色、光影和氛围组合，选稿后定稿。'
    : undefined;
  const loadingStep = foundationLoadingStep(work);
  const composition = [];
  const composingModule = needsModuleComposition(work);
  if (composingModule) {
    composition.push(`先读 skills/app-domain-toolkit/references/module-design/overview.md，从粗略需求递归推导隐含机制、边界、反馈与关联影响。${designFocus(work, isGame)}给一套有依据的方案，只复核本批变化及其消费者。`);
    composition.push('按 skills/app-creator-workflow/references/workflow.md#module-core-decisions 先确定模块目的和业务行为，再按 #module-data-layer 检查能否复用现有实体、归入现有实体的字段或按需计算。确需独立建模才新增实体并说明理由，交叉核对后向用户拷问未决取舍。按 #module-composition 核对制作边界。');
  }
  // 接手已进入审查的 V1 时也提示按差异送审，避免重新发起整份方案的审阅。
  if (composingModule || (work?.stageId === 'scene-production' && (work.visual?.stage === 'V1' || work.workItemType === 'MODULE')
    && work.globalState === 'REVIEW' && work.workflowMode !== 'light')) {
    if (isGame && work.visual?.stage === 'V1') {
      // 工作项顺序不能证明哪个场景承载核心玩法，按职责提示，避免要求每个场景重做首版方案。
      if (work.workItemType === 'SCENE') {
        composition.push('承载首版局内循环时，按 skills/app-creator-workflow/references/workflow.md#game-app-first-module 沿用阶段 2 试玩结论，直接设计 GDD 首版完整局内方案。闯关游戏规划整版关卡体系，首模块交付正式玩法系统、关卡生产能力和首批正式关卡，后续按需分批。代表路径用于内部开发和回归，不单独送审。保留适用的引擎风险验证和 V5 正式试玩。');
      }
      composition.push(GAME_VISIBLE_STATE_RULE);
    }
    composition.push('按 skills/app-domain-toolkit/references/module-design/design-completeness.md 从原始目标反查遗漏。'
      + (work.visual?.stage === 'V1' ? '逐项核对 function 的 design 依据、边界、反馈、影响引用及适用参数。' : '')
      + '首次送审和返修送审前，按 skills/app-creator-workflow/references/workflow.md#v1-review-deduplication 合并业务含义相同的拆解项并更新引用。沿用有效确认，只提交新增、实质变更或缺少有效确认的内容。');
  }
  if (composingModule) {
    // 仅视觉工作项提示草图，新旧显示需求是否需要确认由本批范围决定。
    if (work.visual?.stage === 'V1') {
      if (isGame) {
        composition.push('游戏模块缺少具体设计要求时，按 skills/app-creator-workflow/references/workflow.md#game-recommended-design 依据 GDD 和当前范围给一套原创推荐模块方案。');
      }
      composition.push('按 skills/app-creator-workflow/references/workflow.md#v1-display-requirements 核对同一显示对象的可见状态。按 #state-design-reuse 默认由 AI 判断哪些布局可共用。多状态用文字草图展示一次主体和逐态差异，同批送审。逐项保留业务状态、转换和验收条件。单状态需求直接写进方案。');
      composition.push('按 skills/app-creator-workflow/references/workflow.md#module-data-layer 优先复用现有实体、字段、计算规则和局部状态。仅登记确需独立建模的实体，并只引用实际使用的全局实体。有需送审的实体时调用一次 show_app_workshop（review 为 v1_entity），在原卡修改与复核。没有需登记的实体时将 records 留空并填写 noDataReason；已有审阅记录的按记录完成最终确认。');
    }
  }
  // V2 出稿前仍可跨会话接手；沿用已有审查结论，已绑定模块稿后停止提示。
  const visual = work?.visual;
  // 冻结后只消费当前阶段所需的决定，局部返工不重新启动整套发散。
  if (work?.stageId === 'scene-production' && work.workflowMode !== 'light'
    && ['V2', 'V3', 'V4', 'V5'].includes(visual?.stage) && !['COMPLETE', 'BLOCKED', 'RETURN'].includes(work.globalState)) {
    // 场景中的独立界面和普通页面都须核对状态差异，避免返修后把新编号叠在旧图上。
    const interfaceReview = '同一目标只拆解和审阅一次共用布局，逐态核对动态数据、独立资源、交互区域和事件时序。画面返修时保留 V2 原图，在本轮修订图上标注，确认后沿用该图审阅布局。';
    composition.push(`按 skills/app-domain-toolkit/references/module-design/design-completeness.md#handoff 交接冻结方案。${{
      V2: 'AI 按布局分组，主体只画一个可达状态，逐态说明操作、信息优先级、机制反馈和边界。同组状态分别绑定共用正式稿。',
      V3: sceneOwner(work)
        ? `将场景搭建交给 ${sceneOwner(work)}，复用已确认空间依据。地形、道路、摆件、关卡实体均不做界面拆解。纯场景用 native-handoff 整体交接。只有独立界面进入编号和布局卡，分别核对图文组、底板四边内距和热区。${interfaceReview}`
        : `${interfaceReview}界面按 skills/app-ui-layout/references/relative-layout.md#compact-controls 分别确定图文组、底板四边内距和热区。`,
      V4: '同源同规格素材只制作一次，跨状态复用绑定。仅制作确有视觉差异的变体，核对中断恢复。',
      V5: '逐个验收 V1 业务状态及转换，覆盖全部共用稿差异。逐机制核对参数、边界、反馈与跨模块消费者，复验变更影响。界面核对重复图注、短标签与底板四边间距、面板占地和实际热区，显示效果交用户确认。',
    }[visual.stage]}`);
  }
  const reviewExperience = work?.stageId === 'scene-production' && visual?.modulePlanRef?.path
    && !['RETURN', 'BLOCKED', 'COMPLETE'].includes(work.globalState)
    && (visual.stage === 'V1' || (visual.stage === 'V2' && work.globalState === 'PROPOSAL' && !visual.moduleDesignRef));
  const review = reviewExperience
    ? ['核对 V1 冻结前的体验结论；缺失时使用 $app-experience-review 推演。核心规则、数据或制作方式仍有疑问时，在 V1 确认后再出稿。']
    : [];
  if (reviewExperience && visual.stage === 'V2') {
    if (isGame) {
      review.push('阶段 4 全局稿仅作美术参考。按 skills/app-creator-workflow/references/workflow.md#gameplay-module-design 从 V1 全部适用要素、流程和状态独立设计玩法稿，说明固定布局、程序化生成规则与边界表现。缺少具体视觉要求时按 #game-recommended-design 给一套原创推荐视觉设计。');
    }
    review.push('需要视觉稿时，依据 V1 方案和数据实体完成文字设计，按 skills/app-creator-workflow/references/workflow.md#state-design-reuse 默认由 AI 判断合并范围。共用布局的局部变化写入主体草图 variants（stateId、state、difference），独立构图另画。用 show_app_workshop（review 为 v2_sketch_review） 展示状态草图和本地参考。多状态整卡送审，单状态由用户在卡片选择继续。联网仅由用户点击补充参考触发。出稿前运行 check-visual-draft。');
  }
  // 先筛可见文字再算占地，避免草图中的功能名进入绘字清单并撑大控件。
  if (visual?.stage === 'V2' && !visual.moduleDesignRef && ['PROPOSAL', 'REVIEW'].includes(work.globalState)) {
    review.push('设计界面时，图标已表意就删除同义标签和说明。可辨认的激励广告图标只配收益或实际动作，读屏名称单独交接。出稿前按 skills/app-asset-workflow/references/style-and-production.md#icon-copy-check 核对清单和例外依据。按 skills/app-ui-layout/references/relative-layout.md#compact-controls 收回空槽，按真实图文和必要内距确定按钮底板及面板大小，热区单独核对。');
    // 审阅中也可调用出稿检查，须在生成前排除不可达的故障画面。
    if (isGame) review.push(GAME_VISIBLE_STATE_RULE);
  }
  // 游戏界面与世界都按正式规则实现，场景装配另有对应的验证步骤。
  if (isGame && work.stageId === 'scene-production' && ['V3', 'V4', 'V5'].includes(visual?.stage)
    && !['RETURN', 'BLOCKED', 'COMPLETE'].includes(work.globalState)) {
    review.push('按 skills/app-creator-workflow/references/workflow.md#game-module-implementation 交付本批正式方案的完整范围。保留确认的视觉特征和固定布局，动态内容按玩法与配置生成，不照搬示例摆放或删减未出镜内容。');
  }
  const assembly = visual?.levelAssemblyRequired === true
    && !['RETURN', 'BLOCKED', 'COMPLETE'].includes(work.globalState)
    ? ({
      V1: ['按 skills/app-domain-toolkit/references/level-assembly.md 在 V1 模块方案定装配来源、代表关卡和所需部件。沿用装配时写明已有入口和依据。'],
      V3: ['先读取 V1 冻结的关卡装配方案，决定各部件的复用、制作与正式消费者，再对照 V2 确认稿交接外观和状态。',
        ...(visual.designRoute === 'world-2d' ? ['按 skills/app-workflow-control/references/stage5-review-cards.md 以 sceneHandoff 交接。沿用装配也要声明 assemblySource，配置驱动时由关卡设计师用同一模板对照两份配置。'] : [])],
      V5: ['从正式入口核对本批各关差异、场景衔接和可玩性。有装配变化时，验收代表关卡，再按实际装配方式改变一项有效组合，复验部件、碰撞和交互。'],
    }[visual.stage] ?? [])
    : [];
  // 恢复 V4 执行时也先读取冻结的逐模型路线，避免按当前可用工具自行切换。
  const modelProduction = visual?.stage === 'V4' && visual.designRoute === 'world-3d'
    && ['PROPOSAL', 'REVIEW', 'IMPLEMENTING'].includes(work.globalState)
    ? ['调用建模工具前按 skills/app-3d-scene-workflow/SKILL.md#stage-v4 回读 V3 冻结的逐模型路线。未获选择或指定工具无法执行时，暂停相关新制模型并交用户决定。新制外部网格在多视图后用 show_app_workshop（review 为 stage5_review） 送审主体拆解（model-breakdown），回读当前版本 APPROVED 后再分件制作。']
    : [];
  return {
    status,
    stage: work ? `${work.stageId}/${work.globalState}` : null,
    changed,
    blocking,
    next: [
      ...(uniTask?.warning && !blocking.includes(uniTask.warning) ? [uniTask.warning] : []),
      // 游戏和非游戏都先确定路线，避免默认推荐覆盖尚未答复的选择。
      ...(work?.workItemType === 'PROJECT' && work.stageId === 'global-baseline' && work.globalState !== 'COMPLETE'
        ? ['按 skills/app-architecture/references/task-details.md#方案取舍与依赖 逐目标检查制作和运行方式。多条可行路线须列出取舍及推荐理由，由用户逐项选择。草稿用「- 待选路线：目标及选项」标记未决项，全部选定并写回后再送审。'] : []),
      ...(projectDraft ? [projectDraft] : []),
      ...(foundationDraft ? [foundationDraft] : []),
      ...(loadingStep ? [loadingStep] : []),
      ...(levelTask ? [levelTask] : []),
      ...(task ? [`由 ${sceneOwner(work)} 在 V1 完成本批正式场景／关卡设计。核实可复用部分，明确目标、路线、挑战节奏、胜负条件、场景衔接、生成规则和验收。`] : []),
      ...(task?.designRoute === 'world-3d' ? ['默认直接制作正式场景。在空间规格填写 spatialRisk，低风险直接推进，中风险验证关键组件或搭建局部灰模，高风险运行分区或完整灰模。沿用空间确认和 V5 正式验收。'] : []),
      ...composition, ...assembly, ...review, ...modelProduction, ...next,
    ],
    metadata: {
      ...(uniTask && { uniTask }),
      workflowView: work ? {
        phaseId: work.stageId, phaseLabel: isGame
          ? ({ 'commercial-initiation': '玩法与题材立项', 'requirements-scope': '产品定义', 'global-integration-validation': '整体验收' }[work.stageId] ?? STAGE_LABELS[work.stageId])
          : STAGE_LABELS[work.stageId],
        visualStage: work.visual?.stage ?? null, workItemType: work.workItemType,
        workflowMode: workflowMode(work), releaseIntent: work.releaseIntent ?? null,
        completionKind: completionKind(work),
        ...(work.productionScopeRef ? { productionScopeRef: work.productionScopeRef, productionBatchId: work.productionBatchId ?? null } : {}),
      } : null,
      ...(task && { sceneDesignTask: task }),
      ...(sceneOwner(work) && ['V1', 'V3'].includes(visual.stage) && !['BLOCKED', 'RETURN', 'COMPLETE'].includes(work.globalState)
        && { sceneHandoff: { owner: sceneOwner(work), objectId: visual.objectId, stage: visual.stage } }),
      ...metadata,
      ...(work && { progress: progress(work, status) }),
    },
  };
}
