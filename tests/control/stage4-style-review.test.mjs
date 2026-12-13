import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { callStage4StyleReviewTool, checkStage4StyleDraft, SHOW_STAGE4_APP_STYLE_REVIEW, SHOW_STAGE4_STYLE_REVIEW } from '../../skills/app-workflow-control/scripts/runtime/stage4-style-review-tools.mjs';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/work-initialization.mjs';
import { loadWork, transitionWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { listProjectWorkshopReviewResults, resetProjectWorkshopReview } from '../../skills/app-workflow-control/scripts/runtime/project-review-card.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { callEntityPanelTool } from '../../skills/app-workflow-control/scripts/runtime/module-entity-panel-tools.mjs';
import { prepareWorkRecords } from '../../skills/app-workflow-control/scripts/runtime/records.mjs';
import { pendingReviewSnapshot } from '../../skills/app-workflow-control/scripts/runtime/workshop-pending-review.mjs';
import { callAppWorkshopTool } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { allowWorkshopEditorHandoff, workshopEditorScope } from '../../skills/app-workflow-control/scripts/runtime/workshop-editor-tools.mjs';
import { putFoundationDataFixture } from './controller-fixture.mjs';
import { createSystemCoverage } from './system-coverage-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';
import { response } from '../../skills/app-workflow-control/scripts/runtime/responses.mjs';

const CLI = fileURLToPath(new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url));

test('全局视觉推荐仅提示仍在准备方案的标准游戏基础工程', () => {
  const work = {
    stack: 'phaser', workItemType: 'FOUNDATION', stageId: 'foundation-engineering',
    workflowMode: 'standard', globalState: 'PROPOSAL',
  };
  /** 从实际控制器响应读取规划提示，以便区分游戏和非游戏的既有路线。 */
  const hasRecommendation = (candidate) => response({ status: 'PASS', work: candidate }).next
    .some((step) => step.includes('一套全局视觉推荐'));
  assert.equal(hasRecommendation(work), true);
  assert.equal(hasRecommendation({ ...work, stack: 'flutter' }), false);
  assert.equal(hasRecommendation({ ...work, workflowMode: 'light' }), false);
  assert.equal(hasRecommendation({ ...work, globalState: 'REVIEW' }), false);
  assert.equal(hasRecommendation({ ...work, foundationVisualRef: { path: 'frozen-visual.json' } }), false);
});

