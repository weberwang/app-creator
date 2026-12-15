import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readJson, repoPath, requireFile, fileIdentityKey, WorkflowError } from './io.mjs';
import { assertVisualReuse, resolveReuseOwner } from './visual-reuse-binding.mjs';
import { loadDomainConfirmationAuthority } from './visual-confirmation-domain.mjs';
import { validatePublicArtExperience } from './art-experience.mjs';
import { validateFlutterDesign } from './flutter-design-contract.mjs';
import { isFigmaApp, validateFigmaAppStage } from './figma-app-contract.mjs';
import { webTextReadbackOptions } from './web-text-stage.mjs';

const SKILLS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const WEB_PREFIX = Object.freeze({ cocos: 'cocos', phaser: 'phaser4', threejs: 'threejs' });
const require = createRequire(import.meta.url);

/** 按项目内真实文件和摘要核对领域输入，避免引用在确认后被替换。 */
function identity(repo, ref, label) {
  if (!ref || typeof ref.path !== 'string' || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '')) throw new WorkflowError(`${label} 缺少路径或 SHA-256`);
  const path = requireFile(repo, ref.path, label);
  const bytes = readFileSync(repoPath(repo, path, label).absolute);
  if (!bytes.length || createHash('sha256').update(bytes).digest('hex') !== ref.sha256) throw new WorkflowError(`${label} 内容与引用不一致`);
  return path;
}

/** 将单目标领域证据绑定到工作项、候选和 V2 已确认目标。 */
function readEnvelope(repo, work, stage) {
  const path = identity(repo, work.visual.domainEvidenceRef, '单目标领域证据');
  const doc = readJson(repo, path, '单目标领域证据');
  for (const [key, expected] of Object.entries({ schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, workItemType: work.workItemType, visualStageModel: 'module-four-phase-v1', visualStage: stage, objectId: work.visual.objectId, candidateId: work.visual.candidateId })) {
    if (doc?.[key] !== expected) throw new WorkflowError(`单目标领域证据 ${key} 未绑定当前对象或阶段`);
  }
  // Roblox 正式源由领域封套和 Studio 同批回读绑定，生产中不要求额外选图。
  const targetPath = identity(repo, doc.referenceTarget, '领域目标');
  if (work.stack !== 'roblox') {
    const review = readJson(repo, work.visual.reviews?.V2?.path, 'V2 目标确认');
    if (targetPath !== identity(repo, review.referenceTarget, 'V2 目标') || doc.referenceTarget.sha256 !== review.referenceTarget.sha256) throw new WorkflowError('领域证据未绑定 V2 已确认目标');
  }
  if (work.workItemType === 'DISPLAY_LAYER' && (doc.hostId !== work.visual.hostId || doc.layerType !== work.visual.layerType)) throw new WorkflowError('领域证据显示层宿主或类型错绑');
  return doc;
}

/** 校验 Unity 独立显示层的原生工作项和阶段证据。 */
async function validateUnity(repo, work, stage, doc) {
  if (work.workItemType !== 'DISPLAY_LAYER') throw new WorkflowError('Unity 单目标领域合同仅适用于 DISPLAY_LAYER');
  const phase = stage === 'V3' ? 'V3' : 'V2';
  const native = readJson(repo, identity(repo, doc.nativeWorkItemRef, 'Unity 原生工作项'), 'Unity 原生工作项');
  if (native.workItemId !== work.workItemId || native.projectId !== work.projectId || native.workItemType !== 'DISPLAY_LAYER' || native.displayLayer?.displayLayerId !== work.visual.objectId || native.displayLayer?.hostSceneId !== work.visual.hostId || native.displayLayer?.type !== work.visual.layerType || native.displayLayer?.stage !== phase) throw new WorkflowError('Unity 显示层原生身份、宿主或阶段错绑');
  const full = await import(pathToFileURL(resolve(SKILLS_ROOT, 'unity-domain-contracts/scripts/unity-contract-validation.mjs')).href);
  full.validateWorkItem(native);
  if (stage !== 'V2') {
    const evidence = readJson(repo, identity(repo, doc.nativeEvidenceRef, 'Unity 原生证据'), 'Unity 原生证据');
    if (evidence.workItemId !== work.workItemId || evidence.workItemType !== 'DISPLAY_LAYER' || evidence.visualStage !== phase || evidence.verdict !== 'PASS') throw new WorkflowError('Unity 显示层原生证据身份或阶段错绑');
    // 原生候选仅服务布局实测；存在时仍必须对应当前显示层候选。
    if (evidence.candidateId !== undefined && evidence.candidateId !== work.visual.candidateId) throw new WorkflowError('Unity 显示层布局候选身份错绑');
    full.validateEvidence(evidence, native, null, repo);
    const { validateUnityTextStage } = await import('./unity-text-stage.mjs');
    validateUnityTextStage(repo, work, {
      targetId: work.visual.objectId, candidateId: work.visual.candidateId, sceneId: work.visual.hostId,
      stateId: doc.stateId, referenceTarget: doc.referenceTarget, reviews: work.visual.reviews,
    }, stage, native, evidence);
    // V3 不等待视觉决定。已提交的显式人工观察须与当前目标一致。
    if (stage === 'V3' && work.evidenceRef?.path && readJson(repo, work.evidenceRef.path, '运行清单').items?.some(row => row.category === 'art-experience-acceptance')) {
      validatePublicArtExperience(repo, work, { targetId: work.visual.objectId, candidateId: work.visual.candidateId, stateId: doc.stateId, viewport: doc.viewport, referenceTarget: doc.referenceTarget });
    }
  }
}

