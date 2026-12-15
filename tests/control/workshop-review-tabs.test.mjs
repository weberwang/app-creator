import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildSketchLabels } from '../../skills/app-workflow-control/scripts/runtime/v2-sketch-labels.mjs';
import { attachWorkshopReviewTabs, saveWorkshopReviewTab, withWorkshopTabSubmission } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-tabs.mjs';
import { callStage1ConceptReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage1-concept-review-tools.mjs';
import { createFixture, put } from './controller-fixture.mjs';
import { STAGE2_MONETIZATION_OPTIONS } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';

test('布局草稿按绑定的背景身份阻止拉伸，重开仍保留上次居中参数', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-layout-tabs-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const token = 'b'.repeat(32);
  const snapshot = { token, decision: 'PENDING', kind: 'layout',
    v3: { nodes: [{ id: 'sky', title: '天空', role: 'background' }] } };
  await attachWorkshopReviewTabs(snapshot, ['layout']);
  const change = { id: 'sky', action: 'layout', parentId: null, anchorMin: [0.5, 0.5], anchorMax: [0.5, 0.5],
    pivot: [0.5, 0.5], anchoredPosition: [0, 0], sizeDelta: [300, 200] };
  const edit = { token, id: 'layout:sky', operation: 'edit', description: '调整尺寸', change };
  await saveWorkshopReviewTab(edit);
  await assert.rejects(saveWorkshopReviewTab({ ...edit, change: { ...change, anchorMin: [0, 0], anchorMax: [1, 1] } }), /背景节点/);
  const reopened = await attachWorkshopReviewTabs(snapshot, ['layout']);
  assert.deepEqual(reopened.tabReview.edits[0].change, change);
});

test('盈利模式不生成编辑和删除入口，附带的方案章节仍可保存意见', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-stage2-tabs-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const context = ['test-project', 'show_stage2_review', { workItemPath: 'product.json' }];
  const snapshot = { token: 'p'.repeat(32), decision: 'PENDING', reviewKind: 'monetization', options: STAGE2_MONETIZATION_OPTIONS };
  assert.equal((await attachWorkshopReviewTabs(snapshot, context)).tabReview, undefined);
  const { tabReview: { token } } = await attachWorkshopReviewTabs({ ...snapshot,
    items: [{ id: 'pricing', title: '定价说明' }] }, context);
  // 即使正文可编辑，也不能借用同一令牌修改固定选项。
  for (const { id } of snapshot.options) {
    for (const operation of ['edit', 'delete']) {
      await assert.rejects(saveWorkshopReviewTab({ token, id, operation, description: '修改' }), /不包含该标签/);
    }
  }
  const saved = await saveWorkshopReviewTab({ token, id: 'pricing', operation: 'edit', description: '补充定价依据' });
  assert.equal(saved.edits[0].description, '补充定价依据');
});