/** 以相对亮度核对游戏和应用配色的正文、面板与主要操作可读性。 */
function contrast(first, second) {
  const luminance = (color) => {
    const channels = color.slice(1).match(/../g).map((channel) => {
      const value = Number.parseInt(channel, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('两类配色目录覆盖三种气质，全部满足文字与操作对比度', async () => {
  const catalog = JSON.parse(await readFile(new URL('../../skills/app-workflow-control/assets/stage4-palette-presets.json', import.meta.url), 'utf8'));
  for (const [kind, count] of [['game', 18], ['app', 12]]) {
    const palettes = catalog[kind];
    assert.equal(palettes.length, count);
    assert.equal(new Set(palettes.map(({ id }) => id)).size, count);
    assert.deepEqual(new Set(palettes.map(({ groupId }) => groupId)), new Set(['light', 'dark', 'vivid']));
    for (const { id, colors } of palettes) {
      for (const [first, second] of [['text', 'background'], ['text', 'surface'], ['onPrimary', 'primary']]) {
        assert.ok(contrast(colors[first], colors[second]) >= 4.5, `${id} 的 ${first} 与 ${second} 对比度不足`);
      }
    }
  }
});

/** 建立独立基础工程和已登记的调研材料，测试期间无需联网、运行游戏或生成项目稿。 */
async function fixture(t, stack = 'phaser', designMethod) {
  const root = await mkdtemp(join(tmpdir(), 'stage4-style-review-'));
  const repo = join(root, 'project');
  await mkdir(repo);
  const tokens = ['STAGE4_STYLE_REVIEW_TOKENS_DIR', 'STAGE4_APP_STYLE_REVIEW_TOKENS_DIR'];
  const previous = tokens.map((name) => process.env[name]);
  tokens.forEach((name, index) => { process.env[name] = join(root, `tokens-${index}`); });
  t.after(async () => {
    tokens.forEach((name, index) => {
      if (previous[index] === undefined) delete process.env[name];
      else process.env[name] = previous[index];
    });
    await rm(root, { recursive: true, force: true });
  });
  const { metadata: { workItemPath } } = await initializeWork({ repo,
    args: { id: 'foundation', stack, type: 'FOUNDATION', objective: '林间采集的全局视觉',
      ...(designMethod && { 'design-image-method': designMethod }) } });
  const work = loadWork(repo, workItemPath);

  /** 按真实文件内容计算控制器可以回读的引用。 */
  async function put(path, value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), text);
    return { path, sha256: createHash('sha256').update(text).digest('hex') };
  }

  const source = { fileRef: await put('docs/research.md', '代表路径中的互动目标需和背景有明显色差。') };
  const visualResearchRef = await put('docs/research.json', {
    schemaVersion: '1.0', stack, projectId: work.projectId,
    productResearch: Object.fromEntries(['market', 'competitor', 'audience'].map((id) => [id, { finding: '操作目标应清楚', source }])),
    artReferences: [{ observation: '背景使用较低饱和度', applicability: '互动道具可用暖色突出', source }],
  });
  const proposalPath = 'docs/style.json';
  const proposal = { schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack, visualResearchRef,
    recommendedId: 'pixel-art', reason: '使用清晰的像素剪影区分采集道具和林间背景。',
    recommendedPresentationId: stack === 'flutter' ? 'task-form-list' : 'screen-hud', presentationReason: '突出当前任务与必要状态。',
    recommendedPaletteId: 'forest-gold', paletteReason: '琥珀色可突出可拾取的目标。' };
  await put(proposalPath, proposal);
  return { repo, work, workItemPath, proposal, proposalPath, put,
    /** 用正常工具路径展示和只读查询。 */
    card: (name = SHOW_STAGE4_STYLE_REVIEW) => callStage4StyleReviewTool(repo, name, { workItemPath, proposalPath }),
    /** 模拟卡片中明确的用户操作。 */
    submit: (card, args) => callStage4StyleReviewTool(repo, 'submit_stage4_style_review', { token: card.token, ...args }),
    /** 检查当前风格选择是否足以放行阶段 4 出稿。 */
    gate: () => checkStage4StyleDraft({ repo, workItem: workItemPath, proposalPath }),
  };
}

test('三张全局风格草图独立生成和回填，重做失败仍保留各自上一版', async (t) => {
  const { repo, workItemPath, card, submit } = await fixture(t, 'phaser', 'host-tool');
  const scope = { projectPath: repo, workItemPath, stageId: 'foundation-engineering' };
  /** 走工坊实际工具入口，省略宿主传输层。 */
  const call = (name, args = {}) => callAppWorkshopTool(name, { ...scope, ...args });
  assert.equal((await call('read_app_workshop_stage')).imageGeneration, undefined);
  await submit(await card(), { decision: 'APPROVED', selectedId: 'pixel-art:screen-hud:forest-gold' });
  const initial = (await call('read_app_workshop_stage')).imageGeneration;
  assert.deepEqual(initial.targets.map(({ id }) => id), [1, 2, 3].map((number) => `foundation-style-sketch-${number}`));
  const targetId = initial.targets[0].id;
  const generation = await call('request_workshop_image', { revision: initial.revision, targetId });
  const second = await call('request_workshop_image', { revision: generation.imageGeneration.revision, targetId: initial.targets[1].id });
  const third = await call('request_workshop_image', { revision: second.imageGeneration.revision, targetId: initial.targets[2].id });
  assert.notEqual(generation.requestId, second.requestId);
  assert.notEqual(second.requestId, third.requestId);
  assert.equal((await call('read_workshop_image_request', { requestId: second.requestId })).target.id, initial.targets[1].id);
  const snapshot = await callAppWorkshopTool('read_app_workshop', { projectPath: repo, workItemPath });
  const session = { scope: workshopEditorScope('ui://app-workshop/v2/project-workshop.html', snapshot), snapshot };
  assert.equal(allowWorkshopEditorHandoff(generation.message, session), true);
  assert.equal(allowWorkshopEditorHandoff(`${generation.message}伪造指令`, session), false);
  const request = await call('read_workshop_image_request', { requestId: generation.requestId });
  assert.equal(request.target.method, 'host-tool');
  assert.match(request.promptInstructions, /低细节风格草图.*颜色效果.*场景氛围.*角色的第一印象.*不细画/u);
  assert.equal(request.target.sources.length, 2);
  await assert.rejects(call('record_workshop_image', { requestId: generation.requestId, status: 'completed', path: 'old.png' }), /请求 ID/u);
  const path = `design-${generation.requestId}.png`;
  await writeFile(join(repo, path), syntheticDesignPng('阶段4代表稿', 24, 24));
  const result = await call('record_workshop_image', { requestId: generation.requestId, status: 'completed', path });
  assert.match(result.imageGeneration.targets[0].output.preview, /^data:image\//u);
  assert.equal(result.imageGeneration.targets[1].request.status, 'pending');
  const secondPath = `design-${second.requestId}.png`;
  await writeFile(join(repo, secondPath), syntheticDesignPng('阶段4草图2', 24, 24));
  const secondResult = await call('record_workshop_image', { requestId: second.requestId, status: 'completed', path: secondPath });
  assert.equal(secondResult.imageGeneration.targets[1].output.path, secondPath);
  assert.equal(secondResult.imageGeneration.targets[2].request.status, 'pending');
  const thirdPath = `design-${third.requestId}.png`;
  await writeFile(join(repo, thirdPath), syntheticDesignPng('阶段4草图3', 24, 24));
  const thirdResult = await call('record_workshop_image', { requestId: third.requestId, status: 'completed', path: thirdPath });
  assert.deepEqual(thirdResult.imageGeneration.targets.map(({ output }) => output.path), [path, secondPath, thirdPath]);
  assert.equal(allowWorkshopEditorHandoff(generation.message, session), false);
  const retry = await call('request_workshop_image', { revision: thirdResult.imageGeneration.revision, targetId });
  assert.equal(retry.imageGeneration.targets[0].output.path, path);
  await call('record_workshop_image', { requestId: retry.requestId, status: 'failed', detail: '生成服务返回错误' });
  const { imageGeneration } = await call('read_workshop_images');
  assert.equal(imageGeneration.targets[0].output.path, path);
  assert.equal(imageGeneration.targets[0].request.status, 'failed');
  assert.equal(imageGeneration.targets[1].output.path, secondPath);
  assert.equal(loadWork(repo, workItemPath).foundationVisualRef, undefined);
});

test('阶段 4 确认完整视觉方案，出稿绑定当前方案', async (t) => {
  const { repo, workItemPath, proposal, proposalPath, put, card, submit, gate } = await fixture(t);
  const pending = await card();
  assert.equal(pending.recommendedId, proposal.recommendedId);
  assert.equal(pending.reason, proposal.reason);
  assert.equal(pending.presets.length, 12);
  assert.equal(new Set(pending.presets.map(({ column, row }) => `${column},${row}`)).size, 12);
  assert.ok(pending.presets.every(({ imageUrl }) => imageUrl === undefined));
  assert.equal(pending.presets.at(-1).id, 'photoreal');
  assert.equal(pending.recommendedPaletteId, 'forest-gold');
  assert.equal(pending.recommendedPresentationId, 'screen-hud');
  assert.equal(pending.presentationLabel, '玩法界面');
  assert.deepEqual(pending.referenceResearch.missing, []);
  assert.match(pending.reasonHtml, /<p>.*像素剪影.*<\/p>/u);
  assert.match(pending.presentationReasonHtml, /<p>/u);
  assert.match(pending.paletteReasonHtml, /<p>/u);
  assert.match(pending.referenceResearch.entries[0].summaryHtml, /<p>/u);
  assert.deepEqual(pending.referenceResearch.entries.map(({ label }) => label), ['市场分析', '竞品分析', '受众分析', '美术参考 1']);
  assert.equal(pending.referenceResearch.entries[0].source, 'docs/research.md');
  assert.ok(pending.presentations.some(({ id }) => id === 'world-interaction'));
  assert.equal(pending.palettes.length, 18);
  assert.ok(pending.palettes.slice(0, 6).every(({ source }) => source.url.startsWith('https://lospec.com/palette-list/')));
  assert.ok(pending.palettes.slice(6).every(({ source }) => source === undefined));
  assert.throws(gate, /未获确认/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId: 'unknown' }), /有效的全局视觉方向组合/);
  for (const selectedId of ['papercraft:screen-hud:forest-gold', 'pixel-art:world-interaction:forest-gold',
    'pixel-art:screen-hud:retro-earth']) {
    await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId }), /须与当前完整视觉方案一致/);
  }

  const work = loadWork(repo, workItemPath);
  await put(workItemPath, { ...work, gateStatus: { ...work.gateStatus, F0: 'PASS' } });
  await transitionWork({ repo, workItem: workItemPath, to: 'BASELINE', args: {} });
  const chosen = { decision: 'APPROVED', selectedId: 'pixel-art:screen-hud:forest-gold' };
  const approved = await submit(pending, chosen);
  assert.equal(approved.selectedId, 'pixel-art');
  assert.equal(approved.selectedPaletteId, 'forest-gold');
  assert.equal(approved.selectedPresentationId, 'screen-hud');
  assert.deepEqual((await submit(pending, chosen)).decisionRef, approved.decisionRef);
  assert.equal(approved.recommendedId, 'pixel-art');
  assert.deepEqual(gate().metadata.decisionRef, approved.decisionRef);
  assert.equal(gate().metadata.style.id, 'pixel-art');
  assert.equal(gate().metadata.presentation.id, 'screen-hud');
  assert.equal(gate().metadata.palette.id, 'forest-gold');
  const command = spawnSync(process.execPath, [CLI, 'check-global-visual-draft', '--repo', repo,
    '--work-item', workItemPath, '--proposal', proposalPath], { encoding: 'utf8', windowsHide: true });
  assert.equal(command.status, 0, command.stderr);
  assert.equal(JSON.parse(command.stdout).metadata.style.id, 'pixel-art');
  assert.equal(JSON.parse(command.stdout).metadata.palette.id, 'forest-gold');

  await put(proposalPath, { ...proposal, reason: '修订方案后补充 UI 在目标视口中的可读性要求。' });
  assert.throws(gate, /未获确认/);
  await assert.rejects(submit(pending, chosen), /审阅轮次已变化/);
  const updated = await card();
  await assert.rejects(submit(updated, { decision: 'REJECTED' }), /填写修改意见/);
  const rejected = await submit(updated, { decision: 'REJECTED', feedback: '保留高对比道具' });
  assert.equal(rejected.feedback, '保留高对比道具');
  assert.throws(gate, /未获确认/);
});

