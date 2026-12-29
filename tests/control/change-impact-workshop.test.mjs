/** 返工计划在原工坊详情和复验卡内共用，先核验归档，再展示同步修改与复验依据。 */
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import test from 'node:test';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { workshopModuleChanges } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-preview-summary.mjs';
import { loadManifest } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { createFixture, frozenReview, putJson, readWork } from './controller-fixture.mjs';

test('模块差异只汇总本轮待处理记录，方案先于自动同步，后续审阅不再要求确认方案', () => {
  // 只测试展示投影，不将模拟的变更写入项目或用它们提交决定。
  const base = { revision: 3, status: 'pending', level: 'L2', phase: 'V1', source: 'private/original.json',
    object: '失败弹窗', before: '只能重试', after: '允许跳关', reason: '缩短重复操作', consumers: ['关卡结算'], verification: ['验证失败后重试'] };
  const inactive = ['rejected', 'superseded', 'effective'].map(status => ({ ...base, status, object: '旧弹窗' }));
  inactive.push({ ...base, level: 'L3', object: '上游广告承诺' });
  assert.equal(workshopModuleChanges({}, 'V1'), undefined);
  assert.equal(workshopModuleChanges({ moduleChanges: inactive }, 'V1'), undefined);
  const work = { revision: 9, moduleChanges: [
    ...inactive, { ...base, level: 'L0', phase: 'V3', object: '输入修复' }, base,
    { ...base, level: 'L1', phase: 'V2', object: '操作栏', verification: ['检查窄屏'] },
  ] };
  const summary = workshopModuleChanges(work, 'V1');
  assert.deepEqual(summary.groups.map(group => group.title), ['待确认', '自动同步']);
  assert.deepEqual(summary.groups[0].items, [{ object: '失败弹窗', before: '只能重试', after: '允许跳关', consumers: ['关卡结算'] }]);
  assert.deepEqual(summary.groups[1].items.map(row => row.object), ['输入修复', '操作栏']);
  assert.deepEqual(summary.reasons, ['缩短重复操作']);
  assert.deepEqual(summary.verification, ['验证失败后重试', '检查窄屏']);
  assert.doesNotMatch(JSON.stringify(summary), /private|旧弹窗|上游广告承诺/u);
  for (const stage of ['V2', 'V4']) {
    assert.deepEqual(workshopModuleChanges(work, stage).groups.map(group => group.title), ['方案变更', '自动同步']);
  }
  assert.deepEqual(workshopModuleChanges({ moduleChanges: [work.moduleChanges.at(-1)] }, 'V1').groups.map(group => group.title), ['自动同步']);
});

