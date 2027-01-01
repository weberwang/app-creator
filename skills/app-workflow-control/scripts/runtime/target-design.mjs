import { saveMeasurements } from './target-measurements.mjs';
import { repairStep } from './target-repair.mjs';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import { checkGenerationSize } from '../../../app-domain-toolkit/scripts/visual/generation-prompt.mjs';
import { designMappingFromPng, verifiedMasterPng } from './target-design-size.mjs';
import { changesDisplay } from './change-display.mjs';
import { DISPLAY_KINDS } from './change-groups.mjs';
import { revisionEditIds } from './change-assessment.mjs';
import { readImageRoutePolicy } from './image-route-policy.mjs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { inspectGenerationFile } from './generation-files.mjs';
import { requireText, requireOneOf } from './validation.mjs';
import { assertIndependentModuleDrafts } from './visual-baseline-identity.mjs';
import { productionIdentity } from './production-scope.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { assertModuleArtReady } from './module-art-direction.mjs';
import { tuningRecommendations, verifyTuningReference } from './visual-tuning.mjs';
import { verifyBriefVisualStandards, visualStandardsFor } from './visual-standards.mjs';
import { bindWorkSource, getWorkGameDisplay } from './work-source.mjs';
import { assertGameProjectBinding } from './game-project.mjs';
import { measuredOrientation } from '../../../app-domain-toolkit/scripts/visual/orientation-validation-scope.mjs';
import { plannedControls } from './module-placements.mjs';
import { assertDesignControls, assertReusableControls } from './control-design.mjs';
import { assertProducedAfter, readTargetJson, readTargetSteps, requireEqual, saveTargetBytes, saveTargetJson, saveTargetPng, targetFileKey, targetPng } from './target-records.mjs';

/** 首次独立显示和整体变化必须重新制图。局部范围也只允许原样沿用。 */
const NEW_SCOPES = ['scene', 'in-game', 'lobby', 'popup', 'page', 'layout', 'style'];
/** 允许保留完整主稿的局部任务仍须逐项举证原始来源。 */
const LOCAL_SCOPES = ['local', 'button', 'animation', 'template'];

/** 依实际 V1 及设备几何签发任务，禁止任意状态或占位空白图。 */
function checkBrief(repo, work, plan, brief, { historical = false } = {}) {
  productionIdentity(repo, work.globalVisualBaselineRef, 'V2.1 阶段 4 全局美术基线');
  requireOneOf(brief.mode, ['new', 'reuse'], '首次显示不能豁免，视觉目标 mode');
  requireOneOf(brief.scope, [...NEW_SCOPES, ...LOCAL_SCOPES], '视觉任务 scope');
  if (brief.sizePolicy !== undefined) requireOneOf(brief.sizePolicy, ['design', 'exact'], '主稿尺寸策略 sizePolicy');
  requireText(brief.composition, '代表状态的全部可见内容 composition');
  requireText(brief.constraints, '空间比例、布局与适配约束 constraints');
  requireOneOf(brief.stateId, plan.entries.filter(row => row.kind === 'state').map(row => row.id), '代表状态 stateId');
  const { width, height } = brief.viewport ?? {};
  const safe = brief.safeArea;
  if (![width, height, safe?.x, safe?.y, safe?.width, safe?.height].every(Number.isSafeInteger)
      || width <= 0 || height <= 0 || width * height > 40_000_000 || safe.x < 0 || safe.y < 0
      || safe.width <= 0 || safe.height <= 0 || safe.x + safe.width > width || safe.y + safe.height > height) {
    throw new WorkflowError('V2.1 目标设备 viewport 或安全区 safeArea 无效');
  }
  // 实际设备可以更长或更宽，不能把设计基准当成固定输出像素，也不能用当前设置重判历史稿。
  if (!historical && work.gameProjectRef) {
    if (!getWorkGameDisplay(work)) assertGameProjectBinding(repo, work);
    const display = getWorkGameDisplay(work);
    if (measuredOrientation(brief.viewport) !== display.orientation) {
      throw new WorkflowError(`V2.1 目标设备 viewport 与已确认的屏幕朝向不符（${display.label}）`);
    }
  }
  if (brief.mode === 'reuse') {
    if (NEW_SCOPES.includes(brief.scope)) throw new WorkflowError('首次场景、独立页面、弹窗及整体布局或风格变化必须生成新效果图');
    // 在查找跨工作项来源之前核对本轮变化，防止用另一份有效旧稿绕开本次送审。
    if (work.visual.stage === 'V2' && changedDesignSource(repo, work)) {
      throw new WorkflowError('新增或修改显示物体必须先出设计稿，请使用 mode=new 并在 V2.1 确认本轮变化');
    }
    requireText(brief.reason, '复用原稿的适用理由');
  } else if (brief.sourceWorkItem !== undefined) throw new WorkflowError('生成新效果图时不能指定复用工作项');
  if (plan.levelAssembly) {
    if (plan.levelAssembly.scope === 'assembly') requireEqual(brief.levelId, plan.levelAssembly.representativeLevelId, '代表关卡');
    else requireText(brief.levelId, '沿用装配时的实际代表关卡');
    if (!brief.levelRef) throw new WorkflowError('V2.1 须输入实际关卡配置或场景比例依据 levelRef');
  }
  if (brief.levelRef && !historical) productionIdentity(repo, brief.levelRef, 'V2.1 关卡输入');
}