test('重置全局视觉审阅后旧令牌失效且出稿门恢复等待确认', async (t) => {
  const { repo, workItemPath, card, submit, gate } = await fixture(t);
  const initial = await card();
  const choice = { decision: 'APPROVED', selectedId: 'pixel-art:screen-hud:forest-gold' };
  const approved = await submit(initial, choice);
  assert.equal(gate().status, 'PASS');
  const work = loadWork(repo, workItemPath);
  const row = listProjectWorkshopReviewResults(repo, workItemPath, work)[0];
  assert.equal(row.decision, 'APPROVED');
  assert.equal(row.resettable, true);
  await withWorkLock(repo, workItemPath, () => resetProjectWorkshopReview(repo, workItemPath, work, row));
  assert.throws(gate, /未获确认/);
  await assert.rejects(submit(initial, choice), /轮次/);
  assert.equal(JSON.parse(await readFile(join(repo, approved.decisionRef.path), 'utf8')).decision, 'APPROVED');
  const fresh = await card();
  await submit(fresh, choice);
  assert.equal(gate().status, 'PASS');
  const oldRoot = work.evidenceRoot;
  const returned = { ...work, evidenceRoot: `${oldRoot}-return-1`, returnRecord: { evidenceRoot: oldRoot }, globalState: 'RETURN' };
  const historical = listProjectWorkshopReviewResults(repo, workItemPath, returned);
  assert.equal(historical.length, 0);
});

