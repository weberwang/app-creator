import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { imageType } from './stage5-review-records.mjs';
import { rawEvidence } from './scene-design-contract.mjs';
import { productionIdentity } from './production-scope.mjs';

/** 方案区分可见背景与环境反射。引擎专属参数由实际宿主回读，不强制启用昂贵效果。 */
const modes = {
  lighting: ['realtime', 'baked', 'mixed', 'unlit'],
  shadows: ['realtime', 'baked', 'mixed', 'contact', 'off'],
  sky: ['skybox', 'procedural', 'geometry', 'color', 'interior'],
  reflections: ['environment', 'probe', 'realtime', 'mixed', 'off'],
  atmosphere: ['fog', 'volumetric', 'artistic', 'off'],
  postProcessing: ['enabled', 'off'],
};

/** 简化策略要留下可复查的取舍，避免默认关掉所有效果也能过关。 */
const simplified = new Set(['unlit', 'off', 'contact', 'color', 'interior']);

/** 日志、方案与空间规格共用定位前缀，便于定位返修阶段。 */
function check(condition, message) {
  if (!condition) throw new WorkflowError('三维环境渲染：' + message);
}

/** 不接受空白或仅声明通过的字段。 */
function description(value, field) {
  check(typeof value === 'string' && value.trim() && !/^(?:pass|n\/?a|todo|通过|待定|不适用)$/i.test(value.trim()), field + ' 缺少具体内容');
}

/** V1 只冻结意图和验收预算，允许 V2 依据宿主能力决定实现。 */
export function assertEnvironmentGoal(goal) {
  for (const key of ['lighting', 'shadows', 'sky', 'tier']) description(goal?.[key], 'V1 environment.' + key);
  check(Number.isFinite(goal.frameBudgetMs) && goal.frameBudgetMs > 0, 'V1 environment.frameBudgetMs 必须为正数');
}

/** V2 生产分组和专项模型规格共享一套环境决策。 */
export function assertEnvironmentPlan(plan) {
  for (const [key, choices] of Object.entries(modes)) {
    const item = plan?.[key];
    const field = 'V2 environmentPlan.' + key;
    check(choices.includes(item?.mode), field + '.mode 须为 ' + choices.join('、'));
    description(item.details, field + '.details');
    if (simplified.has(item.mode)) description(item.reason, field + '.reason');
  }
  description(plan.fallback, 'V2 environmentPlan.fallback');
}

/** V3 的原始引擎输出绑定本次运行、场景或分组摘要，防止复用另一场景的测量。 */
export function assertEnvironmentRun(repo, work, goal, plan, run, basis, excluded = []) {
  assertEnvironmentGoal(goal);
  assertEnvironmentPlan(plan);
  description(run.engineSessionId, 'V3 engineSessionId');
  const path = rawEvidence(repo, run.environmentRef, 'V3 environmentRef', work, work.evidenceRoot, [basis, ...excluded]);
  const actual = readJson(repo, path, 'V3 环境回读');
  check(actual?.workItemId === work.workItemId && actual.engineSessionId === run.engineSessionId
    && actual.basisSha256 === basis.sha256, 'V3 环境回读未绑定当前工作项、运行会话和版本');
  check(actual.status === 'PASS', 'V3 环境回读未通过');
  description(actual.camera, 'V3 代表机位 camera');
  description(actual.measurement, 'V3 实测平台、分辨率、负载与采样口径 measurement');
  for (const key of Object.keys(modes)) {
    const item = actual.settings?.[key];
    check(item?.mode === plan[key].mode, 'V3 settings.' + key + '.mode 与 V2 方案不一致');
    description(item.value, 'V3 settings.' + key + '.value');
  }
  // 动态与烘焙阴影均需核实投射和接收对象，接触贴片可用锚点和承影面表达。
  if (plan.shadows.mode !== 'off') {
    description(actual.settings.shadows.casters, 'V3 阴影投射对象 casters');
    description(actual.settings.shadows.receivers, 'V3 阴影接收对象 receivers');
  }
  check(actual.tier === goal.tier, 'V3 实测画质档位与 V1 不一致');
  check(Number.isFinite(actual.frameTimeMs) && actual.frameTimeMs > 0, 'V3 必须提供有效实测帧时间 frameTimeMs');
  check(actual.frameTimeMs <= goal.frameBudgetMs, 'V3 帧时间超过 V1 预算，请按降级方案调整后复测');
  return actual;
}