/** 普通返工与自动续作都只认紧邻的上批原稿，不能跨过失效轮次借用历史确认。 */
function returnArchive(repo, work) {
  const latest = work.transitionHistory?.findLast(row => row.moduleChangeRef || row.to === 'RETURN');
  if (latest?.moduleChangeRef && latest.to === 'PROPOSAL') {
    const archive = readTargetJson(repo, latest.moduleChangeRef, '续作方案来源');
    const previous = archive.work;
    const scope = previous.evidenceRoot + '-return-' + latest.revision;
    if (previous.workItemId === work.workItemId && previous.revision + 1 === latest.revision && previous.productionGroupsRef
        && ['new-batch', 'continue'].includes(archive.preview?.route?.action)
        && (work.evidenceRoot === scope || work.evidenceRoot.startsWith(scope + '-V2-r'))) return archive;
    return;
  }
  const root = work.returnRecord?.evidenceRoot;
  const event = work.transitionHistory?.findLast(row => row.to === 'RETURN');
  if (!root || !event?.moduleChangeRef || event.moduleChangeRef.path !== root + '/module-change-' + event.revision + '.json') return;
  const archive = readTargetJson(repo, event.moduleChangeRef, '模块增量归档');
  const before = archive.work;
  if (before.workItemId !== work.workItemId || before.evidenceRoot !== root || !before.productionGroupsRef
    || archive.preview?.route?.action !== 'return') return;
  return archive;
}

/** 只要返修直接或联动修改显示组，就不能把造型变化藏在“几何不变”的判断里。 */
function changedDesignSource(repo, work) {
  const revision = work.moduleRevision;
  if (revision?.repairCause === 'design') return true;
  if (repairStep(work)) return false;
  const archive = revision ? undefined : returnArchive(repo, work);
  if (changesDisplay((revision ?? archive?.impact)?.assessment)
      || work.moduleChanges?.some(row => row.status === 'pending' && row.kind === 'design')) return true;
  if (revision?.scope !== 'production') return false;
  const editable = revisionEditIds(revision);
  const previous = readTargetJson(repo, revision.previousGroupsRef, '返修前的显示组');
  return previous.groups.some(group => editable.has(group.id) && DISPLAY_KINDS.has(group.kind));
}