test('旧版已确认的不同组合仍可回读，重新开启后须确认当前方案', async (t) => {
  const { repo, work, card, submit, gate, put } = await fixture(t);
  const pending = await card();
  const confirmed = await submit(pending, { decision: 'APPROVED', selectedId: 'pixel-art:screen-hud:forest-gold' });
  const decisionPath = confirmed.decisionRef.path;
  const priorDecision = JSON.parse(await readFile(join(repo, decisionPath), 'utf8'));
  // 构造旧版卡片确实允许的选择及原有确认文字，检查新校验仅约束新提交。
  priorDecision.selectedId = 'papercraft:world-interaction:retro-earth';
  priorDecision.userText = '确认全局视觉方向组合：剪纸拼贴 / 世界内线索与物件 / 复古大地';
  const updatedDecisionRef = await put(decisionPath, priorDecision);
  const directory = dirname(join(repo, decisionPath));
  const slotName = (await readdir(directory)).find((name) => name.startsWith('active-'));
  const slotPath = join(directory, slotName);
  const slot = JSON.parse(await readFile(slotPath, 'utf8'));
  slot.decisionRef = updatedDecisionRef;
  await writeFile(slotPath, JSON.stringify(slot));
  const result = await card('read_stage4_style_review');
  assert.equal(result.selectedId, 'papercraft');
  assert.equal(gate().metadata.presentation.id, 'world-interaction');
  assert.equal(work.stack, 'phaser');
});

test('阶段 4 只回退全局数据时，原风格确认仍可查看和用于出稿', async (t) => {
  const { repo, work, workItemPath, put, card, submit, gate } = await fixture(t);
  await put(workItemPath, { ...work, globalState: 'PROPOSAL' });
  const approved = await submit(await card(), { decision: 'APPROVED', selectedId: 'pixel-art:screen-hud:forest-gold' });
  await transitionWork({ repo, workItem: workItemPath, to: 'RETURN',
    args: { 'affected-scope': 'global-data', reason: '重新确定共享存档结构' } });
  const returned = loadWork(repo, workItemPath);
  assert.notEqual(returned.evidenceRoot, work.evidenceRoot);
  assert.equal(listProjectWorkshopReviewResults(repo, workItemPath, returned)[0].decision, 'APPROVED');
  assert.deepEqual((await card()).decisionRef, approved.decisionRef);
  assert.equal(gate().status, 'PASS');
});

test('阶段 4 全局实体和视觉都确认后仍能生成计划并进入实施', async (t) => {
  const { repo, work, workItemPath, put, card, submit } = await fixture(t);
  const oldTokens = process.env.V1_ENTITY_REVIEW_LINKS_DIR;
  process.env.V1_ENTITY_REVIEW_LINKS_DIR = join(dirname(repo), 'data-tokens');
  t.after(() => {
    if (oldTokens === undefined) delete process.env.V1_ENTITY_REVIEW_LINKS_DIR;
    else process.env.V1_ENTITY_REVIEW_LINKS_DIR = oldTokens;
  });
  await put(workItemPath, { ...work, globalState: 'REVIEW', gateStatus: {
    ...work.gateStatus, F0: 'PASS', F1: 'PASS', F2: 'PASS',
  } });
  await putFoundationDataFixture(repo, work, [{
    id: 'player', meaning: '玩家进度', identity: '玩家编号', owner: '进度服务', source: '关卡完成',
    access: '进度服务读写', persistence: '本地存档', lifecycle: '跨会话保留', consumers: ['大厅', '关卡'],
    verification: 'fixture-flow', fields: [{ id: 'unlocked', type: '整数', meaning: '已解锁关卡数' }],
  }]);
  const data = await callEntityPanelTool(repo, 'show_stage4_global_entities', { workItemPath });
  await callEntityPanelTool(repo, 'submit_v1_entity_panel', { token: data.token, planSha256: data.planSha256, action: 'finalize' });
  const style = await submit(await card(), { decision: 'APPROVED', selectedId: 'pixel-art:screen-hud:forest-gold' });
  const units = [{ unitId: 'foundation', owner: 'worker', paths: ['src/foundation.js'], acceptanceCommands: ['node --version'] }];
  const plan = await put('docs/foundation-plan.json', { executionUnits: units, systemCoverage: createSystemCoverage(repo, work, units) });
  await prepareWorkRecords({ repo, workItem: workItemPath, planPath: plan.path });
  await transitionWork({ repo, workItem: workItemPath, to: 'IMPLEMENTING', args: {} });
  assert.ok(loadWork(repo, workItemPath).globalDataRef);
  assert.deepEqual((await card()).decisionRef, style.decisionRef);
});

