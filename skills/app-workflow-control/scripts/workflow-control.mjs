#!/usr/bin/env node
import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { isDirectEntry } from '../../app-skill-runtime/direct-entry.mjs';
import { GAME_STACKS, GATES, STACKS, TRANSITIONS, VISUAL_STAGES } from './runtime/constants.mjs';
import { assertRequirementExploration, exploreRequirements } from './runtime/requirement-exploration.mjs';
import { assertProductionAnalysis } from './runtime/production-analysis.mjs';
import { freezeGrayboxScope } from './runtime/graybox-scope.mjs';
import { grayboxChecklist } from './runtime/game-graybox.mjs';
import { readJson, repoPath, WorkflowError } from './runtime/io.mjs';
import { recoverWorkLock, withWorkLock } from './runtime/work-lock.mjs';
import { loadProfile, requireOneOf, requireText } from './runtime/validation.mjs';
import { assessChange, reviseModule, advanceVisual, canVerifyEngineering, checkProtectedAction, checkVisualDraft, completeUnit, initializeWork, inspect, loadWork, response, retryStageCommit, transitionWork } from './runtime/workflow.mjs';
import { prepareWorkRecords, reassessWork, recordWorkResult } from './runtime/records.mjs';
import { reuseVisualReviews } from './runtime/visual-reuse.mjs';
import { workflowMode } from './runtime/task-policy.mjs';
import { transitionGates, visualHandoff } from './runtime/workflow-steps.mjs';
import { rebindUpstream } from './runtime/upstream-rebinding.mjs';
import { advanceGameStage, assertGameProjectBinding, gameArchitectureTemplate } from './runtime/game-project.mjs';
import { assertProductProjectReady } from './runtime/product-stage-gates.mjs';
import { checkStage4StyleDraft } from './runtime/stage4-style-review-tools.mjs';
import { visualTarget } from './runtime/target-command.mjs';
import { currentRequirements } from './runtime/current-requirements.mjs';
import { integrityReport } from './runtime/integrity-report.mjs';
import { projectDesigns } from './runtime/project-designs.mjs';
import { productExpansion } from './runtime/product-expansion.mjs';
import { expansionStep } from './runtime/product-expansion-record.mjs';
import { listProjectArt } from './runtime/module-art-direction.mjs';
import { exportCurrentRequirements } from './runtime/current-requirements-export.mjs';
import { verifyFoundation } from './runtime/artifacts.mjs';

/** CLI 每个命令允许的参数，用于尽早拒绝拼错和越权操作。 */
const OPTIONS = Object.freeze({
  init: ['repo', 'work-item', 'stack', 'id', 'type', 'objective', 'project-id', 'object-id', 'host-id', 'layer-type', 'mode', 'stage', 'release-intent', 'final-integration', 'integration-purpose', 'production-scope', 'production-batch', 'production-dependencies', 'design-route', 'design-intent', 'design-source', 'design-source-message', 'design-source-scope', 'design-image-method', 'formal-image-method', 'game-project', 'mount-layer'],
  'game-stage': ['repo', 'work-item', 'spec', 'return-to', 'reason'],
  status: ['repo', 'work-item', 'progress'], check: ['repo', 'work-item'], run: ['repo', 'work-item'],
  'recover-lock': ['repo', 'work-item', 'lock-id'],
  'git-commit': ['repo', 'work-item'],
  'assess-change': ['repo', 'work-item', 'spec'],
  'explore-requirements': ['repo', 'work-item', 'scope', 'spec'],
  'design-idea': ['repo', 'work-item', 'id', 'spec'],
  'expand-product': ['repo', 'work-item', 'spec'],
  'graybox-checklist': ['repo', 'work-item', 'manifest'],
  'art-library': ['repo', 'work-item'],
  'current-requirements': ['repo', 'work-item', 'write'],
  integrity: ['repo', 'work-item'],
  'revise-module': ['repo', 'work-item', 'spec'],
  'visual-target': ['repo', 'work-item', 'step', 'spec', 'groups', 'dry-run'],
  transition: ['decision', 'repo', 'work-item', 'to', 'reason', 'affected-scope', 'return-resolution'],
  'visual-stage': ['groups', 'decision', 'repo', 'work-item', 'to'], 'unit-check': ['repo', 'work-item', 'result'],
  plan: ['repo', 'work-item', 'spec'], record: ['repo', 'work-item', 'unit', 'report'],
  reassess: ['repo', 'work-item', 'spec'],
  'rebind-upstream': ['repo', 'work-item', 'reason', 'final-integration', 'production-scope', 'production-batch', 'production-dependencies'],
  'reuse-visual': ['repo', 'work-item', 'source-work-item', 'impact', 'reason', 'group-ids'],
  'check-action': ['repo', 'work-item', 'action-id', 'effect', 'target'],
  'check-visual-draft': ['repo', 'work-item'],
  'check-global-visual-draft': ['repo', 'work-item', 'proposal'],
  lint: ['repo'],
});