/** 原稿通过来源、几何和卡槽复核后才能沿用，任何新设计图仍须重新送审。 */
function reuseSource(repo, work, spec) {
  let before;
  if (spec.sourceWorkItem) {
    const file = repoPath(repo, spec.sourceWorkItem, '已验收母稿工作项').relative;
    before = bindWorkSource(readJson(repo, file, '已验收母稿工作项'), file);
    if (before.globalState !== 'COMPLETE' || before.visual?.stage !== 'V4') throw new WorkflowError('跨工作项复用必须引用已验收的完整模块');
    assertModuleDecision(repo, before, 'V4', 'runtime-acceptance', before.moduleAcceptanceRef);
  } else if (work.moduleRevision?.scope === 'production') {
    before = readTargetJson(repo, work.moduleRevision.archiveRef, '修改影响归档').work;
    requireEqual(before.productionGroupsRef, work.moduleRevision.previousGroupsRef, '已评估的原稿');
  } else {
    before = returnArchive(repo, work)?.work;
    if (!before) throw new WorkflowError('首次制作缺少已验收原稿，须选择 new');
  }
  if (before.projectId !== work.projectId || before.stack !== work.stack || before.workItemType !== work.workItemType
      || before.visual?.objectId !== work.visual.objectId
      || before.visual.designRoute !== work.visual.designRoute || before.visual.hostId !== work.visual.hostId
      || before.visual.layerType !== work.visual.layerType) throw new WorkflowError('不得借用另一项目、页面或独立弹窗的视觉目标');
  requireEqual(before.globalVisualBaselineRef, work.globalVisualBaselineRef, '全局美术方向');
  const previous = readTargetJson(repo, before.productionGroupsRef, '母稿生产组');
  const { freeze, master, layout, assets, preview } = readTargetSteps(repo, before);
  if (!freeze || !previous.visualTarget?.masterRef) throw new WorkflowError('原稿缺少有效视觉目标，须重新制图');
  requireEqual(freeze.result.productionGroupsRef, before.productionGroupsRef, '母稿冻结来源');
  requireEqual(previous.workItemId, before.workItemId, '母稿所属工作项');
  // 旧分组必须仍指向该工作项实际签发的设计、批准、拆解和素材，不能只继承一个可读的主稿文件。
  for (const [key, value] of Object.entries({ ...master.result, ...layout.result, manifestRef: assets.result.manifestRef,
    ...preview.result, previewStepRef: preview.ref })) requireEqual(previous.visualTarget[key], value, '母稿冻结来源 ' + key);
  for (const name of ['stateId', 'viewport', 'safeArea']) requireEqual(spec[name], previous.visualTarget[name], '复用原稿 ' + name);
  verifiedMasterPng(repo, previous.visualTarget.masterRef, '复用的完整效果图', { ...previous.visualTarget, sizePolicy: spec.sizePolicy });
  return before.productionGroupsRef;
}

/** 审阅标签取 V1 状态名称或说明的首句，避免卡片只显示内部编号或大段功能描述。 */
function reviewStateLabels(plan) {
  return Object.fromEntries(plan.entries.filter(row => row.kind === 'state').map(row => {
    const text = String(row.name || row.title || row.description || row.id).trim().split(/[。！？\r\n]/, 1)[0] || row.id;
    const chars = Array.from(text);
    return [row.id, chars.length > 24 ? chars.slice(0, 23).join('') + '…' : text];
  }));
}

/** 整图承接当前模块实际出现的专项类别，不能将其他模块的同类规范一概套用。 */
export function designStandards(repo, work, artReferences, variants = []) {
  const categories = ['ui', ...(work.visual.designRoute === 'world-2d' ? ['scene'] : []),
    ...(artReferences ?? []).map(row => row.category)];
  return visualStandardsFor(repo, work, { category: 'composition', categories, artReferences,
    kind: 'formal-design', reviewId: 'visual-target', itemId: 'master',
    itemIds: ['master', ...variants.map((_, index) => 'variant-' + (index + 1))] });
}