test('标签操作独立保存，重新打开同版可恢复且新版隔离', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-tabs-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const scope = ['test-project', 'show_stage5_review', { workItemPath: 'module.json' }];
  const snapshot = { decision: 'PENDING', token: 'a'.repeat(32), reviewVersion: 1,
    items: [{ id: 'ready', title: '就绪' }, { id: 'busy', title: '处理中' }] };
  const asset = await attachWorkshopReviewTabs({ ...snapshot, kind: 'asset-review' }, scope);
  assert.deepEqual(asset.tabReview, { token: snapshot.token, edits: [], transient: true });
  await assert.rejects(access(join(root, 'bindings')), { code: 'ENOENT' });
  const first = await attachWorkshopReviewTabs(snapshot, scope);
  const { token } = first.tabReview;
  await assert.rejects(saveWorkshopReviewTab({ token, id: 'other', operation: 'delete' }), /不包含该标签/);
  await assert.rejects(saveWorkshopReviewTab({ token, id: 'ready', operation: 'confirm' }), /操作无效/);
  const resumed = await attachWorkshopReviewTabs({ ...snapshot, token: 'd'.repeat(32) }, scope);
  assert.deepEqual(resumed.tabReview.edits, []);
  // 终审服务失败后仍可保存各项修改和删除。
  await assert.rejects(withWorkshopTabSubmission({ token, decision: 'APPROVED' }, () => {
    throw new Error('正式审阅服务暂不可用');
  }), /正式审阅服务暂不可用/);
  await saveWorkshopReviewTab({ token, id: 'ready', operation: 'edit', description: '显示确认入口' });
  const both = await saveWorkshopReviewTab({ token, id: 'busy', operation: 'delete' });
  assert.deepEqual(both.edits.map(({ id, operation }) => [id, operation]), [['ready', 'edit'], ['busy', 'delete']]);
  const draftBinding = JSON.parse(await readFile(join(root, 'bindings', `${token}.json`), 'utf8'));
  const draft = join(root, 'drafts', `${draftBinding.scope}.json`);
  const oldTime = new Date('2001-01-01T00:00:00Z');
  await utimes(draft, oldTime, oldTime);
  const original = await readFile(draft);
  const repeated = await saveWorkshopReviewTab({ token, id: 'ready', operation: 'edit', description: '显示确认入口' });
  assert.deepEqual(repeated.edits, both.edits);
  assert.deepEqual(await readFile(draft), original);
  assert.equal((await stat(draft)).mtimeMs, oldTime.getTime());
  const reopening = await attachWorkshopReviewTabs({ ...snapshot, token: 'b'.repeat(32) }, scope);
  assert.deepEqual(reopening.tabReview.edits, both.edits);
  const cleared = await saveWorkshopReviewTab({ token: reopening.tabReview.token, id: 'busy', operation: 'clear' });
  assert.deepEqual(cleared.edits.map(({ id }) => id), ['ready']);
  await utimes(draft, oldTime, oldTime);
  await saveWorkshopReviewTab({ token, id: 'busy', operation: 'clear' });
  assert.equal((await stat(draft)).mtimeMs, oldTime.getTime());
  await saveWorkshopReviewTab({ token: reopening.tabReview.token, id: 'busy', operation: 'delete' });
  const revised = await attachWorkshopReviewTabs({ ...snapshot, token: 'c'.repeat(32), reviewVersion: 2 }, scope);
  assert.deepEqual(revised.tabReview.edits, []);
  await assert.rejects(attachWorkshopReviewTabs({ ...snapshot, reviewVersion: 2 }, scope), /已绑定另一版本/);
  const single = await attachWorkshopReviewTabs({ ...snapshot, token: 's'.repeat(32), items: [
    { ...snapshot.items[0], children: [{ id: 'field', title: '字段' }] },
  ] }, scope);
  const child = await saveWorkshopReviewTab({ token: single.tabReview.token, id: 'field', operation: 'delete' });
  assert.deepEqual(child.edits, [{ id: 'field', label: '字段', operation: 'delete' }]);

  const sketch = { ...snapshot, kind: 'global-style-sketches', token: 'k'.repeat(32) };
  await attachWorkshopReviewTabs(sketch, scope);
  await saveWorkshopReviewTab({ token: sketch.token, id: 'ready', operation: 'edit', description: '加深远景' });
  const choice = { token: sketch.token, decision: 'APPROVED', selectedId: 'ready' };
  await assert.rejects(withWorkshopTabSubmission(choice, () => true), /重新打开/);
  const revision = { ...choice, feedback: '修改「就绪」[ready]：加深远景' };
  await assert.rejects(withWorkshopTabSubmission(revision, () => true), /重新打开/);
  assert.equal(await withWorkshopTabSubmission({ ...revision, decision: 'REJECTED' }, () => true), true);

  let submitted = 0;
  /** 记录是否进入真正的审批动作，过期视图不应改变正式审阅。 */
  const submit = () => ++submitted;
  await assert.rejects(withWorkshopTabSubmission({ token, decision: 'APPROVED' }, submit), /重新打开/);
  await assert.rejects(withWorkshopTabSubmission({ token, decision: 'REJECTED', feedback: '修改「就绪」[ready]：显示确认入口' }, submit), /重新打开/);
  assert.equal(submitted, 0);
  await withWorkshopTabSubmission({ token, decision: 'REJECTED', feedback: '修改「就绪」[ready]：显示确认入口\n删除「处理中」[busy]' }, submit);
  assert.equal(submitted, 1);
  const binding = JSON.parse(await readFile(join(root, 'bindings', `${token}.json`), 'utf8'));
  assert.deepEqual(JSON.parse(await readFile(join(root, 'drafts', `${binding.scope}.json`), 'utf8')), { submitted: true });
  await withWorkshopTabSubmission({ token, decision: 'REJECTED', feedback: '修改「就绪」[ready]：显示确认入口\n删除「处理中」[busy]' }, submit);
  assert.equal(submitted, 2);
  await assert.rejects(saveWorkshopReviewTab({ token, id: 'busy', operation: 'clear' }), /已经提交/);
});

