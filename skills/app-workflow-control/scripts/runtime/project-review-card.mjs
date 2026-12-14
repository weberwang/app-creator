import { inspectStageHistory } from './app-workshop-state.mjs';
import { prepareRecheck } from './workshop-recheck.mjs';
import { recordWorkshopHistory } from './workshop-history.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { issueProjectReviewToken, readWorkshopReviewToken } from './workshop-review-tokens.mjs';
import { checkedInlineText, inlineReviewRef, readReviewSlot, reviewLocation, saveReviewSlot } from './project-review-storage.mjs';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { STAGES, STAGE2_MONETIZATION_OPTIONS, VERSION } from './constants.mjs';
import { isGameProject } from './game-project.mjs';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { loadWork } from './workflow.mjs';
import { pruneSupersededReviews } from './project-review-cleanup.mjs';
import { progressCleanup } from './workflow-cleanup.mjs';
import { createWorkshopMarkdownRenderer, renderWorkshopMarkdown, workshopMarkdownLabel } from './app-workshop-markdown.mjs';
import { gamePlaytestHtml } from './game-playtest-prototype.mjs';
import { GDD_FINAL_REVIEW, PRD_FINAL_REVIEW, PRODUCT_REVIEW_TITLES, productFinalSections, productReviewSource } from './product-spec-review.mjs';
import { assertProjectReviewDiagram, readProjectReviewDiagram } from './project-review-diagram.mjs';
import { currentProductReview, inspectProductStage } from './product-stage-gates.mjs';
import { assertProjectGrilling } from './project-grilling.mjs';

const TOKEN = /^[A-Za-z0-9_-]{32}$/;
const DECISIONS = ['APPROVED', 'REJECTED'];
const MAX_TEXT_BYTES = 64 * 1024;
const MAX_FEEDBACK_LENGTH = 4000;
export const FOUNDATION_STYLE_REVIEW_DIRECTORY = 'stage4-style-reviews';

/** 项目审阅槽的实际目录及对应的工作流阶段。 */
const PROJECT_REVIEW_SLOTS = [
  { stage: 1, directory: 'stage1-concept-reviews', prefix: '', title: '立项构想', kind: undefined },
  { stage: 1, directory: 'stage1-concept-reviews', prefix: 'critical-decisions-', title: '立项关键决定', kind: 'critical-decisions' },
  { stage: 2, directory: 'stage2-reviews', prefix: 'monetization-', title: '盈利模式', kind: 'monetization' },
  ...Object.entries(PRODUCT_REVIEW_TITLES).map(([kind, title]) => ({ stage: 2, directory: 'stage2-reviews', prefix: `${kind}-`, title, kind })),
  { stage: 2, directory: 'stage2-reviews', prefix: 'core-loop-', title: '核心循环试玩', kind: 'core-loop' },
  { stage: 3, directory: 'stage3-reviews', prefix: 'technical-plan-', title: '技术方案', kind: 'technical-plan' },
  { stage: 4, directory: FOUNDATION_STYLE_REVIEW_DIRECTORY, prefix: 'global-style-', title: '全局视觉方向', kind: 'global-style' },
];

/** 末项只使用同一份产品文档中仍有效且已通过的逐项决定。 */
export function productSectionDecisionRefs(results, finalKind, path) {
  const entries = Object.keys(productFinalSections(finalKind)).map((kind) => {
    const row = results.find((item) => item.kind === kind && item.productPath === path && item.decision === 'APPROVED' && item.productCurrent);
    return [kind, row?.reviewRef];
  });
  if (entries.every(([, ref]) => ref)) return Object.fromEntries(entries);
}

/** 从阶段 2 读取当前产品定稿的持续游玩设计决定，试玩使用此版本。 */
export function currentGddDecisionRef(results) {
  return results.find((row) => row.kind === GDD_FINAL_REVIEW && row.productCurrent && row.decision === 'APPROVED')?.reviewRef;
}

/** 展示和读取由模型触发，决定只能由卡片以对应令牌提交。 */
export function projectReviewTools({ show, read, submit, ui, title, description, fields, required, options, selectionDetails, beforeProposal }) {
  const targetSchema = {
    type: 'object',
    required: ['workItemPath', ...required],
    additionalProperties: false,
    properties: {
      projectPath: { type: 'string', description: '项目绝对路径，缺省使用当前工作目录。' },
      workItemPath: { type: 'string', description: '当前阶段工作项的项目相对路径。' },
      ...fields,
    },
  };
  return [
    { name: show, title: `展示${title}`, description,
      inputSchema: beforeProposal ? { ...targetSchema, required: ['workItemPath'] } : targetSchema, _meta: { ui } },
    { name: read, title: `读取${title}结果`, description: '读取当前卡片的用户决定，确认时返回可用于 game-stage 的 approval。',
      inputSchema: targetSchema, annotations: { readOnlyHint: true } },
    { name: submit, title: `提交${title}决定`, description: '记录用户在卡片中提交的确认或修改意见。',
      inputSchema: {
        type: 'object', required: ['token', 'decision'], additionalProperties: false,
        properties: {
          token: { type: 'string', pattern: TOKEN.source },
          decision: { type: 'string', enum: DECISIONS },
          feedback: { type: 'string', maxLength: MAX_FEEDBACK_LENGTH },
          ...(options ? { selectedId: { type: 'string',
            ...(Array.isArray(options) ? { enum: options.map(({ id }) => id) } : {}) } } : {}),
          ...(selectionDetails ? { selectionDetails: selectionDetails.schema } : {}),
        },
      }, _meta: { ui: { visibility: ['app'] } } },
  ];
}

/** 使用实际文件字节计算绑定身份。 */
function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 一次遍历核对本轮所有可重置决定，只保留命中的路径，不缓存其他工作项的正文。 */
function consumedDecisions(repo, workItemPath, paths) {
  const used = new Set();
  if (!paths.size) return used;
  try {
    const directory = repoPath(repo, '.workflow-control/work-items').absolute;
    if (!existsSync(directory)) return used;
    const info = lstatSync(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) return paths;
    const files = readdirSync(directory);
    if (files.length > 1000) return paths;
    const owner = fileIdentityKey(repo, workItemPath);
    for (const name of files) {
      if (!name.endsWith('.json')) continue;
      const path = `.workflow-control/work-items/${name}`;
      if (fileIdentityKey(repo, path) === owner) continue;
      const file = repoPath(repo, path).absolute;
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024) return paths;
      const text = readFileSync(file, 'utf8');
      const item = JSON.parse(text);
      // 项目级依赖冻结所有决定，单条引用只影响对应的审阅。
      if (item?.gameProjectRef?.path === workItemPath) return paths;
      for (const decisionPath of paths) {
        if (!used.has(decisionPath) && (text.includes(decisionPath) || item?.foundationVisualRef?.path === decisionPath)) used.add(decisionPath);
      }
      if (used.size === paths.size) break;
    }
  } catch {
    // 目录或任一工作项无法安全核实，不能把未查明的引用当作可重置。
    return paths;
  }
  return used;
}

