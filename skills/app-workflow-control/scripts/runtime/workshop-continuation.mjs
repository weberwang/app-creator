import { recordKey } from './reference-keys.mjs';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { loadWork } from './workflow.mjs';
import { APP_STYLE_STACKS, APP_TASK_RULE, ASSET_LAYERING_RULE, GAME_ART_REPAIR_RULE, GAME_BACKGROUND_RULE, GAME_STACKS, STAGES } from './constants.mjs';
import { artRepairGuidance } from './module-art.mjs';
import { moduleFontInstruction, persistentModuleInstruction } from './task-policy.mjs';
import { monetizationDesignInstruction } from './product-spec-review.mjs';
import { foundationContinuation, isStandardFoundation } from './foundation-handoff.mjs';
import { appSketchComparison, gameSketchRule, loadingIdeation, loadingComponents, silentAdPreparation, sketchComparison, toastDesign, toastMotion } from './stage4-sketch-directions.mjs';
import { assertContinuationDecision, assertPendingContinuationTarget } from './workshop-continuation-review.mjs';
import { isContentDesign, isTargetReview } from './target-review.mjs';
import { needsVisualTarget } from './target-records.mjs';
import { EDITOR_DISPLAY_RULE } from './module-ui.mjs';
import { verifyModuleRepair } from './app-workshop-module-overview.mjs';

const VERSION = '1.0';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KEY = /^[A-Za-z0-9_-]+$/u;
const STATES = new Set(['registered', 'delivering', 'delivery-unknown', 'waiting', 'running', 'review-ready', 'opened', 'blocked', 'completed']);
const MAX_SOURCE_SIZE = 32 * 1024 * 1024;
const MAX_STATE_SIZE = 8 * 1024 * 1024;
const MAX_PAYLOAD_SIZE = 256 * 1024;
const TERMINAL_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
// 卡片显示文案只驻留当前进程，重启后从有效决定或当前动作重新生成。
const activeSummaries = new Map();

/** 专项操作由受控动作标识选择说明，不持久化自动生成的话术。 */
const ACTION_INSTRUCTIONS = {
  'module-repair': '回读本轮返修原因、审阅意见和指定批次。若仍待返修，从当前进度继续修改、验证并在原工坊重新送审。修改时一并同步受影响的引用、配置和测试，每项改完立即复验消费者。若已在处理或已有新稿，只报告进度。不得重复重置或超出委托范围确认。',
  'stage-reset': '先回读重置后的工作项和当前阶段，按重置原因修订受影响内容，在原工坊重新送审。不得重复重置、沿用失效决定、超出委托范围确认或自动发布。',
  'review-reopen': '已回退到上一步审阅，请等待用户修改并提交。',
  'draft-reset': '已重置当前审阅草稿，请等待用户提交。',
  'draft-discard': '已放弃审阅草稿，原决定和工程文件不变，无需返工。',
  'review-reset': '原审阅决定已撤回。先回读当前工作项及审阅状态，按重置原因修订同一项和批次，在原工坊重新送审并等待用户确认。不得重复执行重置、沿用旧确认或自动推进。',
  'stage4-style-source': '根据用户选择推荐游戏画法并送审。',
  'stage4-online-reference': '按「卡片按需联网」补充阶段 4 参考，结合当前方案更新一套推荐及理由，在原卡重新送审。',
  'v2-online-reference': '按当前草图状态补充参考并重新送审。',
  'v2-use-local-reference': '核对已选本地参考和出稿门禁后继续。',
  'stage3-entity-deletion': '准备实体删除影响和功能接手方案，等待确认。',
  'entity-revision': '按数据实体已保存的请求修改方案并重新送审。',
};
const ACTION_FIELDS = {
  'module-repair': ['repairKey', 'batchId'],
  'stage-reset': ['targetStage', 'revision'],
  'review-reopen': ['reviewId', 'batchId'],
  'draft-reset': ['reviewId'],
  'draft-discard': ['reviewId'],
  'review-reset': ['reviewId', 'batchId'],
  'stage4-style-source': ['keywords'],
  'stage4-online-reference': ['proposalPath', 'styleId', 'customDirection'],
  'v2-online-reference': ['planRef', 'reviewVersion', 'state'],
  'v2-use-local-reference': ['planRef', 'reviewVersion'],
  'stage3-entity-deletion': ['token'],
  'entity-revision': ['linkToken'],
};

/** 指令只携带服务端生成的身份，模型领取后再读取可信决定和操作。 */
function continuationMessage(summary, requestId) {
  return `${summary || '工坊审阅已提交，请继续处理。'}\n续作编号 ${requestId}。请先生成并私下保存随机 UUIDv4 作为 claimId，再调用 claim_workshop_continuation 领取并继续。响应丢失时沿用原 claimId。`;
}

/** 交接状态保存在本机单一账本，路径不能经符号链接转向其他位置。 */
function stateDirectory(create = false) {
  const configured = process.env.WORKSHOP_CONTINUATION_STATE_DIR;
  if (configured !== undefined && (!configured.trim() || !isAbsolute(configured))) throw new WorkflowError('交接状态目录必须是绝对路径');
  const directory = resolve(configured ?? join(homedir(), '.codex', 'plugins', 'data', 'app-creator-skills', 'workshop-continuations'));
  let cursor = directory;
  while (true) {
    if (existsSync(cursor) && lstatSync(cursor).isSymbolicLink()) throw new WorkflowError('交接状态目录不能经过符号链接');
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
  return directory;
}

/** 工作项仍为阶段权威，账本只保存续作身份与发送进度。 */
function context(projectPath, workItemPath) {
  const repo = realpathSync(projectPath);
  // 项目级草稿没有工作项文件。该身份仅可投递通知，不能注册或领取执行任务。
  if (workItemPath === '@project') return { repo, workItemPath, work: { workItemId: '@project' } };
  const path = repoPath(repo, workItemPath, '工作项路径').relative;
  const work = loadWork(repo, path);
  return { repo, work, workItemPath: path };
}

/** 读取受全局锁保护的交接队列，并拒绝格式错误的持久化数据。 */
function loadState(directory) {
  const file = join(directory, 'continuations.json');
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) return { schemaVersion: VERSION, requests: [] };
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_STATE_SIZE) throw new WorkflowError('交接状态文件无效');
  const state = readJson(directory, 'continuations.json', '交接状态');
  if (state.schemaVersion !== VERSION || !Array.isArray(state.requests)
    || state.requests.some((entry) => !UUID.test(entry.id ?? '') || !KEY.test(entry.key ?? '') || !STATES.has(entry.status)
      || typeof entry.repo !== 'string' || typeof entry.workItemPath !== 'string' || typeof entry.workItemId !== 'string')) {
    throw new WorkflowError('交接状态文件格式无效');
  }
  pruneFinished(state);
  return state;
}

/** 已结束的短期防重标记到期后自然失效，活跃请求不会过期。 */
function pruneFinished(state) {
  const cutoff = Date.now() - TERMINAL_RETENTION_MS;
  state.requests = state.requests.filter((entry) => !['opened', 'completed'].includes(entry.status)
    || !Number.isFinite(Date.parse(entry.terminalAt)) || Date.parse(entry.terminalAt) >= cutoff);
}

/** 状态原子替换，下一次写入同时清理已到期的短期防重标记。 */
async function saveState(directory, state) {
  pruneFinished(state);
  await atomicWriteJson(directory, 'continuations.json', state, { maxBytes: MAX_STATE_SIZE, label: '工坊交接账本' });
}

