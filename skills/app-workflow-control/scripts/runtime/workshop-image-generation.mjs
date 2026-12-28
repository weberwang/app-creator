import { checkUIOutput, readUIReferences } from './global-ui-standards.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { VISUAL_COPY_RULE } from '../../../app-domain-toolkit/scripts/visual/generation-prompt.mjs';
import { designMappingFromPng } from './target-design-size.mjs';
import { lstatSync, readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { releaseFileCurrent, releaseImage } from './platform-release-files.mjs';
import { readVisualAcceptanceFile } from './visual-acceptance-evidence.mjs';
import { resolveWorkshopImageTargets, workshopImageSelection } from './workshop-image-targets.mjs';
import { withWorkLock } from './work-lock.mjs';
import { targetPng } from './target-records.mjs';
import { checkEditReceipt } from './target-reference-edit.mjs';
import { checkGenerated } from './control-design.mjs';
import { GAME_STACKS } from './constants.mjs';

const STORAGE_LIMIT = 16 * 1024 * 1024;
const PREVIEW_BUDGET = 2 * 1024 * 1024;
const IMAGE_MIME = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp' };

/** 图片待办和候选按准确工作项与可见阶段保存，原有人工审阅文件独立使用。 */
function stateFile(repo, scope) {
  const identity = [fileIdentityKey(repo, scope.workItemPath), scope.stageId, scope.visualStage];
  const digest = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  return `.workflow-control/workshop-images/${digest}.json`;
}

/** 读取已登记的生成状态，空工作项无需创建目录或初始化文件。 */
function loadState(repo, scope) {
  const path = stateFile(repo, scope);
  const file = lstatSync(repoPath(repo, path).absolute, { throwIfNoEntry: false });
  if (!file) return { revision: 0, items: {} };
  if (!file.isFile() || file.size > STORAGE_LIMIT) throw new WorkflowError('生图状态文件无效');
  const state = readJson(repo, path, '生图状态');
  if (state.schemaVersion !== '1.0' || !Number.isSafeInteger(state.revision) || !state.items || typeof state.items !== 'object') {
    throw new WorkflowError('生图状态文件格式无效');
  }
  return state;
}

/** 移交固定的请求身份。实际出稿须读回原有范围和冻结合规路线。 */
function handoff(repo, scope, { id, productionStep }) {
  const args = JSON.stringify({ projectPath: repo, ...scope, requestId: id });
  const next = productionStep === 'master'
    ? '。成功后用 visual-target --step master 正式交稿，使用 reviewManifestRef.path 送审主稿与差异图，等待用户整批确认后才能拆解。'
    : productionStep ? '。成功后按已确认的设计稿继续自主生产，V4 集中人工验收。' : '，等待人工审阅。';
  return `$app-creator-workshop:app-asset-workflow 请用参数 ${args} 调用 read_workshop_image_request，按生图流程和冻结依据完成当前目标。新图文件名须包含请求 ID。保留上一版文件，用 record_workshop_image 回填实际新候选或失败原因${next}`;
}

/** 已登记的旧预览也可继续查看，取不到预览时保留有效文件引用。 */
function previousOutput(repo, work, reference) {
  if (!reference) return undefined;
  const format = IMAGE_MIME[extname(reference.path ?? '').toLowerCase()];
  if (!format) return undefined;
  try {
    const info = lstatSync(repoPath(repo, reference.path).absolute);
    if (!info.isFile() || info.size > 32 * 1024 * 1024) return undefined;
    const bytes = readVisualAcceptanceFile(repo, work, reference, '上一版候选');
    return { path: reference.path, ...(bytes.length <= 64 * 1024 && { preview: `data:image/${format};base64,${bytes.toString('base64')}` }) };
  } catch { return undefined; }
}

/** 保留最近一次成功的图片，保护旧依据生成的结果不会被标成新依据的待审稿。 */
function projectState(repo, { scope, work, targets, isGlobalDraft }, state) {
  let budget = PREVIEW_BUDGET;
  return { ...scope, revision: state.revision, targets: targets.map((target) => {
    const saved = state.items[target.id];
    const request = saved?.request;
    // 选型变更后，旧图仅能从历史审阅查看，不能继续展示在本轮生成目标下。
    const savedOutput = saved?.output && (!target.uiGeneration || saved.generation?.basis === target.basis)
      && releaseFileCurrent(repo, saved.output)
      && !isGlobalDraft?.([saved.output]) ? saved.output : undefined;
    const output = savedOutput ?? previousOutput(repo, work, target.previous);
    const preview = output?.preview?.length <= budget ? output.preview : undefined;
    if (preview) budget -= preview.length;
    const status = request?.basis !== target.basis || (request?.status === 'completed' && !savedOutput) ? 'stale' : request?.status;
    return { id: target.id, label: target.label, ...(target.productionStep && { productionStep: target.productionStep }),
      ...(output && { output: { path: output.path, ...(preview && { preview }) } }),
      ...(request && { request: { id: request.id, status, ...(request.detail && { detail: request.detail }),
        ...(status === 'pending' && { message: handoff(repo, scope, request) }) } }) };
  }) };
}

/** 工坊总览保留原有预览，尚未满足出稿门禁时没有可以提交的生图项。 */
export function previewWorkshopImages(repo, dashboard, stageId, visualStage) {
  const scope = workshopImageSelection(dashboard, stageId, visualStage);
  if (!scope) return undefined;
  try {
    const result = readWorkshopImages(repo, scope);
    return result.targets.length ? result : undefined;
  } catch (error) {
    if (!(error instanceof WorkflowError)) throw error;
    return undefined;
  }
}

/** 独立轮询图片待办，避免重读并重建整个审阅区。 */
export function readWorkshopImages(repo, scope) {
  const resolved = resolveWorkshopImageTargets(repo, scope);
  return projectState(repo, resolved, loadState(repo, resolved.scope));
}

/** 校验所登记待办仍绑定可执行范围、当前依据及对应材料。 */
function pendingRequest(state, targets, requestId) {
  const target = targets.find(({ id }) => state.items[id]?.request?.id === requestId);
  const saved = target && state.items[target.id];
  if (!saved || saved.request.status !== 'pending' || saved.request.basis !== target.basis) {
    throw new WorkflowError('生图请求已完成或原依据已变化，请刷新后重新生成');
  }
  return { target, saved, request: saved.request };
}

/** 本机编辑器只可投递当前项目确实登记过、仍可执行的固定消息。 */
export function allowWorkshopImageHandoff(repo, text, dashboard) {
  if (typeof text !== 'string' || !text.startsWith('$app-creator-workshop:app-asset-workflow 请用参数 {')) return false;
  try {
    const payload = JSON.parse(text.slice(text.indexOf('{'), text.indexOf(' 调用 read_workshop_image_request')));
    const { scope, work, targets } = resolveWorkshopImageTargets(repo, payload);
    if (work.projectId !== dashboard.current?.projectId || work.stack !== dashboard.current?.stack) return false;
    const { request } = pendingRequest(loadState(repo, scope), targets, payload.requestId);
    return text === handoff(repo, scope, request);
  } catch { return false; }
}

/** 给当前聊天返回可核对的生成依据和旧候选路径。 */
export function readWorkshopImageRequest(repo, args) {
  const { scope, work, targets, isGlobalDraft } = resolveWorkshopImageTargets(repo, args);
  const { target, saved, request } = pendingRequest(loadState(repo, scope), targets, args.requestId);
  const { basis, promptFocus = '', ...recipe } = target;
  // 换过基线或被覆盖的旧图可能已是全局稿，交给执行会话前须再次核对实际文件。
  let previous = saved.output;
  if (isGlobalDraft) {
    if (previous && (!releaseFileCurrent(repo, previous, true) || isGlobalDraft([previous]))) previous = undefined;
    if (recipe.previous && !previousOutput(repo, work, recipe.previous)) delete recipe.previous;
  }
  // 执行会话先按目标确定文案，不能把尚未填写的清单当成用户要求无字。
  if (target.uiGeneration) {
    const task = target.uiGeneration;
    const referencedImagePaths = readUIReferences(repo, task.referenceImages);
    return { ...scope, workItemId: work.workItemId, requestId: request.id, target: recipe, referenced_image_paths: referencedImagePaths,
      promptInstructions: '须先读取并按顺序传入 referenced_image_paths，首图为用户选中的 UI 原稿。按 global-ui-standards.md 留存实际提示词、完整参考图、控件与输出，回填 generationTaskPath。' + promptFocus };
  }
  if (target.artBoard) return { ...scope, requestId: request.id, target: recipe, previousPath: previous?.path,
    promptInstructions: '按 skills/app-workflow-control/references/art-direction.md 制作当前选定的一项，核对 sources 并沿用有效原图。'
      + '需要生成或修改图片时遵守宿主的委派规则，记录真实生成来源。仅对含界面的图执行界面文案和图标检查。'
      + '回填仅提供候选图，不代表用户确认。' + promptFocus };
  return { ...scope, requestId: request.id, target: recipe, previousPath: previous?.path ?? recipe.previous?.path,
    promptInstructions: promptFocus + VISUAL_COPY_RULE
      + '生成或返修前先读 skills/app-asset-workflow/references/style-and-production.md#生成前约束，按当前宿主的委派规则执行。'
      + (GAME_STACKS.includes(work.stack) && !target.assetId
        ? '游戏界面稿必须先读 skills/app-asset-workflow/references/game-art-direction.md#game-ui-highlights，交付时由用户在目标尺寸下审阅高光、材质和主次操作。' : '')
      + '发送前列明允许绘制的原文、数值、位置和次数。没有文案时明确要求画面无文字。'
      + '游戏、应用和设备界面稿必须提供 generationInputs。全部界面控件按 skills/app-asset-workflow/references/style-and-production.md#icon-copy-check 逐项绑定 visibleTextIndexes 和适用的 iconMeaning。'
      + (target.productionStep === 'master'
        ? '将目标视口的宽高比、宽、高写入 generationInputs.output 的 aspectRatio、width 和 height，sizePolicy 填 ' + target.sizePolicy + '。'
        : '将指定的输出比例和像素尺寸写入 generationInputs.output 的 aspectRatio、width 和 height。')
      + '界面稿按当前 stateId 登记 controlSpecs。先运行 generation-prompt.mjs --task，通过后才可委派，交接任务路径、完整提示词和有序参考图。'
      + '执行者发送前用 --check-stdin --task 复核实际提示词，失败退回。使用 invoke-codex-imagegen.ps1 时用 -GenerationTaskPath 传同一任务文件。'
      + '出图后在任务中登记交付文件的 imageRef.path 和 imageRef.sha256，从项目根目录运行 --check-result <任务 JSON> 核对实际 prompt、独立读取的 observedVisibleText 和实际文件的像素尺寸与比例。'
      + (target.artReferences?.length ? '原样保留 target.artReferences，按序引用已确认的专项原图。' : '')
      + (target.controlSpecs?.length || target.artReferences?.length ? '回填时用 generationTaskPath 提交同一任务的项目相对路径。' : '')
      + '独立预览和委派返修同样检查。功能说明不能直接当成按钮原文。激励广告图标旁只写动作或收益，读屏名另记观看条件。'
      + '出图和送审前检查冗余、歧义及清单外文字，例外逐项附依据。' };
}

/** 加锁只修改生图登记表，失败、中途取消和并行回填不会替换上一版图片。 */
async function mutate(repo, args, signal, update) {
  const path = repoPath(repo, args.workItemPath, '工作项路径').relative;
  return withWorkLock(repo, path, async () => {
    signal?.throwIfAborted();
    const resolved = resolveWorkshopImageTargets(repo, args);
    const state = loadState(repo, resolved.scope);
    const { unchanged = false, ...result } = await update(resolved, state);
    signal?.throwIfAborted();
    // 同一待办重开无需修改持久状态或推进乐观并发版本。
    if (unchanged) return { ...result, imageGeneration: projectState(repo, resolved, state) };
    state.revision += 1;
    if (Buffer.byteLength(JSON.stringify(state), 'utf8') > STORAGE_LIMIT - 4096) throw new WorkflowError('生图状态超过当前工作项大小上限');
    await atomicWriteJson(repo, stateFile(repo, resolved.scope), { schemaVersion: '1.0', ...state });
    return { ...result, imageGeneration: projectState(repo, resolved, state) };
  });
}

/** 开始一次生成或重新生成，同一有效目标重复点击沿用已有待办。 */
export function requestWorkshopImage(repo, args, signal) {
  return mutate(repo, args, signal, ({ scope, targets }, state) => {
    const target = targets.find(({ id }) => id === args.targetId);
    if (!target || state.revision !== args.revision) throw new WorkflowError('生图目标或版本已变化，请刷新后重试');
    const saved = state.items[target.id] ?? {};
    const existing = saved.request;
    if (existing?.status === 'pending' && existing.basis === target.basis) {
      return { unchanged: true, requestId: existing.id, message: handoff(repo, scope, existing) };
    }
    if (target.productionStep) {
      // 每轮主稿和拆解有独立任务编号，清除已过期的缓存预览，保留磁盘原件和同轮并行任务。
      const current = new Set(targets.map(row => row.id));
      for (const id of Object.keys(state.items)) if (id.startsWith('visual:') && !current.has(id)) delete state.items[id];
    }
    const request = { id: randomUUID(), basis: target.basis, status: 'pending',
      ...(target.productionStep && { productionStep: target.productionStep }) };
    state.items[target.id] = { ...saved, request };
    return { requestId: request.id, message: handoff(repo, scope, request) };
  });
}

/** 图片回填只登记生成结果，不能绕过正式视觉生产的交稿校验。 */
export function recordWorkshopImage(repo, args, signal) {
  return mutate(repo, args, signal, async ({ targets, isGlobalDraft, work }, state) => {
    const { target, saved, request } = pendingRequest(state, targets, args.requestId);
    if (args.detail !== undefined && (typeof args.detail !== 'string' || args.detail.length > 1000)) throw new WorkflowError('生图结果说明无效');
    if (args.status === 'completed') {
      const path = repoPath(repo, args.path, '生图结果').relative;
      // 一次请求只接收单独命名的结果，避免覆盖有效旧版或上游参考图。
      if (!basename(path).includes(request.id) || [saved.output?.path, target.previous?.path].some((previous) => previous
        && fileIdentityKey(repo, previous) === fileIdentityKey(repo, path))) throw new WorkflowError('新图须另存为包含请求 ID 的文件');
      const output = await releaseImage(repo, path);
      // 换路径也不能把规范里的已批效果图冒充新一轮生成结果。
      if (target.visualStandards?.some(row => row.imageRef?.sha256 === output.sha256)) {
        throw new WorkflowError('视觉规范的效果图只作参考，不能作为新候选回填');
      }
      if (target.artBoard && target.sources.some(ref => ref.sha256 === output.sha256)) throw new WorkflowError('设定与合成候选不得直接回填上游参考原图');
      if (isGlobalDraft?.([output])) throw new WorkflowError('阶段 4 代表稿仅作全局美术参考，请为当前模块独立制作 V2 设计稿');
      let task;
      if (target.uiGeneration) {
        const { recipe, itemId, kind, controlIds } = target.uiGeneration;
        if (!args.generationTaskPath) throw new WorkflowError('公共规范与合成稿须回填 generationTaskPath');
        const taskFile = repoPath(repo, args.generationTaskPath, 'UI 生成任务');
        const bytes = readFileSync(taskFile.absolute);
        if (!bytes.length || bytes.length > 1024 * 1024) throw new WorkflowError('UI 生成任务为空或过大');
        const generationRef = { path: taskFile.relative, sha256: createHash('sha256').update(bytes).digest('hex') };
        let input;
        try { input = JSON.parse(bytes); } catch { throw new WorkflowError('UI 生成任务须为有效 JSON'); }
        checkUIOutput(repo, work, recipe, input, kind, itemId, { path, sha256: output.sha256 }, controlIds);
        saved.generation = { basis: target.basis, generationRef };
      }
      // 有冻结控件的主稿在候选回填时就核对本张原图，不能借用其他状态或上一张图的读数。
      if (target.controlSpecs?.length || target.artReferences?.length || target.productionStep === 'assets'
          || (target.productionStep === 'master' && args.generationTaskPath)) {
        task = readJson(repo, args.generationTaskPath, '界面候选 generationTaskPath');
        if (target.artReferences?.length && (!isDeepStrictEqual(task.artReferences, target.artReferences)
          || target.artReferences.some(row => row.imageRef.sha256 === output.sha256))) {
          throw new WorkflowError('界面候选须引用本轮 artReferences，不能用设定原图代替完整效果图');
        }
        if (task?.imageRef?.path !== path || task.imageRef.sha256 !== output.sha256) {
          throw new WorkflowError('界面候选任务的 imageRef 须绑定本次图片路径和 SHA-256');
        }
        if (target.productionStep === 'assets') {
          checkEditReceipt(target, task, output);
          // 生图登记表保留实际回执，后续正式交付仍独立校验原件与消费成品。
          saved.generation = { imageRef: task.imageRef, referenceRefs: task.referenceRefs, prompt: task.prompt };
        }
        const issues = [];
        if (target.controlSpecs?.length) checkGenerated({ ...task, stateId: target.stateId }, target.controlSpecs, issues, true);
        if (issues.length) throw new WorkflowError('界面候选 ' + issues.join('；'));
      }
      if (target.productionStep === 'master') {
        // 候选与正式交稿共用原图尺寸，视口仅作目标，不能代替实际文件读数。
        const bytes = targetPng(repo, output, '工坊完整效果图');
        designMappingFromPng(bytes, target, task?.generationInputs, '界面候选');
      }
      saved.output = output;
      if (target.uiGeneration) {
        return { generationRef: saved.generation.generationRef, imageRef: { path, sha256: output.sha256 },
          ...finishRequest(request, args) };
      }
    } else if (args.status !== 'failed' || !args.detail?.trim()) throw new WorkflowError('失败时须提供实际原因');
    return finishRequest(request, args);
  });
}

/** 只有回填证据验证完成才切换请求状态。 */
function finishRequest(request, args) {
  request.status = args.status;
  if (args.detail) request.detail = args.detail;
  return {};
}
