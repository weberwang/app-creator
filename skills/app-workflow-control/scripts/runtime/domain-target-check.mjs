import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fileIdentityKey, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { loadDomainConfirmationAuthority } from './visual-confirmation-domain.mjs';
import { validatePublicArtExperience } from './art-experience.mjs';
import { webTextReadbackOptions } from './web-text-stage.mjs';
import { loadHistoricalPromptApprovals } from './visual-prompt-acceptance.mjs';
import { validateSceneTargetReviews } from './multi-visual-contract.mjs';
import { readTargetRuntimeLayoutRef } from './runtime-layout-evidence.mjs';

const STACKS = Object.freeze({ cocos: 'cocos', phaser: 'phaser4', threejs: 'threejs' });
const SKILLS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
// V1 用于功能验证；视觉领域门直接接收统一的 V2–V3 阶段。
const VISUAL_STAGES = Object.freeze(['V2', 'LAYOUT', 'ASSETS', 'V3']);

/** 校验目标引用与当前项目内实际文件的一致性，防止路径或文件内容漂移。 */
function validateTargetFile(repo, reference, expected, label) {
  if (!reference || typeof reference !== 'object' || typeof reference.path !== 'string' || !/^[a-f0-9]{64}$/.test(reference.sha256 ?? '')) throw new WorkflowError(`${label} 缺少路径或 SHA-256`);
  const path = requireFile(repo, reference.path, label);
  const bytes = readFileSync(repoPath(repo, path, label).absolute);
  if (!bytes.length || createHash('sha256').update(bytes).digest('hex') !== reference.sha256) throw new WorkflowError(`${label} 实际文件与冻结身份不一致`);
  if (expected && (repoPath(repo, expected.path, label).relative !== path || expected.sha256 !== reference.sha256)) throw new WorkflowError(`${label} 未绑定当前目标文件`);
  return path;
}

/** 按对象身份验证领域记录绑定，不接受候选或状态错位的清单。 */
function validateWebIdentity(repo, manifest, work, target, stage) {
  const ref = manifest?.reference_target;
  const conditions = manifest?.scene_reconstruction_contract?.target_conditions;
  // V2 目标阶段不会调用完整资源清单门，必须在身份入口同样拒绝旧阶段语义。
  if (manifest?.visualStageModel !== 'module-four-phase-v1') throw new WorkflowError('领域清单缺少统一视觉阶段语义标记');
  if (manifest?.visualStage !== stage) throw new WorkflowError('领域清单视觉阶段与当前目标阶段不匹配');
  if (manifest?.workItemId !== work.workItemId || manifest?.candidateVersion !== target.candidateId) throw new WorkflowError('领域清单的工作项或候选版本错绑');
  if (!ref || typeof ref.original_file !== 'string' || !conditions) throw new WorkflowError('领域清单缺少冻结目标或场景目标条件');
  const sha = String(ref.target_sha256 ?? '').replace(/^sha256:/, '');
  validateTargetFile(repo, { path: ref.original_file, sha256: sha }, target.referenceTarget, '领域目标');
  if (!Array.isArray(ref.scene_ids) || !ref.scene_ids.includes(target.sceneId) || !Array.isArray(ref.state_ids) || !ref.state_ids.includes(target.stateId)) throw new WorkflowError('领域目标的场景或状态范围错绑');
  if (conditions.scene_id !== target.sceneId || conditions.state_id !== target.stateId || conditions.viewport?.width !== target.viewport?.width || conditions.viewport?.height !== target.viewport?.height) throw new WorkflowError('领域合同的场景、状态或 viewport 错绑');
  if (String(conditions.target_sha256 ?? '').replace(/^sha256:/, '') !== target.referenceTarget.sha256) throw new WorkflowError('领域目标条件未绑定冻结目标内容');
}