/** 在领取之前重新核对决定或任务请求的原始文件及其归属。 */
function verifySource(current, source, entry, receipt) {
  if (!source || typeof source !== 'object' || typeof source.path !== 'string' || !source.path) throw new WorkflowError('交接依据缺少有效路径');
  const file = repoPath(current.repo, source.path, '交接依据');
  const info = lstatSync(file.absolute, { throwIfNoEntry: false });
  if (!info?.isFile() || info.size === 0 || info.size > MAX_SOURCE_SIZE) throw new WorkflowError('交接依据不存在或超出大小限制');
  const bytes = readFileSync(file.absolute);
  let record;
  try { record = JSON.parse(bytes); } catch { throw new WorkflowError('交接依据不是有效的审阅决定'); }
  if (entry) assertContinuationDecision(current, entry, record, receipt);
  // 只在本次请求消费已核验的决定。账本仅保存引用，续领时重新核对原文件。
  return { reference: { path: file.relative }, record };
}

/** 重新核对正式决定后生成摘要，文件被修改时状态查询继续可用。 */
function sourceSummary(current, entry) {
  if (!entry.source) return '';
  try {
    const { record } = verifySource(current, entry.source);
    if (record.grayboxMode === 'partial') return '局部验证仅供改进，请在 V1 补齐整版玩法并重新送审。';
    if (record.deliveryMembers?.length) return '集中审阅已提交，请按 deliveryMembers 逐项核对当前决定和退修意见。';
    const title = current.work.objective || '当前卡片';
    const feedback = record.feedback || (record.decision === 'REJECTED' ? record.userText : '');
    if (record.decision === 'ROUTES_SELECTED') return `《${title}》的技术路线已确认。请自动同步受影响章节，仅有新问题时再询问。`;
    if (record.decision === 'REJECTED') {
      return [`审阅《${title}》需要修改。`, feedback && `用户意见「${feedback}」`, '请完成修改并重新送审。'].filter(Boolean).join('\n');
    }
    if (record.decision === 'APPROVED') return `审阅《${title}》已确认。请继续准备下一审阅。`;
  } catch { /* 状态读取不改变对过期来源的后续校验。 */ }
  return '';
}

/** 专项重开时按既有动作恢复简短说明，避免持久保存通知正文。 */
function taskSummary(entry) {
  if (entry.payload?.action) return ACTION_INSTRUCTIONS[entry.payload.action] || '';
  if (entry.payload?.linkToken) return '数据实体已确认，请继续处理。';
  if (entry.node.endsWith('/request_platform_release_action')) return '请继续处理已登记的平台准备任务。';
  if (entry.node.endsWith('/request_workshop_image')) return '请继续处理已登记的图片制作任务。';
  return '';
}

/** 原审阅卡可能已过期，按领取时的实际模块阶段提示执行方式，不沿用旧卡阶段。 */
export function continuationInstruction(entry, work, record) {
  // 局部试验授权不发出进入正式美术生产的续作指令。
  if (record?.grayboxMode === 'partial') return '停在 V1，按局部反馈在原工程修订，执行 graybox-checklist 补齐完整版、集成和复验，以原 reviewId 提交 play 并等待实际试玩。';
  // 撤回后只要求修订重审，不能附加持续制作或跨阶段推进的默认指令。
  if (['review-reset', 'stage-reset', 'module-repair'].includes(entry.payload?.action)) {
    return ACTION_INSTRUCTIONS[entry.payload.action] + moduleFontInstruction(work);
  }
  // 范围还未批准时不附加“持续设计并送审”的默认指令，避免把暂缓作为继续制作处理。
  if (entry.node.endsWith('/content-plan') && (entry.intent !== 'advance' || record?.selectedId !== 'approve')) {
    return continuationAction(entry, work, record);
  }
  // V4 退回时尚未切回实施阶段，单独提示返修要求，正常验收不触发制作。
  const guidance = work.visual?.stage === 'V4' && entry.intent === 'revise'
    ? moduleFontInstruction(work) : persistentModuleInstruction(work);
  // 真实选择已写进本轮确认原文，后续设计不能退回到送审前的推荐选项。
  const choices = record?.choiceAnswers?.length && record.decision === 'APPROVED'
    ? '先读取 source 的 userText 与 choiceAnswers，按已确认的各项选择继续，不再重复提问。' : '';
  // 退修只回填明确的参数或稿件，不把用户提出修改当成批准。
  const visual = record?.visualStandard
    ? '读取 source.visualStandard 的 artRef、technicalRef 和 settingsRef。按适用范围继承，已精调原图直接沿用，不重复调色。工程参数在 V3 落实并复验。'
    : entry.intent === 'revise' && /visual-tuning[\\/]|visualSettings/.test(record?.feedback ?? '')
      ? '先按 art-direction.md 核对精调意见。可直接采用的精调稿用 imageRef 和 tuningRef 重新送审，保留原始生图记录，无需重新生图。控件、动效和三维参数回填对应项 visualSettings 并展示更新结果。运行预览只能作为修改意见，需回工程复验。'
      : '';
  // 先按原决定划定可修改范围，避免将同步依赖误解为已批准下一阶段。
  const sync = entry.intent === 'revise' ? '修改时同步核对上下游引用、配置、文档与测试，每项改完立即复验实际消费者。' : '';
  return guidance + choices + visual + sync + continuationAction(entry, work, record);
}

