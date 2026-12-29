/** 工坊沿用同一份 V2 反馈方案，后续阶段不能把方案当作运行证据或审阅决定。 */
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { loadManifest } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-validation.mjs';
import { createFixture, frozenReview, putJson, readWork } from './controller-fixture.mjs';
import { createModuleDiagramFixture } from './v1-module-diagram-fixture.mjs';
import { productionAnalysisFixture } from './module-rules-fixture.mjs';
import { grayboxSkip } from './graybox-fixture.mjs';
import { open, panel, sample } from './stage5-review-harness.mjs';

/** 仅登记生产清单，刻意留空运行材料和审批记录。 */
async function feedbackFixture(t, stack = 'phaser') {
  const { repo, workPath } = await createFixture({ type: stack === 'phaser' ? 'SCENE' : 'MODULE', stack });
  t.after(() => rm(repo, { recursive: true, force: true }));
  const work = await readWork(repo, workPath);
  if (work.visual) work.visual.stage = 'V4';
  else work.moduleStage = 'V4';
  const jump = { event: '起跳', functionId: 'private-jump', gameFeel: '按下立即起跳', juice: '脚下扬尘', fallback: '保留起跳姿势',
    level: 'L2', channels: ['motion', 'particle', 'audio'], timing: '起跳后 40 ms', stop: '着陆时停止',
    repeat: { policy: 'merge', windowMs: 60, maxConcurrent: 2, reset: '切场清空', escalation: '连跳增亮', maxLevel: 'L4' } };
  const groups = {
    schemaVersion: '1.0', workItemId: work.workItemId,
    groups: [
      { id: 'character', name: '角色', kind: 'world', feedbackEvents: [jump],
        art: [{ target: '尘雾图集', path: 'private-path' }, { target: 'assets/private-file.png' }] },
      { id: 'movement', name: '移动', kind: 'logic', feedbackEvents: [
        { ...jump, event: '着陆', gameFeel: '停止下落'.repeat(50), juice: '短促落地声', fallback: '静音时保留落地姿势' },
        { ...jump, event: '转向' }, { ...jump, event: '冲刺', level: 'L3' },
      ] },
    ],
  };
  /** 保存生产材料和工作项，供各阶段从同一相对路径读取。 */
  async function freeze() {
    work.productionGroupsRef = await frozenReview(repo, await putJson(repo, 'spec/groups.json', groups));
    await putJson(repo, workPath, work);
  }
  await freeze();
  /** 经正式查询工具读取指定模块阶段。 */
  function preview(visualStage) {
    return callAppWorkshopTool('read_app_workshop_stage', {
      projectPath: repo, stageId: 'scene-production', workItemPath: workPath, visualStage,
    });
  }
  return { repo, workPath, work, groups, freeze, preview };
}

/** 只选择反馈方案，以便同时断言其他卡片仍可读。 */
function feedback(detail) {
  return detail.summaries.filter(({ title }) => title === '操作手感与反馈');
}

test('V2 至 V4 共用三条摘要并可展开全部事件，按阶段区分制作、待观察与试玩，不新增记录和决定', async (t) => {
  const { preview } = await feedbackFixture(t);
  assert.deepEqual(feedback(await preview('V1')), []);
  for (const stage of ['V2', 'V3', 'V4']) {
    const detail = await preview(stage);
    const summaries = feedback(detail);
    assert.equal(summaries.length, 1);
    const [{ text, items, details }] = summaries;
    assert.match(text, /生产方案.*4 个事件.*前 3 个/u);
    assert.equal(items.length, 3);
    assert.match(items[0], /起跳.*操作手感.*按下立即起跳.*表现反馈.*脚下扬尘.*保留起跳姿势/u);
    assert.match(items[1], /着陆.*停止下落.*….*短促落地声.*静音时保留落地姿势/u);
    assert.match(items[2], /转向/u);
    assert.doesNotMatch(JSON.stringify(items), /冲刺/u);
    assert.doesNotMatch(JSON.stringify(summaries), /private-|通过|验收完成|已验证/u);
    const full = details.join(' ');
    assert.match(full, /起跳.*着陆.*转向.*冲刺/u);
    assert.ok(full.includes('停止下落'.repeat(50)));
    if (stage === 'V4') {
      assert.match(text, /1\. .*起跳.*冲刺.*普通和强化.*2\. .*连续高频.*3\. .*中断后恢复.*强弱.*实际试玩.*延迟/u);
      assert.doesNotMatch(full, /并发|L3|图集/u);
    } else {
      assert.match(full, /可复用资源.*尘雾图集.*起跳.*L2 明确.*动作、粒子、声音.*40 ms.*着陆时停止.*合并.*2 个.*60 ms.*连跳增亮.*L4 阶段.*切场清空/u);
      if (stage === 'V3') assert.match(full, /待观察.*连续高频.*连锁.*减少动态效果.*静音/u);
      else assert.doesNotMatch(full, /待观察/u);
    }
    assert.deepEqual(detail.reviews, []);
    assert.deepEqual(detail.records.map(({ title }) => title), stage === 'V2' ? ['生产分组'] : []);
  }
});