/** 校验 Web 显示层清单、当前宿主和独立显示层的结构及实际文件。 */
async function validateWeb(repo, work, stage, doc) {
  if (work.workItemType !== 'DISPLAY_LAYER') throw new WorkflowError('游戏技术栈单目标领域合同仅适用于 DISPLAY_LAYER');
  const manifest = readJson(repo, identity(repo, doc.manifestRef, '显示层视觉清单'), '显示层视觉清单');
  if (manifest.visualStageModel !== 'module-four-phase-v1' || manifest.visualStage !== stage || manifest.workItemId !== work.workItemId || manifest.candidateVersion !== work.visual.candidateId) throw new WorkflowError('显示层清单的阶段、工作项或候选错绑');
  const { assertFormalImageManifestRoute } = await import('./formal-image-route.mjs');
  assertFormalImageManifestRoute(repo, work, manifest, stage);
  const target = manifest.reference_target;
  const sha = String(target?.target_sha256 ?? '').replace(/^sha256:/, '');
  if (identity(repo, { path: target?.original_file, sha256: sha }, '清单视觉目标') !== identity(repo, doc.referenceTarget, '领域目标') || sha !== doc.referenceTarget.sha256) throw new WorkflowError('显示层清单未绑定当前视觉目标');
  const planning = manifest.scene_reconstruction_contract?.display_layer_planning;
  const layers = planning?.inventory;
  if (!Array.isArray(layers) || layers.length !== 1 || layers[0]?.layer_id !== work.visual.objectId || layers[0]?.host_scene_id !== work.visual.hostId || layers[0]?.type !== work.visual.layerType) throw new WorkflowError('显示层清单未绑定唯一对象、宿主和层类型');
  const contract = await import(pathToFileURL(resolve(SKILLS_ROOT, `${work.stack}-domain-contracts/scripts/scene-reconstruction-contract.mjs`)).href);
  const options = { stage, projectRoot: repo, displayLayerScope: 'display-layer' };
  let errors;
  if (stage === 'V2') errors = contract.validateSceneReconstructionContract(manifest.scene_reconstruction_contract, manifest, options);
  else {
    const validator = await import(pathToFileURL(resolve(SKILLS_ROOT, `${WEB_PREFIX[work.stack]}-game-asset-integration/scripts/validate_visual_manifest.mjs`)).href);
    const authority = await loadDomainConfirmationAuthority(repo, work, manifest, doc);
    const verifiedOptions = {
      ...options, authority, workItemId: work.workItemId, candidateVersion: work.visual.candidateId,
      svgPlanContext: {
        layoutReviewRef: work.visual.reviews?.LAYOUTLayout, workItemId: work.workItemId, candidateId: work.visual.candidateId,
        // 显示层只能继承其已声明复用链中的布局确认。
        resolveLayoutOwner: (_ref, review) => resolveReuseOwner(repo, work, review.workItemId, 'LAYOUTLayout'),
      },
      ...webTextReadbackOptions(repo, work, manifest, {
        targetId: work.visual.objectId, sceneId: work.visual.hostId, stateId: doc.stateId,
        candidateId: work.visual.candidateId, referenceTarget: doc.referenceTarget, reviews: work.visual.reviews,
      }, stage),
    };
    errors = validator.validateManifest(manifest, { ...verifiedOptions, checkFiles: true, forceLayoutSourceFiles: true, workItemType: 'DISPLAY_LAYER' });
    errors.push(...await validator.checkManifestFiles(manifest, repo, verifiedOptions));
  }
  if (errors.length) throw new WorkflowError(`显示层领域合同失败：${[...new Set(errors)].join('；')}`);
}