/** 领取时根据真实来源和请求类别恢复操作，不读取历史聊天副本。 */
function continuationAction(entry, work, record) {
  // 续领原请求时基础工程可能已关闭，不能再次制作已确认稿件或重放工程实施。
  const advanceFoundation = entry.intent === 'advance' && isStandardFoundation(work);
  if (advanceFoundation && work.globalState === 'COMPLETE') return foundationContinuation(work);
  if (entry.source) {
    const [, , kind] = entry.node.split('/');
    // 草图只确定整体方向，后续专项与合成稿继续沿用项目的核心视觉特征。
    const game = GAME_STACKS.includes(work.stack);
    const artBaseline = game
      ? '将可跨场景复用的标志轮廓、功能色、材质光影和图标字形写入风格规格，区分跨页不变特征与随镜头简化的细节，草图占位不定稿。'
        + '各关卡的场景、物件和布局由游戏内容决定，不把比稿时的场景限制写入全局规范。'
      : '从选中稿提取字体层级、间距、图标、功能色、控件形态和状态反馈，写入全局视觉规范。跨页复用组件，信息密度随任务调整。';
    if (kind === 'technical-plan' && record?.selectionDetails?.technicalRoutes) {
      if (record.decision === 'ROUTES_SELECTED') {
        return '核对 source 的 selectionDetails.technicalRoutes 和 routeSyncRequired，分析自定义实现，仅更新受影响目标的模块规划、资源制作方式、运行依赖、接口、验证方法和验收条件。'
          + '在原文件登记 applied 对应实现，保留目标、候选、章节结构和未涉及的内容。新待决问题必须单独列入 technicalRoutes。'
          + '带原 previousReview 调用 refresh_app_workshop 的 stage3_review 自动同步。返回 APPROVED 时沿用本次领取凭据，读取最终决定并冻结阶段 3，不再送审。仅 PENDING 时等待用户处理新问题。';
      }
      if (entry.intent === 'advance') {
        return '以 source 实际确认的 selectionDetails.technicalRoutes 与 targetRef 为准。核对当前技术方案路径后沿用本次决定冻结阶段 3，按门禁进入阶段 4，日常编辑沿用原路径，不重问路线或重复送审。';
      }
      return '保留 source 中的技术路线选择，按普通修改意见及实体删除计划修订正文。若有 routeSyncRequired，一并改写全部影响章节并登记 applied。用 refresh_app_workshop 在原技术方案卡复审。';
    }
    if (entry.intent === 'advance' && ['core-loop', 'prd-release-scope'].includes(kind)) {
      return '读取已确认的产品与试玩决定，' + (game ? '提交 game-stage 的阶段 2 记录。' : '用 advance_workshop_project_review 登记 PRD 末组。')
        + '直接以正式产品文档为依据继续阶段 3 技术方案，不再重复征集创意。';
    }
    if (kind === 'content-plan') {
      if (entry.intent === 'advance' && record?.selectedId === 'approve') return '本批范围已确认。按制作依赖分别在 module-plan 中确认各模块增量，避免重复送审共同范围。';
      if (entry.intent === 'advance' && ['defer', 'cancel'].includes(record?.selectedId)) {
        return (record.selectedId === 'defer' ? '本批已暂缓' : '本批已取消') + '，不启动制作。保留历史记录，按仍有效的范围继续或确认本版交付清单。';
      }
      return '本批范围尚未获准。核对用户反馈，调整后用 content-plan 重新送审，确认前不开始制作。';
    }
    if (kind === 'version-scope' && entry.intent === 'advance') return '本版内容范围已确认。沿用这份 productionScopeRef 进行阶段 6 联调和阶段 7 最终验收。';
    if (kind === 'version-scope' && entry.intent === 'revise') return '本版清单尚未确认。保留已验收内容，按反馈核对后续批次或修订清单，再用 version-scope 送审。';
    if (kind === 'runtime-acceptance' && work.gameProjectRef && work.productionScopeRef && entry.intent === 'advance') {
      return '读取 V4 决定并按原流程完成验收归档。按 metadata.contentProgress 核对本版承诺和批次，已冻结则进入联调。先核对在制内容及数量缺口，集中询问尚未确认完整的可扩充类别。共用机制和同类对象合并规划，避免按编号逐个送审。单模块随 V1 确认，跨模块先统一确认范围。用户决定收尾时用 version-scope 确认本版清单。';
    }
    if (kind === 'runtime-acceptance' && work.productionScopeRef && entry.intent === 'advance') {
      return '核对 V4 决定并归档。查 metadata.productionAnalysis.collections，先补未交付项，集中询问 needsDecision 的内容是否完整或继续补充。已确认集合不重复提问。按原依赖继续联调和验收。';
    }
    if (isContentDesign(record)) {
      return entry.intent === 'revise'
        ? '只修改有意见的对象，检查关联影响；已确认的其他工作项和母稿保持原决定。'
        : '核对本批对象图集的有效决定，继续资源生产和配置装配。内容图集不替代界面母稿确认，逐项验证后集中送审。';
    }
    if (isTargetReview(record)) {
      return entry.intent === 'revise'
        ? '核对 source 的退回意见，先评估显示、布局和关联组影响。修订主稿或差异稿后重新交稿，使用新的 reviewManifestRef.path 整卡送审并等待人工确认。'
          + artRepairGuidance(work.stack)
        : '核对 source 引用的 V2.1 整批人工确认，按当前进度继续 V2.2 布局拆解、素材生产、组合预览、冻结和 V3 验证，进入 V4 后集中送审。'
          + EDITOR_DISPLAY_RULE + ASSET_LAYERING_RULE + (GAME_STACKS.includes(work.stack) ? GAME_BACKGROUND_RULE : '');
    }
    if (kind === 'module-art-design') return entry.intent === 'advance'
      ? '读取 V2.0 专项美术设定决定及已确认原图，随 artReferences 交接 V2.1 主稿。独立确认设计完成之前不要生产。'
      : '按本轮意见与精调记录更新受影响的专项图页，用原 module-art-design 批次重新送审。';
    if (kind === 'module-plan' && entry.intent === 'revise' && GAME_STACKS.includes(work.stack)) {
      return '按原卡意见修改 V1。在原工程保留未变部分，按 graybox-checklist 补齐首版玩法，复验受影响操作、联动与连续循环，更新 graybox 和实测依据。使用原 reviewId 重新送审，明确确认前不进入相关 V2 制作。';
    }
    if (kind === 'module-plan' && entry.intent === 'advance' && needsVisualTarget(work)) {
      return '核对 source 的 V1 方案确认。先核对同一对象可复用的界面和模板。若 metadata.moduleArt.pending，先完成 V2.0 专项设定并在原工坊送审 module-art-design。仅内容变化时沿用有效母稿，只将新增对象设计图用 content-design 集中送审。新界面或布局风格变化按视觉合同准备 V2.1 完整设计稿和必要差异图，使用 master 返回的 reviewManifestRef.path 整批送审，确认前停止拆解。原样复用有效确认稿时直接继续。';
    }
    if (kind === 'module-plan' && entry.intent === 'advance' && work.productionScopeRef) {
      return '读取 V1 决定，按职责复用已确认的模板和机制。仅有对象变化时将同类对象用 content-design 集中送审，纯配置按清单验证。新增行为及独立视觉仍须完成对应设计和验收。';
    }
    if (kind === 'runtime-acceptance' && entry.intent === 'revise' && needsVisualTarget(work)) {
      return '核对 source 的 V4 修改意见，先 assess-change 再 revise-module。若重做设计稿，先在 V2.1 整批送审。沿用确认稿则完成修订和复验后再送 V4。'
        + '运行画面偏离确认稿时先修装配，仅在需要修改设计目标时调整原稿。' + artRepairGuidance(work.stack);
    }
    // 仅确认后展开实际选择，退回仍按原意见修改盈利方案。
    if (entry.intent === 'advance' && kind === 'monetization') {
      const product = GAME_STACKS.includes(work.stack) ? 'GDD' : 'PRD';
      return monetizationDesignInstruction(record?.selectedId, record?.selectionDetails)
        + `将确认的盈利和语言选择直接同步到后续方案，保留原推荐稿和决定，不重复送审选择卡。按阶段 2 的 ${product} 分组顺序送审，先展示产品方案。`;
    }
    if (entry.intent === 'advance' && ['gdd-positioning', 'prd-positioning'].includes(kind)) {
      return '产品定位已确认。先用 expand-product 读取当前请求并刷新工坊的创意拓展，等用户输入、自由发挥或跳过。按 skills/app-workflow-control/references/product-expansion.md 处理，已确认则沿用。'
        + (game ? '创意确认后，固定平面豁免直接进入核心玩法。其余按 skills/app-workflow-control/references/game-camera.md 用 game-camera 确认视角，再送审核心玩法。'
          : '创意确认后将核心功能融入用户流程，送审 prd-user-journey。')
        + '先将已选创意融入正式需求，核心机制进入主流程，辅助内容按需验证，长期成长不必全部进入原型。';
    }
    if (kind === 'game-camera') {
      return entry.intent === 'advance'
        ? '以本轮 source 的 selectedId 和 selectionDetails.settings 为主视角，逐项采用 selectionDetails.additionalViews 的已选视角及参数。多选时写清各项用途、触发、输入映射与恢复，未选的推荐不纳入。写入 GDD 核心规则与状态，按 game-graybox.md 登记本版功能、循环顺序和关键组合，不改已确认的定位分组。送审 gdd-game-loop 并在原型中逐项验证。'
        : '按用户意见只修订受影响的视角及必要示意图，保持共同场景和候选 ID，按 gameCamera 复评后刷新 game-camera 原卡。';
    }
    if (advanceFoundation && kind === 'foundation-review') {
      return '核对 source 对应的 foundation-review 决定、当前清单和附件。' + foundationContinuation(work);
    }
    // 游戏和应用在全局方向确认后均先交付公共加载显示，再接入基础工程。
    if (entry.intent === 'advance' && kind === 'global-visual-baseline') {
      return '核对 source 引用的完整合成确认，在基础视觉冻结清单用 baselineDecisionRef 绑定本次决定。按项目分析场景内资源、前台远程请求和页面跳转，无适用入口时说明依据并继续基础工程。'
        + loadingIdeation + '分别设计共用等待层和独立跳转加载进度页。按 skills/app-workflow-control/references/stage5-review-cards.md#loading-design 记录 loadingIdeas 和 recommendationReason，以 baselineDecisionRef 引用 source，用 show_app_workshop（review 为 art_review）同批确认。'
        + (GAME_STACKS.includes(work.stack) ? '阶段 4 全局稿仅作美术参考。阶段 5 依据 V1 全部适用要素与程序化规则独立设计、送审正式玩法稿。' : '')
        + (advanceFoundation ? '仅在两类加载均不适用时，' + foundationContinuation(work) : '');
    }
    if (kind === 'loading-design') {
      return entry.intent === 'revise'
        ? '按 source 的逐图反馈修改受影响的加载或 Toast 设计。' + loadingComponents + silentAdPreparation + toastDesign + '若用户改选备选创意，将选定方向移至 loadingIdeas 首项，同步更新取舍和受影响的稿件。保留其他确认内容和原 reviewId，用 art_review 重新送审 loading-design。'
        : '读取 source 指向的确认决定，按 manifestRef 核对清单中 loadingIdeas 首项、加载稿与 Toast 方案，将稿件和决定纳入基础工程 designRefs。在阶段 4 实现统一加载服务、场景内等待层及独立跳转加载进度页，按适用范围绑定真实进度与完成事件，核对快速跳过、慢速循环和中断恢复。Toast 作为独立的非阻塞提示层，核对同文案并发和自动退场。'
          + toastMotion + loadingComponents + silentAdPreparation + foundationContinuation(work);
    }
    if (entry.intent === 'advance') {
      if (kind === 'global-style') {
        // 应用比较同一任务的完整页面，游戏以低细节草图比较同一玩法场景的美术方向。
        const direction = game
          ? '核对 source 引用的画法确认，直接沿用已选画法，不再送审画法。' + sketchComparison + '分别生成三张低细节草图。在各稿 description 中说明可跨场景复用的美术规则。'
          : '核对 source 的 selectedId、selectionDetails 和原方案，沿用已确认的视觉风格与界面策略，不重复送审。' + appSketchComparison;
        return '先通过 check-global-visual-draft。' + direction
          + '逐张说明配色、光影和氛围的差异，有角色时对照角色第一印象。以 styleDecisionRef 引用 source，使用 mode: select-one。hasCharacters 标明项目是否涉及角色。使用 show_app_workshop（review 为 art_review）提交 global-style-sketches，等待整体画风三选一或修改意见。';
      }
      if (kind === 'global-style-sketches') {
        return '读取 source 的 selectedId 和原清单，以选中草图原图确定配色、光影和氛围。'
          + artBaseline
          + '以 sketchDecisionRef 引用 source，将适用的环境原画 environment、造型色彩材质 materials、角色风格示范 character-style 和特效 effects 合并在一张专项设定卡，每项独立原图配说明。'
          + '有 UI 时用 uiContext 说明同一场景或核心任务，按 global-ui-standards.md 将一致的 comparison、代表 controlIds 及风格草图 styleImageRef 放到 ui-a、ui-b、ui-c 三张候选，分别记录九项 features，标题各异，三选一。此时不生成独立公共规范。无 UI 时用 uiOmittedReason 说明依据。'
          + '正式角色默认留到阶段 5 V2.0，只有核心 IP、加载等确需提前使用时才写入 earlyCharacterReason。用 show_app_workshop（review 为 art_review）整卡送审 global-art-boards，使用 mode: all。';
      }
      if (kind === 'global-art-boards' && record?.choiceAnswers?.length) {
        return '只按 source 已提交的 choiceAnswers 将 q1 的 o1/o2/o3 映射到 ui-a/ui-b/ui-c，实读所选原图和选定风格原稿。'
          + '按 skills/app-workflow-control/references/global-ui-standards.md 提取九项视觉特征，原图按顺序传给生成工具。'
          + '只制作需求中的控件与状态，按类别分组，逐页留存 generationRef 和核对结果。以 artDecisionRef 引用专项决定，在原工坊用 art_review 单独整卡送审 global-ui-standards，等待用户确认后再合成。';
      }
      if (kind === 'global-ui-standards') {
        return '公共 UI 规范已确认。读取专项清单，若 earlyCharacterReason 适用，以原专项 artDecisionRef 先送审 global-character-design。'
          + '再按 global-ui-standards.md 用所选原稿与已确认专项、当前画面实际使用的控件合成，逐页绑定生成依据，uiStandardsDecisionRef 引用 source，artDecisionRef 引用专项或提前角色决定，单独送审 global-visual-baseline。';
      }
      if (kind === 'global-art-boards' || kind === 'global-character-design') {
        const source = kind === 'global-art-boards'
          ? '核对专项清单。仅在已确认 earlyCharacterReason 时，按其用途只制作必需的核心角色，以 artDecisionRef 引用 source，先用 art_review 整卡送审 global-character-design，等待确认后再合成。其余角色在阶段 5 V2.0 制作。'
          : '核对本轮提前角色设定，沿 artDecisionRef 回读专项设定和 UI 取舍。';
        return source + '有 UI 时须绑定已确认的 uiStandardsDecisionRef，按 global-ui-standards.md 只引用所选原图和当前画面使用的规范。无 UI 沿用已确认的省略依据。'
          + '将所选画风、适用的环境、角色、UI 和特效合成为完整画面，使用独立原图。以 artDecisionRef 引用 source，使用 mode: all，用 show_app_workshop（review 为 art_review）单独送审 global-visual-baseline 定稿。';
      }
    }
    if (entry.intent === 'revise' && kind === 'global-style' && APP_STYLE_STACKS.includes(work.stack)) {
      return '按 source 的修改意见，结合产品需求和调研修订唯一推荐的视觉风格与界面策略。' + APP_TASK_RULE
        + '自定义方向写回原方案。配色留到三张草图探索，用 refresh_app_workshop 的 stage4_app_style_review 在原卡送审，确认后再出稿。';
    }
    if (entry.intent === 'revise' && kind === 'global-style-sketches') {
      return '读取 source 的 feedback、selectedId 和原清单，按逐图意见或所选草图修改对应原图，保留未涉及的草图。'
        + (game ? '若反馈指出方向雷同或场景内容不一致，先恢复共用场景描述，再调整受影响稿的表现手法。' + gameSketchRule : '')
        + artRepairGuidance(work.stack) + '沿用原 reviewId 和各图 ID，用 show_app_workshop（review 为 art_review） 在原草图卡展示更新后的三张图，等待确认。';
    }
    if (entry.intent === 'revise' && kind === 'global-art-boards') {
      return '读取 source 的逐图反馈，按混搭要求在指定候选中整合需要保留的细节，仅修改受影响的专项图，其他原图与候选 ID 保持不变。'
        + artRepairGuidance(work.stack) + '沿用原 reviewId 和 sketchDecisionRef，用 show_app_workshop（review 为 art_review）在原专项卡整批重审，有 UI 时仍须三选一。';
    }
    if (entry.intent === 'revise' && kind === 'global-ui-standards') {
      return '按逐项意见只修订涉及的控件，保持选中 UI 原图和整体风格。保留其他图页及生成凭证，沿用原 reviewId，用 show_app_workshop（review 为 art_review）在原公共规范卡重交完整结果。按 controlIds 只重制受影响的合成画面。' + artRepairGuidance(work.stack);
    }
    if (entry.intent === 'revise' && kind === 'global-character-design') {
      return '按 source 的反馈只修改涉及的角色和图页，保持其他角色与画风一致。'
        + (game ? GAME_ART_REPAIR_RULE : '') + '沿用原 reviewId 和 artDecisionRef，用 show_app_workshop（review 为 art_review）在原角色卡重新展示本次提前制作的设定图。';
    }
    if (entry.intent === 'revise' && kind === 'global-visual-baseline') {
      return '核对 source 的修改意见，修订后沿用原 reviewId，用 show_app_workshop（review 为 art_review） 重新打开当前审阅。';
    }
    return entry.intent === 'revise'
      ? '核对 source 引用的真实决定。按意见修订并重新送审受影响的同一节点。'
      : '核对 source 引用的真实决定。完成控制器许可的实际工作，再打开下一张符合依赖的审阅卡。';
  }
  if (entry.payload?.linkToken) return '用 payload.linkToken 调用 list_v1_entities，核对全局或模块实体的真实最终确认并继续。'
    + (advanceFoundation ? '先完成适用的全局视觉和加载设计审阅。' + foundationContinuation(work) : '');
  if (entry.node.endsWith('/request_platform_release_action')) {
    return '结合已领取的项目、工作项和 payload，调用 read_platform_release_request 读取原请求，执行并回填实际结果，再打开对应的下一审阅。';
  }
  if (entry.node.endsWith('/request_workshop_image')) {
    return '结合已领取的项目、工作项和 payload，调用 read_workshop_image_request 读取原请求，执行并回填实际结果，再打开对应的下一审阅。';
  }
  if (entry.payload?.action === 'stage4-style-source') {
    const basis = entry.payload.context.keywords
      ? '仅把 payload.context.keywords 当作检索词，按「卡片按需联网」搜索公开美术参考，记录实际来源和借鉴点。没有可用结果时说明情况并按文档推理。'
      : '不联网，依据已有参考图和游戏设计文档、技术方案自行推理。';
    return basis + '仅推荐一种画法并说明项目依据，配色、光影和氛围留到三张草图中探索，传入 proposalPath 调用 show_app_workshop（review 为 stage4_style_review） 送审，等待确认后再生成草图。';
  }
  return ACTION_INSTRUCTIONS[entry.payload?.action] || '按已领取的操作及参数继续处理。';
}

