import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { engineeringChanges, engineeringInventory } from '../../skills/app-workflow-control/scripts/runtime/deletion-baseline.mjs';
import { commitStageFiles } from '../../skills/app-workflow-control/scripts/runtime/stage-git-index.mjs';
import { captureGitStart, commitVerifiedStage, gitDeliveryBasis } from '../../skills/app-workflow-control/scripts/runtime/stage-git-commit.mjs';

/** 使用独立仓库验证真实索引和分支，不继承调用方的索引与仓库覆盖变量。 */
function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'workshop-git-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  /** 所有写操作仅在临时项目中进行，禁用全局钩子和签名。 */
  function git(...args) {
    return execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', stdio: 'pipe' }).trimEnd();
  }
  /** 写入组件、二进制资源或控制记录，返回真实文件身份。 */
  function put(path, value) {
    const bytes = typeof value === 'object' && !Buffer.isBuffer(value) ? JSON.stringify(value) : value;
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), bytes);
    return { path };
  }
  git('init', '-q');
  git('config', 'user.name', '阶段测试');
  git('config', 'user.email', 'workflow@example.invalid');
  git('config', 'commit.gpgSign', 'false');
  git('config', 'core.autocrlf', 'false');
  git('config', 'core.hooksPath', join(repo, '.git', 'empty-hooks'));
  return { repo, git, put };
}

/** 提交树中的文件用 NUL 读取，避免 Git 的路径引号与中文转义。 */
function names(git) {
  return git('ls-tree', '-rz', '--name-only', 'HEAD').split('\0').filter(Boolean).sort();
}

/** 与实施入口写入同一份 Git 起点，避免从验证时的工作区倒推文件归属。 */
function beginStage(repo, put, work, pack) {
  const gitStart = captureGitStart(repo);
  assert.ok(gitStart);
  put(work.evidenceRoot + '/execution-state.json', { workItemId: work.workItemId, stack: work.stack,
    implementationPackageRef: work.implementationPackageRef.path, gitStart, engineeringInventory: engineeringInventory(repo, work, pack) });
  return gitStart;
}

/** 只冻结实施起点以来的真实差异，避免把报告中的引用误当作本轮修改。 */
function verifyStage(repo, put, workItem, work, pack) {
  const path = work.evidenceRoot + '/execution-state.json';
  const state = JSON.parse(readFileSync(join(repo, path), 'utf8'));
  put(path, { ...state, verifiedChanges: engineeringChanges(repo, work, pack, state) });
  return gitDeliveryBasis(repo, workItem, work, pack);
}

test('无历史的仓库只提交交付内容，二进制、中文、方括号和同目录无关文件均按字面路径处理', t => {
  const { repo, git, put } = fixture(t);
  const paths = ['assets/图标 [1].png', 'lib/start.dart'];
  put(paths[0], Buffer.from([0, 216, 253, 61]));
  put(paths[1], 'entry');
  put('assets/图标 1.png', '不得被通配符命中');
  put('lib/other.dart', '保留工作区');
  const result = commitStageFiles(repo, paths, '第一批', () => {});
  assert.equal(result.status, 'committed');
  assert.deepEqual(names(git), paths);
  assert.equal(git('diff', '--cached', '--name-only'), '');
  assert.equal(git('diff', '--name-only'), '');
  assert.equal(commitStageFiles(repo, paths, '重复', () => {}).status, 'unchanged');
  assert.equal(git('rev-list', '--count', 'HEAD'), '1');
});

test('修改和删除按交付清单提交，未涉及的部分暂存、已暂存的工作流和未跟踪文件原样保留', t => {
  const { repo, git, put } = fixture(t);
  put('lib/drop.dart', '被移除的代码');
  put('lib/update.dart', '旧代码');
  put('lib/user.dart', '原版');
  git('add', '--', 'lib');
  git('commit', '-qm', '初始工程');
  put('lib/user.dart', '用户已暂存');
  put('.workflow-control/step.json', { state: 'accepted' });
  git('add', '--', 'lib/user.dart', '.workflow-control/step.json');
  put('lib/user.dart', '用户未暂存');
  const pending = git('diff', '--cached');
  put('lib/update.dart', '最新交付');
  unlinkSync(join(repo, 'lib/drop.dart'));
  commitStageFiles(repo, ['lib/drop.dart', 'lib/update.dart'], '新交付', () => {});
  assert.deepEqual(names(git), ['lib/update.dart', 'lib/user.dart']);
  assert.equal(git('show', 'HEAD:lib/user.dart'), '原版');
  assert.equal(git('show', 'HEAD:lib/update.dart'), '最新交付');
  assert.equal(git('diff', '--cached'), pending);
  assert.equal(git('show', ':lib/user.dart'), '用户已暂存');
  assert.equal(readFileSync(join(repo, 'lib/user.dart'), 'utf8'), '用户未暂存');
  assert.equal(git('diff', '--name-only'), 'lib/user.dart');
});

