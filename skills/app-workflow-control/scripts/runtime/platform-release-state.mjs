import { recordKey, recordPath } from './reference-keys.mjs';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import { extname } from 'node:path';
import { PLATFORM_RELEASE_CATALOG } from './platform-release-catalog.mjs';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { releaseFile, releaseFileCurrent, releaseImage } from './platform-release-files.mjs';
import { needsEngineSplash, splashCurrent, splashInstructions, verifyEngineSplash } from './release-engine-splash.mjs';
import { collectPlatformMaterials, platformMaterialContract, platformMaterialsDownloadable, readPlatformMaterialsArchive } from './platform-materials.mjs';
import { writePlatformMaterialsArchive } from './platform-materials-archive.mjs';
import { signedRelease, sdkPrivacyCurrent, verifySdkPrivacy, verifySignedPackage } from './release-sdk-privacy.mjs';
import { projectWechatItem, saveWechatOperations, wechatReleasePanel } from './wechat-operations-release.mjs';
import { wechatOperationsPlan } from './wechat-operations.mjs';

const STATE_LIMIT = 8 * 1024 * 1024;
const PREVIEW_LIMIT = 3 * 1024 * 1024;
const IMAGE_MATERIALS = { 'generate-icon': 'app-icon', 'generate-startup': 'startup-image' };
const EXPORT_MATERIALS = 'export-materials';
const PREFLIGHT = 'check-app-store-preflight';
const PACKAGING = 'run-packaging';
/** 只允许工坊定义的两项本地任务，顺序与审阅卡一致。 */
const PACKAGING_TASKS = { cleanup: '项目清理', compression: '资源压缩' };
const ACTIONS = [...Object.keys(IMAGE_MATERIALS), 'generate-image', 'check-sdk', 'export', EXPORT_MATERIALS, PREFLIGHT, PACKAGING];

/** 按项目身份分隔发布记录，避免不同项目的渠道配置混用。 */
function statePath(context) {
  const identity = typeof context?.projectId === 'string' && context.projectId.trim() ? context.projectId : 'default';
  const key = recordKey(identity);
  return `.workflow-control/platform-release/${recordPath(key)}.json`;
}

/** 加载项目状态并核对数据版本。 */
function load(repo, context) {
  const path = statePath(context);
  const target = repoPath(repo, path);
  if (!existsSync(target.absolute)) return { schemaVersion: '1.0', platforms: {} };
  if (lstatSync(target.absolute).size > STATE_LIMIT) throw new WorkflowError('平台接入状态超出读取上限');
  const state = readJson(repo, path, '平台接入状态');
  if (state?.schemaVersion !== '1.0' || !state.platforms || typeof state.platforms !== 'object' || Array.isArray(state.platforms)) {
    throw new WorkflowError('平台接入状态无效');
  }
  return state;
}

/** 从固定目录匹配渠道，避免调用方构造平台或执行参数。 */
function platform(id) {
  const value = PLATFORM_RELEASE_CATALOG.find((entry) => entry.id === id);
  if (!value) throw new WorkflowError('平台不存在');
  return value;
}

/** 创建平台初始状态，默认选项与实际 SDK 检查结果分别保存。 */
function initial() {
  return { revision: 0, materials: {}, sdks: {}, modes: { debug: {}, release: {} }, requests: [] };
}

/** 导出、回填和卡片共享相同的微信产品范围，项目目录保持轻量。 */
function platformItem(repo, context, state, spec) {
  const item = state.platforms[spec.id] ?? initial();
  return spec.id === 'wechat-minigame' && spec.stacks.includes(context.stack)
    ? projectWechatItem(repo, context, item) : item;
}

/** 只接受本次点击范围内的成功项。部分失败时保留已完成项，重试无需再跑一遍。 */
function recordPackaging(repo, context, request, state, args) {
  if (!args.evidencePath) {
    if (args.status === 'failed') return;
    throw new WorkflowError('请回填项目清理和资源压缩的执行证据');
  }
  const evidence = releaseFile(repo, args.evidencePath);
  if (evidence.bytes > STATE_LIMIT) throw new WorkflowError('打包前检查报告超出读取上限');
  const report = readJson(repo, evidence.path, '打包前检查报告');
  if (report?.projectId !== context.projectId || report.requestId !== request.id) {
    throw new WorkflowError('打包前检查报告不属于当前项目和请求');
  }
  const completed = {};
  for (const [key, label] of Object.entries(PACKAGING_TASKS)) {
    if (!request.packagingTasks.includes(key)) {
      if (Object.hasOwn(report, key)) throw new WorkflowError(`${label}不在本次执行范围内`);
      continue;
    }
    const result = report[key];
    if (args.status === 'failed' && result === undefined) continue;
    if (!Number.isSafeInteger(result?.successfulRuns) || result.successfulRuns < 1
      || typeof result.observation !== 'string' || !result.observation.trim()) {
      throw new WorkflowError(`${label}须至少成功执行一次并记录实际结果`);
    }
    completed[key] = { requestId: request.id, evidence, successfulRuns: result.successfulRuns };
  }
  if (args.status === 'failed' && Object.keys(completed).length === request.packagingTasks.length) {
    throw new WorkflowError('失败记录不能将全部任务登记为成功');
  }
  if (!releaseFileCurrent(repo, evidence, true)) throw new WorkflowError('打包前检查报告已变化，请重新回填');
  state.packaging = { ...state.packaging, ...completed };
  request.evidence = evidence;
  request.detail = Object.entries(completed).map(([key, result]) => `${PACKAGING_TASKS[key]} ${result.successfulRuns} 次`).join('，');
}