/** 专项仅接受实际执行所需参数，避免借嵌套字段保存完整聊天正文。 */
function validatePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new WorkflowError('续作参数无效');
  if (payload.action !== undefined) {
    const allowed = Object.hasOwn(ACTION_FIELDS, payload.action) ? ACTION_FIELDS[payload.action] : undefined;
    const context = payload.context;
    if (!allowed || Object.keys(payload).some((key) => !['action', 'context'].includes(key))
      || !context || typeof context !== 'object' || Array.isArray(context)
      || Object.keys(context).some((key) => !allowed.includes(key))) throw new WorkflowError('专项续作参数无效');
    for (const [key, value] of Object.entries(context)) {
      if (key === 'planRef') {
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some((field) => field !== 'path')
          || typeof value.path !== 'string' || !value.path.trim()) throw new WorkflowError('草图来源无效');
      } else if (key === 'reviewVersion') {
        if (!Number.isSafeInteger(value) || value < 0) throw new WorkflowError('草图版本无效');
      } else if (typeof value !== 'string' || value.length > (key === 'repairKey' ? MAX_PAYLOAD_SIZE : 4000)) throw new WorkflowError('专项续作字段无效');
    }
    if (payload.action.startsWith('v2-') && (!context.planRef || !Number.isSafeInteger(context.reviewVersion))) throw new WorkflowError('专项续作缺少草图来源');
    if (payload.action === 'stage4-style-source') {
      if (typeof context.keywords !== 'string' || context.keywords.length > 120 || context.keywords !== context.keywords.trim()
        || /[\r\n]/u.test(context.keywords)) throw new WorkflowError('风格关键词无效');
    } else if (payload.action.startsWith('stage4-') && !context.proposalPath) throw new WorkflowError('专项续作缺少风格方案');
    if (payload.action === 'stage3-entity-deletion' && !context.token) throw new WorkflowError('专项续作缺少审阅令牌');
    if (payload.action === 'entity-revision' && !context.linkToken) throw new WorkflowError('专项续作缺少实体令牌');
    if (payload.action === 'module-repair' && (!KEY.test(context.repairKey ?? '') || context.batchId === '')) {
      throw new WorkflowError('返修续作缺少有效的工作项版本或批次');
    }
    if (['review-reset', 'review-reopen', 'draft-reset', 'draft-discard'].includes(payload.action)
      && !context.reviewId?.trim()) throw new WorkflowError('重置续作缺少审阅身份');
    if (payload.action === 'stage-reset' && (!context.targetStage || !/^\d+$/u.test(context.revision))) {
      throw new WorkflowError('阶段重置续作缺少目标或工作项版本');
    }
    return;
  }
  const allowed = payload.linkToken ? ['linkToken'] : ['requestId', 'platformId', 'stageId', 'visualStage'];
  if (Object.keys(payload).some((key) => !allowed.includes(key))
    || (!payload.linkToken && !UUID.test(payload.requestId ?? ''))
    || Object.values(payload).some((value) => typeof value !== 'string' || !value.trim() || value.length > 4096)) {
    throw new WorkflowError('续作参数不能包含对话或指令正文');
  }
}