test('保留他人索引锁，同路径部分暂存、复核失败及钩子拒绝时不污染暂存区', t => {
  const { repo, git, put } = fixture(t);
  const path = 'lib/user.dart';
  put(path, '原始');
  git('add', '--', path);
  git('commit', '-qm', '基线');
  const head = git('rev-parse', 'HEAD');
  const lock = join(repo, '.git/index.lock');
  put(path, '用户修改');
  git('add', '--', path);
  put(path, '待提交');
  const pending = git('diff', '--cached');
  assert.throws(() => commitStageFiles(repo, [path], '冲突', () => {}), /暂存/);
  assert.equal(git('diff', '--cached'), pending);
  git('restore', '--staged', '--', path);
  put('.git/index.lock', '其他进程');
  assert.throws(() => commitStageFiles(repo, [path], '锁定', () => {}), /EEXIST/);
  assert.equal(readFileSync(lock, 'utf8'), '其他进程');
  unlinkSync(lock);
  const index = join(repo, '.git/index');
  const original = readFileSync(index);
  assert.throws(() => commitStageFiles(repo, [path], '后续改动', () => { throw new Error('交付已变化'); }), /交付已变化/);
  const hook = '.git/empty-hooks/pre-commit';
  put(hook, '#!/bin/sh\nexit 1\n');
  chmodSync(join(repo, hook), 0o755);
  assert.throws(() => commitStageFiles(repo, [path], '钩子拒绝', () => {}), /Git commit/);
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.deepEqual(readFileSync(index), original);
  assert.equal(existsSync(lock), false);
});

test('交付范围只认工程文件及正式组资源，排除控制记录、定制证据根、文档、敏感文件和忽略文件', t => {
  const { repo, git, put } = fixture(t);
  const workItem = '.workflow-control/work-items/shop.json';
  const work = { projectId: 'project', workItemId: 'shop', stack: 'flutter', stageId: 'scene-production',
    allowedPaths: ['**'], forbiddenPaths: ['lib/out-of-scope/**'], evidenceRoot: 'lib/verification',
    reviewStageRoots: { V2: 'lib/review' }, implementationPackageRef: put('lib/pack.json', {}),
    planningRef: put('lib/plan.json', {}), evidenceRef: put('lib/proof.json', { items: [{ path: 'lib/proof.png' }] }) };
  const path = 'lib/sample.dart';
  const resultPath = 'lib/result.json';
  const pack = { executionUnits: [{ unitId: 'unit', resultPath }] };
  beginStage(repo, put, work, pack);
  const ignored = ['lib/verification/command.txt', 'lib/review/mockup.png', 'docs/design.json', 'lib/rtk/bin.dat',
    'lib/.workflow-control/status.json', 'lib/.agents/tools.js', 'lib/.env.local', 'lib/signing.jks',
    'lib/out-of-scope/x.dart', 'lib/workflows/review.json', 'lib/proof.png', 'other/api.js', 'assets/ignored.png'];
  for (const name of ignored) put(name, '本地材料');
  put('.gitignore', 'assets/ignored.png\n');
  put(path, '业务逻辑');
  const sourceRef = put('lib/widget.dart', '正式组件');
  const assetRef = put('assets/sword.png', Buffer.from([0, 2, 7, 6]));
  work.productionGroupsRef = put('lib/groups.json', { workItemId: 'shop', groups: [{ sourceRef, art: [{ kind: 'asset', assetRef }] }] });
  // 路径位于栈默认目录之外不会自动取消认领。按真实记录标出仅参与影响核查的其他写者文件。
  put(resultPath, { status: 'PASS', workItemId: 'shop', unitId: 'unit', unattributedFiles: ['other/api.js'], files: [
    ...ignored, path, 'lib/plan.json', 'lib/pack.json', 'lib/proof.json', 'lib/groups.json', resultPath,
  ] });
  const basis = verifyStage(repo, put, workItem, work, pack);
  assert.ok(basis.gitDeliveryState, basis.gitDeliveryError);
  work.transitionHistory = [{ from: 'IMPLEMENTING', to: 'VALIDATING', revision: 1, ...basis },
    { from: 'VALIDATING', to: 'PASSED', revision: 2 }];
  const result = commitVerifiedStage(repo, workItem, work, pack);
  assert.equal(result.status, 'committed', result.reason);
  assert.deepEqual(result.ignored, ['assets/ignored.png']);
  assert.ok(result.isolated.includes('other/api.js'));
  assert.deepEqual(names(git), [assetRef.path, path, sourceRef.path]);
});