test('仅转发的意见在消息送达前保留草稿，未保存意见时不创建草稿', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-feedback-tabs-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const token = 'f'.repeat(32);
  const snapshot = { decision: 'PENDING', token, items: [{ id: 'asset', title: '素材' }] };
  await attachWorkshopReviewTabs(snapshot, ['feedback-only']);
  const binding = JSON.parse(await readFile(join(root, 'bindings', `${token}.json`), 'utf8'));
  const draft = join(root, 'drafts', `${binding.scope}.json`);
  await withWorkshopTabSubmission({ token, decision: 'REJECTED', feedback: '请调整' },
    () => ({ structuredContent: { feedbackOnly: true } }));
  await assert.rejects(access(draft), { code: 'ENOENT' });
  await saveWorkshopReviewTab({ token, id: 'asset', operation: 'edit', description: '调整纹理' });
  const args = { token, decision: 'REJECTED', feedback: '修改「素材」[asset]：调整纹理' };
  await assert.rejects(withWorkshopTabSubmission(args, () => { throw new Error('提交失败'); }), /提交失败/);
  assert.equal(JSON.parse(await readFile(draft, 'utf8')).edits[0].description, '调整纹理');
  await withWorkshopTabSubmission(args, () => ({ structuredContent: { feedbackOnly: true } }));
  assert.equal(JSON.parse(await readFile(draft, 'utf8')).edits[0].description, '调整纹理');
  await saveWorkshopReviewTab({ token, id: 'asset', operation: 'clear' });
});

test('阶段三删除影响在正式决定写入后由决定读取，重复提交不保留第二份影响计划', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-deletion-tabs-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const token = 't'.repeat(32);
  const id = 'global-entity:progress';
  const snapshot = { decision: 'PENDING', token, reviewKind: 'technical-plan',
    globalEntities: [{ id, title: '进度', children: [{ id: 'global-field:progress:coins', title: '金币' }] }] };
  await attachWorkshopReviewTabs(snapshot, ['technical']);
  const binding = JSON.parse(await readFile(join(root, 'bindings', `${token}.json`), 'utf8'));
  const path = join(root, 'drafts', `${binding.scope}.json`);
  await saveWorkshopReviewTab({ token, id, operation: 'delete' });
  const saved = JSON.parse(await readFile(path, 'utf8'));
  saved.edits[0].deletionPlan = { planSha256: binding.scope, approval: { userMessageRef: 'codex-panel:approved' },
    impacts: [{ takeover: '关卡模块接手' }] };
  await writeFile(path, JSON.stringify(saved));
  const args = { token, decision: 'REJECTED', feedback: `删除「进度」[${id}]` };
  let stored;
  const operation = (plans) => {
    if (!stored) stored = { deletionPlans: plans };
    return stored;
  };
  const first = await withWorkshopTabSubmission(args, operation, { technicalPlan: true });
  assert.equal(first.deletionPlans[0].impacts[0].takeover, '关卡模块接手');
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { submitted: true });
  assert.deepEqual(await withWorkshopTabSubmission(args, operation, { technicalPlan: true }), first);
});