/** 解析并执行唯一公共控制 CLI，未知参数永不静默丢弃。 */
export async function main(argv = process.argv.slice(2)) {
  const command = argv.shift();
  if (!OPTIONS[command]) throw new WorkflowError(`未知命令：${command ?? '(空)'}；支持 ${Object.keys(OPTIONS).join(', ')}`);
  const args = parseCommandArgs(argv);
  for (const name of Object.keys(args)) if (name !== '_' && !OPTIONS[command].includes(name)) throw new WorkflowError(`${command} 不接受 --${name}`);
  if (args._.length) throw new WorkflowError(`不接受位置参数：${args._.join(' ')}`);
  const repo = resolve(args.repo ?? process.cwd());
  if (!existsSync(repo)) throw new WorkflowError(`项目目录不存在：${repo}`, 'NOT_FOUND');
  if (command === 'init') return output(await initializeWork({ repo, args, workflowEntry: true }));
  if (command === 'lint') return output(await lintPackage(repo));
  if (command === 'integrity') return output(integrityReport(repo, args['work-item']), true);
  if (command === 'run') return output(await runSafe({ repo, workItem: args['work-item'] }), true);
  requireText(args['work-item'], '--work-item');
  repoPath(repo, args['work-item'], 'Work Item 路径');
  if (command === 'git-commit') return output(await retryStageCommit({ repo, workItem: args['work-item'] }), true);
  if (command === 'recover-lock') {
    requireText(args['lock-id'], '--lock-id');
    return output(recoverWorkLock(repo, args['work-item'], args['lock-id']));
  }
  if (command === 'visual-target') {
    return output(await visualTarget({ repo, workItem: args['work-item'], step: args.step, spec: args.spec,
      groups: args.groups, dryRun: args['dry-run'] }));
  }
  if (command === 'game-stage') {
    const returnTo = args['return-to'];
    if (returnTo === undefined) {
      requireText(args.spec, '--spec');
      if (args.reason !== undefined) throw new WorkflowError('只有阶段回退需要 --reason');
    } else {
      requireOneOf(returnTo, ['1', '2', '3'], '--return-to');
      requireText(args.reason, '--reason');
      if (args.spec !== undefined) throw new WorkflowError('阶段回退与提交 --spec 不可同时执行');
    }
    return output(await advanceGameStage({ repo, workItem: args['work-item'], specPath: args.spec,
      ...(returnTo !== undefined ? { returnTo: Number(returnTo), reason: args.reason } : {}), loadWork }));
  }
  if (command === 'plan') {
    requireText(args.spec, '--spec');
    return output(await prepareWorkRecords({ repo, workItem: args['work-item'], planPath: args.spec }), true);
  }
  if (command === 'reassess') {
    requireText(args.spec, '--spec');
    return output(await reassessWork({ repo, workItem: args['work-item'], specPath: args.spec }), true);
  }
  if (command === 'rebind-upstream') {
    for (const key of ['final-integration', 'production-scope', 'production-batch', 'production-dependencies']) {
      if (args[key] !== undefined) requireText(args[key], '--' + key);
    }
    return output(await rebindUpstream({ repo, workItem: args['work-item'], reason: args.reason,
      finalIntegration: args['final-integration'], scopePath: args['production-scope'], batchId: args['production-batch'],
      dependenciesPath: args['production-dependencies'] }), true);
  }
  if (command === 'record') {
    requireText(args.unit, '--unit');
    requireText(args.report, '--report');
    return output(await recordWorkResult({ repo, workItem: args['work-item'], unitId: args.unit, reportPath: args.report }), true);
  }
  if (command === 'reuse-visual') {
    for (const name of ['source-work-item', 'impact', 'reason']) requireText(args[name], `--${name}`);
    if (args['group-ids'] !== undefined) requireText(args['group-ids'], '--group-ids');
    const groupIds = args['group-ids'] === undefined ? undefined : String(args['group-ids']).split(',').map((id) => id.trim());
    return output(await reuseVisualReviews({ repo, workItem: args['work-item'], sourceWorkItem: args['source-work-item'], impact: args.impact, reason: args.reason, groupIds }), true);
  }
  if (command === 'check-action') {
    for (const name of ['action-id', 'effect', 'target']) requireText(args[name], `--${name}`);
    return output(checkProtectedAction({ repo, workItem: args['work-item'], actionId: args['action-id'], effect: args.effect, target: args.target }), true);
  }
  if (command === 'check-visual-draft') return output(checkVisualDraft({ repo, workItem: args['work-item'] }), true);
  if (command === 'check-global-visual-draft') {
    requireText(args.proposal, '--proposal');
    return output(checkStage4StyleDraft({ repo, workItem: args['work-item'], proposalPath: args.proposal }), true);
  }
  if (command === 'status' || command === 'check') {
    if (args.progress !== undefined && args.progress !== true) throw new WorkflowError('--progress 不接受参数值');
    const result = inspect({ repo, workItem: args['work-item'], check: command === 'check' });
    if (args.progress) {
      process.stdout.write(`${result.metadata.progress}\n`);
      return result;
    }
    return output(result, command === 'check');
  }
  if (command === 'transition') {
    requireText(args.to, '--to');
    return output(await transitionWork({ repo, workItem: args['work-item'], to: args.to, args }));
  }
  if (command === 'graybox-checklist') {
    // 首次制作先持锁冻结原始范围。诊断和历史回查不覆盖原清单，不生成决定。
    return withWorkLock(repo, args['work-item'], async () => {
      const work = loadWork(repo, args['work-item']);
      const manifest = args.manifest && readJson(repo, args.manifest, '灰盒审阅清单');
      if (manifest && (manifest.kind !== 'module-plan' || manifest.workItemId !== work.workItemId
        || manifest.productionBatchId !== work.productionBatchId)) throw new WorkflowError('灰盒检查清单与工作项或批次不匹配');
      if ((work.visual?.stage ?? work.moduleStage) === 'V1') {
        assertRequirementExploration(repo, work);
        const plan = work.visual?.modulePlanRef ?? work.modulePlanRef;
        if (!plan) throw new WorkflowError('请先绑定当前完整玩法方案');
        assertProductionAnalysis(readJson(repo, plan.path), repo, work);
      }
      const report = grayboxChecklist(repo, work, manifest);
      if (!manifest && (work.visual?.stage ?? work.moduleStage) === 'V1') {
        report.changed = await freezeGrayboxScope(repo, work, report.metadata.graybox);
      }
      return output(report, Boolean(manifest));
    });
  }
  if (command === 'art-library') {
    const work = loadWork(repo, args['work-item']);
    return output({ status: 'PASS', stage: work.stageId, changed: false, blocking: [], next: [],
      metadata: { artLibrary: listProjectArt(repo, work) } });
  }
  if (command === 'expand-product') {
    if (args.spec !== undefined) requireText(args.spec, '--spec');
    const result = await productExpansion({ repo, workItem: args['work-item'], spec: args.spec });
    return output({ status: 'PASS', stage: 'requirements-scope/2.5', changed: Boolean(args.spec),
      blocking: [], next: [result.instruction ?? expansionStep(result)], metadata: { productExpansion: result } });
  }
  if (command === 'design-idea') {
    if (args.id !== undefined) requireText(args.id, '--id');
    if (args.spec !== undefined) requireText(args.spec, '--spec');
    const designs = await projectDesigns({ repo, workItem: args['work-item'], id: args.id, spec: args.spec });
    const next = designs.handoff?.next ?? (designs.ideas[0]?.status === 'review'
      ? '在工坊设计清单刷新影响卡，等待用户勾选、改写并确认去向。'
      : '按 skills/app-workflow-control/references/project-designs.md 核对当前编号和选择，未确认不得开工。');
    return output({ status: 'PASS', stage: 'design-idea', changed: Boolean(args.spec), blocking: [], next: [next], metadata: { designs } });
  }
  if (command === 'explore-requirements') {
    if (args.spec !== undefined) requireText(args.spec, '--spec');
    /** 直接执行探索命令时没有经过 status 的基线核验。加锁重读后也要给新对象绑定已签署的盈利模式。 */
    function loadExplorationSource(root, path) {
      const source = loadWork(root, path);
      if (source.gameProjectRef) assertGameProjectBinding(root, source);
      else if (source.productProjectRef) assertProductProjectReady(root, source);
      return source;
    }
    return output(await exploreRequirements({ repo, workItem: args['work-item'], scope: args.scope, spec: args.spec, loadWork: loadExplorationSource }));
  }
  if (command === 'current-requirements') {
    if (args.write !== undefined && args.write !== true) throw new WorkflowError('--write 不接受参数值');
    const result = currentRequirements(repo, args['work-item'], loadWork, verifyFoundation);
    return output(args.write ? exportCurrentRequirements(repo, result) : result);
  }
  if (command === 'assess-change') {
    requireText(args.spec, '--spec');
    return output(assessChange({ repo, workItem: args['work-item'], spec: args.spec }));
  }
  if (command === 'revise-module') {
    requireText(args.spec, '--spec');
    return output(await reviseModule({ repo, workItem: args['work-item'], spec: args.spec }));
  }
  if (command === 'visual-stage') {
    requireText(args.to, '--to');
    requireOneOf(args.to, VISUAL_STAGES, '--to');
    return output(await advanceVisual({ repo, workItem: args['work-item'], to: args.to, decision: args.decision, groups: args.groups }));
  }
  if (command === 'unit-check') {
    requireText(args.result, '--result');
    return output(await completeUnit({ repo, workItem: args['work-item'], resultPath: args.result }));
  }
  throw new WorkflowError(`未实现的命令：${command}`);
}