/** 分项核验项目级记录，同一份报告只读一次。任一项失效都要撤销对应的导出依据。 */
function packagingStatus(repo, state, strict = false) {
  const counts = { cleanup: 0, compression: 0 };
  const checked = new Map();
  for (const key of Object.keys(PACKAGING_TASKS)) {
    const record = state.packaging?.[key];
    if (!record?.requestId || !Number.isSafeInteger(record.successfulRuns) || record.successfulRuns < 1) continue;
    if (!checked.has(record.requestId)) checked.set(record.requestId, releaseFileCurrent(repo, record.evidence, strict));
    if (checked.get(record.requestId)) counts[key] = record.successfulRuns;
  }
  const missing = Object.keys(PACKAGING_TASKS).filter((key) => !counts[key]);
  const basis = JSON.stringify(Object.keys(PACKAGING_TASKS).map((key) => [state.packaging?.[key]?.requestId, counts[key]]));
  return { ...counts, ready: !missing.length, missing, basis };
}

/** 对本机密码只保存环境变量标识，绝不读取密码内容。 */
async function inputValue(repo, definition, value = '') {
  if (typeof value !== 'string' || value.length > 4096) throw new WorkflowError('输入值无效');
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (definition.kind === 'secret') {
    if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(trimmed)) throw new WorkflowError('密码请填写大写环境变量名称');
    return { value: trimmed };
  }
  if (definition.options && !definition.options.includes(trimmed)) throw new WorkflowError('请选择当前平台支持的字段值');
  if (definition.kind === 'image') return releaseImage(repo, trimmed);
  if (definition.kind === 'file') return releaseFile(repo, trimmed);
  if (definition.id === 'output-directory' || definition.id === 'web-entry') {
    return { value: repoPath(repo, trimmed, definition.label).relative };
  }
  return { value: trimmed };
}

/** 将可用工件投影到界面，失效时保留位置并明确待核对。 */
function projectValue(repo, stored, budget, strict) {
  if (!stored) return { status: 'missing' };
  if (stored.path) {
    if (!releaseFileCurrent(repo, stored, strict)) {
      return { value: stored.path, status: 'stale' };
    }
    const preview = stored.preview?.length <= budget.remaining ? stored.preview : undefined;
    if (preview) budget.remaining -= preview.length;
    // 原图和交稿证据可复用。重新构建会改写设置文件，导出时单独核验新设置与原图的对应关系。
    const status = stored.evidence && !releaseFileCurrent(repo, stored.evidence, strict) ? 'stale' : 'ready';
    return { value: stored.path, status, ...(preview && { preview }), ...(stored.evidence && { detail: stored.evidence.path }) };
  }
  return { value: stored.value, status: stored.value ? 'ready' : 'missing' };
}

/** 状态快照是导出请求的内容依据，避免中途更新后回填旧结果。 */
function basis(item) {
  return JSON.stringify([item.materials, item.sdks, item.modes, ...(item.wechat ? [item.wechat] : [])]);
}

/** 图片请求只冻结自己的当前材料，不同材料可以独立完成和回填。 */
function requestBasis(item, request, packaging) {
  if (request.action === PACKAGING) return packaging.basis;
  // 提审预检读取项目工程快照，与渠道材料或签名字段的修改无关。
  if (request.action === PREFLIGHT) return PREFLIGHT;
  if (request.action === 'export') {
    // 重新补齐检查后不得追认检查前的旧包或待办。
    const privacy = request.mode === 'release' ? item.sdkPrivacy : undefined;
    return JSON.stringify([basis(item), privacy, packaging.basis]);
  }
  if (request.action === EXPORT_MATERIALS) return JSON.stringify(item.wechat
    ? [item.materials, item.wechat.scope] : item.materials);
  const id = request.itemId ?? IMAGE_MATERIALS[request.action];
  if (!id) return basis(item);
  return JSON.stringify([id, item.materials[id] ?? null]);
}

/** 条件必填项从当前构建模式实际保存的选项派生。 */
function requiredFor(entry, item, mode) {
  const condition = entry.requiredWhen;
  const selected = condition && item.modes[mode]?.[condition.field]?.value?.toLowerCase();
  return entry.required || (condition?.mode === mode && condition.values.includes(selected));
}