test('推荐必须来自预设并关联当前游戏工程的调研', async (t) => {
  const { proposal, proposalPath, put, card } = await fixture(t);
  await put(proposalPath, { ...proposal, recommendedId: 'custom-style' });
  await assert.rejects(card(), /必须选自预设/);
  await put(proposalPath, { ...proposal, visualResearchRef: { ...proposal.visualResearchRef, sha256: '0'.repeat(64) } });
  await assert.rejects(card(), /摘要|SHA-256|内容已变化/);
});

test('调研草稿可展示缺口，补齐后重新审阅并阻止旧令牌确认', async (t) => {
  const { repo, work, proposal, proposalPath, put, card, submit, gate } = await fixture(t);
  const withoutResearch = { ...proposal };
  delete withoutResearch.visualResearchRef;
  await put(proposalPath, withoutResearch);
  const first = await card();
  assert.deepEqual(first.referenceResearch, { entries: [], missing: ['市场分析', '竞品分析', '受众分析', '美术参考'] });
  const choice = { decision: 'APPROVED', selectedId: 'pixel-art:screen-hud:forest-gold' };
  await assert.rejects(submit(first, choice), /补齐调研依据/);
  assert.throws(gate, /未获确认/);

  const partialRef = await put('docs/partial-research.json', {
    schemaVersion: '1.0', projectId: work.projectId, stack: work.stack,
    productResearch: { market: { finding: '已有观察', source: { url: '' } } },
    artReferences: [{ source: { url: '' }, observation: '', applicability: '' }],
  });
  await put(proposalPath, { ...proposal, visualResearchRef: partialRef });
  await assert.rejects(submit(first, choice), /审阅轮次已变化/);
  const partial = await card();
  assert.equal(partial.referenceResearch.entries[0].summary, '已有观察');
  assert.deepEqual(partial.referenceResearch.missing, ['市场分析', '竞品分析', '受众分析', '美术参考']);
  await assert.rejects(submit(partial, choice), /补齐调研依据/);

  // 补充调研产生独立版本，供其他基线引用的已有草稿和材料保持原样。
  const originalPartial = await readFile(join(repo, partialRef.path), 'utf8');
  const completed = JSON.parse(await readFile(join(repo, proposal.visualResearchRef.path), 'utf8'));
  const completedRef = await put('docs/completed-research.json', completed);
  await put(proposalPath, { ...proposal, visualResearchRef: completedRef });
  const complete = await card();
  assert.deepEqual(complete.referenceResearch.missing, []);
  await assert.rejects(submit(partial, choice), /审阅轮次已变化/);
  await submit(complete, choice);
  assert.equal(gate().status, 'PASS');
  assert.equal(await readFile(join(repo, partialRef.path), 'utf8'), originalPartial);
  assert.equal(createHash('sha256').update(originalPartial).digest('hex'), partialRef.sha256);
});

test('调研草稿拒绝不可信来源与错误项目身份', async (t) => {
  const { work, proposal, proposalPath, put, card } = await fixture(t);
  const incomplete = { schemaVersion: '1.0', projectId: work.projectId, stack: work.stack,
    productResearch: { market: { finding: '本地观察', source: { url: 'javascript:alert(1)' } } } };
  let visualResearchRef = await put('docs/partial-research.json', incomplete);
  await put(proposalPath, { ...proposal, visualResearchRef });
  await assert.rejects(card(), /来源/);
  visualResearchRef = await put('docs/partial-research.json', { ...incomplete, projectId: 'other-project' });
  await put(proposalPath, { ...proposal, visualResearchRef });
  await assert.rejects(card(), /项目、技术栈或版本/);
});

test('游戏方案忽略旧预览选择，按推荐字段展示当前方案', async (t) => {
  const { proposal, proposalPath, put, card } = await fixture(t);
  const previewChoice = { styleId: 'papercraft', presentationId: 'board-table', paletteId: 'forest-gold' };
  await put(proposalPath, { ...proposal, previewChoice });
  assert.equal((await card()).previewChoice, undefined);
  await put(proposalPath, { ...proposal, previewChoice: { ...previewChoice, styleId: 'custom' } });
  assert.equal((await card()).previewChoice, undefined);
  await put(proposalPath, { ...proposal, customDirection: '手绘陶土', previewChoice: { ...previewChoice, styleId: 'custom' } });
  assert.equal((await card()).customDirectionDraft, '手绘陶土');
});