/** 推进无需人工交接的早期状态，或按已提交的本轮工程证据复验，不执行工程命令或发布。 */
async function runSafe({ repo, workItem }) {
  requireText(workItem, '--work-item');
  let work = loadWork(repo, workItem);
  if (work.workItemType === 'PROJECT') return inspect({ repo, workItem, check: false });
  if (canVerifyEngineering(work)) {
    // 复用正常通过入口，自动复验同样受待审卡、F0–F3、冻结输入及集成范围约束。
    return transitionWork({ repo, workItem, to: 'PASSED', args: { revision: work.revision }, automaticVerification: true });
  }
  if (['IMPLEMENTING', 'RELEASE_APPROVAL_REQUIRED', 'RELEASING'].includes(work.globalState)) {
    const checked = inspect({ repo, workItem });
    if (checked.status === 'BLOCKED') return checked;
    const next = work.globalState === 'IMPLEMENTING' ? ['由已获授权的执行者完成当前单元，控制器不执行实际动作'] : checked.next;
    return response({ status: 'STOPPED', work, next, metadata: { reason: 'AUTOMATIC_EXECUTION_DISABLED' } });
  }
  let changed = false;
  for (const [state, target] of [['INTAKE', 'BASELINE'], ['BASELINE', 'PROPOSAL'], ['PROPOSAL', 'REVIEW']]) {
    if (work.globalState !== state) continue;
    if (visualHandoff(work)) break;
    const gate = transitionGates(target).find((id) => work.gateStatus[id] !== 'PASS');
    if (gate) {
      const checked = inspect({ repo, workItem });
      if (checked.status === 'BLOCKED') return { ...checked, changed };
      return response({ status: 'BLOCKED', work, changed, blocking: [`${gate} 尚未 PASS`], next: [`用 reassess --spec 或 plan --spec 提交 ${gate} 的复核结论`] });
    }
    const result = await transitionWork({ repo, workItem, to: target, args: {} });
    changed ||= result.changed;
    work = loadWork(repo, workItem);
  }
  if (visualHandoff(work)) {
    // 设计决定和相邻视觉阶段不由 run 自动代办，保留与 status 相同的下一步。
    const checked = inspect({ repo, workItem });
    return { ...checked, changed, status: checked.status === 'BLOCKED' ? 'BLOCKED' : 'STOPPED' };
  }
  if (work.globalState === 'REVIEW') {
    // 标准模式可停下来准备实施包，但两种模式都必须先报告已有阻断。
    const checked = inspect({ repo, workItem, check: workflowMode(work) === 'light' });
    if (checked.status === 'BLOCKED') return { ...checked, changed };
    return { ...checked, status: 'STOPPED', changed, metadata: { ...checked.metadata, reason: 'EXPLICIT_IMPLEMENTATION_REQUIRED' } };
  }
  const result = inspect({ repo, workItem, check: false });
  result.changed = changed;
  return result;
}

