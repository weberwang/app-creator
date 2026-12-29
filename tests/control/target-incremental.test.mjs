import assert from 'node:assert/strict';
import { link, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { groupChangeScope } from '../../skills/app-workflow-control/scripts/runtime/change-groups.mjs';
import { checkTargetAssets, saveTargetAssets } from '../../skills/app-workflow-control/scripts/runtime/target-assets.mjs';
import { rasterizeSvg } from '../../skills/app-domain-toolkit/scripts/visual/svg-rasterization.mjs';
import { checkComponentCoverage, checkLayoutChange, decomposeTarget, linkLayoutPeers, loadTargetLayout } from '../../skills/app-workflow-control/scripts/runtime/target-components.mjs';
import { checkReusedAssets, resolveTargetAssets, resolveTargetLayout } from '../../skills/app-workflow-control/scripts/runtime/target-reuse.mjs';
import { assertProducedAfter, saveTargetBytes, saveTargetJson, targetPng } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';
import { fixtureLayout, safeArea, viewport } from './target-fixture.mjs';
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
    masterRef, artTarget: '装饰', stateIds: ['ready'], production: { method: 'reuse', transparent: false },
    region: { stateId: 'ready', imageRef: masterRef, bounds: components[1].bounds } }] };
  const tasksRef = await saveTargetJson(repo, 'old/tasks.json', { workItemId: work.workItemId, tasks: layout.tasks });
  // 复用链最终指向正式导入清单，不能凭只有组件编号的历史制作记录通过。
  const sourceRef = await saveTargetJson(repo, 'old/import.json', { workItemId: work.workItemId, stack: 'phaser',
    category: 'asset-loading', groupIds: ['tools'], outputs: [assetRef] });
  const recordRef = await saveTargetJson(repo, 'old/leaf.json', {
    kind: 'asset-reuse', workItemId: work.workItemId, componentId: 'leaf', tasksRef, assetRef, sourceRef, reason: '原始导入',
  });
  const groups = ['shell', 'tools'].map(id => ({ id, name: id, kind: 'hud', stateIds: ['ready'], dependsOn: [],
    sourceRef: { path: 'lib/' + id }, art: id === 'tools' ? [{ kind: 'asset', target: '装饰', assetRef }] : [] }));
  const data = { workItemId: work.workItemId, groups, states: [{ stateId: 'ready', groupIds: ['shell', 'tools'] }],
    productionEvidence: [{ ...sourceRef, category: 'asset-loading' }] };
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

test('复用原样继承拆解，提交及回读均拒绝增删、换件和局部改动', async t => {
  const { repo, work, data, brief, layout } = await original(t);
  const inherited = resolveTargetLayout(repo, brief);
  assert.deepEqual(inherited, { components: layout.components, decisions: layout.decisions });
  const patch = { ...layout.components[1], name: '新名称' };
  for (const spec of [{ components: [patch] }, { components: [{ ...patch, id: 'new' }] },
    { decisions: [{ id: 'leaf', parentId: null }] }, { removeIds: ['leaf'] }]) {
    assert.throws(() => resolveTargetLayout(repo, brief, spec), /V2\.1.*mode=new.*设计稿/);
  }
  assert.doesNotThrow(() => checkLayoutChange(repo, work, brief, data, layout));
  for (const changes of [{ components: [layout.components[0], patch] }, { components: [layout.components[0]] },
    { components: [...layout.components, { ...patch, id: 'new' }] }, { decisions: [...layout.decisions].reverse() }]) {
    assert.throws(() => checkLayoutChange(repo, work, brief, data, { ...layout, ...changes }), /mode=new/);
  }
});

test('已评估的局部移动必须先出新稿，新稿继续核对联动组与几何调整范围', async t => {
  const { repo, work, data, brief, layout } = await original(t);
  linkLayoutPeers(data, layout);
  assert.deepEqual(data.groups[1].layoutPeers, ['shell']);
  const impact = groupChangeScope(repo, data, ['shell']);
  assert.ok(impact.groups.find(group => group.id === 'tools').relations.includes('layout-peer'));
  work.moduleRevision = { previousGroupsRef: brief.sourceGroupsRef, assessment: {
    directGroupIds: ['tools'], decisions: [], display: { adjust: [], verify: ['position'] },
  } };
  const moved = structuredClone(layout);
  moved.nodes[1].bounds.x += 8;
  const fresh = { mode: 'new' };
  assert.equal(resolveTargetLayout(repo, fresh, moved), moved);
  assert.throws(() => checkLayoutChange(repo, work, fresh, data, moved), /事前评估 position/);
  work.moduleRevision.assessment.display.adjust.push('position');
  assert.throws(() => checkLayoutChange(repo, work, brief, data, moved), /mode=new/);
  assert.doesNotThrow(() => checkLayoutChange(repo, work, fresh, data, moved));
  moved.nodes[1].bounds.width -= 2;
  assert.throws(() => checkLayoutChange(repo, work, fresh, data, moved), /事前评估 size/);
  moved.nodes[0].bounds.width -= 1;
  assert.throws(() => checkLayoutChange(repo, work, fresh, data, moved), /修改组 shell/);
});