/** Flutter 页面和独立显示层从 LAYOUT 起校验真实布局规格；V2 不预造未来布局。 */
function validateFlutter(repo, work, stage, doc) {
  if (!['PAGE', 'DISPLAY_LAYER'].includes(work.workItemType)) throw new WorkflowError('Flutter 单目标领域合同仅适用于 PAGE 或 DISPLAY_LAYER');
  if (work.workItemType === 'DISPLAY_LAYER') validateFlutterLayerContext(repo, work, stage, doc);
  const targetReview = readJson(repo, work.visual.reviews?.V2?.path, 'Flutter V2 目标确认');
  if (targetReview.scope?.kind !== 'full-object') throw new WorkflowError('Flutter V2 必须确认完整目标范围，样本或单项决定不能提升为整页目标');
  if (stage === 'V2') return;
  const path = identity(repo, doc.layoutSpecRef, 'Flutter 页面布局规格');
  if (path !== doc.layoutSpecRef.path || work.invalidatedRefs?.some((ref) => fileIdentityKey(repo, ref.path) === fileIdentityKey(repo, path))) throw new WorkflowError('Flutter 布局规格使用非规范路径或 RETURN 已作废引用');
  const yaml = require(resolve(SKILLS_ROOT, 'app-skill-runtime/dependencies.cjs'))('yaml');
  const spec = yaml.parse(readFileSync(repoPath(repo, path).absolute, 'utf8'));
  if (spec?.page?.id !== work.visual.objectId) throw new WorkflowError('Flutter 布局规格未绑定当前页面');
  const mode = doc.visualValidationMode ?? 'usability';
  if (!['usability', 'exact'].includes(mode)) throw new WorkflowError('Flutter 视觉验收模式必须是 usability 或 exact');
  // 只有显式精确还原才要求完整 fidelity 矩阵，普通可用性验收不强制像素对齐。
  if (stage === 'V3' && mode === 'exact' && spec.phase !== 'fidelity') throw new WorkflowError('Flutter exact 模式需要真实 fidelity 布局规格');
  const validator = require(resolve(SKILLS_ROOT, 'adaptive-layout-implementation/scripts/validate-layout-spec.js'));
  const [errors] = validator.validate(spec);
  if (errors.length) throw new WorkflowError(`Flutter 布局合同失败：${errors.join('；')}`);
  if (spec.phase === 'fidelity') {
    const approved = new Map([[identity(repo, doc.referenceTarget, 'Flutter 已确认目标'), doc.referenceTarget.sha256]]);
    // 其他视口的目标必须有各自真实确认，不能把一张主目标冒充全部状态。
    for (const extra of doc.additionalTargets ?? []) {
      const path = identity(repo, extra.referenceTarget, 'Flutter 额外视觉目标');
      if (isFigmaApp(work)) { approved.set(path, extra.referenceTarget.sha256); continue; }
      const review = readJson(repo, identity(repo, extra.reviewRef, 'Flutter 额外目标确认'), 'Flutter 额外目标确认');
      if (work.workItemType === 'DISPLAY_LAYER' && (review.hostId !== work.visual.hostId || review.layerType !== work.visual.layerType)) throw new WorkflowError('Flutter 额外目标确认未绑定显示层当前宿主或层类型');
      if (review.workItemId !== work.workItemId) {
        // 继承必须沿已验证的 V2 复用链追到真实所有者，且该目标确实列入来源领域证据。
        assertVisualReuse(repo, work);
        resolveReuseOwner(repo, work, review.workItemId, 'V2');
        let owner = work;
        while (owner.workItemId !== review.workItemId) owner = readJson(repo, owner.visual.reuse.sourceWorkItemRef.path, '额外目标复用来源');
        const sourceDoc = readJson(repo, identity(repo, owner.visual.domainEvidenceRef, '来源领域证据'), '来源领域证据');
        const matches = (sourceDoc.additionalTargets ?? []).filter((entry) => entry?.referenceTarget?.path === extra.referenceTarget.path && entry.referenceTarget.sha256 === extra.referenceTarget.sha256 && entry.reviewRef?.path === extra.reviewRef.path && entry.reviewRef.sha256 === extra.reviewRef.sha256);
        if (matches.length !== 1) throw new WorkflowError('Flutter 额外目标未绑定复用来源的确认');
      }
      if (review.objectId !== work.visual.objectId || review.candidateId !== work.visual.candidateId || review.stage !== 'V2' || review.purpose !== 'target' || review.decision !== 'APPROVED' || typeof review.userMessageRef !== 'string' || !review.userMessageRef.trim() || identity(repo, review.referenceTarget, 'Flutter 额外目标确认文件') !== path || review.referenceTarget.sha256 !== extra.referenceTarget.sha256 || identity(repo, { path: review.targetRef, sha256: review.targetSha256 }, 'Flutter 额外确认图') !== path) throw new WorkflowError('Flutter 额外视口目标缺少当前对象的真实确认');
      if (approved.has(path) && approved.get(path) !== extra.referenceTarget.sha256) throw new WorkflowError('Flutter 视觉目标内容身份冲突');
      approved.set(path, extra.referenceTarget.sha256);
    }
    /** 确保对照目标对应主目标或已独立确认的视口目标。 */
    const verifyTarget = (path, sha256) => {
      const target = identity(repo, { path, sha256 }, 'Flutter 对照目标');
      if (approved.get(target) !== sha256) throw new WorkflowError('Flutter 对照用例未绑定已确认目标');
    };
    for (const item of spec.parity_cases) {
      verifyTarget(item.target_screenshot, item.target_sha256);
      // 文件存在性是技术事实；画面效果仍由用户检查，不自动读取或判断截图。
      const runtime = requireFile(repo, item.flutter_screenshot, 'Flutter 实际运行证据');
      if (!statSync(repoPath(repo, runtime).absolute).size) throw new WorkflowError('Flutter 实际运行证据不能为空');
    }
    for (const alignment of spec.critical_alignments) {
      const evidence = alignment.evidence;
      const targetPath = repoPath(repo, evidence.target_screenshot, 'Flutter 对齐目标').relative;
      if (!approved.has(targetPath)) throw new WorkflowError('Flutter 对齐证据未绑定已确认目标');
      verifyTarget(targetPath, approved.get(targetPath));
      for (const field of ['flutter_screenshot', 'actual_measurement_output']) {
        const path = requireFile(repo, evidence[field], `Flutter 对齐证据 ${field}`);
        if (!statSync(repoPath(repo, path).absolute).size) throw new WorkflowError(`Flutter 对齐证据 ${field} 不能为空`);
      }
    }
  }
  // 两种模式均核验逐项设计还原；exact 额外执行上述完整 fidelity 矩阵。
  validateFlutterDesign(repo, work, stage, doc);
}