test('已提交的标签再次提交时读取相同正式决定', async (t) => {
  const { repo, workPath } = await createFixture({ type: 'PROJECT' });
  const previousTabs = process.env.WORKSHOP_REVIEW_TABS_DIR;
  const previousTokens = process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = join(repo, 'tabs');
  process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = join(repo, 'tokens');
  t.after(async () => {
    if (previousTabs === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previousTabs;
    if (previousTokens === undefined) delete process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR;
    else process.env.STAGE1_CONCEPT_REVIEW_TOKENS_DIR = previousTokens;
    await rm(repo, { recursive: true, force: true });
  });
  const conceptPath = await put(repo, 'docs/concept.md', '# 构想\n\n## 玩法\n采集\n\n## 题材\n森林');
  const target = { workItemPath: workPath, conceptPath };
  const snapshot = await callStage1ConceptReviewTool(repo, 'show_stage1_concept_review', target);
  const panel = await attachWorkshopReviewTabs(snapshot, [repo, 'show_stage1_concept_review', target]);
  const { id, title } = panel.items[0];
  await saveWorkshopReviewTab({ token: panel.token, id, operation: 'edit', description: '增加目标' });
  const args = { token: panel.token, decision: 'REJECTED', feedback: `修改「${title}」[${id}]：增加目标` };
  const submit = () => callStage1ConceptReviewTool(repo, 'submit_stage1_concept_review', args);
  const first = await withWorkshopTabSubmission(args, submit);
  const second = await withWorkshopTabSubmission(args, submit);
  assert.deepEqual(second.decisionRef, first.decisionRef);
  assert.equal(second.feedback, args.feedback);
  await assert.rejects(saveWorkshopReviewTab({ token: panel.token, id, operation: 'clear' }), /已经提交/);
});

test('V2 拆解保留编号草稿，已移除的材料页签不参与保存或提交', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-v3-tabs-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const token = 'd'.repeat(32);
  const snapshot = { decision: 'PENDING', kind: 'decomposition', items: [
    { id: 'decomposition-diagram', title: '编号图' }, { id: 'approved-v2-source', title: '设计原图' },
  ], v3: { elements: [{ id: 'gear', title: '设置' }] } };
  const context = ['test-project', 'show_production_decomposition_review', { workItemPath: 'module.json' }];
  const scope = createHash('sha256').update(JSON.stringify([context, snapshot])).digest('hex');
  const gear = { id: 'gear', label: '设置', operation: 'delete', change: { id: 'gear', action: 'delete' } };
  await mkdir(join(root, 'drafts'));
  await writeFile(join(root, 'drafts', `${scope}.json`), JSON.stringify({ edits: [
    { id: 'material:decomposition-diagram', label: '编号图', operation: 'delete' }, gear,
  ] }));
  const card = await attachWorkshopReviewTabs({ token, ...snapshot }, context);
  assert.deepEqual(card.tabReview.edits, [gear]);
  await assert.rejects(saveWorkshopReviewTab({ token, id: 'material:decomposition-diagram', operation: 'delete' }), /不包含该标签/);
  const result = await withWorkshopTabSubmission({ token, decision: 'REJECTED',
    feedback: '删除「设置」[gear]', changes: [gear.change] }, () => 'submitted');
  assert.equal(result, 'submitted');
});

