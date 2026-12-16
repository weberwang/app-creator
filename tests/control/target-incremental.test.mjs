import assert from 'node:assert/strict';
import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { groupChangeScope } from '../../skills/app-workflow-control/scripts/runtime/change-groups.mjs';
import { checkTargetAssets } from '../../skills/app-workflow-control/scripts/runtime/target-assets.mjs';
import { checkLayoutChange, linkLayoutPeers } from '../../skills/app-workflow-control/scripts/runtime/target-components.mjs';
import { resolveTargetAssets, resolveTargetLayout } from '../../skills/app-workflow-control/scripts/runtime/target-reuse.mjs';
import { assertProducedAfter, saveTargetBytes, saveTargetJson, targetPng } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 模拟一份已有两组和一张真实磁盘素材的冻结清单，专门验证无需重做的层级。 */
async function original(t) {
  const repo = await mkdtemp(join(tmpdir(), 'target-reuse-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = { workItemId: 'panel', stack: 'phaser' };
  const assetRef = await saveTargetBytes(repo, 'art/leaf.png', syntheticDesignPng('正式叶子', 32, 32));
  const masterRef = await saveTargetBytes(repo, 'design/master.png', syntheticDesignPng('主稿', 100, 200));
  const components = [
    { id: 'frame', name: '道具栏', groupId: 'shell', bounds: { x: 0, y: 0, width: 80, height: 80 } },
    { id: 'leaf', name: '叶子', groupId: 'tools', bounds: { x: 8, y: 8, width: 32, height: 32 } },
  ];
  const decisions = [{ id: 'frame', parentId: null }, { id: 'leaf', parentId: 'frame', referenceId: 'frame' }];
  const nodes = decisions.map((row, i) => ({ ...row, bounds: components[i].bounds }));
  const layout = { components, decisions, nodes, tasks: [{ componentId: 'leaf', name: '叶子', groupId: 'tools',
    masterRef, artTarget: '装饰', production: { transparent: false }, region: { imageRef: masterRef, bounds: components[1].bounds } }] };
  const tasksRef = await saveTargetJson(repo, 'old/tasks.json', { workItemId: work.workItemId, tasks: layout.tasks });
  const recordRef = await saveTargetJson(repo, 'old/leaf.json', {
    kind: 'asset-production', workItemId: work.workItemId, componentId: 'leaf', tasksRef, assetRef,
  });
  const groups = ['shell', 'tools'].map(id => ({ id, kind: 'hud', stateIds: ['ready'], dependsOn: [],
    sourceRef: { path: 'lib/' + id }, art: id === 'tools' ? [{ kind: 'asset', target: '装饰', assetRef }] : [] }));
  const data = { workItemId: work.workItemId, groups, states: [{ stateId: 'ready', groupIds: ['shell', 'tools'] }] };
  const groupsRef = await saveTargetJson(repo, 'old/draft.json', data);
  const manifestRef = await saveTargetJson(repo, 'old/manifest.json', { tasksRef, groupsRef,
    assets: [{ componentId: 'leaf', assetRef, recordRef, transparent: false }] });
  const visualTarget = { tasksRef, manifestRef, masterRef,
    decompositionRef: await saveTargetJson(repo, 'old/parts.json', { components }),
    layoutRef: await saveTargetJson(repo, 'old/layout.json', { decisions, nodes }) };
  const sourceGroupsRef = await saveTargetJson(repo, 'old/production.json', { ...data, visualTarget });
  const brief = { mode: 'reuse', scope: 'local', sourceGroupsRef };
  return { repo, work, data, brief, layout, assetRef };
}

test('局部调整继承旧树与正式素材，只重算差异和联动组，超出调整项不能冻结', async t => {
  const { repo, work, data, brief, layout } = await original(t);
  const inherited = resolveTargetLayout(repo, brief);
  assert.deepEqual(inherited, { components: layout.components, decisions: layout.decisions });
  const patch = { ...layout.components[1], name: '新名称' };
  const updated = resolveTargetLayout(repo, brief, { components: [patch] });
  assert.deepEqual(updated.components, [layout.components[0], patch]);
  assert.throws(() => resolveTargetLayout(repo, brief, { components: [patch, patch] }), /重复/);
  assert.throws(() => resolveTargetLayout(repo, brief, { removeIds: ['other'] }), /移除/);
  linkLayoutPeers(data, layout);
  assert.deepEqual(data.groups[1].layoutPeers, ['shell']);
  const impact = groupChangeScope(repo, data, ['shell']);
  assert.ok(impact.groups.find(group => group.id === 'tools').relations.includes('layout-peer'));
  work.moduleRevision = { previousGroupsRef: brief.sourceGroupsRef, assessment: {
    directGroupIds: ['tools'], decisions: [], display: { adjust: [], verify: ['position'] },
  } };
  const moved = structuredClone(layout);
  moved.nodes[1].bounds.x += 8;
  assert.throws(() => checkLayoutChange(repo, work, brief, data, moved), /事前评估 position/);
  work.moduleRevision.assessment.display.adjust.push('position');
  assert.doesNotThrow(() => checkLayoutChange(repo, work, brief, data, moved));
  moved.nodes[1].bounds.width -= 2;
  assert.throws(() => checkLayoutChange(repo, work, brief, data, moved), /事前评估 size/);
  moved.nodes[0].bounds.width -= 1;
  assert.throws(() => checkLayoutChange(repo, work, brief, data, moved), /修改组 shell/);
});

test('沿用相同任务自动生成复用记录，参考区域或输出变化时必须重新提交', async t => {
  const { repo, work, data, brief, layout, assetRef } = await original(t);
  const tasksRef = await saveTargetJson(repo, 'next/tasks.json', { tasks: layout.tasks });
  const resolve = () => resolveTargetAssets(repo, work, 'next', brief, layout, tasksRef, data);
  const { assets } = await resolve();
  assert.equal(assets.length, 1);
  assert.deepEqual(assets[0].assetRef, assetRef);
  assert.doesNotThrow(() => checkTargetAssets(repo, work, data, layout, tasksRef, assets));
  assert.throws(() => checkTargetAssets(repo, work, data, layout, tasksRef, []), /逐一对应/);
  assert.throws(() => checkTargetAssets(repo, work, data, layout, tasksRef, [{ ...assets[0], recordRef: undefined }]), /生产或复用记录/);
  const shadow = await saveTargetJson(repo, 'fake.json', { outputs: [assetRef] });
  const recordRef = await saveTargetJson(repo, 'fake-record.json', { kind: 'asset-reuse', componentId: 'leaf',
    workItemId: work.workItemId, assetRef, tasksRef, reason: '只填写文件名', sourceRef: shadow });
  assert.throws(() => checkTargetAssets(repo, work, data, layout, tasksRef, [{ ...assets[0], recordRef }]), /原始素材/);
  layout.tasks[0].region.bounds.x += 1;
  await assert.rejects(resolve(), /必须补交/);
  layout.tasks[0].region.bounds.x -= 1;
  data.groups[1].art[0].assetRef = await saveTargetBytes(repo, 'other.png', syntheticDesignPng('另一份', 32, 32));
  await assert.rejects(resolve(), /必须补交/);
});

test('已有工程沿用真实导入报告，运行截图类别、失败结论和调换分组不能证明素材来源', async t => {
  const { repo, work, data, layout, assetRef } = await original(t);
  const tasksRef = await saveTargetJson(repo, 'next/tasks.json', { workItemId: work.workItemId, tasks: layout.tasks });
  const report = { workItemId: work.workItemId, stack: 'phaser', category: 'asset-loading',
    groupIds: ['tools'], outputs: [assetRef] };
  /** 相同素材和当前任务仅替换原始证明，排除下游输入不一致造成的误报。 */
  async function check(proof) {
    const sourceRef = await saveTargetJson(repo, 'prior-import.json', proof);
    const recordRef = await saveTargetJson(repo, 'next/reuse.json', {
      kind: 'asset-reuse', componentId: 'leaf', workItemId: work.workItemId, tasksRef, assetRef, sourceRef,
      reason: '同一关卡的正式源和局部设计未变',
    });
    checkTargetAssets(repo, work, data, layout, tasksRef, [{ componentId: 'leaf', recordRef, assetRef, transparent: false }]);
  }
  await check(report);
  await assert.rejects(check({ ...report, category: 'runtime-capture' }), /正式导入报告/);
  await assert.rejects(check({ ...report, verdict: 'FAIL' }), /正式导入报告/);
  await assert.rejects(check({ ...report, outputs: [] }), /原始素材导入清单/);
  const groupsRef = await saveTargetJson(repo, 'other-groups.json', { ...data, workItemId: 'other' });
  await assert.rejects(check({ tasksRef, groupsRef, assets: [{ componentId: 'leaf', assetRef }] }), /原始素材清单/);
});

test('即使手动更新摘要也拒绝损坏的 PNG 数据和倒序制作的旧文件', async t => {
  const { repo, brief, assetRef } = await original(t);
  const bytes = syntheticDesignPng('截断测试', 32, 32);
  bytes[bytes.length - 18] ^= 1;
  const ref = await saveTargetBytes(repo, 'broken.png', bytes);
  assert.throws(() => targetPng(repo, ref, '交稿'), /完整 PNG/);
  await utimes(join(repo, assetRef.path), new Date(1), new Date(1));
  assert.throws(() => assertProducedAfter(repo, brief.sourceGroupsRef, assetRef, '旧文件'), /早于本轮任务/);
});