/** 读取 Unity 领域记录并对照显式包装；原生合同不提供的视图身份由包装冻结。 */
function validateUnityIdentity(repo, envelope, work, target, stage) {
  for (const [key, expected] of Object.entries({ workItemId: work.workItemId, targetId: target.targetId, candidateId: target.candidateId, sceneId: target.sceneId, stateId: target.stateId })) {
    if (envelope?.[key] !== expected) throw new WorkflowError(`Unity 领域包装 ${key} 未绑定当前目标`);
  }
  if (envelope.viewport?.width !== target.viewport?.width || envelope.viewport?.height !== target.viewport?.height) throw new WorkflowError('Unity 领域包装 viewport 错绑');
  validateTargetFile(repo, envelope.referenceTarget, target.referenceTarget, 'Unity 领域目标');
  // 布局与资源在 Unity 原生工作项中同属 V2，子任务身份由外层证据单独区分。
  const phase = stage === 'V3' ? 'V3' : 'V2';
  const native = readJson(repo, envelope.nativeWorkItemRef?.path, 'Unity 原生 Work Item');
  if (native.workItemId !== work.workItemId || native.projectId !== work.projectId || native.workItemType !== 'SCENE' || native.scene?.sceneId !== target.sceneId || native.scene?.stage !== phase) throw new WorkflowError('Unity 原生 Work Item 项目、场景、工作项或阶段错绑');
  let evidence = null;
  if (stage !== 'V2') {
    evidence = readJson(repo, envelope.nativeEvidenceRef?.path, 'Unity 原生 Evidence Manifest');
    if (evidence.workItemId !== work.workItemId || evidence.workItemType !== 'SCENE' || evidence.visualStage !== phase || evidence.verdict !== 'PASS') throw new WorkflowError('Unity 原生证据工作项、阶段或验收状态错绑');
    if (evidence.candidateId !== undefined && evidence.candidateId !== target.candidateId) throw new WorkflowError('Unity 原生证据候选身份错绑');
    // V3 不等待视觉决定。已提交的显式人工观察须与当前目标一致。
    if (stage === 'V3' && work.evidenceRef?.path && readJson(repo, work.evidenceRef.path, '运行清单').items?.some(row => row.category === 'art-experience-acceptance')) {
      validatePublicArtExperience(repo, work, target);
    }
  }
  return { native, evidence };
}

/** 在独立执行上下文等待异步文件门，禁止未完成的 Promise 被当作通过。 */
async function runDomainChecks({ repo, work, target, stage }) {
  if (!VISUAL_STAGES.includes(stage)) throw new WorkflowError(`不支持的领域校验阶段：${stage}`);
  const document = readJson(repo, target.domainEvidenceRef?.path, '目标领域证据');
  if (work.stack === 'roblox') {
    return (await import('./roblox-domain-check.mjs')).validateRobloxScene(repo, work, target, stage, document, validateTargetFile);
  }
  if (work.stack === 'unity') {
    const path = resolve(SKILLS_ROOT, 'unity-domain-contracts/scripts/runtime/visible-contract.mjs');
    const fullPath = resolve(SKILLS_ROOT, 'unity-domain-contracts/scripts/unity-contract-validation.mjs');
    if (!existsSync(path) || !existsSync(fullPath)) throw new WorkflowError('当前安装缺少 Unity 可见对象领域校验器');
    const { native, evidence } = validateUnityIdentity(repo, document, work, target, stage);
    const nativeValidator = await import(pathToFileURL(fullPath).href);
    // 完整原生入口已经覆盖可见对象与证据合同，同一目标只需校验一次。
    nativeValidator.validateWorkItem(native);
    if (evidence) nativeValidator.validateEvidence(evidence, native, null, repo);
    const promptApprovals = loadHistoricalPromptApprovals(repo, work, target, null, stage);
    if (stage === 'V3' && promptApprovals) {
      // 正式运行不得由两个各自通过、却来自不同批次的布局文件拼接证明。
      const nativeLayoutPath = evidence.uiLayoutMeasurementRef?.path;
      const runtime = readTargetRuntimeLayoutRef(repo, work, target.targetId);
      if (!nativeLayoutPath || !runtime || fileIdentityKey(repo, nativeLayoutPath) !== fileIdentityKey(repo, runtime.path)) {
        throw new WorkflowError('Unity V3 图片的原生布局与当前目标运行证据须来自同一次采集');
      }
    }
    const { validateUnityTextStage } = await import('./unity-text-stage.mjs');
    validateUnityTextStage(repo, work, target, stage, native, evidence);
    return;
  }
  const prefix = STACKS[work.stack];
  if (!prefix) throw new WorkflowError(`场景多目标不支持技术栈：${work.stack}`);
  validateWebIdentity(repo, document, work, target, stage);
  const domainPath = resolve(SKILLS_ROOT, `${work.stack}-domain-contracts/scripts/scene-reconstruction-contract.mjs`);
  const manifestPath = resolve(SKILLS_ROOT, `${prefix}-game-asset-integration/scripts/validate_visual_manifest.mjs`);
  if (!existsSync(domainPath) || !existsSync(manifestPath)) throw new WorkflowError(`当前安装缺少 ${work.stack} 场景领域校验器`);
  const { assertFormalImageManifestRoute } = await import('./formal-image-route.mjs');
  assertFormalImageManifestRoute(repo, work, document, stage);
  if (stage === 'V2') {
    const validator = await import(pathToFileURL(domainPath).href);
    const errors = validator.validateSceneReconstructionContract(document.scene_reconstruction_contract, document, { stage, projectRoot: repo });
    if (errors.length) throw new WorkflowError(`V2 场景还原合同失败：${errors.join('；')}`);
    return;
  }
  const validator = await import(pathToFileURL(manifestPath).href);
  const authority = await loadDomainConfirmationAuthority(repo, work, document, document);
  const promptApprovals = loadHistoricalPromptApprovals(repo, work, target, document, stage);
  // 仅带复用声明的场景可沿目标级确认链继承布局，世界设计路线使用当前工作项确认。
  const reuseLayout = work.visual?.reuse && work.visual.designRoute !== 'world-3d'
    ? (await import('./visual-reuse-binding.mjs')).validateSceneReuseReview : undefined;
  const options = {
    stage, authority, workItemId: work.workItemId, candidateVersion: target.candidateId,
    svgPlanContext: {
      layoutReviewRef: target.reviews?.LAYOUTLayout, workItemId: work.workItemId, candidateId: target.candidateId,
      resolveLayoutOwner: reuseLayout && ((ref, review) => reuseLayout(repo, work, target, 'LAYOUTLayout', ref, review)),
    },
    ...webTextReadbackOptions(repo, work, document, target, stage),
    ...(promptApprovals ? { verifiedHistoricalPromptApprovals: promptApprovals } : {}),
  };
  const errors = validator.validateManifest(document, { ...options, checkFiles: true, forceLayoutSourceFiles: true, projectRoot: repo, workItemType: 'SCENE' });
  errors.push(...await validator.checkManifestFiles(document, repo, options));
  if (errors.length) throw new WorkflowError(`${stage} 视觉资源清单失败：${[...new Set(errors)].join('；')}`);
}