test('阶段 3 按页签整理章节、属性和实体操作，阻止同一实体的冲突反馈', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-stage3-fields-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const token = 'j'.repeat(32);
  const fieldId = 'global-field:progress:coins';
  const progressId = 'global-entity:progress';
  const settingsId = 'global-entity:settings';
  const soundId = 'global-field:settings:sound';
  const prose = { id: 'section-runtime', title: '运行与恢复' };
  const snapshot = { decision: 'PENDING', token, reviewKind: 'technical-plan',
    items: [prose, { id: 'section-data', title: '全局数据', children: [prose],
      globalEntities: [{ id: progressId, title: '玩家进度',
        children: [{ id: fieldId, title: '金币', feedbackLabel: '玩家进度 / 金币' }] },
      { id: settingsId, title: '游戏设置', children: [{ id: soundId, title: '音效' }] }] }] };
  const context = ['test-project', 'show_stage3_review', { workItemPath: 'project.json' }];
  const { token: _token, ...scopeSnapshot } = snapshot;
  const scope = createHash('sha256').update(JSON.stringify([context, scopeSnapshot])).digest('hex');
  await mkdir(join(root, 'drafts'));
  await writeFile(join(root, 'drafts', `${scope}.json`), JSON.stringify({
    edits: [{ id: prose.id, label: prose.title, operation: 'delete' }],
  }));
  const card = await attachWorkshopReviewTabs(snapshot, context);
  assert.deepEqual(card.tabReview.edits, []);
  await assert.rejects(saveWorkshopReviewTab({ token, id: prose.id, operation: 'delete' }), /只支持填写修改说明/);
  await assert.rejects(saveWorkshopReviewTab({ token, id: 'section-data', operation: 'delete' }), /不包含该标签/);
  await assert.rejects(saveWorkshopReviewTab({ token, id: progressId, operation: 'edit', description: '修改实体' }), /只支持删除/);
  await assert.rejects(saveWorkshopReviewTab({ token, id: fieldId, operation: 'add', description: '新增字段' }), /不包含该标签/);
  const addTarget = `${progressId}:add-field`;
  await assert.rejects(saveWorkshopReviewTab({ token, id: addTarget, operation: 'add', description: ' ' }), /新增属性说明/);
  const first = (await saveWorkshopReviewTab({ token, id: addTarget, operation: 'add', description: '记录首次通过时间' })).edits[0];
  const added = await saveWorkshopReviewTab({ token, id: addTarget, operation: 'add', description: '记录奖励来源' });
  assert.equal(added.edits.length, 2);
  const second = added.edits[1];
  assert.notEqual(first.id, second.id);
  assert.equal(first.targetId, addTarget);
  await assert.rejects(saveWorkshopReviewTab({ token, id: addTarget, operation: 'add', description: '记录奖励来源' }), /相同的新增属性/);
  await assert.rejects(saveWorkshopReviewTab({ token, id: progressId, operation: 'delete' }), /撤销.*属性/);
  await saveWorkshopReviewTab({ token, id: first.id, operation: 'clear' });
  await saveWorkshopReviewTab({ token, id: second.id, operation: 'clear' });
  const saved = await saveWorkshopReviewTab({ token, id: fieldId, operation: 'edit', description: '补充上限' });
  assert.deepEqual(saved.edits.map(({ id }) => id), [fieldId]);
  const scoped = await saveWorkshopReviewTab({ token, id: prose.id, operation: 'edit', description: '补充重试流程' });
  assert.deepEqual(scoped.edits.map(({ id }) => id), [prose.id, fieldId]);
  await assert.rejects(saveWorkshopReviewTab({ token, id: progressId, operation: 'delete' }), /撤销.*属性/);
  const deleted = await saveWorkshopReviewTab({ token, id: settingsId, operation: 'delete' });
  assert.deepEqual(deleted.edits.map(({ id }) => id), [prose.id, fieldId, settingsId]);
  await assert.rejects(saveWorkshopReviewTab({ token, id: soundId, operation: 'delete' }), /撤销.*实体/);
  await assert.rejects(saveWorkshopReviewTab({ token, id: `${settingsId}:add-field`, operation: 'add', description: '新增开关' }), /撤销.*实体/);
  const cleared = await saveWorkshopReviewTab({ token, id: settingsId, operation: 'clear' });
  assert.deepEqual(cleared.edits.map(({ id }) => id), [prose.id, fieldId]);
  await saveWorkshopReviewTab({ token, id: settingsId, operation: 'delete' });
  const retained = (await saveWorkshopReviewTab({ token, id: addTarget, operation: 'add', description: '记录通关日期' })).edits.at(-2);
  const reopened = await attachWorkshopReviewTabs({ ...snapshot, token: 'n'.repeat(32) }, context);
  assert.deepEqual(reopened.tabReview.edits.map(({ id }) => id), [prose.id, fieldId, retained.id, settingsId]);
  const feedback = `修改「运行与恢复」[${prose.id}]：补充重试流程\n修改「玩家进度 / 金币」[${fieldId}]：补充上限\n新增「玩家进度 / 属性」[${retained.id}]：记录通关日期\n删除「游戏设置」[${settingsId}]`;
  await assert.rejects(withWorkshopTabSubmission({
    token, decision: 'REJECTED', feedback: '只有文字，遗漏待提交的实体操作',
  }, () => true), /标签意见已更新/);
  assert.equal(await withWorkshopTabSubmission({
    token, decision: 'REJECTED', feedback: `补充整套方案的修改说明\n${feedback}`,
  }, () => true), true);
});