/** 把显示层的人工确认和运行证据冻结到实际宿主，防止迁移后沿用旧验收。 */
function validateFlutterLayerContext(repo, work, stage, doc) {
  const names = ['V2', ...(stage !== 'V2' && !isFigmaApp(work) ? ['LAYOUTDecomposition', 'LAYOUTLayout'] : []), ...(['ASSETS', 'V3'].includes(stage) ? ['ASSETS'] : []), ...(stage === 'V3' ? ['V3'] : [])];
  let runtimeReview;
  for (const name of names) {
    const path = identity(repo, work.visual.reviews?.[name], `${name} 显示层确认`);
    const review = readJson(repo, path, `${name} 显示层确认`);
    if (review.hostId !== work.visual.hostId || review.layerType !== work.visual.layerType) throw new WorkflowError(`${name} 显示层确认未绑定当前宿主或层类型`);
    if (name === 'V3') runtimeReview = review;
  }
  if (stage !== 'V3') return;
  const path = identity(repo, doc.runtimeContextRef, 'Flutter 显示层运行上下文');
  const context = readJson(repo, path, 'Flutter 显示层运行上下文');
  if (identity(repo, runtimeReview.runtimeContextRef, 'V3 运行上下文确认') !== path || runtimeReview.runtimeContextRef.sha256 !== doc.runtimeContextRef.sha256) throw new WorkflowError('V3 显示层确认未绑定当前运行上下文');
  for (const [key, expected] of Object.entries({ schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId, candidateId: work.visual.candidateId, hostId: work.visual.hostId, layerType: work.visual.layerType })) {
    if (context?.[key] !== expected) throw new WorkflowError(`Flutter 显示层运行上下文 ${key} 未绑定当前对象或宿主`);
  }
  // 不同显示层不一定具有关闭或焦点行为，但每项都须明确说明其适用性。
  for (const action of ['open', 'close', 'focus-restore']) {
    const items = Array.isArray(context.interactions) ? context.interactions.filter((item) => item?.action === action) : [];
    if (items.length !== 1) throw new WorkflowError(`Flutter 显示层运行上下文缺少唯一的 ${action} 记录`);
    const item = items[0];
    if (item.status === 'PASS') identity(repo, item.evidenceRef, `Flutter 显示层 ${action} 运行证据`);
    else if (item.status !== 'NOT_APPLICABLE' || typeof item.reason !== 'string' || !item.reason.trim()) throw new WorkflowError(`Flutter 显示层 ${action} 须提供通过证据或不适用原因`);
  }
}