/** 导出条件按当前平台、模式及已核验的材料和 SDK 计算。 */
function projectPlatform(repo, spec, item, context, budget, packaging, strict = false, selectedMode) {
  const materials = Object.fromEntries(spec.materials.map((entry) => [entry.id, projectValue(repo, item.materials[entry.id], budget, strict)]));
  const sdks = Object.fromEntries(spec.sdks.map((entry) => {
    const stored = item.sdks[entry.id] ?? {};
    const desired = entry.required || (stored.configured ?? entry.defaultEnabled);
    const valid = stored.evidence && releaseFileCurrent(repo, stored.evidence, strict);
    return [entry.id, { configured: desired, enabled: stored.enabled ?? null,
      status: valid ? (stored.enabled === desired ? 'ready' : 'mismatch') : 'missing',
      ...(valid && { evidence: stored.evidence.path }), ...(stored.detail && { detail: stored.detail }) }];
  }));
  const modes = {};
  const readiness = {};
  const supported = Boolean(context.stack && spec.stacks.includes(context.stack));
  const wechatOperations = spec.id === 'wechat-minigame' && supported && wechatReleasePanel(repo, context, item, strict);
  // 单模式浏览只检查该版本的构建输入，正式导出检查继续读取完整依赖。
  for (const mode of selectedMode ? [selectedMode] : ['debug', 'release']) {
    const config = spec.modes[mode];
    modes[mode] = {};
    const missing = [];
    if (!context.projectId || !context.workItemPath) missing.push('请选择项目工作项');
    if (!supported) missing.push('当前项目技术栈尚未确认支持该平台');
    if (!config) missing.push('该模式不适用');
    // 调试包可用于补做核对。仅正式候选要求已选能力有当前记录，未选项不设门槛。
    if (wechatOperations && mode === 'release') {
      if (wechatOperations.blocked) missing.push('微信小游戏阶段 2 基线待核对');
      for (const check of wechatOperations.checks) {
        if (check.status !== 'ready') missing.push(`微信运营待核对：${check.label}`);
      }
      if (wechatOperations.plan?.selected.some(id => ['share', 'challenge', 'ranking'].includes(id))
        && !sdks.sharing.configured) missing.push('微信运营需要开启分享与社交 SDK');
    }
    for (const key of packaging.missing) missing.push(`${PACKAGING_TASKS[key]}缺少成功记录`);
    if (mode === 'release' && signedRelease(spec, item) && !sdkPrivacyCurrent(repo, item, strict)) {
      missing.push('请检查 SDK 隐私流程、允许后的初始化和业务调用');
    }
    for (const entry of spec.materials) {
      if ((entry.required || item.materials[entry.id]) && materials[entry.id].status !== 'ready') missing.push(entry.label);
    }
    for (const entry of spec.sdks) {
      const checked = sdks[entry.id];
      if (checked.status !== 'ready' || (requiredFor(entry, item, mode) && !checked.enabled)) missing.push(`${entry.label}的默认开关检查`);
    }
    for (const field of config?.fields ?? []) {
      const stored = item.modes[mode]?.[field.id];
      const projected = projectValue(repo, stored, budget, strict);
      if (field.kind === 'secret' && projected.value && !Object.hasOwn(process.env, projected.value)) {
        projected.status = 'missing';
        projected.detail = '本机构建环境未声明该变量。';
      }
      modes[mode][field.id] = projected;
      if ((requiredFor(field, item, mode) || stored) && projected.status !== 'ready') missing.push(field.label);
    }
    readiness[mode] = { ready: missing.length === 0, missing };
  }
  // 平台材料在项目内共享，执行请求只显示在发起它的工作项中。
  const requests = item.requests.filter(({ workItemPath, mode }) => workItemPath === context.workItemPath
    && (!selectedMode || !mode || mode === selectedMode));
  return { ...spec, supported, revision: item.revision, signedRelease: signedRelease(spec, item), values: { materials, sdks, modes }, readiness,
    ...(supported && needsEngineSplash(context.stack, { action: 'export', mode: 'release' }) && { engineSplash: true }),
    ...(wechatOperations && { wechatOperations }),
    requests: requests.map((request) => presentRequest(repo, item, request, context, spec.id, packaging, wechatOperations)) };
}

/** 待办和已完成的构建候选都要核对输入，失效候选不再提供产物位置。 */
function presentRequest(repo, item, request, context, platformId, packaging, wechatOperations) {
  const { id, action, itemId, mode, status, output, evidence, detail, basis: original } = request;
  const candidate = action === 'export' && status === 'completed';
  const signedOutput = candidate && mode === 'release'
    && signedRelease(platform(platformId), item, extname(output?.path ?? '').slice(1).toLowerCase());
  // 生成图片和导出物料本身会回填资料，完成后不能再用原输入判断这些动作是否失效。
  const stale = ((status === 'pending' || candidate) && original !== requestBasis(item, request, packaging))
    || (action === 'export' && mode === 'release' && wechatOperations
      && (wechatOperations.blocked || wechatOperations.checks.some(check => check.status !== 'ready')))
    || (signedOutput && !sdkPrivacyCurrent(repo, item, false))
    || (status === 'completed' && needsEngineSplash(context.stack, request) && !splashCurrent(repo, request.splashFiles))
    || Boolean(output && !releaseFileCurrent(repo, output)) || Boolean(evidence && !releaseFileCurrent(repo, evidence));
  return { id, action, ...(itemId && { itemId }), ...(mode && { mode }), status: stale ? 'stale' : status,
    ...(action === PACKAGING && { packagingTasks: request.packagingTasks }),
    ...(!stale && status === 'pending' && { message: handoff(repo, context, request, platformId) }),
    ...(!stale && action === EXPORT_MATERIALS && status === 'completed' && platformMaterialsDownloadable(output) && { downloadable: true }),
    ...(output && !(candidate && stale) && { output: output.path }),
    ...(action === PREFLIGHT && evidence && { evidence: evidence.path }), ...(detail && { detail }) };
}