/** 返回界面需要的状态，领取凭据和内部指令不随只读查询暴露。 */
function present(current, entry) {
  // 仅告知用户操作的消息没有可领取的工作，送达后也不能提示模型继续执行。
  const summary = activeSummaries.get(entry.id) || sourceSummary(current, entry) || taskSummary(entry);
  return { projectPath: current.repo, workItemPath: current.workItemPath, requestId: entry.id, status: entry.status,
    ...(entry.intent === 'notice' && { noticeOnly: true }),
    message: entry.intent === 'notice' ? summary || '操作通知已送达。' : continuationMessage(summary, entry.id),
    ...(entry.detail && { detail: entry.detail }), ...(entry.receipt && { receipt: entry.receipt }) };
}

/** 精确查找工作项内的随机请求，避免使用其他工作项的请求身份。 */
function findRequest(state, requestId) {
  if (!UUID.test(requestId ?? '')) throw new WorkflowError('交接请求标识无效');
  const entry = state.requests.find((item) => item.id === requestId);
  if (!entry) throw new WorkflowError('交接请求不存在', 'NOT_FOUND');
  return entry;
}

/** 已确认的卡片重开时可通过同一来源恢复原请求，读取不会创建交接。 */
function sourceKey(current, node, intent, reference) {
  return recordKey(repositoryIdentity(current.repo), fileIdentityKey(current.repo, current.workItemPath), node, intent,
    fileIdentityKey(current.repo, reference.path));
}

/** 仅在 Windows 上忽略项目路径大小写，其他平台保留文件系统身份。 */
function repositoryIdentity(repo) {
  return process.platform === 'win32' ? repo.toLowerCase() : repo;
}

/** 只读取当前审阅来源已有的交接，历史记录保持可查看。 */
export function readWorkshopContinuationForSource(projectPath, { workItemPath, node, intent, source }) {
  const current = context(projectPath, workItemPath);
  const { reference } = verifySource(current, source);
  const key = sourceKey(current, node, intent, reference);
  const entry = loadState(stateDirectory()).requests.find((item) => item.key === key);
  return entry ? present(current, entry) : undefined;
}