test('生产清单原地更新同步反馈，失效、缺失或归属不符时隐藏方案', async (t) => {
  const { repo, workPath, work, groups, freeze, preview } = await feedbackFixture(t);
  /** 生产和后续阶段分别校验同一份冻结清单。 */
  async function checkHidden() {
    for (const stage of ['V2', 'V3', 'V4']) assert.deepEqual(feedback(await preview(stage)), []);
    assert.ok((await preview('V1')).summaries.some(({ text }) => text === work.objective));
  }
  const { path } = work.productionGroupsRef;
  work.invalidatedRefs = [{ path, state: 'V2' }];
  await putJson(repo, workPath, work);
  await checkHidden();
  delete work.invalidatedRefs;
  await putJson(repo, workPath, work);
  groups.groups[0].feedbackEvents[0].juice = '落叶飞起';
  await putJson(repo, path, groups);
  for (const stage of ['V2', 'V3', 'V4']) assert.match(feedback(await preview(stage))[0].items[0], /落叶飞起/);
  await rm(join(repo, path));
  await checkHidden();
  groups.workItemId = 'another';
  await freeze();
  await checkHidden();
  delete groups.workItemId;
  await freeze();
  await checkHidden();
});

test('普通应用和无新反馈的纯数据扩关保留原有分组摘要', async (t) => {
  const app = await feedbackFixture(t, 'flutter');
  const game = await feedbackFixture(t);
  game.groups.groups = [{ id: 'more', name: '扩关数据', kind: 'data' }];
  game.groups.noFeedbackReason = '沿用首批关卡的操作和反馈';
  await game.freeze();
  for (const { preview } of [app, game]) {
    const production = await preview('V2');
    assert.ok(production.summaries.some(({ title }) => title === '生产分组'));
    assert.deepEqual(feedback(production), []);
    assert.deepEqual(feedback(await preview('V3')), []);
    assert.deepEqual(feedback(await preview('V4')), []);
  }
});

test('原卡展开区只读显示完整事件，切换条目移除旧内容且不触发提交', async t => {
  const { preview } = await feedbackFixture(t);
  const [feedbackPlan] = feedback(await preview('V2'));
  const ui = await panel(undefined, true);
  await open(ui, sample({ mode: 'all', items: [
    { id: 'first', title: '手感方案', feedbackPlan }, { id: 'other', title: '其他说明' },
  ] }));
  const region = ui.getNode('item-feedback-plan');
  assert.equal(region.hidden, false);
  const [title, summary, examples, details] = region.children;
  assert.equal(title.textContent, feedbackPlan.title);
  assert.equal(summary.textContent, feedbackPlan.text);
  assert.equal(examples.children.length, 3);
  assert.equal(details.className, 'workshop-detail');
  assert.equal(details.children[0].textContent, '查看全部事件与反馈');
  assert.match(details.children[1].children[0].children.at(-1).textContent, /冲刺/u);
  ui.getNode('feedback').value = '加强扬尘';
  ui.getNode('item-nav').children[1].dispatch('click');
  assert.equal(region.hidden, true);
  assert.equal(region.children.length, 0);
  assert.equal(ui.getNode('feedback').value, '加强扬尘');
  assert.ok(!ui.requests.some(message => message.method === 'tools/call'));
});