test('原样回读动态容器，允许仅增加逻辑组，拒绝变更模板、底色和可见状态', async t => {
  const { repo, work, data } = await original(t);
  work.visual = {};
  const plan = { entries: [{ id: 'ready', kind: 'state' }, { id: 'shell', kind: 'element' }] };
  const design = { masterRef: await saveTargetBytes(repo, 'panel.png', syntheticDesignPng('界面', viewport.width, viewport.height)),
    designMapping: { sourceSize: viewport, offsetX: 0, offsetY: 0, scale: 1, viewport } };
  const fresh = { mode: 'new', stateId: 'ready', viewport, safeArea };
  const panel = data.groups[0];
  panel.assembly = 'dynamic-container';
  panel.dynamic = { source: 'data', dataSource: 'shell', container: '列表', rule: '按行排列',
    templates: [{ templateId: 'item', collection: '/items', itemKey: 'id' }] };
  panel.art = [{ kind: 'solid', target: '底色', color: '#123456' }];
  data.groups[1].art = [];
  const baseline = { regions: new Map(['shell-content', 'tools-content'].map((id, i) =>
    [JSON.stringify(['ready', id]), { sourceBounds: { x: 0, y: i * 240, width: 320, height: 240 } }])) };
  const refs = await decomposeTarget(repo, work, plan, fresh, design, fixtureLayout(plan, data), 'panel', baseline);
  const sourceGroupsRef = await saveTargetJson(repo, 'panel/frozen.json', { ...data, visualTarget: refs });
  const brief = { ...fresh, mode: 'reuse', sourceGroupsRef };
  const copied = await decomposeTarget(repo, work, plan, brief, design, resolveTargetLayout(repo, brief), 'copy', baseline);
  const layout = loadTargetLayout(repo, work, plan, brief, design, copied, baseline);
  data.groups.push({ id: 'logic', kind: 'logic', stateIds: ['ready'], feedbackEvents: [{ channels: ['audio'] }] });
  panel.dependsOn.push('logic');
  data.states[0].groupIds.splice(1, 0, 'logic');
  assert.doesNotThrow(() => checkComponentCoverage(data, layout));
  assert.doesNotThrow(() => checkLayoutChange(repo, work, brief, data, layout));
  for (const change of [
    row => { row.groups[0].dynamic.templates[0].templateId = 'other'; },
    row => { row.groups[0].art[0].color = '#abcdef'; },
    row => { row.groups[0].variants = [{ stateId: 'ready', difference: '换肤' }]; },
    row => { row.groups[0].sourceRef.path = 'lib/other'; },
    row => { row.groups[2].feedbackEvents[0].channels.push('particle'); },
    row => { row.states[0].groupIds.reverse(); },
    row => { row.gameStyle = '水彩'; },
  ]) {
    const next = structuredClone(data);
    change(next);
    assert.throws(() => checkLayoutChange(repo, work, brief, next, layout), /mode=new/);
  }
  // 用有效的新引用模拟整套重写后的步骤，回读必须在进入素材生产前发现组件变化。
  const changed = resolveTargetLayout(repo, brief);
  changed.components.at(-1).text.value = '改字';
  const other = await decomposeTarget(repo, work, plan, fresh, design, changed, 'other', baseline);
  assert.throws(() => loadTargetLayout(repo, work, plan, brief, design, other, baseline), /mode=new/);
});