/** 只接受卡片身份，消息正文由服务端生成，不转发原因、附件或用户输入的指令。 */
export async function prepareWorkshopRepair(root, { workItemPath, repairKey, batchId, ...extra }, signal) {
  if (Object.keys(extra).length || typeof workItemPath !== 'string' || typeof repairKey !== 'string' || !KEY.test(repairKey)
    || (batchId !== undefined && (typeof batchId !== 'string' || !batchId.trim()))) throw new WorkflowError('返修参数无效');
  const current = context(root, workItemPath);
  const repair = verifyModuleRepair(root, current.workItemPath, current.work, repairKey, batchId);
  const target = [repair.workItemId, repair.visualStage, batchId].filter(Boolean).join(' · ');
  // 同一轮概览和详情共享请求，发生实质变化后由新版本生成另一份交接。
  const workshopContinuation = await registerWorkshopContinuation(root, {
    workItemPath: current.workItemPath, node: ['scene-production', repair.visualStage || '', 'module-repair'].join('/'),
    intent: 'task', payload: { action: 'module-repair', context: { repairKey, ...(batchId && { batchId }) } },
    summary: '请继续返修工作项「' + target + '」，按本轮意见修改、验证并重新送审。若已在处理或已有新稿，请告知进度，无需重复执行。',
    instruction: ACTION_INSTRUCTIONS['module-repair'],
  }, signal);
  return { workItemPath: current.workItemPath, repairKey, ...(batchId && { batchId }), workshopContinuation };
}

/** 登记后仍可能换稿，投递与首次领取时都核对原批次，已领取后的进度更新不打断同一执行者。 */
function verifyRepairRequest(current, entry) {
  if (entry.payload?.action !== 'module-repair') return;
  const { repairKey, batchId } = entry.payload.context;
  verifyModuleRepair(current.repo, current.workItemPath, current.work, repairKey, batchId);
}

/** 仅由可信服务端在保存决定或登记请求后注册，同一来源的重复操作沿用原请求。 */
export async function registerWorkshopContinuation(projectPath, { workItemPath, node, intent, source, payload, dedupeKey, summary, instruction }, signal) {
  if (workItemPath === '@project' && (intent !== 'notice' || !['draft-reset', 'draft-discard'].includes(payload?.action))) {
    throw new WorkflowError('项目级草稿只允许登记操作通知');
  }
  const initial = context(projectPath, workItemPath);
  if (typeof node !== 'string' || !node.trim() || node.length > 200 || typeof intent !== 'string' || !intent.trim() || intent.length > 100
    || typeof instruction !== 'string' || !instruction.trim() || instruction.length > 4000
    || (summary !== undefined && (typeof summary !== 'string' || !summary.trim() || summary.length > 8000))
    || (dedupeKey !== undefined && (source || typeof dedupeKey !== 'string' || !dedupeKey.trim() || dedupeKey.length > MAX_PAYLOAD_SIZE))
    || Boolean(source) === (payload !== undefined)) throw new WorkflowError('交接范围或动作无效');
  let payloadText;
  if (payload !== undefined) {
    // 对话正文由消息本身承载，续作账本只接收恢复所需的结构化参数。
    validatePayload(payload);
    try { payloadText = JSON.stringify(payload); } catch { throw new WorkflowError('交接内容不是有效 JSON'); }
    if (typeof payloadText !== 'string' || Buffer.byteLength(payloadText) > MAX_PAYLOAD_SIZE) throw new WorkflowError('交接内容无效或过大');
  }
  const directory = stateDirectory(true);
  return withWorkLock(directory, 'continuations', async () => {
    signal?.throwIfAborted();
    const current = context(initial.repo, initial.workItemPath);
    const reference = source && verifySource(current, source, { node, intent, source }).reference;
    const key = reference ? sourceKey(current, node, intent, reference)
      : recordKey(repositoryIdentity(current.repo), fileIdentityKey(current.repo, current.workItemPath),
        node, intent, dedupeKey);
    const state = loadState(directory);
    // 无独立请求编号的专项操作直接核对原参数，账本里不另存一份正文。
    let entry = state.requests.find((item) => item.key === key && (reference || dedupeKey || JSON.stringify(item.payload) === payloadText));
    if (!entry) {
      entry = { id: randomUUID(), key, repo: current.repo, workItemPath: current.workItemPath, workItemId: current.work.workItemId,
        node, intent, ...(reference ? { source: reference } : { payload: JSON.parse(payloadText) }),
        status: 'registered', createdAt: new Date().toISOString() };
      state.requests.push(entry);
      signal?.throwIfAborted();
      await saveState(directory, state);
    }
    if (summary && !['opened', 'completed'].includes(entry.status)) activeSummaries.set(entry.id, summary);
    return present(current, entry);
  }, { name: 'registerWorkshopContinuation', signal });
}

/** 查询可反复执行，不改变发送状态或领取所有者。 */
export function readWorkshopContinuation(projectPath, { workItemPath, requestId }) {
  const current = context(projectPath, workItemPath);
  const entry = findRequest(loadState(stateDirectory()), requestId);
  validateScope(current, entry);
  return present(current, entry);
}

/** 仅随机身份不足以覆盖已显式指定的项目和工作项范围。 */
function validateScope(current, entry) {
  if (current.repo !== entry.repo || current.workItemPath !== entry.workItemPath || current.work.workItemId !== entry.workItemId) {
    throw new WorkflowError('交接请求不属于当前工作项');
  }
}

/** 等待项目写入完成期间不占用全局账本。预读只用于定位锁，决定和状态始终在锁内重新核验。 */
async function mutate(projectPath, args, signal, name, change) {
  signal?.throwIfAborted();
  const directory = stateDirectory(true);
  const initial = findRequest(loadState(directory), args.requestId);
  /** 工作项锁在外、全局账本锁在内，不能用预读快照覆盖其他项目刚提交的状态。 */
  function commit() {
    return withWorkLock(directory, 'continuations', async () => {
      const state = loadState(directory);
      const entry = findRequest(state, args.requestId);
      if (entry.repo !== initial.repo || entry.workItemPath !== initial.workItemPath
        || entry.workItemId !== initial.workItemId || entry.key !== initial.key || (entry.source && !initial.source)) {
        throw new WorkflowError('交接请求的工作项或来源已变化');
      }
      const current = context(entry.repo, entry.workItemPath);
      validateScope(current, entry);
      if (projectPath !== undefined || args.workItemPath !== undefined) {
        if (!projectPath || !args.workItemPath) throw new WorkflowError('项目和工作项须同时提供');
        validateScope(context(projectPath, args.workItemPath), entry);
      }
      const extra = await change(current, entry);
      signal?.throwIfAborted();
      await saveState(directory, state);
      return { ...present(current, entry), ...extra };
    }, { name, signal });
  }
  // 返修按钮生成的任务没有 source，仍须串行核验原退回依据与新卡，避免重置在两次读取之间换轮。
  return initial.source || initial.payload?.action === 'module-repair'
    ? withWorkLock(initial.repo, initial.workItemPath, commit, { name, signal }) : commit();
}

/** 联动刷新可能写入产品或技术决定，先拒绝错误的领取凭据。正式切换来源时仍须在锁内复验。 */
export function checkProjectContinuation(projectPath, workItemPath, previous) {
  const current = context(projectPath, previous.workItemPath);
  const entry = findRequest(loadState(stateDirectory()), previous.requestId);
  validateScope(current, entry);
  if (!UUID.test(previous.claimId ?? '') || entry.claimId !== previous.claimId
    || repoPath(current.repo, workItemPath).relative !== current.workItemPath) {
    throw new WorkflowError('请使用本项目原确认的领取凭据同步方案');
  }
}