/** 目录只取平台名与记录版本，不投影密钥、图片、签名和构建文件。 */
export function platformDirectory(repo, context) {
  const state = load(repo, context);
  return PLATFORM_RELEASE_CATALOG.map(({ id, label, stacks, modes }) => ({
    modes: Object.entries(modes).filter(([, mode]) => mode).map(([id, mode]) => ({ id, label: mode.label })),
    id, label, supported: stacks.includes(context.stack), revision: state.platforms[id]?.revision ?? 0,
    pending: state.platforms[id]?.requests?.some(row => row.workItemPath === context.workItemPath && row.status === 'pending') ?? false,
  }));
}

/** 选择平台时仅验证该平台的材料，完整配置仍供正式交付检查使用。 */
export function readPlatformRelease(repo, context = {}, platformId, selectedMode) {
  if (selectedMode && (!platformId || !['debug', 'release'].includes(selectedMode) || !platform(platformId).modes[selectedMode])) {
    throw new WorkflowError('所选平台不支持该构建模式');
  }
  const state = load(repo, context);
  const packaging = packagingStatus(repo, state);
  const budget = { remaining: PREVIEW_LIMIT };
  return { ...(context.stack && { stack: context.stack }), ...(context.workItemPath && { workItemPath: context.workItemPath }),
    packaging: { ready: packaging.ready, cleanup: packaging.cleanup, compression: packaging.compression },
    ...(platformId && { selectedPlatformId: platformId }), ...(selectedMode && { selectedMode }),
    platforms: (platformId ? [platform(platformId)] : PLATFORM_RELEASE_CATALOG).map((entry) => projectPlatform(repo, entry, platformItem(repo, context, state, entry), context, budget, packaging, false, selectedMode)) };
}

/** 平台候选审阅绑定已完成的真实导出，并重新核对输入、文件和证据。 */
export function assertPlatformReleaseCandidate(repo, work, manifest) {
  const candidate = manifest.platformCandidate;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)
    || Object.keys(candidate).sort().join(',') !== 'mode,platformId,requestId'
    || !['debug', 'release'].includes(candidate.mode) || typeof candidate.requestId !== 'string') {
    throw new WorkflowError('平台候选审阅须提供平台、导出请求和构建模式');
  }
  const context = { projectId: work.projectId, stack: work.stack };
  const spec = platform(candidate.platformId);
  const state = load(repo, context);
  const packaging = packagingStatus(repo, state, true);
  const item = platformItem(repo, context, state, spec);
  const request = item.requests.find((entry) => entry.id === candidate.requestId);
  if (!request || request.action !== 'export' || request.status !== 'completed' || request.mode !== candidate.mode
    || !request.output || !request.evidence || request.basis !== requestBasis(item, request, packaging)) {
    throw new WorkflowError('平台候选没有匹配当前材料的已完成导出');
  }
  const source = readJson(repo, repoPath(repo, request.workItemPath, '导出请求工作项').relative, '导出请求工作项');
  if (source.projectId !== work.projectId || source.stack !== work.stack) throw new WorkflowError('平台候选不属于当前项目及技术栈');
  const readiness = projectPlatform(repo, spec, item, { ...context, workItemPath: request.workItemPath }, { remaining: 0 }, packaging, true);
  if (!readiness.readiness[candidate.mode].ready || !releaseFileCurrent(repo, request.output, true)
    || !releaseFileCurrent(repo, request.evidence, true)) throw new WorkflowError('平台候选的输入、产物或工程证据已失效');
  const artifacts = manifest.items.flatMap((entry) => [entry, ...(Array.isArray(entry?.children) ? entry.children : [])])
    .flatMap((entry) => Array.isArray(entry?.artifacts) ? entry.artifacts : []);
  if (candidate.mode === 'release' && signedRelease(spec, item, extname(request.output.path).slice(1).toLowerCase())) {
    verifySignedPackage(repo, spec, item, request);
  }
  if (needsEngineSplash(work.stack, request)) {
    if (!splashCurrent(repo, request.splashFiles)) throw new WorkflowError('引擎启动页配置或实际图片已变化，请重新导出候选');
    verifyEngineSplash(repo, context, spec.id, request, item.materials['startup-image']?.path);
  }
  for (const ref of [request.output, request.evidence]) {
    if (!artifacts.some((artifact) => artifact?.path === ref.path)) {
      throw new WorkflowError('平台候选审阅项须同时关联本次导出产物和工程证据');
    }
  }
}