/** 冻结与生产组同源的方案，步骤顺序刻意与登记顺序相反。 */
async function bindPlan({ repo, work, groups, freeze }) {
  const plan = {
    schemaVersion: '1.0', workItemId: work.workItemId, objectId: work.visual.objectId,
    productionAnalysis: productionAnalysisFixture('private-jump'),
    entries: [
      { kind: 'step', id: 'private-land', description: '落地站稳' },
      { kind: 'step', id: 'private-jump', description: '按键起跳' },
      { kind: 'function', id: 'private-jump', design: { feedback: '腾空后保持朝向', feedbackCases: [
        { event: '起跳', trigger: '地面按键', notice: 'none', mode: 'new', targets: ['step:private-jump'], checks: ['reject', 'restore'] },
        { event: '再次起跳', trigger: '触及地面后再按键', notice: 'none', mode: 'reuse', checks: ['interrupt'], source: { event: '起跳' },
          targets: ['step:private-jump'], reason: '沿用已有跳跃动作' },
        { event: '等待', trigger: '未操作', notice: 'none', mode: 'none', targets: ['step:private-land'], reason: '保持原姿势' },
      ] } },
    ],
    rules: { flows: [{ stepIds: ['unknown'] }, { stepIds: ['private-jump', 'private-land'] }] },
  };
  work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, 'spec/plan.json', plan));
  groups.modulePlanRef = { ...work.visual.modulePlanRef };
  await freeze();
  return plan;
}

test('V1 只展示本对象的预期与完整行为链，V3 待观察项按功能与事件绑定当前 V1', async t => {
  const context = await feedbackFixture(t);
  const { work, workPath, repo, groups, preview, freeze } = context;
  const plan = await bindPlan(context);
  const [v1] = feedback(await preview('V1'));
  assert.match(v1.text, /方案预期.*3 个事件.*按键起跳 → 落地站稳/u);
  assert.match(v1.details.join(' '), /腾空后保持朝向.*起跳.*地面按键.*拒绝、恢复.*再次起跳.*复用.*沿用已有跳跃动作.*等待.*无需新增/u);
  assert.doesNotMatch(JSON.stringify(v1), /private-|高频处理|已验证/u);
  const [v3] = feedback(await preview('V3'));
  assert.match(v3.details.find(line => line.startsWith('起跳｜')), /待观察.*拒绝.*恢复/u);
  assert.doesNotMatch(v3.details.find(line => line.startsWith('转向｜')), /拒绝/u);
  assert.match(v3.details.at(-1), /再次起跳.*待观察.*本层实际触发.*中断/u);
  assert.match(feedback(await preview('V4'))[0].text, /地面按键.*起跳/u);
  groups.modulePlanRef.path = 'other.json';
  await freeze();
  assert.deepEqual(feedback(await preview('V3')), []);

  const { path } = work.visual.modulePlanRef;
  work.invalidatedRefs = [{ path, state: 'V1' }];
  await putJson(repo, workPath, work);
  assert.deepEqual(feedback(await preview('V1')), []);
  delete work.invalidatedRefs;
  await putJson(repo, workPath, work);
  await putJson(repo, path, { ...plan, objectId: 'another' });
  assert.deepEqual(feedback(await preview('V1')), []);
  await putJson(repo, path, { ...plan, workItemId: 'another' });
  assert.deepEqual(feedback(await preview('V1')), []);
  plan.entries.find(entry => entry.kind === 'function').design.feedback = '空中保持当前朝向';
  await putJson(repo, path, plan);
  assert.match(feedback(await preview('V1'))[0].details.join(' '), /空中保持当前朝向/);
});

test('代表流程按登记顺序保留循环，跳过缺步的链并限制重复说明长度', async t => {
  const context = await feedbackFixture(t);
  const { repo, work, freeze, preview } = context;
  const plan = await bindPlan(context);
  /** 每轮都核对更新后的冻结方案，避免误读上轮预览。 */
  async function readFlow(stepIds) {
    plan.rules.flows = [{ stepIds: ['private-land', 'missing', 'private-jump'] }, { stepIds }];
    work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, work.visual.modulePlanRef.path, plan));
    await freeze();
    return feedback(await preview('V1'))[0];
  }
  const loop = await readFlow(['private-jump', 'private-land', 'private-jump']);
  assert.match(loop.text, /代表操作 · 按键起跳 → 落地站稳 → 按键起跳$/u);
  const missing = await readFlow(['private-jump', 'missing', 'private-land']);
  assert.doesNotMatch(missing.text, /代表操作|→/u);
  plan.entries[0].description = '落地站稳'.repeat(1000);
  const repeated = await readFlow(Array(1800).fill('private-land'));
  assert.match(repeated.details[0], /代表操作.* → …$/u);
  assert.ok(repeated.details[0].length < 2600);
});