test('自动生成复用记录，区域、资源、选帧或装配参数变化须先出新稿', async t => {
  const { repo, work, data, brief, layout, assetRef } = await original(t);
  const tasksRef = await saveTargetJson(repo, 'next/tasks.json', { tasks: layout.tasks });
  /** 与实际提交入口一样，可选的手写清单只允许用于新稿。 */
  const resolve = spec => resolveTargetAssets(repo, work, 'next', brief, layout, tasksRef, data, spec);
  const { assets } = await resolve();
  assert.equal(assets.length, 1);
  assert.deepEqual(assets[0].assetRef, assetRef);
  assert.doesNotThrow(() => checkReusedAssets(repo, brief, layout, data, assets));
  const supplied = { assets: [{ ...assets[0], frame: { x: 32, y: 0, width: 32, height: 32 } }] };
  await assert.rejects(resolve(supplied), /mode=new/);
  assert.throws(() => checkReusedAssets(repo, brief, layout, data, supplied.assets), /mode=new/);
  assert.equal(await resolveTargetAssets(repo, work, 'next', { mode: 'new' }, layout, tasksRef, data, supplied), supplied);
  assert.doesNotThrow(() => checkTargetAssets(repo, work, data, layout, tasksRef, assets));
  assert.throws(() => checkTargetAssets(repo, work, data, layout, tasksRef, []), /逐一对应/);
  assert.throws(() => checkTargetAssets(repo, work, data, layout, tasksRef, [{ ...assets[0], recordRef: undefined }]), /生产或复用记录/);
  const shadow = await saveTargetJson(repo, 'fake.json', { outputs: [assetRef] });
  const recordRef = await saveTargetJson(repo, 'fake-record.json', { kind: 'asset-reuse', componentId: 'leaf',
    workItemId: work.workItemId, assetRef, tasksRef, reason: '只填写文件名', sourceRef: shadow });
  assert.throws(() => checkTargetAssets(repo, work, data, layout, tasksRef, [{ ...assets[0], recordRef }]), /原始素材/);
  layout.tasks[0].region.bounds.x += 1;
  await assert.rejects(resolve(), /mode=new/);
  layout.tasks[0].region.bounds.x -= 1;
  data.groups[1].art[0].assetRef = await saveTargetBytes(repo, 'other.png', syntheticDesignPng('另一份', 32, 32));
  await assert.rejects(resolve(), /mode=new/);
  await assert.rejects(resolve({ assets: [{ ...assets[0], assetRef: data.groups[1].art[0].assetRef }] }), /mode=new/);
});

test('已有工程沿用真实导入报告，运行截图类别、失败结论和调换分组不能证明素材来源', async t => {
  const { repo, work, data, layout, assetRef } = await original(t);
  const tasksRef = await saveTargetJson(repo, 'next/tasks.json', { workItemId: work.workItemId, tasks: layout.tasks });
  const report = { workItemId: work.workItemId, stack: 'phaser', category: 'asset-loading',
    groupIds: ['tools'], outputs: [assetRef] };
  /** 相同素材和当前任务仅替换原始证明，排除下游输入不一致造成的误报。 */
  async function check(proof) {
    const sourceRef = await saveTargetJson(repo, 'old/import.json', proof);
    const recordRef = await saveTargetJson(repo, 'next/reuse.json', {
      kind: 'asset-reuse', componentId: 'leaf', workItemId: work.workItemId, tasksRef, assetRef, sourceRef,
      reason: '同一关卡的正式源和局部设计未变',
    });
    checkTargetAssets(repo, work, data, layout, tasksRef, [{ componentId: 'leaf', recordRef, assetRef, transparent: false }]);
  }
  await check(report);
  // 原始证明完全有效也不能推翻本轮的逐件新制计划。
  for (const method of ['direct-image-generation', 'svg-to-png', 'artist-export', 'animation-frame']) {
    layout.tasks[0].production.method = method;
    await assert.rejects(check(report), /计划新制.*复用/);
  }
  layout.tasks[0].production.method = 'reuse';
  await assert.rejects(check({ ...report, category: 'runtime-capture' }), /正式导入报告/);
  await assert.rejects(check({ ...report, verdict: 'FAIL' }), /正式导入报告/);
  await assert.rejects(check({ ...report, outputs: [] }), /原始素材导入清单/);
  for (const patch of [{ workItemId: 'other' }, { groupIds: ['shell'] }, { groupIds: ['tools', 'missing'] },
    { groupIds: ['tools', 'tools'] }]) await assert.rejects(check({ ...report, ...patch }), /实际消费组/);
  data.productionEvidence[0].path = 'unrelated.json';
  await assert.rejects(check(report), /productionEvidence/);
  data.productionEvidence[0].path = 'old/import.json';
  data.groups.push({ id: 'library', kind: 'asset' });
  await assert.rejects(check({ ...report, groupIds: ['library'] }), /实际消费组/);
  data.groups[1].dependsOn.push('library');
  await check({ ...report, groupIds: ['library'] });
  const groupsRef = await saveTargetJson(repo, 'other-groups.json', { ...data, workItemId: 'other' });
  await assert.rejects(check({ tasksRef, groupsRef, assets: [{ componentId: 'leaf', assetRef }] }), /原始素材清单/);
});