/** 校验公共控制器文件、生产范围模板和当前安装的技术栈 profile。 */
async function lintPackage(repo) {
  const skillRoot = resolve(import.meta.dirname, '..');
  const schemaFiles = [
    'work-item.schema.json', 'implementation-package.schema.json', 'execution-result.schema.json',
    'evidence-manifest.schema.json', 'human-review.schema.json', 'grilling-record.schema.json',
    'asset-review.schema.json', 'visual-asset-acceptance.schema.json', 'global-visual-baseline.schema.json', 'visual-research.schema.json', 'figma-app-design.schema.json', 'app-visual-source.schema.json', 'release-result.schema.json',
    'release-preparation.schema.json', 'work-plan.schema.json', 'execution-report.schema.json',
    'production-groups.schema.json', 'production-scope.schema.json', 'production-coverage.schema.json', 'graybox-run.schema.json', 'global-ui-standards.schema.json', 'level-run.schema.json', 'world3d-scene.schema.json', 'world2d-scene.schema.json',
    'system-coverage.schema.json', 'integration-system-coverage.schema.json',
  ];
  for (const file of schemaFiles) {
    const path = resolve(skillRoot, 'schemas', file);
    try { JSON.parse(readFileSync(path, 'utf8')); }
    catch (error) { throw new WorkflowError(`schema ${file} 无效或缺失：${error.message}`, 'PACKAGE_INVALID'); }
  }
  const templateFiles = ['work-item.json', 'implementation-package.json', 'evidence-manifest.json', 'grilling-record.json', 'asset-review.json', 'global-visual-baseline.json', 'visual-research.json', 'figma-app-baseline.json', 'figma-app-brief.json', 'figma-app-design.json', 'figma-app-handoff.json', 'app-visual-source.json', 'human-review.json', 'execution-result.json', 'release-result.json', 'release-preparation.json', 'work-plan.json', 'execution-report.json', 'production-groups.json', 'production-scope.json', 'production-coverage.json', 'level-production-scope.json', 'level-extension.json', 'level-scene-extension.json', 'level-run.json', 'world3d-scene.json', 'world3d-visual-baseline.json', 'world2d-scene.json', 'system-coverage.json', 'integration-system-coverage.json'];
  for (const file of templateFiles) {
    const path = resolve(skillRoot, 'templates', file);
    try { JSON.parse(readFileSync(path, 'utf8')); }
    catch (error) { throw new WorkflowError(`template ${file} 无效或缺失：${error.message}`, 'PACKAGE_INVALID'); }
  }
  const availableStacks = STACKS.filter((stack) => {
    const localRoot = resolve(skillRoot, '..', `app-stack-${stack}`, 'profile.json');
    const installedRoot = resolve(repo, '.agents', 'skills', `app-stack-${stack}`, 'profile.json');
    return existsSync(localRoot) || existsSync(installedRoot);
  });
  if (!availableStacks.length) throw new WorkflowError('找不到与当前安装包对应的任何技术栈 profile', 'PACKAGE_INVALID');
  const profiles = availableStacks.map((stack) => loadProfile(repo, stack).id);
  for (const stack of availableStacks.filter((id) => GAME_STACKS.includes(id))) gameArchitectureTemplate(repo, stack);
  return response({ status: 'PASS', changed: false, metadata: { schemas: schemaFiles.length, templates: templateFiles.length, stacks: profiles } });
}