test('V4 只对已登记的风险安排试玩，单次与静态事件不引入强化、连发或中断', async t => {
  const { groups, preview, freeze } = await feedbackFixture(t);
  const row = groups.groups[0].feedbackEvents[0];
  groups.groups.length = 1;
  delete row.repeat;
  for (const level of ['L0', 'L2', 'L5']) {
    row.level = level;
    await freeze();
    const [{ text }] = feedback(await preview('V4'));
    assert.doesNotMatch(text, /强化|连锁|高频|中断|恢复|2\. /u);
    assert.match(text, level === 'L0' ? /查看.*状态是否清楚/u : /操作是否及时/u);
  }
  row.level = 'L2';
  row.repeat = { policy: 'merge', windowMs: 50, maxConcurrent: 1, reset: '离开场景时清空' };
  await freeze();
  const [{ text }] = feedback(await preview('V4'));
  assert.match(text, /连续高频.*中断后恢复/u);
  assert.doesNotMatch(text, /强化|连锁/u);
  Object.assign(row.repeat, { escalation: '连续起跳时增亮', maxLevel: 'L3' });
  await freeze();
  assert.match(feedback(await preview('V4'))[0].text, /对比单次和连锁强化/u);
});

test('完全复用时 V2 只说明复用，V3 与 V4 仍提示在当前界面观察，原方案失效后隐藏', async t => {
  const context = await feedbackFixture(t);
  const { repo, work, groups, preview, freeze } = context;
  const plan = await bindPlan(context);
  const host = { ...groups, workItemId: 'private-host' };
  const groupsRef = await frozenReview(repo, await putJson(repo, 'spec/private-groups.json', host));
  const workItemPath = await putJson(repo, 'spec/private-host.json', {
    workItemId: host.workItemId, stack: work.stack, projectId: work.projectId, productionGroupsRef: groupsRef,
  });
  const design = plan.entries.find(entry => entry.kind === 'function').design;
  const reuse = design.feedbackCases.find(row => row.mode === 'reuse');
  design.feedbackCases = [{ ...reuse, source: { event: '起跳', workItemPath, groupsRef } }];
  const { path } = work.visual.modulePlanRef;
  work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, path, plan));
  groups.modulePlanRef = work.visual.modulePlanRef;
  groups.groups = [{ kind: 'hud', name: '跳跃按钮' }];
  groups.noFeedbackReason = '复用角色起跳';
  await freeze();
  const [v2] = feedback(await preview('V2'));
  assert.match(v2.details[0], /再次起跳.*触及地面后再按键.*复用依据.*沿用已有跳跃动作/u);
  assert.doesNotMatch(JSON.stringify(v2), /试玩|待观察|请在当前界面操作|本层实际触发|中断/u);
  const [v3] = feedback(await preview('V3'));
  const [v4] = feedback(await preview('V4'));
  assert.match(v3.details[0], /再次起跳.*本层实际触发.*中断/u);
  assert.match(v4.details[0], /再次起跳.*当前界面操作.*是否及时/u);
  assert.match(v4.text, /2\. .*中断后恢复/u);
  assert.doesNotMatch(v4.text, /高频|强化/u);
  assert.doesNotMatch(JSON.stringify([v3, v4]), /private-|已验证|通过/u);
  delete design.feedbackCases[0].checks;
  work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, path, plan));
  groups.modulePlanRef = work.visual.modulePlanRef;
  await freeze();
  assert.doesNotMatch(feedback(await preview('V4'))[0].text, /中断|恢复|高频|强化|2\. /u);
  await putJson(repo, path, {});
  for (const stage of ['V2', 'V3', 'V4']) assert.deepEqual(feedback(await preview(stage)), []);
});