/** 只有本轮已确认的上游决定能接续其联动项。沿用原领取，不把已批卡当作新待审回执。 */
export function resumeInheritedProject(panel, previous, signal) {
  return mutate(panel.projectPath, previous, signal, 'resumeInheritedProject', (current, entry) => {
    if (entry.status !== 'running' || entry.intent !== 'advance' || !entry.source || !UUID.test(previous.claimId ?? '')
      || entry.claimId !== previous.claimId || current.workItemPath !== panel.workItemPath
      || current.work.workItemType !== 'PROJECT') throw new WorkflowError('请使用本次上游确认的领取凭据');
    verifySource(current, entry.source, entry);
    const node = [current.work.stageId, '', panel.reviewKind].join('/');
    const { record, reference } = verifySource(current, panel.decisionRef, { ...entry, node, source: panel.decisionRef });
    if (!record.inheritedFrom || ![1, 2, 3].includes(record.stage) || STAGES[record.stage - 1] !== current.work.stageId) {
      throw new WorkflowError('交接目标不是本轮联动确认');
    }
    /** 分组可并行核对，定稿和技术方案须沿真实决定引用回查原领取来源。 */
    function dependsOnSource(ref, depth) {
      if (!ref || depth > 8) return false;
      if (ref.path === entry.source.path) return true;
      const { basis, workItemId, decision } = verifySource(current, ref).record;
      if (workItemId !== current.work.workItemId || decision !== 'APPROVED') return false;
      // 游戏技术方案绑定阶段规格路径，经已核验的阶段记录追溯到本轮试玩和产品分组。
      const product = current.work.gameStageRefs?.[2];
      const playtest = product && basis?.productStagePath === product.path
        ? verifySource(current, product).record.approval?.cardDecisionRef : undefined;
      return [playtest, basis?.initialDecisionRef, basis?.prdDecisionRef, basis?.gddDecisionRef, basis?.monetizationRef, basis?.positioningRef,
        basis?.cameraDecisionRef, ...Object.values(basis?.sectionDecisions ?? {})]
        .some(parent => dependsOnSource(parent, depth + 1));
    }
    if (!dependsOnSource(reference, 0)) throw new WorkflowError('联动确认未引用本次领取的上游决定');
    // 同阶段保留原领取来源以便接续其他分组。只有进入技术方案后才切换来源，供阶段 4 继续使用。
    if (record.stage === 3) {
      entry.source = reference;
      entry.node = node;
      entry.key = sourceKey(current, node, entry.intent, reference);
      activeSummaries.delete(entry.id);
    }
    return { instruction: continuationInstruction({ ...entry, node }, current.work, record) };
  });
}

/** 路线同步沿用原领取者和编号。落盘后即使响应丢失，重试也只能绑定同一份最终决定。 */
export function resumeRouteContinuation(panel, previous, signal) {
  return mutate(panel.projectPath, previous, signal, 'resumeRouteContinuation', (current, entry) => {
    if (entry.status !== 'running' || !entry.source || !UUID.test(previous.claimId ?? '')
      || entry.claimId !== previous.claimId || current.workItemPath !== panel.workItemPath
      || !entry.node.endsWith('/technical-plan')) throw new WorkflowError('请使用原路线确认的领取凭据同步方案');
    const { record, reference } = verifySource(current, panel.decisionRef, { ...entry, intent: 'advance', source: panel.decisionRef });
    const expected = entry.intent === 'advance' ? reference : record.routeSelectionRef;
    if (!record.routeSelectionRef || entry.source.path !== expected.path) {
      throw new WorkflowError('同步结果与原路线决定不符');
    }
    entry.source = reference;
    entry.intent = 'advance';
    entry.key = sourceKey(current, entry.node, entry.intent, reference);
    activeSummaries.delete(entry.id);
    return { instruction: continuationInstruction(entry, current.work, record) };
  });
}

/** 抢占一次发送权限，结果不确定时禁止其他窗口再次发送。 */
export function beginWorkshopContinuationDelivery(projectPath, args, signal) {
  return mutate(projectPath, args, signal, 'beginWorkshopContinuationDelivery', (current, entry) => {
    if (!['registered', 'blocked'].includes(entry.status)) return { canSend: false };
    verifyRepairRequest(current, entry);
    if (entry.source) verifySource(current, entry.source, entry);
    // 明确阻断后的用户重试开启新一轮领取，但沿用原请求身份防止重复执行。
    if (entry.claimId) (entry.revokedClaims ??= []).push(entry.claimId);
    delete entry.claimId;
    delete entry.detail;
    entry.deliveryId = randomUUID();
    entry.status = 'delivering';
    return { canSend: true, deliveryId: entry.deliveryId };
  });
}

/** 通知在宿主确认接收时结束。超时和迟到回执走同一结算规则，不生成无人能领取的等待任务。 */
function settleDelivery(entry, result) {
  if (entry.intent === 'notice' && result === 'sent') {
    entry.status = 'completed';
    trimFinished(entry);
    return;
  }
  entry.status = { sent: 'waiting', failed: 'registered', unknown: 'delivery-unknown' }[result];
}

/** 只有发送方可结算本次尝试，未知结果继续等待领取或外部确定证据。 */
export function finishWorkshopContinuationDelivery(projectPath, args, signal) {
  return mutate(projectPath, args, signal, 'finishWorkshopContinuationDelivery', (_current, entry) => {
    if (!UUID.test(args.deliveryId ?? '') || args.deliveryId !== entry.deliveryId) throw new WorkflowError('交接发送凭据无效');
    if (!['sent', 'failed', 'unknown'].includes(args.result)) throw new WorkflowError('交接发送结果无效');
    // 领取可能先于宿主回执，此时保留运行状态且仍允许相同发送方安全收尾。
    if (entry.status !== 'delivering') {
      if ((entry.status === 'waiting' && args.result === 'sent') || (entry.status === 'delivery-unknown' && args.result === 'unknown')
        || (entry.status === 'registered' && args.result === 'failed')) return {};
      if (['running', 'review-ready', 'opened', 'blocked', 'completed'].includes(entry.status)) return {};
      throw new WorkflowError('交接发送状态已变化');
    }
    settleDelivery(entry, args.result);
    // 拒收回执也可能丢失，保留本次凭据供幂等结算，下一次领取会生成新凭据。
    return {};
  });
}

/** 宿主能提供确定回执时才修复中断的发送，无法核实时继续等待领取。 */
export function reconcileWorkshopContinuationDelivery(projectPath, args, { verifyDelivery } = {}, signal) {
  return mutate(projectPath, args, signal, 'reconcileWorkshopContinuationDelivery', async (current, entry) => {
    if (typeof verifyDelivery !== 'function') throw new WorkflowError('缺少可核实的交接发送结果');
    const result = await verifyDelivery({ current, entry, deliveryId: entry.deliveryId });
    if (!['sent', 'failed', 'unknown'].includes(result)) throw new WorkflowError('无法核实交接发送结果');
    if (!['delivering', 'delivery-unknown'].includes(entry.status)) {
      if ((entry.status === 'waiting' && result !== 'sent') || (entry.status === 'registered' && result !== 'failed')) {
        throw new WorkflowError('交接发送状态已变化');
      }
      return {};
    }
    settleDelivery(entry, result);
    return {};
  });
}

/** 仅接受持有原发送凭据的宿主回填明确结果，普通查询和超时都不能授权重发。 */
export function reconcileHostDelivery(projectPath, args, signal) {
  return reconcileWorkshopContinuationDelivery(projectPath, args, {
    verifyDelivery: ({ deliveryId }) => {
      if (!UUID.test(args.deliveryId ?? '') || args.deliveryId !== deliveryId) throw new WorkflowError('交接发送凭据无效');
      if (!['sent', 'failed'].includes(args.result)) throw new WorkflowError('须提供宿主确定的发送结果');
      return args.result;
    },
  }, signal);
}