test('联网画法与其配色经同一轮确认后进入出稿依据', async (t) => {
  const { proposal, proposalPath, put, card, submit, gate } = await fixture(t);
  const reference = { label: '手绘材质示例', url: 'https://example.com/art', purpose: '参考纸张轮廓与笔触' };
  const style = { id: 'online-paper-landscape', label: '手绘纸景', description: '层叠纸面结合手绘边缘。', references: [reference] };
  const palette = { id: 'ai-paper-landscape', styleId: style.id, label: '铜绿晨雾', description: '用铜金色突出道具。',
    colors: { background: '#203630', surface: '#30453B', text: '#FFEFDF', primary: '#FFB65F', onPrimary: '#241A16', accent: '#64BCAA' } };
  const previewChoice = { styleId: style.id, paletteId: palette.id, presentationId: 'board-table' };
  const onlineProposal = { ...proposal, recommendedId: style.id, recommendedPresentationId: 'board-table',
    recommendedPaletteId: palette.id, onlineStyles: [style], generatedPalettes: [palette], previewChoice };
  const old = await card();
  await put(proposalPath, onlineProposal);
  const pending = await card();
  assert.equal(pending.presets.length, 12);
  assert.deepEqual(pending.onlineStyles, [style]);
  assert.equal(pending.recommendedId, style.id);
  assert.equal(pending.previewChoice, undefined);
  await assert.rejects(submit(old, { decision: 'APPROVED', selectedId: 'pixel-art:screen-hud:forest-gold' }), /审阅轮次已变化/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId: `pixel-art:board-table:${palette.id}` }), /有效的全局视觉方向组合/);
  const approved = await submit(pending, { decision: 'APPROVED', selectedId: `${style.id}:board-table:${palette.id}` });
  assert.equal(approved.selectedId, style.id);
  assert.deepEqual(gate().metadata.style, style);
  assert.deepEqual(gate().metadata.palette, palette);
  assert.deepEqual((await card('read_stage4_style_review')).decisionRef, approved.decisionRef);

  // 参考来源或视觉描述变化后，已有确认不能继续放行出稿。
  await put(proposalPath, { ...onlineProposal, onlineStyles: [{ ...style, description: '新的画法描述。' }] });
  assert.throws(gate, /未获确认/);
});

test('联网画法要求有效来源和唯一 ID，非游戏方案不能添加', async (t) => {
  const { proposal, proposalPath, put, card } = await fixture(t);
  const style = { id: 'online-paper', label: '手绘纸景', description: '纸面结合手绘。',
    references: [{ label: '来源', url: 'https://example.com/art', purpose: '观察纸张边缘' }] };
  for (const entry of [
    { ...style, id: 'pixel-art' },
    { ...style, label: ' '.repeat(2) },
    { ...style, references: [] },
    { ...style, references: [{ ...style.references[0], url: 'javascript:alert(1)' }] },
    { ...style, references: [{ ...style.references[0], url: 'https://user:password@example.com/' }] },
    { ...style, references: [{ ...style.references[0], url: '无效链接' }] },
  ]) {
    await put(proposalPath, { ...proposal, onlineStyles: [entry] });
    await assert.rejects(card(), /联网画法/);
  }
  await put(proposalPath, { ...proposal, onlineStyles: [style, style] });
  await assert.rejects(card(), /联网画法 ID 重复/);

  // 保证浏览器拿到完整绝对地址，避免将同协议形式当作页面相对链接。
  await put(proposalPath, { ...proposal, onlineStyles: [{ ...style,
    references: [{ ...style.references[0], url: 'https:example.com/art' }] }] });
  assert.equal((await card()).onlineStyles[0].references[0].url, 'https://example.com/art');

  const app = await fixture(t, 'flutter');
  await app.put(app.proposalPath, { ...app.proposal, recommendedId: 'platform-native',
    recommendedPaletteId: 'clear-blue', onlineStyles: [style] });
  await assert.rejects(app.card(SHOW_STAGE4_APP_STYLE_REVIEW), /联网画法候选仅适用于游戏方案/);
});

test('非游戏基础工程无法发起游戏全局风格审阅', async (t) => {
  const { card } = await fixture(t, 'flutter');
  await assert.rejects(card(), /不处于游戏基础工程/);
});

test('非游戏 App 用自己的九格预设和实际选择进行阶段 4 出稿检查', async (t) => {
  const { repo, workItemPath, proposal, proposalPath, put, card, gate } = await fixture(t, 'flutter', 'host-tool');
  await assert.rejects(card(SHOW_STAGE4_APP_STYLE_REVIEW), /必须选自预设/);
  await put(proposalPath, { ...proposal, recommendedId: 'platform-native', reason: '首页需要熟悉的搜索、活动列表和导航。',
    recommendedPaletteId: 'clear-blue', paletteReason: '蓝色按钮可突出添加活动入口。' });
  const pending = await card(SHOW_STAGE4_APP_STYLE_REVIEW);
  assert.equal(pending.recommendedId, 'platform-native');
  assert.equal(pending.presentationLabel, '核心任务承载方式');
  assert.equal(pending.recommendedPresentationId, 'task-form-list');
  assert.equal(pending.presets.length, 9);
  assert.equal(pending.palettes.length, 12);
  assert.ok(pending.palettes.slice(0, 6).every(({ source }) => source.url.startsWith('https://www.radix-ui.com/')));
  assert.ok(pending.palettes.slice(6).every(({ source }) => source === undefined));
  assert.deepEqual({ column: pending.presets.at(-1).column, row: pending.presets.at(-1).row }, { column: 2, row: 2 });
  assert.throws(gate, /未获确认/);
  const selected = await callStage4StyleReviewTool(repo, 'submit_stage4_app_style_review', {
    token: pending.token, decision: 'APPROVED', selectedId: 'editorial:map-navigation:warm-sand',
  });
  assert.deepEqual((await card('read_stage4_app_style_review')).decisionRef, selected.decisionRef);
  assert.equal(gate().metadata.style.id, 'editorial');
  assert.equal(gate().metadata.palette.id, 'warm-sand');
  assert.equal(gate().metadata.presentation.id, 'map-navigation');
  assert.ok(gate().metadata.style.visual.typography);
  const scope = { projectPath: repo, workItemPath, stageId: 'foundation-engineering' };
  const { imageGeneration } = await callAppWorkshopTool('read_workshop_images', scope);
  assert.deepEqual(imageGeneration.targets.map(({ id }) => id), ['foundation-design']);
});