test('长列表可回看末项，未知枚举、无效文本和缺失的可选字段不生成标记', async t => {
  const { groups, freeze, preview } = await feedbackFixture(t);
  const simple = { event: '触发', functionId: 'private-id', gameFeel: '立即响应', juice: '描边', fallback: '保留文字' };
  groups.groups = [{ id: 'private-group', name: '技能', feedbackEvents: [
    null, { ...simple, event: '<img src=x>' }, { ...simple, gameFeel: '[恶意链接](https://example.org)' },
    { ...simple, level: '__proto__', channels: ['constructor', 'unknown'], repeat: { policy: 'toString' } },
    ...Array.from({ length: 100 }, (_, index) => ({ ...simple, event: '连续动作' + index })),
  ] }];
  await freeze();
  const [summary] = feedback(await preview('V2'));
  assert.match(summary.text, /101 个事件/u);
  assert.equal(summary.items.length, 3);
  assert.match(summary.details.at(-1), /连续动作99/u);
  assert.doesNotMatch(JSON.stringify(summary), /恶意链接|https:|<img|private-|强度|通道|高频处理|constructor|unknown|toString/u);
});

test('原卡只从当前材料计算可展开投影，保留原清单、摘要及历史回读，不接受自填反馈内容', async t => {
  const context = await feedbackFixture(t);
  const { repo, work, preview } = context;
  await bindPlan(context);
  const { item } = await createModuleDiagramFixture(repo);
  item.artifacts.push(work.visual.modulePlanRef);
  work.evidenceRef = await frozenReview(repo, await putJson(repo, 'spec/evidence.json', {}));
  work.moduleRunRef = await frozenReview(repo, await putJson(repo, 'spec/run.json', {}));
  for (const [stage, kind] of [['V1', 'module-plan'], ['V2', 'formal-design'], ['V4', 'runtime-acceptance']]) {
    const current = { ...work, globalState: stage === 'V4' ? 'VALIDATING' : 'PROPOSAL', visual: { ...work.visual, stage } };
    const first = stage === 'V1' ? item : { id: 'first', title: '本轮重点', description: '原卡说明' };
    const card = { schemaVersion: '1.0', workItemId: work.workItemId, stage, kind, reviewId: 'trial', mode: 'all',
      title: '查看跳跃', items: [{ ...first, feedbackPlan: { title: '手填内容' } }],
      ...(stage === 'V1' && { graybox: grayboxSkip }),
      ...(stage === 'V4' && { evidenceRef: work.evidenceRef, productionGroupsRef: work.productionGroupsRef }) };
    const path = await putJson(repo, 'review/' + stage + '.json', card);
    const frozen = await frozenReview(repo, path);
    const { items, manifest, ref } = loadManifest(repo, current, path, kind);
    assert.deepEqual(items[0].feedbackPlan, feedback(await preview(stage))[0]);
    assert.ok(items[0].feedbackPlan);
    assert.deepEqual(manifest, card);
    assert.deepEqual(ref, frozen);
    assert.deepEqual(await frozenReview(repo, path), frozen);
    assert.equal(loadManifest(repo, current, path, kind, true, true).items[0].feedbackPlan, undefined);
    if (stage === 'V4') {
      assert.match(items[0].descriptionHtml, /试玩关注点[\s\S]*按下立即起跳.*脚下扬尘.*保留起跳姿势/u);
      // 补充的体验问题与证据卡一起换版，程序不代替玩家给出感受结论。
      const playtest = { entry: '正式入口进入林场', observed: '松开后下一帧开始减速', focus: ['转向能否及时停住？', '能否理解落水原因？'] };
      const updated = await putJson(repo, 'review/trial-guide.json', { ...card, playtest });
      const result = loadManifest(repo, current, updated, kind);
      assert.match(result.items[0].descriptionHtml, /正式入口进入林场[\s\S]*工程核对[\s\S]*能否理解落水原因[\s\S]*原卡说明/);
      assert.notEqual(result.ref.path, frozen.path);
      for (const focus of [[], ['同一问题', '同一问题'], ['A', 'B', 'C', 'D']]) {
        await putJson(repo, updated, { ...card, playtest: { ...playtest, focus } });
        assert.throws(() => loadManifest(repo, current, updated, kind), /试玩重点/);
      }
      current.invalidatedRefs = [{ path: work.productionGroupsRef.path, state: 'V2' }];
      const [withoutPlan] = loadManifest(repo, current, path, kind).items;
      assert.equal(withoutPlan.feedbackPlan, undefined);
      assert.doesNotMatch(withoutPlan.description, /试玩关注点/u);
    }
  }
});