/** 合成一轮冻结归档，旧分组即使被生产返工撤回也应能用于辨认修改对象。 */
async function revisionFixture(t, type = 'PAGE') {
  const { repo, workPath } = await createFixture({ type, stack: type === 'SCENE' ? 'phaser' : 'flutter' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const previous = await readWork(repo, workPath);
  const visual = Boolean(previous.visual);
  previous.globalState = 'VALIDATING';
  if (visual) previous.visual.stage = 'V4';
  else previous.moduleStage = 'V4';
  const groupIds = visual ? ['base', 'panel', 'help'] : ['data'];
  const stateIds = visual ? ['ready', 'done'] : [];
  const groups = {
    schemaVersion: '1.0', workItemId: previous.workItemId,
    groups: groupIds.map((id, index) => ({ id, name: visual ? ['导航栏', '步骤面板', '帮助浮层'][index] : '订单缓存',
      kind: visual ? 'ui' : 'logic', dependsOn: index ? ['base'] : [], stateIds })),
    states: stateIds.map(stateId => ({ stateId, groupIds })),
  };
  previous.productionGroupsRef = await frozenReview(repo, await putJson(repo, 'private/old-groups.json', groups));
  const assessment = {
    basisVersion: 'a'.repeat(64), directGroupIds: [groupIds[0]],
    decisions: visual ? [
      { groupIds: ['panel'], action: 'modify', reason: '面板顶边跟随导航栏' },
      { groupIds: ['help'], action: 'verify', reason: '浮层锚点独立' },
    ] : [],
    relatedWorkItems: visual ? [{ workItemPath: 'private/related.json', action: 'verify', reason: '复用按钮' }] : [],
    ...(visual ? { display: { adjust: ['layout', 'size'], verify: ['position', 'input', 'adaptation', 'appearance'],
      reason: '字号放大至 1.5 倍，需要重排' } } : { noDisplayReason: '仅更新缓存策略，接口和页面内容不变' }),
  };
  const impact = { reason: visual ? '扩大导航按钮' : '减少重复查询', scope: visual ? 'production' : 'implementation',
    groupIds, stateIds, previousGroupsRef: previous.productionGroupsRef, assessment };
  const work = structuredClone(previous);
  const archivePath = previous.evidenceRoot + '/revision-' + (++work.revision) + '.json';
  const archive = { work: previous, impact, retainedSources: [], preview: { displayRequired: visual, relatedWorkItems: assessment.relatedWorkItems,
    basisVersion: assessment.basisVersion, directGroupIds: assessment.directGroupIds, groupIds, stateIds } };
  work.moduleRevision = { ...impact, archiveRef: await frozenReview(repo, await putJson(repo, archivePath, archive)) };
  work.evidenceRoot += '-return-' + work.revision;
  if (visual) {
    work.invalidatedRefs = [{ path: previous.productionGroupsRef.path, state: 'V4' }];
    work.productionGroupsRef = await frozenReview(repo, await putJson(repo, 'private/current-groups.json', groups));
  }
  for (const key of ['moduleRunRef', 'evidenceRef']) {
    work[key] = await frozenReview(repo, await putJson(repo, 'private/' + key + '.json', { key }));
  }
  await putJson(repo, workPath, work);
  const manifest = { schemaVersion: '1.0', workItemId: work.workItemId, stage: 'V4', kind: 'runtime-acceptance',
    reviewId: 'current', title: '本轮验收', mode: 'all', evidenceRef: work.evidenceRef,
    productionGroupsRef: work.productionGroupsRef, items: [{ id: 'run', title: '运行记录', description: '查看运行结果' }] };
  const manifestPath = await putJson(repo, 'private/final.json', manifest);
  /** 使用正式详情查询入口，不通过审阅提交修改工作项。 */
  async function preview(visualStage) {
    const detail = await callAppWorkshopTool('read_app_workshop_stage', {
      projectPath: repo, stageId: 'scene-production', workItemPath: workPath, visualStage,
    });
    assert.deepEqual(detail.reviews, []);
    return detail.summaries.filter(row => row.title === '本轮修改影响');
  }
  /** 检查原卡和历史验签路径，不创建新卡或新决定。 */
  const open = (historical = false) => loadManifest(repo, work, manifestPath, 'runtime-acceptance', true, historical);
  return { repo, workPath, work, archivePath, archive, manifestPath, manifest, preview, open };
}

for (const type of ['PAGE', 'SCENE', 'MODULE']) {
  test(type + ' 修改计划在 V2 至 V4 详情和原复验卡一致，V1 和历史验签不追加', async t => {
    const { repo, workPath, work, manifestPath, manifest, preview, open } = await revisionFixture(t, type);
    assert.deepEqual(await preview('V1'), []);
    const summaries = await preview('V2');
    assert.equal(summaries.length, 1);
    for (const stage of ['V3', 'V4']) assert.deepEqual(await preview(stage), summaries);
    const [summary] = summaries;
    if (type !== 'MODULE') {
      assert.match(summary.text, /V2 生产调整.*影响 2 个状态.*扩大导航按钮/u);
      assert.match(summary.items[0], /直接修改 1 组.*导航栏/u);
      assert.match(summary.items[1], /同步修改 1 组.*步骤面板.*面板顶边跟随导航栏/u);
      assert.match(summary.items[2], /仅复验 1 组.*帮助浮层.*浮层锚点独立/u);
      assert.match(summary.items[3], /需调整布局、尺寸.*保持并复验位置、命中区域、适配.*1\.5 倍，需要重排/u);
      assert.match(summary.items[4], /关联工作项.*仅复验 1 项/u);
    } else {
      assert.match(summary.text, /V3 实现调整.*减少重复查询/u);
      assert.match(summary.items[3], /不涉及显示层.*仅更新缓存策略/u);
    }
    const { items, manifest: original } = open();
    assert.equal(items.length, 1);
    for (const text of [summary.title, summary.text, ...summary.items]) assert.ok(items[0].descriptionHtml.includes(text));
    assert.doesNotMatch(items[0].description, /private|\.json|[a-f0-9]{64}|通过|验收完成/u);
    assert.deepEqual(original, manifest);
    assert.equal(open(true).items[0].description, manifest.items[0].description);
    assert.deepEqual(await readWork(repo, manifestPath), manifest);
    assert.deepEqual(await readWork(repo, workPath), work);
  });
}

test('刚退回 V2 时无需先制作新分组即可查看同步修改计划', async t => {
  const { repo, workPath, work, preview } = await revisionFixture(t);
  work.visual.stage = 'V2';
  work.globalState = 'PROPOSAL';
  delete work.productionGroupsRef;
  delete work.moduleRunRef;
  work.evidenceRef = null;
  await putJson(repo, workPath, work);
  const [summary] = await preview('V2');
  assert.match(summary.items[1], /同步修改 1 组.*步骤面板/u);
});

test('失效、被改写的归档或与归档不一致的工作项只隐藏影响摘要', async t => {
  const { repo, workPath, work, archivePath, preview, open } = await revisionFixture(t);
  work.invalidatedRefs.push({ path: archivePath, state: 'V4' });
  await putJson(repo, workPath, work);
  assert.deepEqual(await preview('V2'), []);
  work.invalidatedRefs.pop();
  const original = work.moduleRevision.reason;
  work.moduleRevision.reason = '未经评估的调整';
  await putJson(repo, workPath, work);
  assert.deepEqual(await preview('V3'), []);
  assert.equal(open().items[0].description, '查看运行结果');
  work.moduleRevision.reason = original;
  await putJson(repo, workPath, work);
  await putJson(repo, archivePath, { changed: true });
  assert.deepEqual(await preview('V4'), []);
  assert.equal(open().items[0].description, '查看运行结果');
});

test('超长或含链接和路径的描述不能挤掉显示层复验内容或注入卡片', async t => {
  const { repo, workPath, work, archivePath, archive, preview, open } = await revisionFixture(t);
  work.moduleRevision.reason = archive.impact.reason = '调整'.repeat(120);
  archive.impact.assessment.decisions[0].reason = '[链接](https://example.invalid/secret)';
  archive.impact.assessment.decisions[1].reason = 'private/settings.json ' + 'b'.repeat(64);
  work.moduleRevision.archiveRef = await frozenReview(repo, await putJson(repo, archivePath, archive));
  await putJson(repo, workPath, work);
  const [summary] = await preview('V4');
  assert.match(summary.text, /…$/u);
  assert.match(summary.items[3], /命中区域/u);
  assert.doesNotMatch(open().items[0].descriptionHtml, /href|example|private|b{64}/u);
});