/** 构想与关键决定一起被重置时，必须先取得新一轮构想决定。 */
function waitingForConcept(slot, rows) {
  return slot?.reviewReset && !rows.some((row) => row.phaseId === STAGES[0] && !row.kind
    && row.currentDecision && row.decision === 'APPROVED');
}

/** 从单个证据轮次只读投影真实审阅槽。 */
function projectReviewResultsAtRoot(repo, workItemPath, work) {
  if (!work?.evidenceRoot || !['PROJECT', 'FOUNDATION'].includes(work.workItemType)) return [];
  const root = projectRoot(repo);
  const source = repoPath(root, workItemPath, '工作项路径').relative;
  const evidenceRoot = repoPath(root, projectReviewRoot(work, work.workItemType === 'FOUNDATION' ? 4 : 0), '证据目录').relative;
  const workKey = digest(fileIdentityKey(root, source));
  const results = [];
  const cache = new Map();
  const documents = new Map();
  for (const item of PROJECT_REVIEW_SLOTS) {
    if ((item.stage === 4) !== (work.workItemType === 'FOUNDATION')) continue;
    const location = reviewLocation(`${evidenceRoot}/${item.directory}`, workKey, item.stage, item.kind);
    const path = location.path + (location.key ? '#' + location.key : '');
    try {
      const slot = readReviewSlot(root, location, cache);
      if (!slot) continue;
      if (slot.schemaVersion !== VERSION || slot.workItemId !== work.workItemId || slot.projectId !== work.projectId
        || slot.stack !== work.stack || typeof slot.generation !== 'string') continue;
      const phaseId = STAGES[item.stage - 1];
      // 已重置的阶段可能仍保留原卡文件，不能据此显示旧决定或拼装新一轮 PRD。
      const reset = work.transitionHistory?.findLast((row) => !row.recheckStage && row.resetProductStages?.includes(phaseId));
      if (reset && !(slot.revision >= reset.revision)) continue;
      const active = work.stageId === phaseId && work.globalState !== 'COMPLETE'
        && (item.stage === 4 || slot.revision === work.revision - Number(work.globalState === 'BLOCKED'));
      let decision = 'PENDING';
      let record;
      if (slot.decisionRef) {
        const file = reviewFile(root, slot.decisionRef.path, '审阅结果');
        if (file.ref.sha256 !== slot.decisionRef.sha256) continue;
        record = JSON.parse(file.bytes);
        const targetRef = slot.prototypeRef ?? slot.conceptRef ?? slot.reviewRef;
        const reviewRef = slot.prototypeRef ? slot.reviewRef : undefined;
        if (record.schemaVersion !== VERSION || record.stage !== item.stage || record.kind !== item.kind
          || record.workItemId !== work.workItemId || record.projectId !== work.projectId || record.stack !== work.stack
          || record.generation !== slot.generation || !DECISIONS.includes(record.decision)
          || !sameRef(record.targetRef, targetRef) || !sameRef(record.reviewRef, reviewRef)
          || !sameBasis(record.basis, slot.basis)
          || !/^codex-panel:[0-9a-f-]{36}$/.test(record.userMessageRef ?? '')) continue;
        decision = record.decision;
      }
      // 重新审阅保留原稿供新一轮读取，原决定不能用来推进新一轮。仅保留本阶段未变化的盈利选择。
      const renewal = work.transitionHistory?.findLast((row) => row.recheckStage && row.resetProductStages?.includes(phaseId));
      const priorRound = renewal && slot.revision < renewal.revision;
      const retainChoice = priorRound && renewal.recheckStage === phaseId && item.kind === 'monetization' && decision === 'APPROVED';
      let sourceChanged = false;
      let unavailable = false;
      const currentRefs = [];
      for (const ref of [slot.conceptRef, slot.reviewRef, slot.prototypeRef, slot.basis?.globalDataDraftRef].filter(Boolean)) {
        try {
          if (ref.inline) {
            checkedInlineText(ref, record ? record.inlineText : slot.inlineText);
            continue;
          }
          // 附带的 HTML 原型独立按文件摘要校验，不参与文档章节提取。
          const current = readReviewSource(root, ref.path, '审阅来源', ref === slot.prototypeRef ? undefined : item.kind, false, documents);
          currentRefs.push(current.ref);
          if (!sameRef(current.ref, ref)) sourceChanged = true;
        } catch { unavailable = sourceChanged = true; }
      }
      try { assertProjectReviewDiagram(root, slot.basis?.reviewDiagram); }
      catch {
        sourceChanged = true;
        // 图件变化后按当前章节重新解析引用，区分可重新送审与图件缺失。
        try {
          const current = readReviewSource(root, slot.reviewRef.path, '审阅来源', item.kind, true, documents);
          currentRefs.push(readProjectReviewDiagram(root, current.ref.path, current.text, item.kind)?.refs);
        } catch { unavailable = true; }
      }
      const materialChanged = sourceChanged;
      if (priorRound && !retainChoice) sourceChanged = true;
      if (active && Object.hasOwn(PRODUCT_REVIEW_TITLES, item.kind)) {
        // 盈利选择与章节一起冻结，不能把上一版章节带入新方案。
        const choice = results.find((row) => row.kind === 'monetization' && row.monetizationCurrent);
        if (!choice || !sameRef(choice.reviewRef, slot.basis?.monetizationRef)) sourceChanged = true;
      }
      if (active && productFinalSections(item.kind)
        && !sameBasis(slot.basis?.sectionDecisions, productSectionDecisionRefs(results, item.kind, slot.reviewRef?.path))) sourceChanged = true;
      if (active && item.kind === 'core-loop'
        && (!slot.basis?.gddDecisionRef || !sameRef(slot.basis.gddDecisionRef, currentGddDecisionRef(results)))) sourceChanged = true;
      const waiting = active && item.kind === 'critical-decisions' && waitingForConcept(slot, results);
      const consumed = !active || (item.stage === 4 && (work.globalVisualBaselineRef || work.foundationVisualRef)) || sourceChanged;
      const resettable = Boolean(slot.decisionRef) && !consumed;
      results.push({ id: `project:${digest(path)}`, title: item.title, phaseId, decision, ...(item.kind && { kind: item.kind }),
        // 仅内部重开逻辑使用来源和代次，展示接口不向客户端返回文件路径或内联原文。
        ...(sourceChanged && { sourceChanged }),
        recheckSource: {
          path: (slot.conceptRef ?? slot.reviewRef)?.path, prototypePath: slot.prototypeRef?.path,
          unavailable, materialChanged, currentRefs,
        },
        ...(active && !waiting && !sourceChanged && !slot.decisionRef && { pendingSource: {
          generation: slot.generation, path: (slot.conceptRef ?? slot.reviewRef)?.path, prototypePath: slot.prototypeRef?.path,
        } }),
        ...(item.stage <= 3 && { currentDecision: active && !sourceChanged && Boolean(slot.decisionRef) }),
        // 仅产品其他部分返工时，原盈利选择仍可作为新章节的依据。
        ...(item.kind === 'monetization' && { monetizationCurrent: decision === 'APPROVED' && !sourceChanged
          && STAGE2_MONETIZATION_OPTIONS.some(({ id }) => id === record.selectedId)
          && (active || Boolean((retainChoice || work.gameReturnReason) && work.stageId === phaseId)) }),
         ...(Object.hasOwn(PRODUCT_REVIEW_TITLES, item.kind) && { productPath: slot.reviewRef?.path, productCurrent: active && !sourceChanged }),
        ...(record?.userText ? { summary: record.userText } : {}),
        ...(record?.decision === 'REJECTED' ? { feedback: record.userText } : {}),
        ...(record?.selectedId ? { selectedId: record.selectedId } : {}),
        ...(slot.decisionRef ? { reviewRef: slot.decisionRef, userMessageRef: record.userMessageRef } : {}), resettable,
        ...(!resettable && { reason: waiting ? '请先重新确认立项构想。' : sourceChanged ? '审阅来源已发生变化。'
          : slot.decisionRef ? '该审阅已进入冻结或其他工作项的依据。' : '当前审阅尚无决定。' }),
        fingerprint: digest(JSON.stringify(slot)) });
    } catch { /* 损坏或无法核验的记录不投影为真实审阅。 */ }
  }
  const candidates = results.filter((row) => row.resettable);
  const used = consumedDecisions(root, source, new Set(candidates.map((row) => row.reviewRef.path)));
  for (const row of candidates) {
    if (!used.has(row.reviewRef.path)) continue;
    row.resettable = false;
    row.reason = '该审阅已进入冻结或其他工作项的依据。';
  }
  return results;
}