/** 处理参数并输出稳定 JSON；check 与 run 的阻断以非零码返回。 */
function output(result, check = false) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (check && result.status === 'BLOCKED') process.exitCode = 2;
  return result;
}

/** 独立解析参数，布尔 flag 及命令位置由上游严格校验。 */
function parseCommandArgs(argv) {
  const args = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = String(argv[index]);
    if (!token.startsWith('--')) { args._.push(token); continue; }
    const equal = token.indexOf('=');
    const key = token.slice(2, equal < 0 ? undefined : equal).replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    let value = equal < 0 ? undefined : token.slice(equal + 1);
    if (value === undefined && index + 1 < argv.length && !argv[index + 1].startsWith('--')) value = argv[++index];
    if (value === undefined) value = true;
    if (args[key] !== undefined) throw new WorkflowError(`参数不得重复：--${key}`);
    args[key] = value;
  }
  return args;
}

/** 失败时保留可知的真实进度，避免为输出尾行再发起一次状态查询。 */
function commandError(error, argv) {
  const detail = { status: 'BLOCKED', stage: null, changed: false, blocking: [error.message], next: [], metadata: { code: error.code ?? 'UNEXPECTED_ERROR' } };
  // 只把复算通过的位移交给执行方，控制器不代改工程、验收记录或用户已确认的设计。
  if (error.code === 'GRAYBOX_REWORK') {
    detail.metadata.returnTo = 'V1';
    detail.next.push('在原工程执行 graybox-checklist，按灰盒缺口协作补齐，复测关联项和全部循环，原卡重新送审。');
  }
  if (error.fidelity) {
    detail.metadata.fidelity = error.fidelity;
    detail.next.push('按组件和状态核对原稿标注、拆解、素材与工程实测，按根因返修后重新验证。');
  }
  if (error.layoutRepair) {
    detail.metadata.layoutRepair = error.layoutRepair;
    detail.next.push('按 layoutRepair 调整实际图文布局，重新采集并复验。不要重置审阅或改写实测证据。');
  }
  try {
    if (!Object.hasOwn(OPTIONS, argv[0])) return detail;
    const args = parseCommandArgs(argv.slice(1));
    if (typeof args['work-item'] !== 'string') return detail;
    const work = loadWork(resolve(args.repo ?? process.cwd()), args['work-item']);
    const current = response({ status: 'PASS', work });
    detail.stage = current.stage;
    detail.metadata.progress = current.metadata.progress;
  } catch {
    // 无法读取时保留原异常和退出码，进度由调用方标为未登记。
  }
  return detail;
}

/** 区分直接调用和作为模块导入，便于单元测试独立验证路由。 */
if (isDirectEntry(import.meta.url)) {
  main().catch((error) => {
    const detail = commandError(error, process.argv.slice(2));
    process.stderr.write(`${JSON.stringify(detail, null, 2)}\n`);
    process.exitCode = error.code === 'NOT_FOUND' ? 3 : 2;
  });
}
