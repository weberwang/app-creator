import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { createFixture, put, putJson, readWork, runEngineeringStage } from './controller-fixture.mjs';
import { moduleDecision, prepareImplementation } from './module-phase-fixture.mjs';
import { advanceVisual, initializeWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';

/** 仅在隔离的合成工作区调用公共 CLI，区分结构化诊断与参数错误。 */
function diagnose(repo, expectedCode, ...args) {
  const cli = resolve('skills/app-workflow-control/scripts/workflow-control.mjs');
  const result = spawnSync(process.execPath, [cli, 'integrity', '--repo', repo, ...args],
    { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, expectedCode, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout || result.stderr);
  assert.equal(report.changed, false);
  assert.equal(report.status, expectedCode === 0 ? 'STOPPED' : 'BLOCKED');
  return report;
}

/** 核对原始字节和文件清单，检查是否新增锁、审阅文件或改写历史。 */
async function snapshot(repo) {
  const files = {};
  for (const name of await readdir(repo, { recursive: true })) {
    const path = join(repo, name);
    if ((await stat(path)).isFile()) files[name] = await readFile(path);
  }
  return files;
}

test('完整性扫描遇到损坏记录继续诊断，在制工作项不要求未来证据，已有锁保持原样', async t => {
  const { repo, workPath } = await createFixture({ type: 'MODULE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  await put(repo, workPath + '.lock', '其他操作正在持锁');
  const bad = await put(repo, '.workflow-control/work-items/bad.json', '{');
  const before = await snapshot(repo);
  const { metadata } = diagnose(repo, 2);
  assert.equal(metadata.readOnly, true);
  assert.equal(metadata.historical, true);
  assert.deepEqual(metadata.workItems.map(row => [row.workItemPath, row.state]),
    [[bad, 'unknown'], [workPath, 'in-progress']]);
  assert.equal(metadata.workItems[0].issues[0].check, 'work-item');
  assert.deepEqual(metadata.workItems[1].issues, []);
  assert.deepEqual(await snapshot(repo), before);
});

test('自定义工作项按指定路径单独诊断，空目录和缺失记录不能放行，拒绝越界及写入参数', async t => {
  const { repo, workPath } = await createFixture({ type: 'MODULE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const custom = await putJson(repo, 'custom/source.json', await readWork(repo, workPath));
  await rm(join(repo, workPath));
  assert.match(diagnose(repo, 2).blocking.join(''), /未知/);
  const report = diagnose(repo, 0, '--work-item', custom);
  assert.deepEqual(report.metadata.workItems.map(row => row.workItemPath), [custom]);
  assert.equal(diagnose(repo, 2, '--work-item', workPath).metadata.workItems[0].state, 'unknown');
  assert.match(diagnose(repo, 2, '--work-item', '../source.json').blocking.join(''), /不能包含/);
  assert.match(diagnose(repo, 2, '--write').blocking.join(''), /不接受/);
});

test('已进入 V3 的方案失效时定位最早缺口并追踪传递消费者，不改写历史或旁支', async t => {
  const { repo, workPath } = await createFixture({ type: 'MODULE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const source = await prepareImplementation(repo, workPath);
  assert.equal(diagnose(repo, 0).metadata.workItems[0].state, 'in-progress');
  const view = await initializeWork({ repo, args: { stack: source.stack, type: 'PAGE', id: 'view', objective: '显示模块数据' } });
  const viewPath = view.metadata.workItemPath;
  const page = await readWork(repo, viewPath);
  page.visual.functionDependencies = [{ workItemRef: { path: workPath }, caseId: 'feature' }];
  await putJson(repo, viewPath, page);
  const integration = await initializeWork({ repo, args: { stack: source.stack, type: 'INTEGRATION',
    id: 'final', objective: '汇总页面', 'integration-purpose': 'final' } });
  const finalPath = integration.metadata.workItemPath;
  const final = await readWork(repo, finalPath);
  final.integrationScopeRef = { path: await putJson(repo, 'scope.json', { objects: [{ workItemRef: { path: viewPath } }] }) };
  await putJson(repo, finalPath, final);
  await initializeWork({ repo, args: { stack: source.stack, type: 'MODULE', id: 'other', objective: '独立旁支' } });
  await rm(join(repo, source.modulePlanDecisionRef.path));
  const before = await snapshot(repo);
  const { metadata } = diagnose(repo, 2, '--work-item', workPath);
  assert.equal(metadata.workItems.length, 1);
  const [row] = metadata.workItems;
  assert.equal(row.state, 'gaps');
  assert.equal(row.earliestStage, 'V1');
  assert.ok(row.issues.some(issue => issue.stage === 'V1' && issue.paths.includes(source.modulePlanDecisionRef.path)));
  assert.match(row.actions[0], /V1/);
  assert.deepEqual(row.relatedWorkItems.map(item => item.workItemPath), [finalPath, viewPath]);
  assert.ok(row.relatedWorkItems.every(item => item.relations.includes('consumer')));
  assert.deepEqual(await snapshot(repo), before);
});

test('已通过的功能集成复用历史来源检查，证据丢失时独立报告来源错误', async t => {
  const fixture = await createFixture({ type: 'INTEGRATION' });
  const { repo, workPath } = fixture;
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  work.globalState = 'REVIEW';
  work.gateStatus.F0 = work.gateStatus.F1 = work.gateStatus.F2 = 'PASS';
  await putJson(repo, workPath, work);
  const passed = await runEngineeringStage(fixture, 'V3');
  assert.equal(diagnose(repo, 0).metadata.workItems[0].state, 'verified');
  await rm(join(repo, passed.evidenceRef.path));
  const [row] = diagnose(repo, 2).metadata.workItems;
  assert.equal(row.state, 'gaps');
  assert.ok(row.issues.some(issue => issue.check === 'source'));
  assert.equal(row.earliestStage, null);
});

test('冻结分组被局部替换时只列出变化组，V1 归档丢失优先恢复上游', async t => {
  const { repo, workPath } = await createFixture({ type: 'MODULE' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await prepareImplementation(repo, workPath);
  const path = work.productionGroupsRef.path;
  const original = await readWork(repo, path);
  const [group] = original.groups;
  await putJson(repo, path, { ...original, groups: [{ ...group, kind: 'service' }] });
  const [row] = diagnose(repo, 2).metadata.workItems;
  assert.equal(row.earliestStage, 'V2');
  assert.deepEqual(row.scope.directGroupIds, [group.id]);
  assert.ok(row.scope.paths.includes(path));
  await putJson(repo, path, original);
  const archive = work.transitionHistory.find(event => event.to.endsWith('/V2')).productionArchiveRef.path;
  await rm(join(repo, archive));
  const [broken] = diagnose(repo, 2).metadata.workItems;
  assert.equal(broken.earliestStage, 'V1');
  assert.deepEqual(broken.issues.map(issue => issue.stage), ['V1']);
});

test('V4 待审时仅复核已有运行依据，通过后再核对定稿决定', async t => {
  const fixture = await createFixture({ type: 'MODULE' });
  const { repo, workPath } = fixture;
  t.after(() => rm(repo, { recursive: true, force: true }));
  await prepareImplementation(repo, workPath);
  await runEngineeringStage(fixture, 'V3');
  await advanceVisual({ repo, workItem: workPath, to: 'V4' });
  assert.equal(diagnose(repo, 0).metadata.workItems[0].state, 'in-progress');
  const work = await readWork(repo, workPath);
  const runtime = await readWork(repo, work.moduleRunRef.path);
  const manifest = await readWork(repo, work.evidenceRef.path);
  const source = manifest.items.find(item => item.category === 'module-observations').path;
  const original = await readWork(repo, source);
  await putJson(repo, source, { ...original, observations: [] });
  const [omitted] = diagnose(repo, 2).metadata.workItems;
  assert.equal(omitted.earliestStage, 'V3');
  assert.deepEqual(await readWork(repo, workPath), work);
  await putJson(repo, source, original);
  await rm(join(repo, work.moduleRunRef.path));
  const [unverified] = diagnose(repo, 2).metadata.workItems;
  assert.equal(unverified.earliestStage, 'V3');
  assert.deepEqual(unverified.issues.map(issue => issue.check), ['runtime']);
  await putJson(repo, work.moduleRunRef.path, runtime);
  const approval = await moduleDecision(repo, workPath, 'V4');
  await transitionWork({ repo, workItem: workPath, to: 'PASSED', args: { decision: approval.path } });
  assert.equal(diagnose(repo, 0).metadata.workItems[0].state, 'verified');
  await rm(join(repo, approval.path));
  const [unapproved] = diagnose(repo, 2).metadata.workItems;
  assert.equal(unapproved.earliestStage, 'V4');
  assert.ok(unapproved.issues.some(issue => issue.paths.includes(approval.path)));
});