/** 工坊只读取当前有效轮次，数据返工时仍保留有效的原风格审阅。 */
export function listProjectWorkshopReviewResults(repo, workItemPath, work) {
  return projectReviewResultsAtRoot(repo, workItemPath, work);
}

/** 计划前仅接纳本工作项阶段 4 生成的普通审阅槽和决定文件。 */
export function assertPlanningStyleReviewFiles(repo, workItemPath, work, evidenceRoot) {
  const spec = PROJECT_REVIEW_SLOTS.find(({ stage }) => stage === 4);
  const directory = `${evidenceRoot}/${spec.directory}`;
  const source = repoPath(repo, workItemPath).relative;
  const slotName = `active-${spec.prefix}${digest(fileIdentityKey(repo, source))}.json`;
  const rejected = () => new WorkflowError(`拒绝复用身份未确认的阶段 4 风格审阅目录：${directory}`, 'ALREADY_EXISTS');
  if (fileIdentityKey(repo, evidenceRoot) !== fileIdentityKey(repo, projectReviewRoot(work, 4))
    || !projectReviewResultsAtRoot(repo, source, work).length) throw rejected();
  for (const entry of readdirSync(repoPath(repo, directory).absolute, { withFileTypes: true })) {
    if (!entry.isFile() || (entry.name !== slotName && !/^decision-[a-f0-9-]{36}\.json$/.test(entry.name))) throw rejected();
    if (entry.name === slotName) continue;
    const decision = readJson(repo, `${directory}/${entry.name}`, '阶段 4 风格决定');
    if (decision?.schemaVersion !== VERSION || decision.workItemId !== work.workItemId || decision.projectId !== work.projectId
      || decision.stack !== work.stack || decision.stage !== 4 || decision.kind !== spec.kind
      || !DECISIONS.includes(decision.decision) || !/^codex-panel:[0-9a-f-]{36}$/.test(decision.userMessageRef ?? '')) throw rejected();
  }
}

/** 汇总每份活动表的最终内容，避免同一阶段的多张审阅先后覆盖彼此。 */
export function planProjectSlotWrites(repo, workItemPath, work, rows, affected, resumed) {
  const root = projectRoot(repo);
  const workKey = digest(fileIdentityKey(root, repoPath(root, workItemPath).relative));
  const tables = new Map();
  for (const row of rows) {
    const reset = affected.has(row.id);
    const resume = resumed?.stageId === row.phaseId && (reset || !row.sourceChanged);
    if (!reset && !resume) continue;
    const spec = PROJECT_REVIEW_SLOTS.find((item) => STAGES[item.stage - 1] === row.phaseId
      && item.kind === row.kind && item.title === row.title);
    if (!spec) throw new WorkflowError('当前审阅不属于项目卡片');
    const directory = `${repoPath(root, projectReviewRoot(work, spec.stage)).relative}/${spec.directory}`;
    const location = reviewLocation(directory, workKey, spec.stage, spec.kind);
    const slot = readReviewSlot(root, location, tables);
    if (!slot || digest(JSON.stringify(slot)) !== row.fingerprint) throw new WorkflowError('审阅结果已变化，请重新预览');
    // 回到已通过阶段时，保留无依赖且来源未变的同组原决定，只重新绑定活动轮次。
    if (resume) slot.revision = resumed.revision;
    if (!reset) continue;
    const ref = slot.conceptRef ?? slot.reviewRef;
    if (ref?.inline) slot.inlineText = currentInlineText(root, slot, ref);
    // 预览和确认须计算出相同计划，旧轮次参与摘要使重复重置也不会复活旧令牌。
    slot.generation = digest('review-reset:' + row.fingerprint);
    slot.reviewReset = true;
    delete slot.decisionRef;
    delete slot.initialApprovalRef;
  }
  return [...tables].map(([path, value]) => {
    if (Buffer.byteLength(JSON.stringify(value, null, 2)) + 1 > 1024 * 1024) throw new WorkflowError('审阅状态超过大小上限');
    return { path, value };
  });
}