test('生成配色须绑定推荐画法，确认方案后用于出稿', async (t) => {
  const { proposal, proposalPath, put, card, submit, gate } = await fixture(t);
  const original = await card();
  const candidate = { id: 'ai-copper-mist', styleId: 'papercraft', label: '铜绿晨雾', description: '用铜金色突出道具。',
    colors: { background: '#203630', surface: '#30453B', text: '#FFEFDF', primary: '#FFB65F', onPrimary: '#241A16', accent: '#64BCAA' } };
  const generatedProposal = { ...proposal, recommendedId: candidate.styleId, recommendedPresentationId: 'board-table',
    recommendedPaletteId: candidate.id, generatedPalettes: [candidate],
    previewChoice: { styleId: candidate.styleId, paletteId: candidate.id, presentationId: 'board-table' } };
  await put(proposalPath, generatedProposal);
  const updated = await card();
  assert.equal(updated.recommendedPaletteId, candidate.id);
  assert.equal(updated.previewChoice, undefined);
  assert.deepEqual(updated.palettes.at(-1), { ...candidate, descriptionHtml: '<p>用铜金色突出道具。</p>\n' });
  await assert.rejects(submit(original, { decision: 'APPROVED', selectedId: 'pixel-art:screen-hud:forest-gold' }), /审阅轮次已变化/);
  await assert.rejects(submit(updated, { decision: 'APPROVED', selectedId: `pixel-art:board-table:${candidate.id}` }), /有效的全局视觉方向组合/);
  await assert.rejects(submit(updated, { decision: 'APPROVED', selectedId: 'papercraft:board-table:forest-gold' }), /须与当前完整视觉方案一致/);
  await submit(updated, { decision: 'APPROVED', selectedId: `papercraft:board-table:${candidate.id}` });
  assert.deepEqual(gate().metadata.palette, candidate);
  assert.equal(gate().metadata.presentation.id, 'board-table');

  await put(proposalPath, { ...generatedProposal, generatedPalettes: [{ ...candidate, colors: { ...candidate.colors, text: '#203630' } }] });
  await assert.rejects(card(), /对比度/);
  await put(proposalPath, { ...generatedProposal, generatedPalettes: [{ ...candidate, colors: original.palettes[0].colors }] });
  await assert.rejects(card(), /色值组合重复/);
  await put(proposalPath, { ...generatedProposal, recommendedId: 'pixel-art' });
  await assert.rejects(card(), /绑定当前游戏风格/);
});

test('推荐承载方式必须属于当前类型，游戏忽略旧预览', async (t) => {
  const { proposal, proposalPath, put, card, submit } = await fixture(t);
  await put(proposalPath, { ...proposal, recommendedPresentationId: undefined });
  await assert.rejects(card(), /推荐的承载方式/);
  await put(proposalPath, { ...proposal, presentationReason: '' });
  await assert.rejects(card(), /承载方式的项目理由/);
  await put(proposalPath, { ...proposal, recommendedPresentationId: 'map-navigation' });
  await assert.rejects(card(), /推荐的承载方式/);
  await put(proposalPath, { ...proposal, previewChoice: { styleId: 'pixel-art', paletteId: 'forest-gold', presentationId: 'map-navigation' } });
  assert.equal((await card()).previewChoice, undefined);
  await put(proposalPath, proposal);
  const pending = await card();
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId: 'pixel-art:map-navigation:forest-gold' }), /有效的全局视觉方向组合/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId: 'pixel-art:forest-gold' }), /有效的全局视觉方向组合/);
});