test('阶段 4 内置预设不能编辑或删除，自定义配色仍可保存意见', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-stage4-tabs-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const context = ['test-project', 'show_stage4_style_review', { workItemPath: 'foundation.json' }];
  const snapshot = { decision: 'PENDING', token: 'g'.repeat(32), reviewKind: 'global-style',
    presets: [{ id: 'low-poly', label: '低多边形' }],
    palettes: [{ id: 'harbor-night', label: '深海月夜' }, { id: 'ai-court', label: '球场', styleId: 'low-poly' }] };
  const first = await attachWorkshopReviewTabs(snapshot, context);
  for (const id of ['style:low-poly', 'palette:harbor-night']) {
    for (const operation of ['edit', 'delete']) {
      await assert.rejects(saveWorkshopReviewTab({ token: first.tabReview.token, id, operation, description: '修改' }), /不包含该标签/);
    }
  }
  const custom = await saveWorkshopReviewTab({ token: first.tabReview.token, id: 'palette:ai-court', operation: 'edit', description: '降低亮度' });
  assert.equal(custom.edits[0].description, '降低亮度');
  await assert.rejects(withWorkshopTabSubmission({ token: snapshot.token, decision: 'APPROVED' }, () => true), /重新打开/);
  await withWorkshopTabSubmission({ token: snapshot.token, decision: 'REJECTED', feedback: '修改「球场」[palette:ai-court]：降低亮度' }, () => true);

  const unrelated = await attachWorkshopReviewTabs({ decision: 'PENDING', token: 'u'.repeat(32),
    items: [{ id: 'style:low-poly', title: '其他审阅内容' }] }, ['other-review']);
  const edit = await saveWorkshopReviewTab({ token: unrelated.tabReview.token, id: 'style:low-poly', operation: 'delete' });
  assert.equal(edit.edits[0].operation, 'delete');
  const tokenSetting = process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR;
  process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR = '无效的相对目录';
  try {
    const mixed = await attachWorkshopReviewTabs({ decision: 'PENDING', token: 'v'.repeat(32),
      items: [{ id: 'style:one', title: '其他风格' }, { id: 'palette:one', title: '其他配色' }] }, ['other-review']);
    assert.equal((await saveWorkshopReviewTab({ token: mixed.tabReview.token, id: 'style:one', operation: 'delete' })).edits.length, 1);
  } finally {
    if (tokenSetting === undefined) delete process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR;
    else process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR = tokenSetting;
  }
});