/** 工作项锁内仅重新开启所选审阅槽，保留其原决定文件与其他审阅。 */
export async function resetProjectWorkshopReview(repo, workItemPath, work, row) {
  const current = listProjectWorkshopReviewResults(repo, workItemPath, work).find(({ id }) => id === row?.id);
  if (!current || current.fingerprint !== row.fingerprint) throw new WorkflowError('审阅结果已变化，请重新预览');
  if (!current.resettable) throw new WorkflowError(current.reason || '当前审阅不能重置');
  const [{ path, value }] = planProjectSlotWrites(repo, workItemPath, work, [current], new Set([current.id]));
  await atomicWriteJson(repo, path, value);
  return { reset: true, id: current.id };
}

/** 用普通目录建立项目根身份，后续所有工件路径均限制在根内。 */
function projectRoot(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || !existsSync(path) || !lstatSync(path).isDirectory()) {
    throw new WorkflowError('项目路径必须为存在的绝对目录');
  }
  return realpathSync(path);
}

/** 原文和原型引用都来自同一次文件读取，只有需要在卡片展示的文本受字数限制。 */
function reviewFile(root, file, label, asText = false) {
  const { absolute, relative: path } = repoPath(root, file, label);
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new WorkflowError(`${label}不存在：${file}`, 'NOT_FOUND');
  if (asText && stat.size > MAX_TEXT_BYTES) throw new WorkflowError(`${label}须小于或等于 64 KiB`);
  const bytes = readFileSync(absolute);
  if (!bytes.length) throw new WorkflowError(`${label}不能为空`);
  const ref = { path, sha256: digest(bytes) };
  if (!asText) return { ref, bytes };
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new WorkflowError(`${label}必须使用 UTF-8 文本`);
  }
  if (!text.trim() || text.includes('\0') || bytes.length > MAX_TEXT_BYTES) {
    throw new WorkflowError(`${label}必须为非空 UTF-8 文本，且不超过 64 KiB`);
  }
  return { ref, text };
}

/** 按审阅类别读取全文或章节，保证发卡与证据失效判断使用同一来源。 */
function readReviewSource(root, path, label, kind, asText = false, documents) {
  if (!Object.hasOwn(PRODUCT_REVIEW_TITLES, kind)) return reviewFile(root, path, label, asText);
  // 同一次投影的分组使用同一份文档字节，各章节独立提取正文和摘要。
  const { ref, text } = documents?.get(path) ?? reviewFile(root, path, label, true);
  documents?.set(path, { ref, text });
  return productReviewSource(kind, text, ref);
}

/** 比较文件引用的规范化路径和版本摘要，缺失引用只与缺失匹配。 */
function sameRef(left, right) {
  return left?.inline === right?.inline && left?.path === right?.path && left?.sha256 === right?.sha256;
}

/** 提交后从决定恢复正文，不让活动表和令牌各保留一个副本。 */
function currentInlineText(root, slot, ref) {
  if (!slot.decisionRef) return checkedInlineText(ref, slot.inlineText);
  const file = reviewFile(root, slot.decisionRef.path, '审阅决定');
  if (!sameRef(file.ref, slot.decisionRef)) throw new WorkflowError('卡片审阅决定已变化');
  return checkedInlineText(ref, JSON.parse(file.bytes).inlineText);
}