/** 发出工坊和独立美术任务共用的简报，交稿时再整批核对并送交用户确认。 */
export async function issueDesignBrief(repo, work, plan, spec, directory) {
  checkBrief(repo, work, plan, spec);
  if (spec.artReferences !== undefined) throw new WorkflowError('V2.1 artReferences 由已确认专项设定生成，简报不得另填');
  if (spec.visualStandards !== undefined) throw new WorkflowError('V2.1 visualStandards 由已批准的视觉规范生成，简报不得另填');
  const artReferences = assertModuleArtReady(repo, work, plan);
  const visualStandards = designStandards(repo, work, artReferences);
  if (spec.controlSpecs !== undefined) throw new WorkflowError('V2.1 controlSpecs 由 V1 方案生成，简报不得另填');
  const controlSpecs = plannedControls(plan);
  const policy = readImageRoutePolicy(repo, work);
  const method = work.visual.designSource?.kind === 'figma-direct' ? 'figma-direct' : policy?.designImageMethod ?? 'host-tool';
  // 目标视口和安全区继续定义布局基准。硬件屏幕与直接设计的画布已确定，始终精确交付。
  const sizePolicy = work.stack === 'esp32' || method === 'figma-direct' ? 'exact' : spec.sizePolicy ?? 'design';
  const brief = {
    ...spec, kind: 'visual-brief', requestId: randomUUID(), method, sizePolicy, formalImageMethod: policy?.formalImageMethod ?? 'per-asset',
    workItemId: work.workItemId, objectId: work.visual.objectId, modulePlanRef: work.visual.modulePlanRef,
    globalVisualBaselineRef: work.globalVisualBaselineRef, stateLabels: reviewStateLabels(plan),
    ...(artReferences && { artReferences }),
    ...(visualStandards && { visualStandards }),
    ...(controlSpecs.length && { controlSpecs }),
    ...(spec.mode === 'reuse' && { sourceGroupsRef: reuseSource(repo, work, { ...spec, sizePolicy }) }),
  };
  if (brief.mode === 'reuse') checkReusedBrief(repo, brief, plan);
  if (spec.levelRef) {
    // 关卡入口可在 V3 演进，冻结设计时的原件供追溯，不能把后续源码反算成生产前输入。
    const input = inspectGenerationFile(repo, spec.levelRef.path, { keepBytes: true });
    brief.levelInputRef = await saveTargetBytes(repo, directory + '/design/level-input.dat', input.bytes);
    if (plan.levelAssembly?.scope === 'unchanged') brief.entryRef = inspectGenerationFile(repo, plan.levelAssembly.entryPath);
  }
  return { briefRef: await saveTargetJson(repo, directory + '/design/brief.json', brief) };
}

/** 核对原始请求、项目方向和 V1 的绑定，核对本次交稿的关卡输入及另存位置。 */
export function loadDesignBrief(repo, work, plan, step, options) {
  const brief = readTargetJson(repo, step.result.briefRef, 'V2.1 设计简报');
  if (brief.kind !== 'visual-brief' || brief.workItemId !== work.workItemId || brief.objectId !== work.visual.objectId) {
    throw new WorkflowError('视觉目标简报与当前对象不匹配');
  }
  checkBrief(repo, work, plan, brief, { historical: options?.historical || work.visual.stage !== 'V2' });
  if (work.stack === 'esp32' || brief.method === 'figma-direct') requireEqual(brief.sizePolicy, 'exact', '固定画布尺寸策略');
  requireEqual(brief.modulePlanRef, work.visual.modulePlanRef, '简报 V1 方案');
  requireEqual(Object.keys(brief.stateLabels ?? {}).sort(), Object.keys(reviewStateLabels(plan)).sort(), '简报 V1 状态');
  // 每次继续制作和读回都复核确认记录，避免换图、撤回或新批准沿用旧简报。
  requireEqual(brief.artReferences, assertModuleArtReady(repo, work, plan), '简报 V2.0 专项设定');
  // 核对当前合成稿授权的公共控件。后续确认的模块主稿设置不能反向改写已有简报。
  verifyBriefVisualStandards(repo, work, brief);
  requireEqual(brief.controlSpecs ?? [], plannedControls(plan), '简报 V1 控件 controlSpecs');
  if (brief.mode === 'reuse') checkReusedBrief(repo, brief, plan);
  requireEqual(brief.globalVisualBaselineRef, work.globalVisualBaselineRef, '简报美术方向');
  requireEqual(brief.formalImageMethod, readImageRoutePolicy(repo, work)?.formalImageMethod ?? 'per-asset', '简报正式素材路线');
  if (brief.levelRef) {
    productionIdentity(repo, brief.levelInputRef, '冻结关卡输入');
    requireEqual(brief.levelInputRef.path, step.result.briefRef.path.replace(/brief\.json$/u, 'level-input.dat'), '关卡设计输入');
    if (brief.entryRef && work.visual.stage === 'V2') productionIdentity(repo, brief.entryRef, '沿用的正式关卡入口');
  }
  return brief;
}