test('阶段 4 旧令牌与旧草稿不能重新提交内置预设操作', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-stage4-legacy-'));
  const previousTabs = process.env.WORKSHOP_REVIEW_TABS_DIR;
  const previousTokens = process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = join(root, 'tabs');
  process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR = join(root, 'tokens');
  t.after(async () => {
    if (previousTabs === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previousTabs;
    if (previousTokens === undefined) delete process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR;
    else process.env.STAGE4_STYLE_REVIEW_TOKENS_DIR = previousTokens;
    await rm(root, { recursive: true, force: true });
  });
  const token = 'h'.repeat(32);
  const context = ['test-project', 'show_stage4_style_review', { workItemPath: 'foundation.json' }];
  const snapshot = { decision: 'PENDING', token, reviewKind: 'global-style',
    presets: [{ id: 'low-poly', label: '低多边形' }],
    palettes: [{ id: 'harbor-night', label: '深海月夜' }, { id: 'ai-court', label: '球场', styleId: 'low-poly' }] };
  const { token: _token, ...scopeSnapshot } = snapshot;
  const scope = createHash('sha256').update(JSON.stringify([context, scopeSnapshot])).digest('hex');
  for (const path of ['tabs/bindings', 'tabs/drafts', 'tokens', 'project']) await mkdir(join(root, path), { recursive: true });
  /** 按旧版格式写入审阅绑定和草稿，模拟升级前尚未提交的卡片。 */
  async function put(path, value) {
    await writeFile(join(root, path), JSON.stringify(value));
  }
  await put(`tabs/bindings/${token}.json`, { scope, tabs: [
    { id: 'style:low-poly', label: '低多边形' }, { id: 'palette:harbor-night', label: '深海月夜' },
    { id: 'palette:ai-court', label: '球场' },
  ] });
  await put(`tabs/drafts/${scope}.json`, { edits: [
    { id: 'style:low-poly', label: '低多边形', operation: 'delete' },
    { id: 'palette:harbor-night', label: '深海月夜', operation: 'edit', description: '改色' },
    { id: 'palette:ai-court', label: '球场', operation: 'edit', description: '降低亮度' },
  ] });
  await put(`tokens/${token}.json`, { root: join(root, 'project'), proposalPath: 'proposal.json' });
  await put('project/proposal.json', { generatedPalettes: [{ id: 'ai-court', styleId: 'low-poly' }] });
  await assert.rejects(saveWorkshopReviewTab({ token, id: 'style:low-poly', operation: 'delete' }), /不包含该标签/);
  await assert.rejects(saveWorkshopReviewTab({ token, id: 'palette:harbor-night', operation: 'edit', description: '改色' }), /不包含该标签/);
  await assert.rejects(withWorkshopTabSubmission({ token, decision: 'REJECTED',
    feedback: '删除「低多边形」[style:low-poly]\n修改「球场」[palette:ai-court]：降低亮度' }, () => true), /内置预设/);
  const reopened = await attachWorkshopReviewTabs({ ...snapshot, token: 'i'.repeat(32) }, context);
  assert.deepEqual(reopened.tabReview.edits.map(({ id }) => id), ['palette:ai-court']);
  await assert.rejects(withWorkshopTabSubmission({ token, decision: 'APPROVED' }, () => true), /重新打开/);
  await saveWorkshopReviewTab({ token: reopened.tabReview.token, id: 'palette:ai-court', operation: 'clear' });
  await withWorkshopTabSubmission({ token, decision: 'APPROVED' }, () => true);
});