/** 核对各阶段登记的固定依据，避免复用旧基线上的审阅。 */
function sameBasis(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** 前置选择和正式方案共用项目类型、阶段与完成状态检查。 */
function reviewWork(config, root, workItemPath, work = loadWork(root, workItemPath)) {
  if (!(config.acceptsWork ?? isGameProject)(work) || work.stageId !== STAGES[config.stage - 1] || work.globalState === 'COMPLETE') {
    throw new WorkflowError(config.stageError);
  }
  return work;
}

/** 只有实际方案才进入版本与审阅记录校验。 */
function loadTarget(config, root, workItemPath, args, restore = false, proposedWork) {
  const work = reviewWork(config, root, workItemPath, proposedWork);
  const layout = config.variant(args, { root, work });
  const directory = `${repoPath(root, projectReviewRoot(work, config.stage)).relative}/${config.directory}`;
  const location = reviewLocation(directory, digest(fileIdentityKey(root, workItemPath)), config.stage, layout.kind);
  if (layout.kind === 'critical-decisions' && waitingForConcept(readReviewSlot(root, location),
    projectReviewResultsAtRoot(root, workItemPath, work))) throw new WorkflowError('请先重新确认立项构想');
  const path = args[config.fileField];
  let body = config.textField && args[config.textField];
  // 读取和提交可按当前轮次恢复正文，展示新稿必须显式提供内容。
  if (restore && config.textField && path === undefined && body === undefined) {
    const slot = readReviewSlot(root, location);
    if (slot?.[config.refField]?.inline) body = currentInlineText(root, slot, slot[config.refField]);
  }
  if (body !== undefined && (path !== undefined || Object.hasOwn(PRODUCT_REVIEW_TITLES, layout.kind))) {
    throw new WorkflowError('正文与文件路径只能提供一个，GDD／PRD 章节须提供正式文档路径');
  }
  const { ref, text } = body === undefined ? readReviewSource(root, path, layout.label, layout.kind, true)
    : { ref: inlineReviewRef(body), text: body };
  const variant = { ...layout, ...config.prepare?.({ root, workItemPath, work, kind: layout.kind, text, ref, basis: layout.basis,
    readText: (path, label) => reviewFile(root, path, label, true) }) };
  const diagram = readProjectReviewDiagram(root, ref.path, text, layout.kind);
  // 图件作为原卡的决定依据，改图时使用相同章节的下一轮审阅。
  if (diagram) variant.basis = { ...variant.basis, reviewDiagram: diagram.refs };
  const prototype = variant.prototype ? readPlaytestHtml(root, args.prototypePath) : undefined;
  // BLOCKED 记录等待用户动作，仍沿用进入等待前的审阅轮次。
  const revision = config.reviewRevision?.(work) ?? (work.revision - Number(work.globalState === 'BLOCKED'));
  return { root, workItemPath, title: work.objective, text, ref, prototypeRef: prototype?.ref, prototypeHtml: prototype?.html, variant, refField: config.refField,
    workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, revision, directory, reviewDiagram: diagram?.preview,
    location };
}

/** 读取同一份文件以计算摘要和生成实际可玩的卡片内容。 */
function readPlaytestHtml(root, file) {
  const path = requireFile(root, file, '可玩 HTML 原型');
  const bytes = readFileSync(repoPath(root, path).absolute);
  return { ref: { path, sha256: digest(bytes) }, html: gamePlaytestHtml(path, bytes) };
}

/** 阶段 4 风格审阅与全局数据使用独立决定，数据返工保留原审批目录。 */
function projectReviewRoot(work, stage) {
  return (stage === 4 && work.foundationStyleReviewRoot) || work.evidenceRoot;
}

/** 校验当前稿件、适用的原型或模板，以及工作项修订号。 */
function readSlot(target) {
  const slot = readReviewSlot(target.root, target.location);
  if (slot === undefined) return null;
  if (slot?.schemaVersion !== VERSION || typeof slot.generation !== 'string') throw new WorkflowError('审阅状态无效');
  return slot.workItemId === target.workItemId && slot.projectId === target.projectId && slot.stack === target.stack
    && slot.revision === target.revision && sameRef(slot[target.refField], target.ref)
    && sameRef(slot.prototypeRef, target.prototypeRef) && sameBasis(slot.basis, target.variant.basis) ? slot : null;
}

/** 将令牌保存在本机用户目录，项目中的状态只保存轮次标识。 */
function tokenFile(config, token) {
  if (typeof token !== 'string' || !TOKEN.test(token)) throw new WorkflowError('审阅令牌格式无效');
  const configured = process.env[config.tokenEnv];
  const directory = configured ?? join(homedir(), '.codex', 'plugins', 'data', 'app-creator-skills', config.tokenDirectory);
  if (!isAbsolute(directory)) throw new WorkflowError('审阅令牌目录必须为绝对路径');
  const root = configured === undefined ? homedir() : dirname(resolve(directory));
  const path = relative(root, join(directory, `${token}.json`)).replaceAll('\\', '/');
  return { root, path: repoPath(root, path, '审阅令牌').relative };
}

/** 单选卡由真实选项生成确认文本，普通确认仍使用实际按钮文字。 */
function choiceText(variant, decision, selectedId, detailText) {
  if (variant.options && decision === 'APPROVED') {
    const option = variant.options.find(({ id }) => id === selectedId);
    const label = variant.optionLabel ?? '盈利模式';
    if (!option) throw new WorkflowError(`请先选择有效的${label}`);
    return [`确认${label}：${option.label}`, detailText].filter(Boolean).join('\n');
  }
  if (selectedId !== undefined) throw new WorkflowError(`此决定不接受${variant.optionLabel ?? '盈利模式'}选项`);
  return variant.confirmText;
}

/** 在提交和回读使用同一套校验，确认补充内容只能随支持它的选项写入决定。 */
function readSelectionDetails(config, variant, source) {
  const { decision, selectedId, selectionDetails } = source;
  if (selectionDetails !== undefined && !config.selectionDetails) throw new WorkflowError('此审阅不接受补充选择内容');
  return config.selectionDetails?.normalize(selectionDetails, { decision, selectedId, variant });
}

/** 从真实 Markdown 标题生成审阅层级，代码围栏中的井号仍属于正文。 */
function markdownReviewSections(text, globalFields) {
  const root = { children: [], lines: [] };
  const stack = [{ level: 0, node: root }];
  let fence;
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = undefined;
      stack.at(-1).node.lines.push(line);
      continue;
    }
    const heading = !fence && line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/);
    if (!heading) {
      stack.at(-1).node.lines.push(line);
      continue;
    }
    const level = heading[1].length;
    while (stack.at(-1).level >= level) stack.pop();
    const parent = stack.at(-1).node;
    const title = heading[2].trim();
    const id = `section-${digest(`${parent.id ?? 'root'}\n${title}\n${parent.children.length}`).slice(0, 20)}`;
    const node = { id, title, heading: line, lines: [], children: [] };
    parent.children.push(node);
    stack.push({ level, node });
  }
  // 唯一文档标题作为外层说明，章节从其真实下级标题开始展示。
  let container = root;
  const overview = [...root.lines];
  if (root.children.length === 1 && root.children[0].children.length) {
    container = root.children[0];
    overview.push(container.heading, ...container.lines);
  }
  if (container.children.length < 2 && !container.children[0]?.children.length) return undefined;
  const renderMarkdown = createWorkshopMarkdownRenderer(text);
  // 保留原文和章节标识供版本校验，显示内容统一使用经过工坊解析的 Markdown。
  const project = (node) => {
    const description = node.lines.join('\n').trim();
    return { id: node.id, title: workshopMarkdownLabel(node.title), description, descriptionHtml: renderMarkdown(description),
      // 属性面板跟随引用清单的实际章节，方案表格和其他章节仍按原层级展示。
      ...(globalFields && description.includes(globalFields.linkText) && { globalEntities: globalFields.entities }),
      ...(node.children.length ? { children: node.children.map(project) } : {}) };
  };
  const reviewOverview = overview.join('\n').trim();
  return { items: container.children.map(project), reviewOverview, reviewBodyHtml: renderMarkdown(reviewOverview) };
}