/** 冻结和读回均检查原稿覆盖的状态，避免用已撤销的入口或旧倍率绕过交稿校验。 */
function checkReusedBrief(repo, brief, plan) {
  const prior = readTargetJson(repo, brief.sourceGroupsRef, '原稿生产组').visualTarget;
  const original = readTargetJson(repo, prior.briefRef, '原稿设计简报');
  requireEqual(brief.artReferences, original.artReferences, '专项设定变化须用 mode=new 制作新稿，复用依据');
  requireEqual(brief.visualStandards, original.visualStandards, '视觉规范变化须用 mode=new 制作新稿，复用依据');
  assertReusableControls(brief, original);
  // 控件以外的装饰、文案、状态也属于显示对象，不能只核对交互控件。
  const before = readTargetJson(repo, original.modulePlanRef, '原稿模块方案');
  /** 不比较后台逻辑，避免无关的函数或数据变化使原稿失效。 */
  const visible = source => source.entries.filter(row => ['element', 'state'].includes(row.kind));
  requireEqual(visible(plan), visible(before), '显示要素或状态有变化须用 mode=new 先出设计稿，复用范围');
  for (const key of ['composition', 'constraints', 'viewport', 'safeArea', 'stateId']) {
    requireEqual(brief[key], original[key], '原稿 ' + key + ' 变化须用 mode=new 先出设计稿，复用依据');
  }
}

/** 有来源的设计资料也不得重复使用阶段 4 代表稿、V1 功能图或受控运行证据。 */
function excludeNonDesign(repo, work, images) {
  assertIndependentModuleDrafts(repo, work, images);
  const paths = new Set(images.map(ref => targetFileKey(repo, ref)));
  const manifest = work.moduleIncrementRef ? readTargetJson(repo, work.moduleIncrementRef, 'V1 增量方案')
    : readTargetJson(repo, readTargetJson(repo, work.modulePlanDecisionRef, 'V1 决定').manifestRef, 'V1 设计图清单');
  /** V1 图可能嵌套于条目、预览或附件中，不能只检查文件名。 */
  function exclude(value) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.path === 'string' && paths.has(targetFileKey(repo, value))) {
      throw new WorkflowError('不得使用 V1 流程图、旧运行截图代替生产前效果图');
    }
    for (const part of Object.values(value)) exclude(part);
  }
  exclude(manifest);
  // 迁移和修订会撤销旧运行清单，仍须识别其中登记的截图路径。
  for (const item of work.invalidatedRefs ?? []) {
    if (!item.path?.endsWith('.json') || !existsSync(repoPath(repo, item.path).absolute)) continue;
    let old;
    try { old = readJson(repo, item.path, '已撤销证据'); } catch { continue; }
    if (old?.workItemId !== work.workItemId) continue;
    if (Array.isArray(old.evidence)) exclude(old.evidence);
    if (!Array.isArray(old.items)) continue;
    for (const file of old.items) {
      if (file?.status !== 'PASS' || !file.path?.toLowerCase().endsWith('.png')) continue;
      if (existsSync(repoPath(repo, file.path).absolute)) exclude(inspectGenerationFile(repo, file.path));
    }
  }
}

/** 差异稿允许局部画幅，不能继承整屏视口的比例误差或覆盖已指定的交付尺寸。 */
function checkVariantSize(brief, row, bytes) {
  if (brief.method === 'figma-direct' || !row?.generationInputs) return;
  const issues = [];
  checkGenerationSize(row.generationInputs, { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }, issues, { exact: true });
  if (issues.length) throw new WorkflowError('V2.1 状态 ' + row.stateId + ' ' + issues.join('；'));
}

/** 生产设计图须实际可解码。只验证格式、大小及图源，不自动判断视觉质量。 */
async function checkSource(repo, row) {
  const bytes = targetPng(repo, row.imageRef, 'V2.1 设计稿');
  const { default: sharp } = await import('../../../app-skill-runtime/sharp.mjs');
  try {
    await sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'error' }).raw().toBuffer();
  } catch {
    throw new WorkflowError('V2.1 图片不能解码或数据不完整');
  }
  return bytes;
}