/** 同步执行目标领域门并返回实际结果；调用方不能跳过或伪造未安装的校验器。 */
export function validateDomainTarget(repo, work, target, stage) {
  const input = JSON.stringify({ repo: resolve(repo), work, target, stage });
  const execution = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--domain-target-worker'], {
    cwd: resolve(repo), input, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024,
  });
  if (execution.error) throw new WorkflowError(`目标领域校验未完成：${execution.error.message}`);
  if (execution.status !== 0) throw new WorkflowError(`目标领域校验未通过：${(execution.stderr || execution.stdout || `退出码 ${execution.status}`).trim()}`);
  return true;
}

/** 三栈素材命令按本栈使用同一工作项和领域门，禁止绑定另一份清单放行。 */
export async function validateBoundVisualManifest(repo, manifestFile, binding, stage, expectedStack) {
  if (binding?.schemaVersion !== '1.0' || !['ASSETS', 'V3'].includes(stage) || !Object.hasOwn(STACKS, expectedStack)) {
    throw new WorkflowError('视觉清单工作项绑定或阶段无效');
  }
  const { loadWork } = await import('./workflow.mjs');
  const work = loadWork(repo, binding.workItemPath);
  const target = work.visual?.targets?.find((item) => item.targetId === binding.targetId);
  if (!target || work.stack !== expectedStack || work.workItemType !== 'SCENE' || work.visual.stage !== (stage === 'ASSETS' ? 'V2' : 'V3')) {
    throw new WorkflowError('视觉清单未绑定同技术栈、同阶段工作项和场景目标');
  }
  const projectFile = relative(repo, resolve(manifestFile)).replaceAll('\\', '/');
  const file = validateTargetFile(repo, target.domainEvidenceRef, null, '当前领域清单');
  if (fileIdentityKey(repo, projectFile) !== fileIdentityKey(repo, file)) throw new WorkflowError('视觉清单命令必须读取已绑定领域文件');
  const { assertAssetReview } = await import('./artifacts.mjs');
  const assetReview = assertAssetReview(repo, work, target);
  const validateReuseReview = work.visual.reuse && work.visual.designRoute !== 'world-3d'
    ? (await import('./visual-reuse-binding.mjs')).validateSceneReuseReview : undefined;
  // 独立素材命令复用当前目标通过 ASSETS 所需的确认链，V3 再由领域门读取正式运行证据。
  validateSceneTargetReviews(repo, work, target, 'ASSETS', { validateAssetReview: () => assetReview, validateReuseReview });
  return validateDomainTarget(repo, work, target, stage);
}

/** 专用子进程只读取校验输入和项目文件，不执行编辑器、服务或外部动作。 */
async function runWorker() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  await runDomainChecks(input);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === '--domain-target-worker') {
  runWorker().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