test('自定义方向由方案确定，完整确认后回读并用于出稿', async (t) => {
  const { proposal, proposalPath, put, card, submit, gate } = await fixture(t);
  await put(proposalPath, { ...proposal, recommendedId: 'custom' });
  await assert.rejects(card(), /自定义方向须填写/);
  await put(proposalPath, { ...proposal, recommendedId: 'custom', customDirection: '粗颗粒陶土与低饱和蓝绿。' });
  const pending = await card();
  assert.equal(pending.customDirectionDraft, '粗颗粒陶土与低饱和蓝绿。');
  const selectedId = 'custom:screen-hud:forest-gold';
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId }), /自定义方向须填写/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId, selectionDetails: { customDirection: '   ' } }), /自定义方向须填写/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId, selectionDetails: { customDirection: '陶土', extra: '字段' } }), /自定义方向须填写/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId: 'pixel-art:screen-hud:forest-gold',
    selectionDetails: { customDirection: '陶土' } }), /仅自定义方向/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId,
    selectionDetails: { customDirection: '手作陶土、粗颗粒边缘' } }), /须与当前完整视觉方案一致/);
  const chosen = { decision: 'APPROVED', selectedId, selectionDetails: { customDirection: '粗颗粒陶土与低饱和蓝绿。' } };
  const approved = await submit(pending, chosen);
  assert.deepEqual(approved.selectionDetails, { customDirection: '粗颗粒陶土与低饱和蓝绿。' });
  assert.equal(approved.selectedPresentationId, 'screen-hud');
  assert.deepEqual((await card('read_stage4_style_review')).selectionDetails, approved.selectionDetails);
  assert.deepEqual(gate().metadata.style, { id: 'custom', label: '自定义方向', description: '粗颗粒陶土与低饱和蓝绿。' });
  assert.equal(gate().metadata.presentation.id, 'screen-hud');
  assert.deepEqual((await submit(pending, chosen)).decisionRef, approved.decisionRef);
  await assert.rejects(submit(pending, { ...chosen, selectionDetails: { customDirection: '另一种风格' } }), /已有审阅决定/);
});

test('自定义风格的 AI 配色绑定方案中的具体方向', async (t) => {
  const { proposal, proposalPath, put, card, submit, gate } = await fixture(t);
  const candidate = { id: 'ai-custom-clay', styleId: 'custom', label: '陶土', description: '使用暖色强调。',
    colors: { background: '#203630', surface: '#30453B', text: '#FFEFDF', primary: '#FFB65F', onPrimary: '#241A16', accent: '#64BCAA' } };
  const generated = { ...proposal, recommendedId: 'custom', recommendedPresentationId: 'board-table',
    recommendedPaletteId: candidate.id, generatedPalettes: [candidate],
    previewChoice: { styleId: 'custom', presentationId: 'board-table', paletteId: candidate.id } };
  await put(proposalPath, generated);
  await assert.rejects(card(), /自定义方向须填写/);
  await put(proposalPath, { ...generated, customDirection: '陶土与纸张纹理' });
  const pending = await card();
  assert.equal(pending.previewChoice, undefined);
  await submit(pending, { decision: 'APPROVED', selectedId: `custom:board-table:${candidate.id}`,
    selectionDetails: { customDirection: '陶土与纸张纹理' } });
  assert.deepEqual(gate().metadata.palette, candidate);
  assert.equal(gate().metadata.presentation.id, 'board-table');
});

test('非游戏自定义方向与画布承载组合进入出稿依据', async (t) => {
  const { repo, proposal, proposalPath, put, card, gate } = await fixture(t, 'flutter');
  await put(proposalPath, { ...proposal, recommendedId: 'custom', customDirection: '柔和纸面与手写刻度',
    recommendedPaletteId: 'clear-blue', paletteReason: '保持可读。', recommendedPresentationId: 'editing-canvas' });
  const pending = await card(SHOW_STAGE4_APP_STYLE_REVIEW);
  const decision = await callStage4StyleReviewTool(repo, 'submit_stage4_app_style_review', {
    token: pending.token, decision: 'APPROVED', selectedId: 'custom:editing-canvas:clear-blue',
    selectionDetails: { customDirection: '手绘纹理与清晰画布工具' },
  });
  assert.equal(decision.selectedPresentationId, 'editing-canvas');
  assert.equal(gate().metadata.style.description, '手绘纹理与清晰画布工具');
  assert.equal(gate().metadata.presentation.id, 'editing-canvas');
});

test('无界面服务沿用原工程流程', async (t) => {
  const { card, gate } = await fixture(t, 'nodejs');
  await assert.rejects(card(SHOW_STAGE4_APP_STYLE_REVIEW), /不处于非游戏 App 基础工程/);
  assert.throws(gate, /没有全局视觉风格审阅/);
});

test('阶段 4 风格稿变化后重审当前文件，保留原审阅记录并重新绑定代次', async (t) => {
  const { repo, work, workItemPath, proposalPath, proposal, put, card } = await fixture(t);
  const prior = await card();
  await put(proposalPath, { ...proposal, reason: '补充动效和可读性依据。' });
  const target = { projectPath: repo, workItemPath };
  const { reviews } = await callAppWorkshopTool('read_app_workshop_stage', { ...target, stageId: work.stageId });
  const row = reviews.find((item) => item.kind === 'global-style');
  assert.ok(row.recheck?.key);
  const session = { scope: { view: 'project-workshop.html', projectPath: repo }, snapshot: { current: work } };
  const { snapshot } = await pendingReviewSnapshot(session, { ...target, reviewId: row.id, recheckKey: row.recheck.key },
    undefined, async (name, args) => ({ structuredContent: await callStage4StyleReviewTool(repo, name, args),
      _meta: { ui: { resourceUri: name } } }));
  assert.equal(snapshot.decision, 'PENDING');
  assert.notEqual(snapshot.reviewVersion, prior.reviewVersion);
  assert.notEqual(snapshot.historyId, prior.historyId);
  assert.equal(snapshot.reason, '补充动效和可读性依据。');
});