/** 在独立进程中运行异步领域合同，调用方同步等待结果。 */
async function run(repo, work, stage, { historical = false } = {}) {
  if (!['V2', 'LAYOUT', 'ASSETS', 'V3'].includes(stage)) throw new WorkflowError('单目标领域检查只适用于 V2–V3');
  const doc = readEnvelope(repo, work, stage);
  const figma = validateFigmaAppStage(repo, work, stage, doc);
  /** 当前阶段的领域引用不可重新使用 RETURN 已撤销的历史证据。 */
  const currentIdentity = (root, ref, label) => {
    if (ref?.path && work.invalidatedRefs?.some((item) => fileIdentityKey(root, item.path) === fileIdentityKey(root, ref.path))) throw new WorkflowError(`${label} 使用 RETURN 已作废证据`);
    return identity(root, ref, label);
  };
  if (work.stack === 'roblox') return (await import('./roblox-domain-check.mjs')).validateRobloxLayer(repo, work, stage, doc);
  if (work.stack === 'unity') return validateUnity(repo, work, stage, doc);
  if (WEB_PREFIX[work.stack]) return validateWeb(repo, work, stage, doc);
  if (work.stack === 'flutter') return validateFlutter(repo, work, stage, doc);
  if (work.stack === 'expo') return (await import('./expo-domain-check.mjs')).validateExpo(repo, work, stage, doc, currentIdentity, figma?.nativeTextAppearance);
  if (work.stack === 'taro') return (await import('./taro-domain-check.mjs')).validateTaro(repo, work, stage, doc, currentIdentity, { historical });
  // 非视觉技术栈不安装 UI 校验器，只有 ESP32 领域验证才加载其依赖。
  if (work.stack === 'esp32') return (await import('./esp32-domain-check.mjs')).validateEsp32(repo, work, stage, doc, currentIdentity, figma?.nativeTextAppearance);
  throw new WorkflowError('单目标领域合同不支持当前技术栈');
}

/** 在阶段门内同步等待真实领域校验，拒绝缺失或失败的输入。 */
export function validateSingleDomainTarget(repo, work, stage, { historical = false } = {}) {
  const input = JSON.stringify({ repo: resolve(repo), work, stage, historical });
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--single-domain-worker'], { cwd: resolve(repo), input, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
  if (result.error) throw new WorkflowError(`单目标领域校验未完成：${result.error.message}`);
  if (result.status !== 0) throw new WorkflowError(`单目标领域校验未通过：${(result.stderr || result.stdout || `退出码 ${result.status}`).trim()}`);
  return true;
}

/** 领域模块可间接加载控制器，工作进程入口不阻塞模块自身初始化。 */
async function runWorker() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const { repo, work, stage, historical } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  await run(repo, work, stage, { historical });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === '--single-domain-worker') {
  runWorker().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