/** 校验交稿类型与请求身份，拒绝用事后运行证据、流程图或同名文件补签。 */
function verifyRecord(repo, work, record, brief, briefRef) {
  if (record?.kind !== 'visual-master' || record.requestId !== brief.requestId || record.method !== brief.method
      || record.stateId !== brief.stateId || record.workItemId !== brief.workItemId || record.objectId !== brief.objectId) {
    throw new WorkflowError('须提供本轮 visual-master 正式设计交稿记录，不能以流程图或运行截图代替');
  }
  requireEqual(record.briefRef, briefRef, '设计交稿的简报');
  requireEqual(record.artReferences, brief.artReferences, '设计交稿须继承 V2.0 专项设定 artReferences');
  // 设定页是构图参考，不能将其直接改名当作模块效果图。
  const sources = new Set((brief.artReferences ?? []).map(row => targetFileKey(repo, row.imageRef)));
  if (sources.size && [record, ...(Array.isArray(record.variants) ? record.variants : [])].some(row =>
    row?.imageRef && sources.has(targetFileKey(repo, row.imageRef)))) {
    throw new WorkflowError('V2.0 专项设定原图不能代替 V2.1 完整效果图或差异稿');
  }
  // 有冻结节点的直接设计只核对原始节点与预览，不要求设计师编造生图提示词。
  if (brief.method !== 'figma-direct' || !record.figmaDesignRef) requireText(record.prompt, '实际设计提示或 Figma 节点来源');
  if (record.variants !== undefined && (!Array.isArray(record.variants) || record.variants.length > 99
      || record.variants.some(row => !row?.imageRef || !row.stateId || row.difference?.length > 4000))) {
    throw new WorkflowError('差异状态 variants 须为包含状态和独立图片引用的数组，最多 99 项，每项差异说明不超过 4000 字');
  }
  // 精调只产生一份新候选，仍须通过原始设计约束和新稿整卡确认。
  for (const row of [record, ...(record.variants ?? [])]) {
    if (row.visualStandards !== undefined) throw new WorkflowError('设计交稿通过 briefRef 继承视觉规范，不得另填 visualStandards');
    if (brief.visualStandards?.some(standard => standard.imageRef && targetFileKey(repo, standard.imageRef) === targetFileKey(repo, row.imageRef))) {
      throw new WorkflowError('已批视觉规范的效果图不能代替 V2.1 新主稿或差异稿');
    }
    if (row.tuningRef) verifyTuningReference(repo, work, { tuningRef: row.tuningRef, image: row.imageRef });
    if (row.tuningRecommendations !== undefined) tuningRecommendations(row.tuningRecommendations);
  }
  assertDesignControls(repo, work, brief, record);
}

/** 允许沿用未改动的状态，但不能用改名或调换顺序的上轮原图冒充整批新稿。 */
function allPreviousImages(repo, previous, images) {
  const prior = [previous?.masterRef, ...(previous?.variants ?? []).map(row => row.imageRef)].filter(Boolean);
  if (!prior.length) return false;
  // 仅在本次交稿中比较等长原件，不保存内容标识，也不一次读入整批图片。
  const sizes = new Map();
  for (const ref of prior) {
    const stat = lstatSync(repoPath(repo, ref.path, '上一轮设计稿').absolute, { throwIfNoEntry: false });
    if (!stat?.isFile()) throw new WorkflowError('上一轮设计稿须为项目内存在的普通文件');
    const { size } = stat;
    if (!sizes.has(size)) sizes.set(size, []);
    sizes.get(size).push(ref);
  }
  return images.every(image => {
    const bytes = targetPng(repo, image, '设计交稿图片');
    return sizes.get(bytes.length)?.some(ref => ref.path === image.path
      || bytes.equals(targetPng(repo, ref, '上一轮设计稿')));
  });
}