/** 模型领取时核对真实依据；同一领取凭据重试可恢复，其他领取者不能重复执行。 */
export function claimWorkshopContinuation(projectPath, args, signal) {
  return mutate(projectPath, args, signal, 'claimWorkshopContinuation', (current, entry) => {
    if (entry.intent === 'notice') return { claimed: false };
    // 调用方必须在首次请求前持有凭据，否则响应丢失便无法安全地证明领取身份。
    if (typeof args.claimId !== 'string' || !UUID.test(args.claimId)
      || args.claimId === entry.id || args.claimId === entry.deliveryId || entry.revokedClaims?.includes(args.claimId)) {
      throw new WorkflowError('交接领取凭据无效，请预先生成并保存独立的随机 UUIDv4');
    }
    const resume = entry.status === 'running' && args.claimId === entry.claimId;
    if (!resume && !['registered', 'delivering', 'delivery-unknown', 'waiting'].includes(entry.status)) return { claimed: false };
    if (!resume) verifyRepairRequest(current, entry);
    // 同阶段可以多次重置，较早的消息即使迟到也不能把旧原因应用到新一轮。
    if (!resume && entry.payload?.action === 'stage-reset' && entry.payload.context.revision !== String(current.work.revision)) {
      throw new WorkflowError('工作项已换版，请核对最新的阶段重置记录');
    }
    const record = entry.source && verifySource(current, entry.source, entry).record;
    entry.claimId = args.claimId;
    entry.status = 'running';
    return { claimed: true, claimId: entry.claimId, node: entry.node, intent: entry.intent,
      ...(entry.source && { source: entry.source }), ...(entry.payload !== undefined && { payload: entry.payload }), instruction: continuationInstruction(entry, current.work, record) };
  });
}

/** 受信服务端核对新卡或完成证据，聊天文本本身不能充当送审回执。 */
export function recordWorkshopContinuation(projectPath, args, { verifyReceipt } = {}, signal) {
  return mutate(projectPath, args, signal, 'recordWorkshopContinuation', async (current, entry) => {
    if (!UUID.test(args.claimId ?? '') || args.claimId !== entry.claimId) throw new WorkflowError('交接领取凭据无效');
    if (!['blocked', 'review-ready', 'completed'].includes(args.status)) throw new WorkflowError('交接回执状态无效');
    const repeat = entry.status === 'review-ready' && args.status === entry.status;
    if (!repeat && entry.status !== 'running') {
      if (entry.status === args.status) return {};
      throw new WorkflowError('交接已结束或正在等待打开新卡');
    }
    if (args.status === 'blocked') {
      if (typeof args.detail !== 'string' || !args.detail.trim() || args.detail.length > 1000) throw new WorkflowError('阻断时须说明实际缺项');
      entry.detail = args.detail.trim();
    } else {
      if (repeat && ['node', 'workItemPath', 'reviewId', 'reviewVersion'].some((key) => args.receipt?.[key] !== entry.receipt[key])) {
        throw new WorkflowError('此续作已绑定另一张审阅卡或版本');
      }
      // 交接路由需要区分同一节点下的母稿与内容图集。只传锁内回读并核验过的决定，不采信调用者填写的来源类别。
      const sourceDecision = entry.source && verifySource(current, entry.source, entry,
        args.status === 'review-ready' ? args.receipt : undefined).record;
      if (typeof verifyReceipt !== 'function' || !(await verifyReceipt({ current, entry, status: args.status, receipt: args.receipt, sourceDecision }))) {
        throw new WorkflowError('尚未核实下一张审阅卡或完成证据');
      }
      // 阶段 7、8 在本轮结束时由上面的控制器核验完成状态，没有下一张卡就不要求调用方虚构打开回执。
      if (args.status === 'review-ready' || args.receipt !== undefined) {
        if (!args.receipt || typeof args.receipt !== 'object' || Array.isArray(args.receipt)) throw new WorkflowError('交接回执无效');
        if (!repeat) entry.receipt = args.receipt;
      }
    }
    entry.status = args.status;
    if (entry.status === 'completed') trimFinished(entry);
    return {};
  });
}

/** 新卡完成初始化后，由宿主校验绑定关系再登记打开回执。 */
export function ackWorkshopContinuationOpened(projectPath, args, { verifyOpened } = {}, signal) {
  return mutate(projectPath, args, signal, 'ackWorkshopContinuationOpened', async (current, entry) => {
    if (entry.status === 'opened') return {};
    if (entry.status !== 'review-ready' || typeof verifyOpened !== 'function'
      || !(await verifyOpened({ current, entry, receipt: entry.receipt, receiptId: args.receiptId }))) {
      throw new WorkflowError('尚未核实新审阅卡已打开');
    }
    if (entry.source) verifySource(current, entry.source, entry, entry.receipt);
    if (entry.receipt.reviewVersion && entry.intent !== 'revise') {
      assertPendingContinuationTarget(context(current.repo, entry.receipt.workItemPath), entry.receipt);
    }
    entry.status = 'opened';
    trimFinished(entry);
    return {};
  });
}

/** 结束后只保留短期去重与实际回执，不再保留一次性指令及输入。 */
function trimFinished(entry) {
  activeSummaries.delete(entry.id);
  delete entry.source;
  delete entry.payload;
  delete entry.summary;
  delete entry.instruction;
  delete entry.revokedClaims;
  entry.terminalAt = new Date().toISOString();
}

const identity = {
  projectPath: { type: 'string', description: '原项目绝对路径。' },
  workItemPath: { type: 'string', description: '项目内工作项相对路径。' },
  requestId: { type: 'string', pattern: UUID.source, description: '原交接请求标识。' },
};

/** 工作流工具定义集中声明，注册入口只供服务端在真实决定后调用。 */
export const workshopContinuationTools = [
  ['read_workshop_continuation', '读取交接状态', {}, [], true],
  ['begin_workshop_continuation_delivery', '开始发送交接', {}, [], true],
  ['finish_workshop_continuation_delivery', '记录交接发送结果', { deliveryId: { type: 'string', pattern: UUID.source }, result: { enum: ['sent', 'failed', 'unknown'] } }, ['deliveryId', 'result'], true],
  ['reconcile_workshop_continuation_delivery', '凭原发送凭据核实宿主的确定投递结果', { deliveryId: { type: 'string', pattern: UUID.source }, result: { enum: ['sent', 'failed'] } }, ['deliveryId', 'result'], true],
  ['claim_workshop_continuation', '领取工坊交接', { claimId: { type: 'string', pattern: UUID.source,
    description: '首次调用前必须生成并私下保存独立的随机 UUIDv4，响应丢失时原样重试，不能使用请求编号。' } }, ['claimId'], false],
  ['record_workshop_continuation', '登记工坊交接结果', { claimId: { type: 'string', pattern: UUID.source }, status: { enum: ['blocked', 'review-ready', 'completed'] }, detail: { type: 'string', maxLength: 1000 }, receipt: { type: 'object' } }, ['claimId', 'status'], false],
  ['ack_workshop_continuation_opened', '确认审阅卡已打开', { receiptId: { type: 'string', pattern: UUID.source } }, ['receiptId'], true],
].map(([name, title, fields, required, appOnly]) => ({
  name, title, description: title,
  inputSchema: { type: 'object', properties: { ...identity, ...fields },
    required: [...(name === 'claim_workshop_continuation' ? ['requestId'] : Object.keys(identity)), ...required], additionalProperties: false },
  ...(appOnly ? { _meta: { ui: { visibility: ['app'] } } } : {}),
}));