/** 原生场景只使用模块报告。读取 V1 冻结规格，禁止通过改写 V3 报告放宽预算。 */
export function assertModuleEnvironment(repo, work, plan, report, pass, passPaths) {
  if (work.visual?.designRoute !== 'world-3d') return;
  const snapshot = readJson(repo, productionIdentity(repo, work.visual.functionBaselineRef, 'V1 空间基线'));
  const ref = snapshot.world3dBlockoutRefs?.spatialSpecRef;
  const spatial = readJson(repo, productionIdentity(repo, ref, 'V1 空间规格'));
  const outputs = pass.filter(item => passPaths.has(fileIdentityKey(repo, item.path)));
  check(typeof report.environmentRef?.path === 'string' && outputs.some(item =>
    item.category === 'world-environment' && item.path === report.environmentRef.path),
    'V3 module-runtime.environmentRef 须绑定本轮独立 world-environment PASS 输出');
  const captures = outputs.filter(item => ['runtime-capture', 'world-capture'].includes(item.category));
  check(captures.length, 'V3 须登记代表机位截图 world-capture 或复用 runtime-capture，供 V4 人工检查');
  // 冻结前只校验文件头和审阅卡体积限制，避免无效附件到 V4 才暴露。绝不分析截图内容。
  for (const capture of captures) {
    const fd = openSync(repoPath(repo, capture.path).absolute, 'r');
    try {
      check(fstatSync(fd).size <= 15 * 1024 * 1024, 'V3 代表机位截图超过审阅卡 15 MiB 限制');
      const header = Buffer.alloc(14);
      imageType(header.subarray(0, readSync(fd, header)));
    } finally { closeSync(fd); }
  }
  return assertEnvironmentRun(repo, work, spatial.environment, plan.environmentPlan, report, work.productionGroupsRef, [ref]);
}

/** V4 只核实代表机位图及读数来自已冻结的运行，图中效果由用户判断。 */
export function assertEnvironmentReview(repo, work, manifest) {
  const frozen = readJson(repo, productionIdentity(repo, work.moduleRunRef, 'V3 运行冻结记录'));
  /** 先核对冻结时的版本，避免换掉清单后把设计预览当成实机画面。 */
  function frozenOutput(path) {
    const ref = frozen.evidence?.find(item => item.path === path);
    return readJson(repo, productionIdentity(repo, ref, 'V3 环境验收材料'));
  }
  const evidence = frozenOutput(work.evidenceRef.path);
  const captures = evidence.items.filter(item => item.status === 'PASS' && ['runtime-capture', 'world-capture'].includes(item.category));
  check(manifest.items.some(({ image }) => image?.path && captures.some(item => item.path === image.path)
    && frozen.evidence.some(ref => ref.path === image.path && ref.sha256 === image.sha256)),
    'V4 请在审阅项 image 中展示本轮 V3 冻结的代表机位截图');
  const runtime = frozenOutput(evidence.items.find(item => item.category === 'module-runtime' && item.status === 'PASS')?.path);
  const actual = frozenOutput(runtime.environmentRef?.path);
  return '三维环境验收 · ' + actual.camera + '，' + actual.tier + ' 档实测 ' + actual.frameTimeMs
    + ' 毫秒/帧。请沿代表路线检查主体明暗、阴影接地、天空衔接、材质反射、远近层次和曝光变化。';
}