/** 按平台修订号持锁更新，防止旧标签页覆盖其他操作。 */
async function mutate(repo, context, args, signal, callback) {
  if (!context.projectId || !context.workItemPath) throw new WorkflowError('请选择项目工作项');
  const path = statePath(context);
  const spec = platform(args.platformId);
  if (args.selectedMode !== undefined && (!['debug', 'release'].includes(args.selectedMode) || !spec.modes[args.selectedMode])) {
    throw new WorkflowError('所选平台不支持该构建模式');
  }
  return withWorkLock(repo, path, async () => {
    signal?.throwIfAborted();
    const state = load(repo, context);
    const item = platformItem(repo, context, state, spec);
    if (args.revision !== undefined && args.revision !== item.revision) throw new WorkflowError('平台资料已更新，请刷新后重试');
    const result = await callback(spec, item, state);
    item.revision += 1;
    delete item.wechatBlocked;
    state.platforms[spec.id] = item;
    signal?.throwIfAborted();
    await atomicWriteJson(repo, path, state);
    return { ...result, platformRelease: readPlatformRelease(repo, context, spec.id, args.selectedMode) };
  });
}

/** 按栏目保存单项资料，不接受不属于该平台的任意字段。 */
export async function savePlatformRelease(repo, context, args, signal) {
  return mutate(repo, context, args, signal, async (spec, item) => {
    if (args.section === 'wechat-operations' || args.section === 'wechat-evidence') {
      saveWechatOperations(repo, context, spec, item, args);
    } else if (args.section === 'material') {
      const definition = spec.materials.find(({ id }) => id === args.itemId);
      if (!definition) throw new WorkflowError('材料不存在');
      const value = await inputValue(repo, definition, args.value);
      if (value) item.materials[definition.id] = value;
      else delete item.materials[definition.id];
    } else if (args.section === 'sdk') {
      const definition = spec.sdks.find(({ id }) => id === args.itemId);
      if (!definition || typeof args.enabled !== 'boolean' || (definition.required && !args.enabled)) throw new WorkflowError('SDK 选择无效');
      item.sdks[definition.id] = { configured: args.enabled };
    } else if (args.section === 'field') {
      const mode = spec.modes[args.mode];
      const definition = mode?.fields.find(({ id }) => id === args.itemId);
      if (!definition) throw new WorkflowError('构建参数不存在');
      const value = await inputValue(repo, definition, args.value);
      // 微信运营的后台配置与正式 AppID 绑定，换号后原账号的核对不能继续放行。
      if (item.wechat && args.mode === 'release' && args.itemId === 'wechat-app-id'
        && item.modes.release[args.itemId]?.value !== value?.value) item.wechat.evidence = {};
      if (value) item.modes[args.mode][definition.id] = value;
      else delete item.modes[args.mode][definition.id];
    } else throw new WorkflowError('平台资料栏目无效');
    return {};
  });
}

/** 动作交给原聊天执行，消息只包含任务标识，不包含凭据。 */
function handoff(repo, context, request, platformId) {
  const args = JSON.stringify({ projectPath: repo, workItemPath: context.workItemPath, platformId, requestId: request.id });
  if (request.action === PACKAGING) {
    const tasks = request.packagingTasks.map((key) => PACKAGING_TASKS[key]).join('和');
    return `工坊阶段 8 一键执行${tasks}。请用参数 ${args} 调用 read_platform_release_request，按请求范围实际执行缺项，保留原件，用 record_platform_release_action 回填结果。`;
  }
  if (request.action === PREFLIGHT) {
    return `$app-creator-workshop:app-release 工坊运行 App Store 提审预检。用参数 ${args} 调用 read_platform_release_request，按 app-release/references/app-store-preflight.md 运行工坊内置预检脚本，再用 record_platform_release_action 回填实际报告 evidencePath。扫描失败记录 failed 和原因；有发现的扫描仍为 completed。`;
  }
  if (request.action === EXPORT_MATERIALS) {
    return `$app-creator-workshop:app-release 工坊导出物料。用参数 ${args} 调用 read_platform_release_request。按返回渠道规范和实际项目内容生成可填写文案，复用有效素材，按需制作平台允许的公开图片。用 record_platform_release_action 回填 materials，工坊将自动打包 ZIP。真实截图、视频及资质缺口记为待补，留待人工确认。不执行上传或发布。`;
  }
  const generation = request.itemId || IMAGE_MATERIALS[request.action] ? '请用此请求 ID 为新图片命名，保留已回填的原图文件。生成失败时记录 failed。' : '';
  return `工坊阶段 8 平台接入请求。请用参数 ${args} 调用 read_platform_release_request，按平台规范执行已登记动作，再调用 record_platform_release_action 回填实际结果。${generation}${splashInstructions(context.stack, request)}`;
}