test('未初始化的项目不会借用父仓库，也不创建 Git 元数据', t => {
  const { repo } = fixture(t);
  const nested = join(repo, 'child');
  mkdirSync(nested);
  assert.equal(captureGitStart(nested), null);
  assert.equal(commitVerifiedStage(nested, 'work.json', {}, {}).status, 'skipped');
  assert.equal(existsSync(join(nested, '.git')), false);
});

test('私有索引拒绝同长度换稿和改回基线，重新创建原文件后可重试，索引丢失时拒绝补签', t => {
  const { repo, git, put } = fixture(t);
  const workItem = '.workflow-control/work-items/shop.json';
  const work = { projectId: 'project', workItemId: 'shop', stack: 'flutter', stageId: 'scene-production',
    allowedPaths: ['**'], forbiddenPaths: [], evidenceRoot: 'evidence', implementationPackageRef: put('lib/pack.json', {}) };
  const path = 'assets/sample.png';
  const resultPath = 'lib/result.json';
  const pack = { executionUnits: [{ unitId: 'unit', resultPath }] };
  put(resultPath, { status: 'PASS', workItemId: 'shop', unitId: 'unit', files: [path] });
  const original = Buffer.from([0, 255, 2, 3]);
  const accepted = Buffer.from([0, 255, 4, 5]);
  put(path, original);
  git('add', '--', path);
  git('commit', '-qm', '基线');
  const head = git('rev-parse', 'HEAD');
  beginStage(repo, put, work, pack);
  put(path, accepted);
  const basis = verifyStage(repo, put, workItem, work, pack);
  assert.ok(basis.gitDeliveryIndex, basis.gitDeliveryError);
  assert.equal(git('diff', '--cached', '--name-only'), '');
  work.transitionHistory = [{ from: 'IMPLEMENTING', to: 'VALIDATING', revision: 1, ...basis },
    { from: 'VALIDATING', to: 'PASSED', revision: 2 }];
  /** 每次都复用同一轮验收，不从工作区重新冻结。 */
  const retry = () => commitVerifiedStage(repo, workItem, work, pack);
  for (const changed of [Buffer.from([0, 255, 5, 4]), original]) {
    put(path, changed);
    assert.match(retry().reason, /交付内容与验证时不一致/);
    assert.equal(git('rev-parse', 'HEAD'), head);
  }
  unlinkSync(join(repo, path));
  put(path, accepted);
  const result = retry();
  assert.equal(result.status, 'committed', result.reason);
  assert.equal(retry().status, 'unchanged');
  assert.equal(git('rev-list', '--count', 'HEAD'), '2');
  unlinkSync(join(repo, '.git', basis.gitDeliveryIndex, 'index'));
  put(path, original);
  assert.match(retry().reason, /交付索引缺失/);
  assert.equal(git('rev-list', '--count', 'HEAD'), '2');
});