/** 返回与当前轮次及实际工件绑定的用户决定。 */
function panelState(config, target, slot, token) {
  const globalFields = target.variant.globalFields;
  const sections = markdownReviewSections(target.text, globalFields);
  const reviewOverview = sections?.reviewOverview ?? target.text;
  const overviewEntities = globalFields && reviewOverview.includes(globalFields.linkText) ? globalFields.entities : undefined;
  const value = { title: target.title, ...config.present(target), ...sections,
    projectPath: target.root, workItemPath: target.workItemPath,
    ...(target.reviewDiagram && { reviewDiagram: target.reviewDiagram }),
    ...(overviewEntities?.length && { globalEntities: overviewEntities }),
    reviewBodyHtml: sections?.reviewBodyHtml ?? renderWorkshopMarkdown(reviewOverview),
    decision: 'PENDING', ...(token ? { token, reviewVersion: slot?.generation } : {}) };
  if (!slot?.decisionRef) return value;
  const { path, sha256 } = slot.decisionRef;
  const file = requireFile(target.root, path, '卡片审阅决定');
  const bytes = readFileSync(repoPath(target.root, file).absolute);
  if (digest(bytes) !== sha256) throw new WorkflowError('卡片审阅决定已变化');
  const record = JSON.parse(bytes);
  if (target.ref.inline) checkedInlineText(target.ref, record.inlineText);
  const details = readSelectionDetails(config, target.variant, record);
  const approvedText = choiceText(target.variant, record.decision, record.selectedId, details && config.selectionDetails.describe(details));
  if (record.schemaVersion !== VERSION || record.stage !== config.stage || record.kind !== target.variant.kind
    || record.generation !== slot.generation || record.workItemId !== target.workItemId
    || record.projectId !== target.projectId || record.stack !== target.stack
    || !sameRef(record.targetRef, target.prototypeRef ?? target.ref)
    || !sameRef(record.reviewRef, target.prototypeRef ? target.ref : undefined)
    || !sameBasis(record.basis, target.variant.basis)
    || !DECISIONS.includes(record.decision) || !/^codex-panel:[0-9a-f-]{36}$/.test(record.userMessageRef ?? '')
    || (record.decision === 'APPROVED' ? record.userText !== approvedText : !record.userText?.trim())) {
    throw new WorkflowError('卡片审阅决定与当前稿件或原型不匹配');
  }
  const { decision, targetRef, userMessageRef, userText, reviewRef, selectedId } = record;
  const decisionRef = { path: file, sha256 };
  const approval = { decision, targetRef, userMessageRef, userText, cardDecisionRef: decisionRef,
    ...(reviewRef ? { reviewRef } : {}), ...(selectedId ? { selectedId } : {}) };
  return { ...value, decision, userMessageRef, decisionRef, ...(selectedId ? { selectedId } : {}),
    ...(config.stage === 3 && record.deletionPlans?.length ? { deletionPlans: record.deletionPlans } : {}),
    ...(details ? { selectionDetails: details } : {}),
    ...(decision === 'APPROVED' ? { approval } : { feedback: userText }) };
}

/** 共用审阅卡仅绑定项目工作项，具体审阅类型由各阶段校验。 */
export function acceptsProjectReview(work) {
  return work?.workItemType === 'PROJECT';
}

/** 非游戏技术方案继续沿用负责人确认的完整 PRD 版本。 */
export function frozenPrdDecision(repo, work) {
  const ref = currentProductReview(work, STAGES[1])?.projectReviewRef;
  if (!ref) throw new WorkflowError('技术方案须以已确认的 PRD 为依据');
  const { ref: actual, text } = reviewFile(repo, ref.path, 'PRD 末项决定', true);
  const decision = JSON.parse(text);
  if (!sameRef(ref, actual) || decision.kind !== PRD_FINAL_REVIEW || decision.decision !== 'APPROVED'
    || decision.workItemId !== work.workItemId || decision.projectId !== work.projectId || decision.stack !== work.stack) {
    throw new WorkflowError('已确认的 PRD 决定已变化');
  }
  const prdRef = decision.reviewRef ?? decision.targetRef;
  if (!sameRef(prdRef, reviewFile(repo, prdRef?.path, '已确认的 PRD').ref)) {
    throw new WorkflowError('已确认的 PRD 内容已变化');
  }
  // 末项冻结的是整份 PRD，用户流程图的版本来自「完整用户流程」决定。
  const journeyRef = decision.basis?.sectionDecisions?.['prd-user-journey'];
  if (journeyRef) {
    const journey = reviewFile(repo, journeyRef.path, '已确认的用户流程', true);
    if (!sameRef(journey.ref, journeyRef)) throw new WorkflowError('已确认的用户流程决定已变化');
    assertProjectReviewDiagram(repo, JSON.parse(journey.text).basis?.reviewDiagram);
  }
  if (!inspectProductStage(repo, work, 2)) throw new WorkflowError('已确认的 PRD 或盈利模式依据已变化');
  return ref;
}

/** 非游戏项目只凭当前轮次实际通过的整卡推进前三个阶段。 */
export async function advanceProjectReviewStage(repo, { workItemPath, decisionRef, grillingRef, grillingAfterUserMessageRef }, signal) {
  if (typeof decisionRef?.path !== 'string' || !/^[a-f0-9]{64}$/.test(decisionRef.sha256 ?? '')) {
    throw new WorkflowError('阶段推进须提供有效的审阅决定引用');
  }
  const root = projectRoot(repo);
  const source = repoPath(root, workItemPath, '工作项路径').relative;
  return withWorkLock(root, source, async () => {
    signal?.throwIfAborted();
    const work = loadWork(root, source);
    if (!acceptsProjectReview(work) || isGameProject(work)) throw new WorkflowError('该入口用于非游戏项目的产品与技术方案');
    const accepted = STAGES.slice(0, 3).some((stage) => sameRef(currentProductReview(work, stage)?.projectReviewRef, decisionRef));
    if (accepted) return { stageId: work.stageId, state: work.globalState, changed: false };
    const phase = STAGES.indexOf(work.stageId);
    if (phase < 0 || phase > 2 || !['INTAKE', 'BASELINE', 'PROPOSAL', 'REVIEW'].includes(work.globalState)) {
      throw new WorkflowError('当前工作项尚不能推进产品阶段');
    }
    if (phase === 2) frozenPrdDecision(root, work);
    // 只复验已经登记的上游阶段，允许有明确阶段入口的既有项目直接进入。
    for (let index = 0; index < phase; index += 1) {
      if (currentProductReview(work, STAGES[index])
        && !inspectProductStage(root, work, index + 1)) throw new WorkflowError(`阶段 ${index + 1} 已确认的来源已变化，请重新确认`);
    }
    const kind = [undefined, PRD_FINAL_REVIEW, 'technical-plan'][phase];
    const decision = listProjectWorkshopReviewResults(root, source, work).find((row) => row.phaseId === work.stageId
      && row.kind === kind && row.decision === 'APPROVED'
      && row.currentDecision && sameRef(row.reviewRef, decisionRef));
    if (!decision) throw new WorkflowError('缺少当前轮次已通过的审阅决定');
    if (phase === 0) {
      const approval = readJson(root, decision.reviewRef.path, '立项卡片决定');
      assertProjectGrilling(root, work, { grillingRef, grillingAfterUserMessageRef, approval });
    }
    const from = work.globalState;
    const projectReviewStage = work.stageId;
    work.stageId = phase < 2 ? STAGES[phase + 1] : work.stageId;
    work.globalState = phase < 2 ? 'INTAKE' : 'COMPLETE';
    work.revision += 1;
    work.transitionHistory ??= [];
    work.transitionHistory.push({ from, to: work.globalState, revision: work.revision, projectReviewStage,
      projectReviewRef: decision.reviewRef, ...(phase === 0 && { grillingRef, grillingAfterUserMessageRef }) });
    await atomicWriteJson(root, source, work);
    return { stageId: work.stageId, state: work.globalState, changed: true,
      ...progressCleanup(root, source, work, projectReviewStage) };
  });
}