/** 一个代表状态仅有一张主稿，只有需要独立视觉依据的差异状态才产生附图。 */
export async function acceptDesign(repo, work, plan, brief, briefRef, spec, directory) {
  if (brief.mode === 'reuse') {
    if (spec !== undefined) throw new WorkflowError('复用已有设计时禁止替换原稿');
    const original = readTargetJson(repo, brief.sourceGroupsRef, '原稿生产组').visualTarget;
    return { masterRef: original.masterRef, measurementsRef: original.measurementsRef, designMapping: original.designMapping, variants: original.variants.filter(variant =>
      plan.entries.some(row => row.kind === 'state' && row.id === variant.stateId)), sourceGroupsRef: brief.sourceGroupsRef };
  }
  verifyRecord(repo, work, spec, brief, briefRef);
  const states = new Set(plan.entries.filter(row => row.kind === 'state').map(row => row.id));
  states.delete(brief.stateId);
  const images = [spec.imageRef, ...(spec.variants ?? []).map(item => item.imageRef)];
  for (const image of images) productionIdentity(repo, image, '设计交稿图片');
  if (new Set(images.map(image => targetFileKey(repo, image))).size !== images.length) throw new WorkflowError('差异状态不得重复提交同一张效果图');
  excludeNonDesign(repo, work, images);
  const previousRef = work.moduleRevision?.previousGroupsRef ?? returnArchive(repo, work)?.work.productionGroupsRef;
  if (previousRef) {
    const old = readTargetJson(repo, previousRef, '上一轮生产分组').visualTarget;
    if (allPreviousImages(repo, old, images)) throw new WorkflowError('本轮设计稿不能全部使用旧图，须先提交覆盖显示变化的新稿');
  }
  for (const image of images) assertProducedAfter(repo, briefRef, image, '设计交稿');
  const variants = [];
  const master = await checkSource(repo, spec);
  const designMapping = designMappingFromPng(master, brief, spec.generationInputs, 'V2.1 状态 ' + spec.stateId);
  const masterRef = await saveTargetPng(repo, directory + '/design/master.png', master);
  for (const variant of spec.variants ?? []) {
    if (!states.delete(variant.stateId)) throw new WorkflowError('差异稿须对应 V1 独立差异状态');
    requireText(variant.difference, '差异稿须标明局部变化');
    const bytes = await checkSource(repo, variant);
    checkVariantSize(brief, variant, bytes);
    variants.push({ stateId: variant.stateId, difference: variant.difference,
      imageRef: await saveTargetPng(repo, directory + '/design/variants/' + variants.length + '.png', bytes) });
  }
  const recordRef = await saveTargetJson(repo, directory + '/design/source.json', spec);
  const design = { masterRef, designMapping, variants, recordRef };
  const measurementsRef = await saveMeasurements(repo, brief, design, directory, spec);
  return { ...design, measurementsRef };
}

/** 冻结后读取控制器保存的原始字节，不依赖生图工具临时输出目录。 */
export function checkDesign(repo, work, brief, briefRef, design) {
  // 冻结后仍按 V1 枚举复查每张图的状态和文件，避免同时重写交稿与审阅清单蒙混过关。
  const states = new Set([brief.stateId]);
  const files = new Set([targetFileKey(repo, design.masterRef)]);
  for (const { stateId, imageRef, difference } of design.variants) {
    const key = targetFileKey(repo, imageRef);
    if (!Object.hasOwn(brief.stateLabels, stateId) || states.has(stateId) || files.has(key)) {
      throw new WorkflowError('差异稿须对应 V1 独立差异状态和独立图页');
    }
    requireText(difference, '差异稿须标明局部变化');
    states.add(stateId);
    files.add(key);
  }
  let source;
  if (brief.mode === 'reuse') {
    requireEqual(design.sourceGroupsRef, brief.sourceGroupsRef, '效果图复用依据');
    const prior = readTargetJson(repo, design.sourceGroupsRef, '原稿分组').visualTarget;
    requireEqual(design.masterRef, prior.masterRef, '原始效果图');
    requireEqual(design.designMapping, prior.designMapping, '复用原稿映射');
    requireEqual(design.variants, prior.variants.filter(row => Object.hasOwn(brief.stateLabels, row.stateId)), '复用差异稿');
  } else {
    source = readTargetJson(repo, design.recordRef, 'V2.1 设计交稿记录');
    verifyRecord(repo, work, source, brief, briefRef);
    const directory = design.recordRef.path.replace(/source\.json$/u, '');
    requireEqual(design.masterRef.path, directory + 'master.png', '设计稿保存位置');
    /** 控制器按交稿顺序另存图片，差异稿必须对应同一状态和序号。 */
    const identity = item => [item.stateId, item.difference];
    requireEqual(design.variants.map(identity), (source.variants ?? []).map(identity), '差异稿说明与状态');
    design.variants.forEach((row, index) => requireEqual(row.imageRef.path, directory + 'variants/' + index + '.png', '差异稿保存位置'));
  }
  const bytes = targetPng(repo, design.masterRef, '完整效果图');
  const mapping = designMappingFromPng(bytes, brief, source?.generationInputs, 'V2.1 主稿');
  requireEqual(design.designMapping, mapping, '完整效果图视口映射');
  for (const [index, variant] of design.variants.entries()) {
    checkVariantSize(brief, source?.variants[index], targetPng(repo, variant.imageRef, '状态差异稿'));
  }
}