/** 只有当前项目和材料版本的待办可读取、交接或回填。 */
function currentRequest(item, context, id, packaging) {
  const request = item.requests.find((entry) => entry.id === id && entry.workItemPath === context.workItemPath);
  if (!request || request.status !== 'pending') throw new WorkflowError('平台请求不存在或已完成');
  if (request.basis !== requestBasis(item, request, packaging)) throw new WorkflowError('平台资料或打包前检查证据已变化，请重新发起请求');
  return request;
}

/** 创建绑定当前材料版本的请求，并拒绝绕过导出条件。 */
export async function requestPlatformReleaseAction(repo, context, args, signal) {
  return mutate(repo, context, args, signal, async (spec, item, state) => {
    if (!ACTIONS.includes(args.action)) throw new WorkflowError('平台操作无效');
    if (!context.projectId || !context.workItemPath) throw new WorkflowError('请选择项目工作项');
    if (args.action !== EXPORT_MATERIALS && !spec.stacks.includes(context.stack)) throw new WorkflowError('当前技术栈尚未确认支持该平台');
    if (args.action === PREFLIGHT && spec.id !== 'app-store') throw new WorkflowError('提审预检仅适用于 App Store');
    if (args.action === PREFLIGHT && args.mode !== undefined) throw new WorkflowError('提审预检不接受构建模式');
    if (args.action === EXPORT_MATERIALS && args.mode !== undefined) throw new WorkflowError('导出物料不接受构建模式');
    const packaging = packagingStatus(repo, state, args.action === 'export' || args.action === PACKAGING);
    if (args.action === PACKAGING) {
      if (args.mode !== undefined) throw new WorkflowError('打包前检查不接受构建模式');
      if (packaging.ready) throw new WorkflowError('项目清理和资源压缩已有有效记录，无需重复执行');
      // 卡片打开后若证据发生变化，不得把点击单项的意图自动扩大成两项。
      if (JSON.stringify(args.packagingTasks) !== JSON.stringify(packaging.missing)) {
        throw new WorkflowError('执行范围与当前缺项不符，请刷新卡片后重试');
      }
      const pending = PLATFORM_RELEASE_CATALOG.find(({ id }) => id !== spec.id && state.platforms[id]?.requests.some(
        (entry) => entry.workItemPath === context.workItemPath && entry.action === PACKAGING && entry.status === 'pending'
          && entry.basis === packaging.basis));
      if (pending) throw new WorkflowError(`请在 ${pending.label} 继续打包前任务`);
    } else if (args.packagingTasks !== undefined) throw new WorkflowError('当前操作不接受打包前任务');
    const itemId = IMAGE_MATERIALS[args.action] ?? (args.action === 'generate-image' ? args.itemId : undefined);
    if (args.action === 'generate-image' && !spec.materials.some((entry) => entry.id === itemId && entry.kind === 'image' && entry.generate
      && !['app-icon', 'startup-image'].includes(entry.id))) throw new WorkflowError('该材料不支持图片生成');
    if (args.itemId !== undefined && args.action !== 'generate-image') throw new WorkflowError('当前操作不接受材料标识');
    if (args.action === 'export') {
      if (!['debug', 'release'].includes(args.mode)) throw new WorkflowError('请选择构建模式');
      const readiness = projectPlatform(repo, spec, item, context, { remaining: 0 }, packaging, true).readiness[args.mode];
      if (!readiness.ready) throw new WorkflowError(`尚未准备：${readiness.missing.join('、')}`);
    }
    // 重新检查期间撤销旧放行结果，失败或中断不能继续使用旧证据。
    if (args.action === 'check-sdk') delete item.sdkPrivacy;
    const currentBasis = requestBasis(item, { action: args.action, itemId, mode: args.mode }, packaging);
    const existing = item.requests.find((request) => request.status === 'pending' && request.workItemPath === context.workItemPath
      && request.action === args.action && request.itemId === itemId && request.mode === args.mode && request.basis === currentBasis);
    if (existing) return { requestId: existing.id, message: handoff(repo, context, existing, spec.id) };
    const request = { id: randomUUID(), action: args.action, ...(itemId && { itemId }), ...(args.mode && { mode: args.mode }),
      ...(args.action === PACKAGING && { packagingTasks: packaging.missing }),
      workItemPath: context.workItemPath, status: 'pending', basis: currentBasis };
    item.requests.push(request);
    if (item.requests.length > 100) item.requests = item.requests.slice(-100);
    return { requestId: request.id, message: handoff(repo, context, request, spec.id) };
  });
}