/** 同一份材料的多次查看共用代次，归档不依赖可能被后续清理的决定文件。 */
async function archiveProjectPanel(config, target, slot, panel, viewOnly = false) {
  const historyId = await recordWorkshopHistory(target.root, {
    workItemPath: target.workItemPath, kind: target.variant.kind ?? 'concept', title: target.variant.label,
    stageId: STAGES[config.stage - 1], version: slot.generation, snapshot: panel, viewOnly,
    changes: panel.selectionDetails ?? panel.deletionPlans,
  });
  return viewOnly ? { ...panel, historyId } : panel;
}

/** 当前稿件已获决定时直接显示结果，稿件变化后登记新的审阅轮次。 */
async function show(config, root, workItemPath, args, signal) {
  return withWorkLock(root, workItemPath, async () => {
    signal?.throwIfAborted();
    // 在工作项锁内复核入口及上游依赖。所有材料通过原送审校验后才允许写入回退。
    const recheck = args.recheck && prepareRecheck(root, workItemPath, loadWork(root, workItemPath),
      args.recheck, listProjectWorkshopReviewResults, config.show);
    const target = loadTarget(config, root, workItemPath, recheck?.args ?? args,
      Boolean(args.reopenGeneration || recheck), recheck?.nextWork);
    let slot = recheck ? undefined : readSlot(target);
    // 只允许服务端用当前槽恢复，浏览器不能提交代次或据此创建新轮次。
    if (args.reopenGeneration && (slot?.generation !== args.reopenGeneration || slot.decisionRef)) {
      throw new WorkflowError('待审材料已经变化，请刷新工坊');
    }
    if (!slot) {
      const { workItemId, projectId, stack, revision, ref, prototypeRef, variant } = target;
      const previous = readReviewSlot(root, target.location);
      // 章节文字和图源可分别返修。图源变化时仅更新链接或文件名仍会让用户看到旧画布。
      const before = previous?.basis?.reviewDiagram;
      const after = variant.basis?.reviewDiagram;
      if (before && after && before.sourceRef.sha256 !== after.sourceRef.sha256 &&
        before.previewRef.sha256 === after.previewRef.sha256) {
        throw new WorkflowError('审阅图源文件已变化，PNG 预览仍为上一版，请重新导出当前画布');
      }
      slot = { schemaVersion: VERSION, workItemId, projectId, stack, revision, [config.refField]: ref,
        ...(prototypeRef ? { prototypeRef } : {}), ...(variant.basis ? { basis: variant.basis } : {}),
        ...(previous?.reviewReset ? { reviewReset: true } : {}), generation: randomUUID() };
      if (ref.inline) slot.inlineText = target.text;
      // Grilling 改稿后游戏同时需要初次与最终批准，阶段记录写入前也不能回收初次决定。
      if (previous?.initialApprovalRef) slot.initialApprovalRef = previous.initialApprovalRef;
      signal?.throwIfAborted();
      await saveReviewSlot(root, target.location, slot);
      if (recheck?.nextWork) {
        // 工作项写入失败时还原原审阅槽，防止旧决定被半完成的回退遮蔽。
        try { await atomicWriteJson(root, workItemPath, recheck.nextWork); }
        catch (error) {
          await saveReviewSlot(root, target.location, previous);
          throw error;
        }
      }
    }
    if (slot.decisionRef) return archiveProjectPanel(config, target, slot, panelState(config, target, slot), true);
    // 将已核验的输入绑定到令牌，提交入口不接受任何文件路径和确认原文。
    const binding = { root, workItemPath, generation: slot.generation,
      ...(target.ref.inline ? { inlineSha256: target.ref.sha256 } : { [config.fileField]: target.ref.path }),
      ...(target.variant.kind ? { kind: target.variant.kind } : {}),
      ...(target.prototypeRef ? { prototypePath: target.prototypeRef.path } : {}) };
    const token = await issueProjectReviewToken(binding, (value) => tokenFile(config, value));
    const panel = panelState(config, target, slot, token);
    return args.reopenGeneration ? panel : archiveProjectPanel(config, target, slot, panel, true);
  });
}

/** 保存决定和恢复标签都核对令牌绑定的同一轮次及全部源文件。 */
function boundProjectReview(config, root, binding) {
  const target = loadTarget(config, root, binding.workItemPath, binding, true);
  if (binding.inlineSha256 && binding.inlineSha256 !== target.ref.sha256) throw new WorkflowError('审阅正文已变化');
  const slot = readSlot(target);
  if (!slot || slot.generation !== binding.generation) {
    const scope = target.variant.staleScope ?? (target.variant.basis ? '技术方案、固定模板或轮次' : '审阅稿件、原型或轮次');
    throw new WorkflowError(`${scope}已变化，请重新打开卡片`);
  }
  return { target, slot };
}

/** 从原审阅令牌读取待确认快照，供缺失的标签绑定按真实方案恢复。 */
export function readPendingProjectReview(config, token) {
  const file = tokenFile(config, token);
  if (!existsSync(repoPath(file.root, file.path).absolute)) return undefined;
  const binding = readWorkshopReviewToken(file.root, file.path, '卡片审阅令牌');
  const { target, slot } = boundProjectReview(config, projectRoot(binding.root), binding);
  if (slot.decisionRef) throw new WorkflowError('这轮审阅已经提交，请打开当前版本');
  return panelState(config, target, slot, token);
}

