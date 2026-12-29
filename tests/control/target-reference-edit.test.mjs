import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from '../../skills/app-skill-runtime/sharp.mjs';
import { prepareGenerationPrompt } from '../../skills/app-domain-toolkit/scripts/visual/generation-prompt.mjs';
import { checkTargetAssets } from '../../skills/app-workflow-control/scripts/runtime/target-assets.mjs';
import { decomposeTarget, loadTargetLayout } from '../../skills/app-workflow-control/scripts/runtime/target-components.mjs';
import { readTargetJson, saveTargetBytes, saveTargetJson, targetPng } from '../../skills/app-workflow-control/scripts/runtime/target-records.mjs';
import { resolveTargetAssets, resolveTargetLayout } from '../../skills/app-workflow-control/scripts/runtime/target-reuse.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 两个同形按钮共用一张合成原稿。仅核对坐标、文件来源和任务身份，不判断视觉效果。 */
async function buttons(t) {
  const repo = await mkdtemp(join(tmpdir(), 'target-edit-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const viewport = { width: 320, height: 480 };
  const masterRef = await saveTargetBytes(repo, 'design/master.png', syntheticDesignPng('两个按钮', 320, 480));
  const work = { stack: 'flutter', workItemId: 'tools', visual: {} };
  const plan = { entries: [{ kind: 'state', id: 'ready' }, { kind: 'element', id: 'actions' }] };
  const brief = { mode: 'new', stateId: 'ready', viewport, safeArea: { x: 0, y: 0, ...viewport },
    formalImageMethod: 'per-asset', globalVisualBaselineRef: masterRef };
  const design = { masterRef, variants: [], designMapping: { sourceSize: viewport, scale: 1, offsetX: 0, offsetY: 0, viewport } };
  const components = ['pink', 'cream'].map((id, i) => ({
    id, name: i ? '米色按钮' : '粉红按钮', groupId: 'buttons', role: 'asset', artTarget: i ? '米色底板' : '粉色底板',
    elementIds: ['actions'], stateIds: ['ready'], bounds: { x: 12 + i * 152, y: 190, width: 144, height: 50 },
    production: { method: 'direct-image-generation', width: 144, height: 50, transparent: true,
      material: '细密颗粒', lighting: '上沿高光', state: '默认' },
  }));
  components[0].production.referenceEdit = { preserve: ['渐变', '糖粉颗粒'], remove: ['米白文字和投影'],
    fill: '按四周已有纹理补全中央面', aspectRatio: 3.18 };
  const decisions = components.map(({ id }) => ({ id, parentId: null, zOrder: 0, sizePolicy: 'fixed',
    clipPolicy: 'none', axisAlignment: { horizontal: 'center', vertical: 'center' }, responsiveRule: '双按钮沿中线对齐' }));
  const baseline = { regions: new Map(components.map(({ id, bounds }) => [JSON.stringify(['ready', id]),
    { id, role: 'asset', stateId: 'ready', sourceBounds: bounds, bounds, subjectBounds: { ...bounds, height: 45 } }])) };
  /** 所有负例都经正式拆解入口，避免直接构造任务绕过原图绑定。 */
  const decompose = (directory, input = brief, spec = { components, decisions }) =>
    decomposeTarget(repo, work, plan, input, design, spec, directory, baseline);
  /** 工坊派工与冻结使用相同的只读入口。 */
  const load = (refs, input = brief) => loadTargetLayout(repo, work, plan, input, design, refs, baseline);
  return { repo, work, masterRef, components, brief, decompose, load };
}

test('同形按钮分别生成框外定位和同源裁片，主体比例独立于画布，回读拒绝换位或附件损坏', async t => {
  const { repo, load, decompose, masterRef } = await buttons(t);
  const refs = await decompose('run');
  const { tasks } = load(refs);
  const original = targetPng(repo, masterRef, '干净的原稿');
  assert.match(tasks[0].editPrompt, /粉色底板.*3\.18.*糖粉颗粒.*米白文字和投影.*补全中央面/);
  assert.match(tasks[1].editPrompt, /米色底板.*3\.2.*细密颗粒.*上沿高光.*独立文字/);
  for (const task of tasks) {
    assert.deepEqual(task.references.map(row => row.id), ['master', 'locator', 'crop']);
    const { prompt, issues } = prepareGenerationPrompt({
      artifact: { kind: '单件底板', purpose: task.artTarget }, mode: 'edit', references: task.references,
      sections: [{ id: task.componentId, text: task.editPrompt, origin: 'fact' }], requiredVisibleText: [],
      preserve: task.production.referenceEdit.preserve, allowedChanges: [task.production.referenceEdit.fill],
      avoid: task.production.referenceEdit.remove, output: { width: 144, height: 50, transparentBackground: true },
    });
    assert.deepEqual(issues, []);
    assert.ok(prompt.includes(task.editPrompt));
    const [master, locator, crop] = task.references;
    assert.deepEqual(master.imageRef, masterRef);
    assert.deepEqual(locator.bounds, task.region.bounds);
    targetPng(repo, locator.imageRef, '定位副本', { width: 320, height: 480 });
    const { x, y, width, height } = crop.bounds;
    const expected = await sharp(original).extract({ left: x, top: y, width, height }).png().toBuffer();
    assert.deepEqual(targetPng(repo, crop.imageRef, '裁片'), expected);
  }
  const copy = load(await decompose('repeat'));
  assert.deepEqual(copy.tasks.map(task => task.references.map(row => row.imageRef.path.split('/').at(-1))),
    tasks.map(task => task.references.map(row => row.imageRef.path.split('/').at(-1))));
  const swapped = readTargetJson(repo, refs.tasksRef, '原任务');
  swapped.tasks[0].references[1] = swapped.tasks[1].references[1];
  const tasksRef = await saveTargetJson(repo, 'swap.json', swapped);
  assert.throws(() => load({ ...refs, tasksRef }), /状态和原稿区域/);
  await writeFile(join(repo, tasks[0].references.at(-1).imageRef.path), original);
  assert.throws(() => load(refs), /参考附件.*尺寸/);
});

test('逐件编辑约束拒绝空保留项、无效补全和比例，非生图路线不带编辑任务', async t => {
  const { components, decompose, load } = await buttons(t);
  const { production } = components[0], original = production.referenceEdit;
  for (const bad of [{ preserve: [] }, { remove: [''] }, { fill: ' ' }, { aspectRatio: 0 }, { aspectRatio: null }]) {
    production.referenceEdit = { ...original, ...bad };
    await assert.rejects(decompose('bad'), /referenceEdit/);
  }
  delete production.referenceEdit;
  production.method = 'artist-export';
  components[1].production.method = 'svg-to-png';
  for (const task of load(await decompose('export')).tasks) {
    assert.equal(task.references, undefined);
    assert.equal(task.editPrompt, undefined);
  }
});

test('逐件制作核对原件、实际附件和提示词，整稿无改动时沿用原任务及旧清单', async t => {
  const { repo, work, brief, load, decompose } = await buttons(t);
  const refs = await decompose('before');
  const layout = load(refs);
  const assets = [], art = [], records = [];
  for (const task of layout.tasks) {
    const { componentId, region, masterRef, production, references } = task;
    const assetRef = await saveTargetBytes(repo, componentId + '.png', syntheticDesignPng(componentId, 144, 50));
    const record = { kind: 'asset-production', workItemId: work.workItemId, componentId, region, masterRef,
      tasksRef: refs.tasksRef, method: production.method, assetRef, sourceRef: assetRef,
      referenceRefs: references.map(row => row.imageRef), prompt: task.editPrompt };
    records.push(record);
    const recordRef = await saveTargetJson(repo, componentId + '.json', record);
    assets.push({ componentId, assetRef, recordRef, transparent: true });
    art.push({ target: task.artTarget, kind: 'asset', assetRef });
  }
  const data = { workItemId: work.workItemId, groups: [{ id: 'buttons', kind: 'ui', stateIds: ['ready'], art }],
    states: [{ stateId: 'ready', groupIds: ['buttons'] }] };
  checkTargetAssets(repo, work, data, layout, refs.tasksRef, assets);
  for (const [patch, issue] of [[{ referenceRefs: [] }, /参考附件/], [{ referenceRefs: records[1].referenceRefs }, /参考附件/],
    [{ sourceRef: records[0].referenceRefs[1] }, /制作原件/], [{ prompt: records[1].prompt }, /实际提示词/]]) {
    const recordRef = await saveTargetJson(repo, 'bad.json', { ...records[0], ...patch });
    assert.throws(() => checkTargetAssets(repo, work, data, layout, refs.tasksRef, [{ ...assets[0], recordRef }, assets[1]]), issue);
  }
  const groupsRef = await saveTargetJson(repo, 'before/groups.json', data);
  const manifestRef = await saveTargetJson(repo, 'before/manifest.json', { groupsRef, tasksRef: refs.tasksRef, assets });
  const sourceGroupsRef = await saveTargetJson(repo, 'before/frozen.json', { ...data, visualTarget: { ...refs, manifestRef } });
  const reused = { ...brief, mode: 'reuse', sourceGroupsRef };
  const next = await decompose('after', reused, resolveTargetLayout(repo, reused));
  const copy = load(next, reused);
  assert.deepEqual(copy.tasks, layout.tasks);
  const rows = await resolveTargetAssets(repo, work, 'reuse', reused, copy, next.tasksRef, data);
  checkTargetAssets(repo, work, data, copy, next.tasksRef, rows.assets);
  assert.throws(() => checkTargetAssets(repo, work, data, layout, next.tasksRef, rows.assets), /计划新制/);
  // 同一清单只能在未获修改授权的组沿用，授权重制后须重新提供制作证据。
  work.moduleRevision = { scope: 'production', previousGroupsRef: sourceGroupsRef,
    assessment: { directGroupIds: ['other'], decisions: [] }, repairCause: 'assets' };
  checkTargetAssets(repo, work, data, layout, next.tasksRef, rows.assets);
  work.moduleRevision.assessment.directGroupIds = ['buttons'];
  assert.throws(() => checkTargetAssets(repo, work, data, layout, next.tasksRef, rows.assets), /计划新制/);
  // 再次引用旧清单时，原生产记录关联的定位副本也须仍能复核。
  await writeFile(join(repo, records[0].referenceRefs[1].path), '损坏的定位图');
  assert.throws(() => checkTargetAssets(repo, work, data, copy, next.tasksRef, rows.assets), /审阅图片必须是 PNG/);
});