/** 查询单次已登记的任务，供原聊天获得真实上下文。 */
export function readPlatformReleaseRequest(repo, context, args) {
  const spec = platform(args.platformId);
  const state = load(repo, context);
  const item = platformItem(repo, context, state, spec);
  const packaging = packagingStatus(repo, state, true);
  const request = currentRequest(item, context, args.requestId, packaging);
  const snapshot = projectPlatform(repo, spec, item, context, { remaining: 0 }, packaging, request.action === 'export');
  if (request.action === 'export' && !snapshot.readiness[request.mode].ready) throw new WorkflowError('导出材料、打包前检查或 SDK 状态已失效');
  if (request.action === EXPORT_MATERIALS) {
    const { id, label, reference } = spec;
    const contract = platformMaterialContract(spec);
    const values = Object.fromEntries([...contract.fields, ...contract.uploads]
      .map(({ id: key }) => [key, snapshot.values.materials[key]]).filter(([, value]) => value));
    return { request: { ...request }, platform: { id, label, reference, values: { materials: values } }, contract,
      ...(snapshot.wechatOperations?.plan?.drafts.length && { wechatDrafts: snapshot.wechatOperations.plan.drafts }),
      projectId: context.projectId, workItemPath: context.workItemPath, releaseWorkItemPath: context.releaseWorkItemPath, stack: context.stack };
  }
  const privacy = snapshot.signedRelease && (request.action === 'check-sdk' || (request.action === 'export' && request.mode === 'release'));
  return { request: { ...request }, platform: snapshot, projectId: context.projectId,
    ...(needsEngineSplash(context.stack, request) && { engineSplashInstructions: splashInstructions(context.stack, request) }),
    ...(request.action === PACKAGING && { packagingInstructions: '按 app-workflow-control/references/platform-release-review.md 实际执行 request.packagingTasks 中的缺项。先复用可核实记录，cleanup 用 app-artifact-cleanup 执行项目清理，compression 中适用的静态图统一用 app-image-optimization 默认执行一次 256 色感知量化，再按原格式编码。仅在用户明确指定 WebP 且允许相应格式变更时使用 --format webp 直接编码。其他资源使用本栈工具。保留原件，不越权删除、覆盖或发布。evidencePath 的 JSON 填 projectId、requestId，仅为成功项填 successfulRuns 和 observation。部分失败回填 failed、原因及成功项证据。' }),
    ...(privacy && { privacyInstructions: '按 app-workflow-control/references/platform-release-review.md 的正式签名上传包规则，核对隐私流程对 SDK 初始化与实际调用的影响。在 evidencePath 的 JSON 中回填 sdkPrivacy。缺少真实证据不得报通过。' }),
    workItemPath: context.workItemPath, releaseWorkItemPath: context.releaseWorkItemPath, stack: context.stack };
}