/** 轮次只结案一次，重复提交相同决定时返回已有记录。 */
async function submit(config, { token, decision, feedback, selectedId, selectionDetails, deletionPlans }, signal) {
  if (!DECISIONS.includes(decision)) throw new WorkflowError('审阅决定无效');
  if (feedback !== undefined && (typeof feedback !== 'string' || feedback.length > MAX_FEEDBACK_LENGTH)) {
    throw new WorkflowError('修改意见须为最多 4000 字的文本');
  }
  const note = feedback?.trim();
  if (decision === 'REJECTED' && !note) throw new WorkflowError('请填写修改意见');
  if (decision === 'APPROVED' && note) throw new WorkflowError('请提交修改意见，或清空后确认');
  const file = tokenFile(config, token);
  const binding = readWorkshopReviewToken(file.root, file.path, '卡片审阅令牌');
  const root = projectRoot(binding.root);
  return withWorkLock(root, binding.workItemPath, async () => {
    signal?.throwIfAborted();
    const { target, slot } = boundProjectReview(config, root, binding);
    const details = readSelectionDetails(config, target.variant, { decision, selectedId, selectionDetails });
    const approvedText = choiceText(target.variant, decision, selectedId, details && config.selectionDetails.describe(details));
    if (slot.decisionRef) {
      const existing = panelState(config, target, slot, token);
      if (existing.decision !== decision || existing.feedback !== (note || undefined) || existing.selectedId !== selectedId
        || JSON.stringify(existing.selectionDetails) !== JSON.stringify(details)) {
        throw new WorkflowError('此轮已有审阅决定，请展示修订后的内容');
      }
      return archiveProjectPanel(config, target, slot, existing);
    }
    // 只校验新提交，已绑定的历史决定继续按其实际记录回读。
    if (decision === 'APPROVED' && (config.stage === 2 || config.stage === 3)) {
      // 阅读期间上游文件也可能变化，旧卡不能在上一版依据上新增确认。
      const work = loadWork(root, binding.workItemPath);
      if (inspectStageHistory(root, work).staleStageIds?.length) {
        throw new WorkflowError('上游审阅依据已变化，请先重新确认上游阶段');
      }
    }
    config.validateSubmission?.({ decision, selectedId, selectionDetails: details, variant: target.variant });
    const { workItemId, projectId, stack, variant, ref, prototypeRef } = target;
    const record = { schemaVersion: VERSION, stage: config.stage, ...(variant.kind ? { kind: variant.kind } : {}),
      workItemId, projectId, stack, generation: slot.generation, targetRef: prototypeRef ?? ref,
      ...(ref.inline && { inlineText: target.text }),
      ...(prototypeRef ? { reviewRef: ref } : {}), ...(variant.basis ? { basis: variant.basis } : {}), ...(selectedId ? { selectedId } : {}),
      ...(details ? { selectionDetails: details } : {}),
      ...(config.stage === 3 && decision === 'REJECTED' && deletionPlans?.length ? { deletionPlans } : {}),
      decision, userMessageRef: `codex-panel:${randomUUID()}`, userText: decision === 'APPROVED' ? approvedText : note };
    const path = `${target.directory}/decision-${randomUUID()}.json`;
    await atomicWriteJson(root, path, record);
    signal?.throwIfAborted();
    // 绑定决定前再次读取所有审阅依据，避免保存期间被替换的文件沿用旧确认。
    const current = loadTarget(config, root, binding.workItemPath, binding, true);
    if (!sameRef(current.ref, target.ref) || readSlot(current)?.generation !== slot.generation) throw new WorkflowError('审阅依据已变化，请重新打开卡片');
    slot.decisionRef = { path, sha256: digest(readFileSync(repoPath(root, path).absolute)) };
    if (config.stage === 1 && !variant.kind && decision === 'APPROVED' && isGameProject(loadWork(root, binding.workItemPath))) {
      slot.initialApprovalRef ??= slot.decisionRef;
    }
    delete slot.inlineText;
    await saveReviewSlot(root, target.location, slot);
    const state = await archiveProjectPanel(config, current, slot, panelState(config, current, slot, token));
    if (decision === 'APPROVED') {
      try {
        const work = loadWork(root, binding.workItemPath);
        const previousRoot = work.returnRecord?.evidenceRoot;
        const directories = [target.directory];
        if (typeof previousRoot === 'string' && previousRoot !== work.evidenceRoot) {
          directories.push(`${repoPath(root, previousRoot).relative}/${config.directory}`);
        }
        // 确认已绑定当前轮次后，清理不影响确认结果及仍被引用的旧决定。
        const cleanup = pruneSupersededReviews({ repo: root, workItemPath: binding.workItemPath,
          currentRef: slot.decisionRef, directoryPaths: directories,
          matchRecord: (item) => item?.schemaVersion === VERSION && item.stage === config.stage
            && item.kind === variant.kind && item.workItemId === workItemId
            && item.projectId === projectId && item.stack === stack && DECISIONS.includes(item.decision)
            && /^codex-panel:[0-9a-f-]{36}$/.test(item.userMessageRef ?? '') });
        if (cleanup.removed.length || cleanup.warnings.length) state.cleanup = cleanup;
      } catch (error) {
        state.cleanup = { removed: [], warnings: [`旧审阅清理未完成：${error.message}`] };
      }
    }
    return state;
  });
}

/** 按配置调用阶段工具，读取路径不创建锁、令牌或审阅文件。 */
export function callProjectReviewTool(config, repo, name, args, signal) {
  if (name === config.submit) return submit(config, args, signal);
  const root = projectRoot(args.projectPath ?? repo);
  const workItemPath = repoPath(root, args.workItemPath, '工作项路径').relative;
  if (name === config.show && config.beforeProposal && !args.recheck && args[config.fileField] === undefined) {
    reviewWork(config, root, workItemPath);
    return config.beforeProposal(root, workItemPath);
  }
  if (name === config.show) return show(config, root, workItemPath, args, signal);
  if (name === config.read) {
    const target = loadTarget(config, root, workItemPath, args, true);
    return panelState(config, target, readSlot(target));
  }
  throw new WorkflowError('未知项目审阅工具');
}