test('首轮明确交付可提交，实施前暂存、未暂存、未跟踪、并行交叉及自动发现的删改均隔离', t => {
  const { repo, git, put } = fixture(t);
  const workItem = '.workflow-control/work-items/shop.json';
  const work = { projectId: 'project', workItemId: 'shop', stack: 'flutter', stageId: 'scene-production',
    allowedPaths: ['**'], forbiddenPaths: [], evidenceRoot: 'evidence', implementationPackageRef: put('lib/pack.json', {}) };
  const pack = { executionUnits: ['a', 'b'].map(unitId => ({
    unitId, parallelGroup: 'batch', resultPath: 'evidence/' + unitId + '.json',
  })) };
  const staged = 'lib/staged.dart', edited = 'lib/edited.dart', untracked = 'lib/old.dart';
  const shared = 'lib/shared.dart', unknown = 'lib/unknown.dart', dropped = 'lib/dropped.dart', owned = 'lib/entry.dart';
  for (const path of [staged, edited, dropped]) put(path, '基线');
  git('add', '--', staged, edited, dropped);
  git('commit', '-qm', '原有工程');
  put(staged, '用户暂存');
  git('add', '--', staged);
  put(edited, '用户编辑');
  put(untracked, '用户新增');
  const pending = git('diff', '--cached');
  const start = beginStage(repo, put, work, pack);
  assert.equal(start.head, git('rev-parse', 'HEAD'));
  assert.equal(start.branch, git('symbolic-ref', 'HEAD'));
  for (const path of [staged, edited, untracked, shared, unknown, owned]) put(path, '后续改动');
  unlinkSync(join(repo, dropped));
  // 资源组引用也不能重新接管已判定为归属不明的路径。
  work.productionGroupsRef = put('lib/groups.json', { groups: [{ sourceRef: { path: unknown } }] });
  put(pack.executionUnits[0].resultPath, { status: 'PASS', unitId: 'a', workItemId: work.workItemId,
    files: [staged, edited, untracked, shared, unknown, owned], deletedFiles: [dropped], unattributedFiles: [unknown, dropped] });
  put(pack.executionUnits[1].resultPath, { status: 'PASS', unitId: 'b', workItemId: work.workItemId, files: [shared] });
  const basis = verifyStage(repo, put, workItem, work, pack);
  work.transitionHistory = [{ from: 'IMPLEMENTING', to: 'VALIDATING', revision: 1, ...basis },
    { from: 'VALIDATING', to: 'PASSED', revision: 2 }];
  const result = commitVerifiedStage(repo, workItem, work, pack);
  assert.equal(result.status, 'committed', result.reason);
  assert.deepEqual(result.isolated, [staged, edited, untracked, shared, unknown, dropped].sort());
  assert.equal(git('diff', '--name-only', 'HEAD^', 'HEAD'), owned);
  assert.equal(git('diff', '--cached'), pending);
  assert.equal(git('show', ':' + staged), '用户暂存');
  assert.equal(readFileSync(join(repo, untracked), 'utf8'), '后续改动');
  assert.equal(existsSync(join(repo, dropped)), false);
});

test('缺失起点、错绑分支或同路径被并行提交时不能用当前工作区补造提交依据', t => {
  const { repo, git, put } = fixture(t);
  const workItem = '.workflow-control/work-items/shop.json';
  const work = { projectId: 'project', workItemId: 'shop', stack: 'flutter', stageId: 'scene-production',
    allowedPaths: ['**'], forbiddenPaths: [], evidenceRoot: 'evidence', implementationPackageRef: put('lib/pack.json', {}) };
  const path = 'lib/entry.dart';
  const resultPath = 'evidence/result.json';
  const pack = { executionUnits: [{ unitId: 'unit', resultPath }] };
  const state = { workItemId: work.workItemId, stack: work.stack, implementationPackageRef: work.implementationPackageRef.path };
  put('evidence/execution-state.json', state);
  assert.match(gitDeliveryBasis(repo, workItem, work, pack).gitDeliveryError, /实施起点/);
  const start = beginStage(repo, put, work, pack);
  state.engineeringInventory = engineeringInventory(repo, work, pack);
  put('evidence/execution-state.json', { ...state, gitStart: { ...start, branch: start.branch + '-other' } });
  assert.match(gitDeliveryBasis(repo, workItem, work, pack).gitDeliveryError, /分支/);
  put('evidence/execution-state.json', { ...state, gitStart: start });
  put(path, '交付');
  put(resultPath, { workItemId: work.workItemId, unitId: 'unit', status: 'PASS', files: [path] });
  const basis = verifyStage(repo, put, workItem, work, pack);
  work.transitionHistory = [{ from: 'IMPLEMENTING', to: 'VALIDATING', revision: 1, ...basis },
    { from: 'VALIDATING', to: 'PASSED', revision: 2 }];
  put(path, '并行提交');
  git('add', '--', path);
  git('commit', '-qm', '并行提交');
  put(path, '交付');
  assert.match(commitVerifiedStage(repo, workItem, work, pack).reason, /其他提交/);
  assert.equal(git('show', 'HEAD:' + path), '并行提交');
  assert.equal(git('diff', '--cached'), '');
});