test('共用草图的状态差异独立保存，重开恢复且修订后不沿用旧反馈', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-sketch-variants-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const context = ['test-project', 'show_production_sketch_review', { planPath: 'display.json' }];
  const token = 'g'.repeat(32);
  const variant = { stateId: 'match:loading', state: '加载中', difference: '开始按钮显示进度' };
  const sketch = { id: 'hall:main', name: '大厅', stateId: 'ready', state: '待机', variants: [variant] };
  const alternate = { ...sketch, id: 'hall:side', name: '侧栏' };
  const snapshot = { token, decision: 'PENDING', sketches: [sketch, alternate] };
  await attachWorkshopReviewTabs(snapshot, context);
  const main = 'sketch-variant:hall%3Amain:match%3Aloading';
  const side = 'sketch-variant:hall%3Aside:match%3Aloading';
  await assert.rejects(saveWorkshopReviewTab({ token, id: variant.stateId, operation: 'delete' }), /不包含该标签/);
  await saveWorkshopReviewTab({ token, id: 'sketch:hall:main', operation: 'edit', description: '放大标题' });
  await saveWorkshopReviewTab({ token, id: main, operation: 'edit', description: '展示百分比' });
  await saveWorkshopReviewTab({ token, id: side, operation: 'delete' });
  const reopened = await attachWorkshopReviewTabs({ ...snapshot, token: 'h'.repeat(32) }, context);
  assert.deepEqual(reopened.tabReview.edits.map(({ id, label, operation }) => [id, label, operation]), [
    ['sketch:hall:main', '待机', 'edit'],
    [main, '大厅 / 加载中的差异表现', 'edit'],
    [side, '侧栏 / 加载中的差异表现', 'delete'],
  ]);
  const cleared = await saveWorkshopReviewTab({ token: reopened.token, id: side, operation: 'clear' });
  assert.deepEqual(cleared.edits.map(({ id }) => id), ['sketch:hall:main', main]);
  await assert.rejects(withWorkshopTabSubmission({ token, decision: 'APPROVED' }, () => {}), /重新打开/);
  const revised = await attachWorkshopReviewTabs({ ...snapshot, token: 'i'.repeat(32),
    sketches: [{ ...sketch, variants: [{ ...variant, difference: '显示百分比' }] }, alternate] }, context);
  assert.deepEqual(revised.tabReview.edits, []);
  await assert.rejects(attachWorkshopReviewTabs({ ...snapshot, token: 'j'.repeat(32),
    sketches: [sketch, { ...alternate, id: main, state: '另一状态' }] }, context), /标识冲突/);
});

test('草图数字标签在服务器持久化并保持原状态草稿', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'workshop-sketch-labels-'));
  const previous = process.env.WORKSHOP_REVIEW_TABS_DIR;
  process.env.WORKSHOP_REVIEW_TABS_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.WORKSHOP_REVIEW_TABS_DIR;
    else process.env.WORKSHOP_REVIEW_TABS_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  const header = { label: '设置', x: 5, y: 5, width: 10, height: 5 };
  const panel = { ...header, y: 34 };
  const sketches = [
    { id: 'ready', state: '局前', regions: [header] },
    { id: 'open', state: '设置已打开', regions: [header, panel, { ...header, showLabel: false }] },
  ];
  const sketchLabels = buildSketchLabels(sketches);
  assert.deepEqual(sketchLabels.map(({ id, common, number, targets }) => [id, common, number, targets.length]),
    [['sketch-label:ready:1', true, 1, 2], ['sketch-label:open:2', false, 2, 1]]);
  const token = 'z'.repeat(32);
  const context = ['test-project', 'show_production_sketch_review', { planPath: 'display.json' }];
  const old = { sketches, token, decision: 'PENDING' };
  await attachWorkshopReviewTabs(old, context);
  await saveWorkshopReviewTab({ token, id: 'ready', operation: 'edit', description: '局前说明' });

  const shown = await attachWorkshopReviewTabs({ ...old, sketchLabels }, context);
  assert.equal(shown.tabReview.edits[0].description, '局前说明');
  await saveWorkshopReviewTab({ token, id: sketchLabels[0].id, operation: 'edit', description: '游戏设置' });
  await saveWorkshopReviewTab({ token, id: sketchLabels[1].id, operation: 'delete' });
  const reopened = await attachWorkshopReviewTabs({ ...old, sketchLabels, token: 'k'.repeat(32) }, context);
  assert.deepEqual(reopened.tabReview.edits.map(({ id, operation }) => [id, operation]),
    [['ready', 'edit'], [sketchLabels[0].id, 'edit'], [sketchLabels[1].id, 'delete']]);
  await assert.rejects(withWorkshopTabSubmission({ token, decision: 'APPROVED' }, () => {}), /重新打开/);
  const single = await attachWorkshopReviewTabs({ sketches: sketches.slice(0, 1), decision: 'NOT_REQUIRED',
    token: 'y'.repeat(32), sketchLabels: buildSketchLabels(sketches.slice(0, 1)) }, context);
  assert.equal((await saveWorkshopReviewTab({ token: single.tabReview.token, id: single.sketchLabels[0].id,
    operation: 'delete' })).edits.length, 1);
});