test('不同路径的主稿硬链接不能代替复用资产，空容器也不能独立代表显示状态', async t => {
  const { repo, work, data, layout } = await original(t);
  const assetRef = { path: 'alias.png' };
  await link(join(repo, layout.tasks[0].masterRef.path), join(repo, assetRef.path));
  data.groups[1].art[0].assetRef = assetRef;
  const tasksRef = { path: 'old/tasks.json' };
  const sourceRef = await saveTargetJson(repo, 'old/import.json', { ...work, category: 'asset-loading', groupIds: ['tools'], outputs: [assetRef] });
  const recordRef = await saveTargetJson(repo, 'alias.json', { kind: 'asset-reuse', ...work, componentId: 'leaf', tasksRef, assetRef, sourceRef, reason: '沿用' });
  assert.throws(() => checkTargetAssets(repo, work, data, layout, tasksRef, [
    { componentId: 'leaf', recordRef, assetRef, transparent: false },
  ]), /禁止整张效果图/);
  const components = [{ role: 'container', groupId: 'shell', stateIds: ['ready'] },
    { role: 'asset', groupId: 'tools', stateIds: ['ready'], artTarget: '装饰' }];
  assert.throws(() => checkComponentCoverage(data, { components }), /显示组缺少状态/);
});

test('拒绝损坏的 PNG 数据和倒序制作的旧文件', async t => {
  const { repo, brief, assetRef } = await original(t);
  const bytes = syntheticDesignPng('截断测试', 32, 32);
  bytes[bytes.length - 18] ^= 1;
  const ref = await saveTargetBytes(repo, 'broken.png', bytes);
  assert.throws(() => targetPng(repo, ref, '交稿'), /完整 PNG/);
  await utimes(join(repo, assetRef.path), new Date(1), new Date(1));
  assert.throws(() => assertProducedAfter(repo, brief.sourceGroupsRef, assetRef, '旧文件'), /早于本轮任务/);
});

test('混合路线逐件核验已有素材、SVG 转换与动画帧来源', async t => {
  const { repo, work, data, layout, assetRef } = await original(t);
  const [existing] = layout.tasks;
  const size = { width: 32, height: 32 };
  Object.assign(existing.production, size);
  for (const method of ['svg-to-png', 'animation-frame']) {
    layout.tasks.push({ ...existing, name: method, componentId: method, artTarget: method, production: { ...existing.production, method } });
    layout.components.push({ ...layout.components[1], id: method });
  }
  const tasksRef = await saveTargetJson(repo, 'mixed/tasks.json', { workItemId: work.workItemId, tasks: layout.tasks });
  const assets = [{ componentId: 'leaf', assetRef, transparent: false, recordRef: await saveTargetJson(repo, 'mixed/reuse.json',
    { kind: 'asset-reuse', workItemId: work.workItemId, componentId: 'leaf', tasksRef, assetRef,
      sourceRef: { path: 'old/import.json' }, reason: '与本轮设计使用的叶片规格一致' }) }];
  const svg = Buffer.from('<svg viewBox="0 0 32 32"><rect width="32" height="32" fill="#123456"/></svg>');
  const converted = await rasterizeSvg(svg, { ...size, alpha: 'opaque' });
  for (const { componentId, production, masterRef, region } of layout.tasks.slice(1)) {
    const isSvg = production.method === 'svg-to-png';
    const output = await saveTargetBytes(repo, 'mixed/' + componentId + '.png', isSvg ? converted : syntheticDesignPng('帧', 32, 32));
    const sourceRef = isSvg ? await saveTargetBytes(repo, 'mixed/source.svg', svg) : output;
    const recordRef = await saveTargetJson(repo, 'mixed/' + componentId + '.json', { kind: 'asset-production',
      componentId, tasksRef, masterRef, region, method: production.method, sourceRef, assetRef: output, workItemId: work.workItemId });
    data.groups[1].art.push({ kind: 'asset', assetRef: output, target: componentId });
    assets.push({ componentId, recordRef, assetRef: output, transparent: false });
  }
  /** 固定同一批输入，仅替换其中一件的文件，验证另一种已通过的路线不会豁免它。 */
  const save = () => saveTargetAssets(repo, work, 'mixed', data, layout, tasksRef, { assets });
  await save();
  await writeFile(join(repo, assets[1].assetRef.path), syntheticDesignPng('替换', 32, 32));
  await assert.rejects(save(), /与 SVG 转换结果不一致/);
  await writeFile(join(repo, assets[1].assetRef.path), converted);
  await saveTargetJson(repo, assets[2].assetRef.path, { invalid: true });
  await assert.rejects(save(), /审阅图片必须是 PNG/);
});