/** 接受已登记请求的结果，并验证输出与原材料版本对应。 */
export async function recordPlatformReleaseAction(repo, context, args, signal) {
  return mutate(repo, context, args, signal, async (spec, item, state) => {
    const packaging = packagingStatus(repo, state, true);
    const request = currentRequest(item, context, args.requestId, packaging);
    if (!['completed', 'failed'].includes(args.status)) throw new WorkflowError('平台结果状态无效');
    if (typeof args.detail === 'string' && args.detail.length > 1000) throw new WorkflowError('结果说明过长');
    if (request.action === PACKAGING) {
      recordPackaging(repo, context, request, state, args);
    } else if (args.status === 'completed') {
      if (request.action === EXPORT_MATERIALS) {
        if (!args.materials) throw new WorkflowError('请回填实际文案、上传素材及待补项');
        const bundle = await collectPlatformMaterials(repo, spec, item, args.materials);
        // 只向本地物料包追加已选文案，核对记录、后台标识和构建参数不进 ZIP。
        if (item.wechat?.scope.selected.includes('materials') && !item.wechatBlocked) {
          bundle.fields.push({ id: 'wechat-drafts', label: '微信运营草稿（待人工核对）',
            value: wechatOperationsPlan(item.wechat.scope).drafts.join('\n') });
        }
        request.output = await writePlatformMaterialsArchive(repo, { ...bundle, platformId: spec.id,
          platformLabel: spec.label, requestId: request.id }, signal);
        // 平台已有文字项在生成后直接回填，只有校验通过的填写值才参与候选门禁。
        for (const { id, value } of bundle.fields) {
          if (spec.materials.some((entry) => entry.id === id && entry.kind === 'text')) item.materials[id] = { value };
        }
        request.detail = bundle.missing.length ? `${bundle.fields.length} 项文案、${bundle.uploads.length} 个文件、${bundle.missing.length} 项待补`
          : `${bundle.fields.length} 项文案、${bundle.uploads.length} 个上传文件`;
      } else if (request.action === 'check-sdk') {
        if (!Array.isArray(args.sdks) || args.sdks.length !== spec.sdks.length) throw new WorkflowError('请记录每项 SDK 的实际开关与证据');
        const seen = new Set();
        for (const record of args.sdks) {
          const definition = spec.sdks.find(({ id }) => id === record?.id);
          if (!definition || seen.has(record.id) || typeof record.enabled !== 'boolean') throw new WorkflowError('SDK 检查结果无效');
          seen.add(record.id);
          const evidence = releaseFile(repo, record.evidencePath);
          item.sdks[record.id] = { configured: item.sdks[record.id]?.configured ?? definition.defaultEnabled,
            enabled: record.enabled, evidence };
        }
        if (signedRelease(spec, item) && args.evidencePath) {
          item.sdkPrivacy = verifySdkPrivacy(repo, spec, item, request, releaseFile(repo, args.evidencePath));
        }
      } else if (request.action === PREFLIGHT) {
        const expectedPath = `.workflow-control/platform-release/preflight/${request.id}.json`;
        if (args.evidencePath !== expectedPath) throw new WorkflowError('提审预检须回填本次请求的 JSON 报告');
        const evidence = releaseFile(repo, expectedPath);
        if (evidence.bytes > STATE_LIMIT) throw new WorkflowError('提审预检报告超出读取上限');
        const report = readJson(repo, expectedPath, '提审预检报告');
        const summary = report?.summary;
        if (report?.schemaVersion !== '1.0' || report.requestId !== request.id
          || report.tool?.name !== 'app-store-preflight'
          || typeof report.tool?.version !== 'string' || !report.tool.version.trim() || ![0, 2].includes(report.scannerExitCode)
          || !summary || !['critical', 'high', 'warn'].every((key) => Number.isSafeInteger(summary[key]) && summary[key] >= 0)
          || !Array.isArray(report.findings) || !Array.isArray(report.manualChecks)) {
          throw new WorkflowError('提审预检报告内容无效或不属于本次请求');
        }
        // 摘要只取经过校验的报告数字，避免聊天回填与报告不一致。
        if (!releaseFileCurrent(repo, evidence, true)) throw new WorkflowError('提审预检报告已变化，请重新回填');
        request.evidence = evidence;
        request.detail = `严重 ${summary.critical} 项，高 ${summary.high} 项，提示 ${summary.warn} 项`;
      } else {
        if (request.action === 'export') {
          if (!projectPlatform(repo, spec, item, context, { remaining: 0 }, packaging, true).readiness[request.mode]?.ready) throw new WorkflowError('导出材料、打包前检查或 SDK 状态已失效');
          const extension = extname(args.path ?? '').slice(1).toLowerCase();
          if (!spec.modes[request.mode].artifactExtensions.includes(extension)) throw new WorkflowError('导出文件类型与平台不匹配');
          const outputKey = fileIdentityKey(repo, args.path);
          const directoryKey = fileIdentityKey(repo, item.modes[request.mode]['output-directory'].value);
          if (!outputKey.startsWith(`${directoryKey}/`)) throw new WorkflowError('产物必须位于当前平台已登记的导出目录');
          request.output = releaseFile(repo, args.path, { format: true });
          request.evidence = releaseFile(repo, args.evidencePath);
          if (request.mode === 'release' && signedRelease(spec, item, extension)) verifySignedPackage(repo, spec, item, request);
          if (needsEngineSplash(context.stack, request)) {
            request.splashFiles = verifyEngineSplash(repo, context, spec.id, request, item.materials['startup-image']?.path);
          }
        } else {
          const id = request.itemId ?? IMAGE_MATERIALS[request.action];
          if (!spec.materials.some((material) => material.id === id && material.generate)) throw new WorkflowError('该平台没有对应图片材料');
          // 新图片通过校验后才切换材料引用，失败时仍可预览已回填的版本。
          const target = fileIdentityKey(repo, args.path);
          if (Object.values(item.materials).some((material) => material?.path && fileIdentityKey(repo, material.path) === target)) {
            throw new WorkflowError('生成的图片必须另存为新文件');
          }
          const output = await releaseImage(repo, args.path);
          if (request.action === 'generate-startup') {
            request.evidence = releaseFile(repo, args.evidencePath);
            if (needsEngineSplash(context.stack, request)) {
              // 先核实引擎确实引用这张图，失败时不替换平台卡片上的现有材料。
              request.splashFiles = verifyEngineSplash(repo, context, spec.id, { ...request, output });
            }
            output.evidence = request.evidence;
          }
          item.materials[id] = output;
          request.output = { path: output.path, bytes: output.bytes, modified: output.modified, changed: output.changed };
        }
      }
    }
    request.status = args.status;
    if (args.detail && (![EXPORT_MATERIALS, PREFLIGHT, PACKAGING].includes(request.action) || args.status === 'failed')) request.detail = args.detail;
    return {};
  });
}

/** 仅回读当前工作项该平台已完成的物料包，不接受任意文件路径。 */
export function downloadPlatformMaterials(repo, context, args) {
  const spec = platform(args.platformId);
  const item = load(repo, context).platforms[spec.id];
  const request = item?.requests.find(({ id, workItemPath, action, status }) => id === args.requestId
    && workItemPath === context.workItemPath && action === EXPORT_MATERIALS && status === 'completed');
  return readPlatformMaterialsArchive(repo, request?.output);
}

/** 仅允许投递已登记的固定交接消息，避免项目内文本冒充聊天命令。 */
export function allowPlatformReleaseHandoff(repo, context, text) {
  if (typeof text !== 'string') return false;
  const state = load(repo, context);
  const packaging = packagingStatus(repo, state);
  return PLATFORM_RELEASE_CATALOG.some(({ id }) => {
    if (!state.platforms[id]) return false;
    const item = platformItem(repo, context, state, platform(id));
    return item?.requests.some((request) => request.status === 'pending' && request.workItemPath === context.workItemPath
      && request.basis === requestBasis(item, request, packaging) && text === handoff(repo, context, request, id));
  });
}
