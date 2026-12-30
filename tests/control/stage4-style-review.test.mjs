import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { callStage4StyleReviewTool, checkStage4StyleDraft, readStage4Submission, SHOW_STAGE4_APP_STYLE_REVIEW,
  SHOW_STAGE4_STYLE_REVIEW, STAGE4_APP_STYLE_REVIEW_UI, STAGE4_STYLE_REVIEW_UI } from '../../skills/app-workflow-control/scripts/runtime/stage4-style-review-tools.mjs';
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

test('仅为准备方案的标准客户端提示全局视觉推荐，应用首卡不预选配色', () => {
  const work = {
    stack: 'phaser', workItemType: 'FOUNDATION', stageId: 'foundation-engineering',
    workflowMode: 'standard', globalState: 'PROPOSAL',
  };
  /** 从实际控制器响应读取规划提示，以便区分游戏和非游戏的既有路线。 */
  const hasRecommendation = (candidate) => response({ status: 'PASS', work: candidate }).next
    .some((step) => step.includes('只推荐画法'));
  assert.equal(hasRecommendation(work), true);
  assert.equal(hasRecommendation({ ...work, stack: 'flutter' }), false);
  /** 直接接手时也能看到首卡和后续选稿次序。 */
  const next = (changes) => response({ status: 'PASS', work: { ...work, stack: 'flutter', ...changes } }).next.join(' ');
  assert.doesNotMatch(next({}), /初始配色|已选配色/);
  assert.match(next({}), /stage4_app_style_review.*三张代表页草图/);
  for (const stack of ['phaser', 'flutter']) {
    assert.match(next({ stack }), /global-style-sketches.*UI 三选一.*global-art-boards.*合成稿.*global-visual-baseline.*阶段 5 V2.0/);
    assert.doesNotMatch(next({ stack }), /首批有角色时再送审|选稿后定稿/);
  }
  assert.match(next({}), /app-task-design.*同屏信息.*常用入口.*结果反馈/);
  const direct = next({ visual: { designSource: { kind: 'figma-direct' } } });
  assert.match(direct, /Figma.*app-task-design.*可编辑节点/);
  assert.match(direct, /stage4_app_style_review.*global-art-boards.*global-ui-standards.*global-visual-baseline/);
  for (const changes of [{ stack: 'nodejs' }, { workflowMode: 'light' }, { globalState: 'REVIEW' }]) {
    assert.doesNotMatch(next(changes), /stage4_app_style_review/);
  }
  assert.equal(hasRecommendation({ ...work, workflowMode: 'light' }), false);
  assert.equal(hasRecommendation({ ...work, globalState: 'REVIEW' }), false);
  assert.equal(hasRecommendation({ ...work, foundationVisualRef: { path: 'frozen-visual.json' } }), false);
});

/** 仅给已绑定全局视觉的标准客户端交接加载设计，不能把风格预览当成定稿。 */
test('阶段 4 全局视觉之后同卡交接共享等待层、跳转加载进度页和 Toast', () => {
  const base = { stack: 'phaser', workItemType: 'FOUNDATION', stageId: 'foundation-engineering',
    workflowMode: 'standard', globalState: 'PROPOSAL', foundationVisualRef: { path: 'frozen-visual.json' } };
  /** 直接读取状态响应，覆盖首次出稿和跨会话恢复。 */
  const next = (changes) => response({ status: 'PASS', work: { ...base, ...changes } }).next.join(' ');
  for (const stack of ['phaser', 'flutter', 'esp32']) {
    assert.match(next({ stack }), /场景内加载、前台远程请求.*共用场景内等待层.*独立的跳转加载进度页.*分别出设计稿.*确认后在阶段 4 实现/u);
    assert.match(next({ stack }), /广告在后台静默准备.*不显示等待层.*不阻断输入/u);
    assert.match(next({ stack }), /脑暴至少两种.*真实事件.*推荐一组.*分别出设计稿/u);
    assert.match(next({ stack }), /id 为 toast.*独立代表图.*长文案.*并发.*不拦截输入.*不加入 loadingIdeas.*与 Toast 同批送审/u);
    assert.match(next({ stack, globalState: 'VALIDATING' }), /Toast.*非阻塞.*自动退场/u);
    assert.match(next({ stack, globalState: 'IMPLEMENTING' }), /designRefs/u);
    for (const globalState of ['PROPOSAL', 'IMPLEMENTING', 'VALIDATING']) {
      assert.match(next({ stack, globalState }), /Toast 在安全区上半区水平居中.*1\/3.*180ms.*easeOutCubic.*1800ms.*500ms.*easeInCubic.*200 个逻辑单位.*减少动态时仅取消位移/u);
      assert.match(next({ stack, globalState }), /透明紧凑等待组件.*全局宿主上的全屏组件.*独立背景.*完整画面稿.*背景等比覆盖.*主体等比完整.*安全区.*拦截下层输入/u);
      assert.match(next({ stack, globalState }), /纯本地加载或缓存命中时不重试.*不预留重试按钮.*远程数据或远程资源加载失败.*可安全重试.*按需提供重试/u);
    }
    assert.match(next({ stack, globalState: 'VALIDATING' }), /进度来源.*跳转优先、两者互斥.*准备期间无显示状态.*实际展示时不被遮挡/u);
  }
  assert.match(next({ foundationVisualRef: null, globalVisualBaselineRef: { path: 'baseline.json' } }), /场景内等待层/u);
  for (const change of [{ foundationVisualRef: null, foundationDesignPreviewRef: { path: 'preview.png' } },
    { stack: 'nodejs' }, { workflowMode: 'light' }, { globalState: 'BLOCKED' }, { globalState: 'RETURN' },
    { globalState: 'COMPLETE' }, { workItemType: 'SCENE', stageId: 'scene-production' }]) {
    assert.doesNotMatch(next(change), /加载显示任务拆解与交接/u);
  }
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

  /** 写入测试文件并返回项目相对路径。 */
  async function put(path, value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), text);
    return { path };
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
    ...(stack === 'flutter' && { recommendedPresentationId: 'task-form-list', presentationReason: '突出当前任务与必要状态。' }) };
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

/** 跨会话的制图任务只有单张请求，用户选定的画法不能只留在上游文件中。 */
test('游戏自定义画法逐张传入草图指令，界面稿提示保留同一份任务清单', async (t) => {
  const { repo, workItemPath, proposalPath, proposal, put, submit, card } = await fixture(t, 'phaser', 'host-tool');
  const customDirection = '粗颗粒陶土与低饱和蓝绿。';
  await put(proposalPath, { ...proposal, recommendedId: 'custom', customDirection });
  await submit(await card(), { decision: 'APPROVED', selectedId: 'custom', selectionDetails: { customDirection } });
  const scope = { projectPath: repo, workItemPath, stageId: 'foundation-engineering' };
  const { imageGeneration } = await callAppWorkshopTool('read_app_workshop_stage', scope);
  let revision = imageGeneration.revision;
  assert.equal(imageGeneration.targets.length, 3);
  for (const { id } of imageGeneration.targets) {
    const request = await callAppWorkshopTool('request_workshop_image', { ...scope, revision, targetId: id });
    revision = request.imageGeneration.revision;
    const { promptInstructions } = await callAppWorkshopTool('read_workshop_image_request', { ...scope, requestId: request.requestId });
    assert.ok(promptInstructions.includes(customDirection));
    assert.doesNotMatch(promptInstructions, /承载方式|界面策略|undefined/);
    assert.match(promptInstructions, /生成前约束.*界面稿必须提供 generationInputs.*generation-prompt\.mjs --task.*-GenerationTaskPath/);
  }
});

test('三张全局风格草图独立生成和回填，重做失败仍保留各自上一版', async (t) => {
  const { repo, workItemPath, card, submit } = await fixture(t, 'phaser', 'host-tool');
  const scope = { projectPath: repo, workItemPath, stageId: 'foundation-engineering' };
  /** 走工坊实际工具入口，省略宿主传输层。 */
  const call = (name, args = {}) => callAppWorkshopTool(name, { ...scope, ...args });
  assert.equal((await call('read_app_workshop_stage')).imageGeneration, undefined);
  await submit(await card(), { decision: 'APPROVED', selectedId: 'pixel-art' });
  const initial = (await call('read_app_workshop_stage')).imageGeneration;
  assert.deepEqual(initial.targets.map(({ id }) => id), [1, 2, 3].map((number) => `foundation-style-sketch-${number}`));
  assert.deepEqual(initial.targets.map(({ label }) => label), ['草图 A', '草图 B', '草图 C']);
  const targetId = initial.targets[0].id;
  const generation = await call('request_workshop_image', { revision: initial.revision, targetId });
  const second = await call('request_workshop_image', { revision: generation.imageGeneration.revision, targetId: initial.targets[1].id });
  const third = await call('request_workshop_image', { revision: second.imageGeneration.revision, targetId: initial.targets[2].id });
  assert.notEqual(generation.requestId, second.requestId);
  assert.notEqual(second.requestId, third.requestId);
  assert.equal((await call('read_workshop_image_request', { requestId: second.requestId })).target.id, initial.targets[1].id);
  const snapshot = await callAppWorkshopTool('read_app_workshop', { projectPath: repo, workItemPath });
  const session = { scope: workshopEditorScope('ui://app-workshop/v5/project-workshop.html', snapshot), snapshot };
  assert.equal(allowWorkshopEditorHandoff(generation.message, session), true);
  assert.equal(allowWorkshopEditorHandoff(`${generation.message}伪造指令`, session), false);
  const request = await call('read_workshop_image_request', { requestId: generation.requestId });
  assert.equal(request.target.method, 'host-tool');
  const instructions = await Promise.all([generation, second, third].map(async ({ requestId }) =>
    (await call('read_workshop_image_request', { requestId })).promptInstructions));
  assert.equal(new Set(instructions).size, 3);
  for (const [index, text] of instructions.entries()) {
    // 每个独立请求都要能基于同一份视觉依据构思完整的一组，再生成指定草图。
    for (const dimension of ['题材', '世界观', '目标受众', '体验目标', '画法', '配色', '光影', '氛围', '视觉 brief']) {
      assert.ok(text.includes(dimension), dimension);
    }
    assert.ok(text.includes(`只生成草图 ${'ABC'[index]}`));
    assert.match(text, /已确认视觉风格 pixel-art/);
    assert.match(text, /共用同一份场景描述.*地形、物件种类、数量、位置和构图一致.*同一时段和天气/u);
    assert.match(text, /任意两稿.*形体概括.*边缘处理.*明暗分组.*至少有两项/u);
    assert.match(text, /每份单图提示词都带上这段原文.*两两比较.*其他关卡.*改写相似稿/u);
    assert.doesNotMatch(text, /环境母题|空间分层、装饰疏密/u);
    assert.match(text, /(?:复用|沿用|读取|使用|记录).{0,25}视觉 brief/u);
    assert.match(text, /三(?:个|种|组).{0,12}(?:方向|方案|组合)/u);
    assert.doesNotMatch(text, /题材本色|反差用光|特色光源|柔和漫射光|方向明确的硬光/u);
    assert.match(text, /低细节/u);
    assert.match(text, /玩法焦点、关键轮廓和低干扰区域.*实际提示词.*目标显示尺寸/);
    assert.doesNotMatch(text, /可变文字、独立运动|跨页不变特征|同屏信息/);
  }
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

test('阶段 4 确认画法，出稿绑定当前方案', async (t) => {
  const { repo, workItemPath, proposal, proposalPath, put, card, submit, gate } = await fixture(t);
  const pending = await card();
  assert.equal(pending.recommendedId, proposal.recommendedId);
  assert.equal(pending.reason, proposal.reason);
  assert.equal(pending.presets.length, 12);
  assert.equal(new Set(pending.presets.map(({ column, row }) => `${column},${row}`)).size, 12);
  assert.ok(pending.presets.every(({ imageUrl }) => imageUrl === undefined));
  assert.equal(pending.presets.at(-1).id, 'photoreal');
  assert.equal(pending.recommendedPaletteId, undefined);
  assert.equal(pending.recommendedPresentationId, undefined);
  assert.equal(pending.palettes, undefined);
  assert.equal(pending.presentations, undefined);
  assert.deepEqual(pending.referenceResearch.missing, []);
  assert.match(pending.reasonHtml, /<p>.*像素剪影.*<\/p>/u);
  assert.match(pending.referenceResearch.entries[0].summaryHtml, /<p>/u);
  assert.deepEqual(pending.referenceResearch.entries.map(({ label }) => label), ['市场分析', '竞品分析', '受众分析', '美术参考 1']);
  assert.equal(pending.referenceResearch.entries[0].source, 'docs/research.md');
  assert.throws(gate, /未获确认/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId: 'unknown' }), /有效/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId: 'pixel-art:screen-hud:forest-gold' }), /有效/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId: 'papercraft' }), /一致/);

  const work = loadWork(repo, workItemPath);
  await put(workItemPath, { ...work, gateStatus: { ...work.gateStatus, F0: 'PASS' } });
  await transitionWork({ repo, workItem: workItemPath, to: 'BASELINE', args: {} });
  const chosen = { decision: 'APPROVED', selectedId: 'pixel-art' };
  const approved = await submit(pending, chosen);
  assert.equal(approved.selectedId, 'pixel-art');
  assert.equal(approved.selectedPaletteId, undefined);
  assert.equal(approved.selectedPresentationId, undefined);
  assert.deepEqual((await submit(pending, chosen)).decisionRef, approved.decisionRef);
  assert.equal(approved.recommendedId, 'pixel-art');
  assert.deepEqual(gate().metadata.decisionRef, approved.decisionRef);
  assert.equal(gate().metadata.style.id, 'pixel-art');
  assert.equal(gate().metadata.presentation, undefined);
  assert.equal(gate().metadata.palette, undefined);
  const command = spawnSync(process.execPath, [CLI, 'check-global-visual-draft', '--repo', repo,
    '--work-item', workItemPath, '--proposal', proposalPath], { encoding: 'utf8', windowsHide: true });
  assert.equal(command.status, 0, command.stderr);
  assert.equal(JSON.parse(command.stdout).metadata.style.id, 'pixel-art');
  assert.equal(JSON.parse(command.stdout).metadata.palette, undefined);

  await put(proposalPath, { ...proposal, reason: '修订方案后补充 UI 在目标视口中的可读性要求。' });
  assert.equal(gate().status, 'PASS');
  assert.deepEqual((await submit(pending, chosen)).decisionRef, approved.decisionRef);
  const result = listProjectWorkshopReviewResults(repo, workItemPath, loadWork(repo, workItemPath))[0];
  await withWorkLock(repo, workItemPath, () => resetProjectWorkshopReview(repo, workItemPath, loadWork(repo, workItemPath), result));
  const updated = await card();
  await assert.rejects(submit(updated, { decision: 'REJECTED' }), /填写修改意见/);
  const rejected = await submit(updated, { decision: 'REJECTED', feedback: '保留高对比道具' });
  assert.equal(rejected.feedback, '保留高对比道具');
  assert.throws(gate, /未获确认/);
});

test('重置全局视觉审阅后旧令牌失效且出稿门恢复等待确认', async (t) => {
  const { repo, workItemPath, card, submit, gate } = await fixture(t);
  const initial = await card();
  const choice = { decision: 'APPROVED', selectedId: 'pixel-art' };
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

test('阶段 4 只回退全局数据时，原风格确认仍可查看和用于出稿', async (t) => {
  const { repo, work, workItemPath, put, card, submit, gate } = await fixture(t);
  await put(workItemPath, { ...work, globalState: 'PROPOSAL' });
  const approved = await submit(await card(), { decision: 'APPROVED', selectedId: 'pixel-art' });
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
  await callEntityPanelTool(repo, 'submit_v1_entity_panel', { token: data.token, reviewVersion: data.reviewVersion, action: 'finalize' });
  const style = await submit(await card(), { decision: 'APPROVED', selectedId: 'pixel-art' });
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
  await put(proposalPath, { ...proposal, visualResearchRef: { path: 'docs/missing.json' } });
  await assert.rejects(card(), /不存在|缺少|找不到/);
});

test('调研草稿可展示缺口，补齐后重新审阅并阻止旧令牌确认', async (t) => {
  const { repo, work, proposal, proposalPath, put, card, submit, gate } = await fixture(t);
  const withoutResearch = { ...proposal };
  delete withoutResearch.visualResearchRef;
  await put(proposalPath, withoutResearch);
  const first = await card();
  assert.deepEqual(first.referenceResearch, { entries: [], missing: ['市场分析', '竞品分析', '受众分析', '美术参考'] });
  const choice = { decision: 'APPROVED', selectedId: 'pixel-art' };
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

test('游戏画法方案拒绝提前固定配色和界面承载', async (t) => {
  const { proposal, proposalPath, put, card } = await fixture(t);
  for (const field of ['recommendedPresentationId', 'presentationReason', 'recommendedPaletteId', 'paletteReason', 'generatedPalettes', 'previewChoice']) {
    await put(proposalPath, { ...proposal, [field]: field === 'generatedPalettes' ? [] : '预先设定' });
    await assert.rejects(card(), /游戏画法方案/);
  }
});

test('联网画法确认后进入出稿依据', async (t) => {
  const { proposal, proposalPath, put, card, submit, gate } = await fixture(t);
  const reference = { label: '手绘材质示例', url: 'https://example.com/art', purpose: '参考纸张轮廓与笔触' };
  const style = { id: 'online-paper-landscape', label: '手绘纸景', description: '层叠纸面结合手绘边缘。', references: [reference] };
  const onlineProposal = { ...proposal, recommendedId: style.id, onlineStyles: [style] };
  const old = await card();
  await put(proposalPath, { ...onlineProposal, onlineStyles: [{ ...style, label: 'SaaS 管理后台' }] });
  await assert.rejects(card(), /游戏 App 禁用 SaaS/);
  await put(proposalPath, onlineProposal);
  const pending = await card();
  assert.equal(pending.presets.length, 12);
  assert.deepEqual(pending.onlineStyles, [style]);
  assert.equal(pending.recommendedId, style.id);
  await assert.rejects(submit(old, { decision: 'APPROVED', selectedId: 'pixel-art' }), /审阅轮次已变化/);
  const approved = await submit(pending, { decision: 'APPROVED', selectedId: style.id });
  assert.equal(approved.selectedId, style.id);
  assert.deepEqual(gate().metadata.style, style);
  assert.equal(gate().metadata.palette, undefined);
  assert.deepEqual((await card('read_stage4_style_review')).decisionRef, approved.decisionRef);
  // 同一画法的介绍随文件更新，确认仍须绑定原先选中的业务编号。
  await put(proposalPath, { ...onlineProposal, onlineStyles: [{ ...style, description: '新的画法描述。' }] });
  assert.equal(gate().metadata.style.description, '新的画法描述。');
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
  await app.put(app.proposalPath, { ...app.proposal, recommendedId: 'platform-native', onlineStyles: [style] });
  await assert.rejects(app.card(SHOW_STAGE4_APP_STYLE_REVIEW), /联网画法候选仅适用于游戏方案/);
});

test('非游戏基础工程无法发起游戏全局风格审阅', async (t) => {
  const { card } = await fixture(t, 'flutter');
  await assert.rejects(card(), /不处于游戏基础工程/);
});

test('App 仅确认推荐风格和界面策略，三张完整代表页独立出稿与重试', async (t) => {
  const { repo, workItemPath, proposal, proposalPath, put, card, gate } = await fixture(t, 'flutter', 'host-tool');
  await assert.rejects(card(SHOW_STAGE4_APP_STYLE_REVIEW), /必须选自预设/);
  await put(proposalPath, { ...proposal, recommendedId: 'platform-native', reason: '首页需要熟悉的搜索、活动列表和导航。' });
  const pending = await card(SHOW_STAGE4_APP_STYLE_REVIEW);
  assert.equal(pending.recommendedId, 'platform-native');
  assert.equal(pending.recommendedPresentationId, 'task-form-list');
  assert.deepEqual(pending.presets.map(({ id }) => id), ['platform-native']);
  assert.deepEqual(pending.presentations.map(({ id }) => id), ['task-form-list']);
  assert.equal(pending.palettes, undefined);
  assert.throws(gate, /未获确认/);
  const scope = { projectPath: repo, workItemPath, stageId: 'foundation-engineering' };
  /** 通过工坊的实际工具检查风格确认前后的出稿目标和单图请求。 */
  const call = (name, args = {}) => callAppWorkshopTool(name, { ...scope, ...args });
  assert.deepEqual((await call('read_workshop_images')).imageGeneration.targets, []);
  /** 使用同一枚令牌验证非法改选不会消耗有效确认。 */
  const approve = (selectedId) => callStage4StyleReviewTool(repo, 'submit_stage4_app_style_review', {
    token: pending.token, decision: 'APPROVED', selectedId,
  });
  await assert.rejects(approve('editorial'), /一致|有效/);
  await assert.rejects(approve('platform-native:task-form-list:clear-blue'), /一致|有效/);
  const selected = await approve('platform-native');
  assert.deepEqual((await card('read_stage4_app_style_review')).decisionRef, selected.decisionRef);
  const recovered = readStage4Submission(pending.token, STAGE4_APP_STYLE_REVIEW_UI.resourceUri);
  assert.deepEqual(recovered.decisionRef, selected.decisionRef);
  assert.deepEqual([recovered.selectedId, recovered.selectedPresentationId, recovered.selectedPaletteId],
    ['platform-native', undefined, undefined]);
  assert.equal(gate().metadata.style.id, 'platform-native');
  assert.equal(gate().metadata.palette, undefined);
  assert.equal(gate().metadata.presentation.id, 'task-form-list');
  assert.ok(gate().metadata.style.visual.typography);
  const { imageGeneration } = await call('read_workshop_images');
  assert.deepEqual(imageGeneration.targets.map(({ id }) => id), [1, 2, 3].map((number) => `foundation-style-sketch-${number}`));
  assert.deepEqual(imageGeneration.targets.map(({ label }) => label), ['草图 A', '草图 B', '草图 C']);
  const requestIds = [];
  let revision = imageGeneration.revision;
  for (const { id, label } of imageGeneration.targets) {
    const request = await call('request_workshop_image', { revision, targetId: id });
    requestIds.push(request.requestId);
    revision = request.imageGeneration.revision;
    const { target, promptInstructions } = await call('read_workshop_image_request', { requestId: request.requestId });
    assert.equal(target.id, id);
    assert.equal(target.method, 'host-tool');
    assert.deepEqual(target.sources, [pending.reviewRef, selected.decisionRef]);
    for (const phrase of ['platform-native', 'task-form-list', `界面策略「${proposal.presentationReason}」`,
      '同一核心任务', '完整代表页', '主要操作一致', '构图、配色、光影和氛围', '视觉 brief', `只生成${label}`, '遵守指定文案和布局']) {
      assert.ok(promptInstructions.includes(phrase), phrase);
    }
    assert.doesNotMatch(promptInstructions, /剪影|简化占位|玩法状态|低细节|玩法焦点/u);
    assert.match(promptInstructions, /同屏信息.*实际提示词.*数值与单位.*避免层层套卡.*状态不只靠颜色/);
  }
  assert.equal(new Set(requestIds).size, 3);
  // 单独重开 B，A 和 C 仍能使用首次签发的请求。
  const failed = await call('record_workshop_image', { requestId: requestIds[1], status: 'failed', detail: '渲染中断' });
  const retry = await call('request_workshop_image', { revision: failed.imageGeneration.revision, targetId: imageGeneration.targets[1].id });
  assert.notEqual(retry.requestId, requestIds[1]);
  assert.deepEqual(retry.imageGeneration.targets.map(({ request }) => request.id), [requestIds[0], retry.requestId, requestIds[2]]);
  assert.ok(retry.imageGeneration.targets.every(({ request }) => request.status === 'pending'));
});

test('App 方案拒绝预设配色与预览选择，确认时必须有完整调研依据', async (t) => {
  const { repo, proposal, proposalPath, put, card } = await fixture(t, 'flutter');
  const valid = { ...proposal, recommendedId: 'platform-native' };
  for (const field of ['recommendedPaletteId', 'paletteReason', 'generatedPalettes', 'previewChoice']) {
    await put(proposalPath, { ...valid, [field]: field === 'generatedPalettes' ? [] : '预先设定' });
    await assert.rejects(card(SHOW_STAGE4_APP_STYLE_REVIEW), /配色|预览/, field);
  }
  for (const field of ['recommendedId', 'reason', 'recommendedPresentationId', 'presentationReason']) {
    await put(proposalPath, { ...valid, [field]: undefined });
    await assert.rejects(card(SHOW_STAGE4_APP_STYLE_REVIEW), /预设|理由|界面策略|承载方式/, field);
  }
  await put(proposalPath, { ...valid, visualResearchRef: undefined });
  const draft = await card(SHOW_STAGE4_APP_STYLE_REVIEW);
  await assert.rejects(callStage4StyleReviewTool(repo, 'submit_stage4_app_style_review', {
    token: draft.token, decision: 'APPROVED', selectedId: valid.recommendedId,
  }), /补齐调研依据/);
});

test('自定义方向由方案确定，完整确认后回读并用于出稿', async (t) => {
  const { proposal, proposalPath, put, card, submit, gate } = await fixture(t);
  await put(proposalPath, { ...proposal, recommendedId: 'custom' });
  await assert.rejects(card(), /自定义方向须填写/);
  await put(proposalPath, { ...proposal, recommendedId: 'custom', customDirection: '采用 SaaS 仪表盘风' });
  await assert.rejects(card(), /游戏 App 禁用 SaaS/);
  await put(proposalPath, { ...proposal, recommendedId: 'custom', customDirection: '粗颗粒陶土与低饱和蓝绿。' });
  const pending = await card();
  assert.equal(pending.customDirectionDraft, '粗颗粒陶土与低饱和蓝绿。');
  const selectedId = 'custom';
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId }), /自定义方向须填写/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId, selectionDetails: { customDirection: '   ' } }), /自定义方向须填写/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId, selectionDetails: { customDirection: '陶土', extra: '字段' } }), /自定义方向须填写/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId: 'pixel-art',
    selectionDetails: { customDirection: '陶土' } }), /仅自定义方向/);
  await assert.rejects(submit(pending, { decision: 'APPROVED', selectedId,
    selectionDetails: { customDirection: '手作陶土、粗颗粒边缘' } }), /须与当前推荐画法一致/);
  const chosen = { decision: 'APPROVED', selectedId, selectionDetails: { customDirection: '粗颗粒陶土与低饱和蓝绿。' } };
  const approved = await submit(pending, chosen);
  assert.deepEqual(approved.selectionDetails, { customDirection: '粗颗粒陶土与低饱和蓝绿。' });
  assert.equal(approved.selectedPresentationId, undefined);
  assert.deepEqual((await card('read_stage4_style_review')).selectionDetails, approved.selectionDetails);
  assert.deepEqual(readStage4Submission(pending.token, STAGE4_STYLE_REVIEW_UI.resourceUri).selectionDetails, chosen.selectionDetails);
  assert.deepEqual(gate().metadata.style, { id: 'custom', label: '自定义方向', description: '粗颗粒陶土与低饱和蓝绿。' });
  assert.equal(gate().metadata.presentation, undefined);
  assert.deepEqual((await submit(pending, chosen)).decisionRef, approved.decisionRef);
  await assert.rejects(submit(pending, { ...chosen, selectionDetails: { customDirection: '另一种风格' } }), /已有审阅决定/);
});

test('App 自定义方向只能按推荐原文确认，画布策略随方案进入出稿依据', async (t) => {
  const { repo, proposal, proposalPath, put, card, gate } = await fixture(t, 'flutter');
  const customDirection = '柔和纸面与手写刻度';
  await put(proposalPath, { ...proposal, recommendedId: 'custom', customDirection, recommendedPresentationId: 'editing-canvas' });
  const pending = await card(SHOW_STAGE4_APP_STYLE_REVIEW);
  assert.deepEqual(pending.presets, []);
  assert.deepEqual(pending.presentations.map(({ id }) => id), ['editing-canvas']);
  assert.equal(pending.customDirectionDraft, customDirection);
  /** 自定义文案只能回传原文，不能绕过反馈流程修改推荐。 */
  const approve = (selectionDetails) => callStage4StyleReviewTool(repo, 'submit_stage4_app_style_review', {
    token: pending.token, decision: 'APPROVED', selectedId: 'custom', selectionDetails,
  });
  await assert.rejects(approve(), /自定义方向/);
  await assert.rejects(approve({ customDirection: '手绘纹理与清晰画布工具' }), /一致/);
  const decision = await approve({ customDirection });
  assert.equal(decision.selectedId, 'custom');
  assert.equal(decision.selectedPresentationId, undefined);
  assert.deepEqual((await card('read_stage4_app_style_review')).selectionDetails, { customDirection });
  assert.equal(gate().metadata.style.description, customDirection);
  assert.equal(gate().metadata.presentation.id, 'editing-canvas');
  assert.equal(gate().metadata.palette, undefined);
});

test('无界面服务沿用原工程流程', async (t) => {
  const { card, gate, repo, workItemPath } = await fixture(t, 'nodejs');
  await assert.rejects(card(SHOW_STAGE4_APP_STYLE_REVIEW), /不处于非游戏 App 基础工程/);
  assert.throws(gate, /没有全局视觉风格审阅/);
  const scope = { projectPath: repo, workItemPath, stageId: 'foundation-engineering' };
  assert.deepEqual((await callAppWorkshopTool('read_workshop_images', scope)).imageGeneration.targets, []);
});

test('阶段 4 同路径修订读取当前文件并沿用待审轮次', async (t) => {
  const { repo, work, workItemPath, proposalPath, proposal, put, card } = await fixture(t);
  const prior = await card();
  await put(proposalPath, { ...proposal, reason: '补充动效和可读性依据。' });
  const target = { projectPath: repo, workItemPath };
  const { reviews } = await callAppWorkshopTool('read_app_workshop_stage', { ...target, stageId: work.stageId });
  const row = reviews.find((item) => item.kind === 'global-style');
  assert.equal(row.recheck, undefined);
  const session = { scope: { view: 'project-workshop.html', projectPath: repo }, snapshot: { current: work } };
  const { snapshot } = await pendingReviewSnapshot(session, { ...target, reviewId: row.id },
    undefined, async (name, args) => ({ structuredContent: await callStage4StyleReviewTool(repo, name, args),
      _meta: { ui: { resourceUri: name } } }));
  assert.equal(snapshot.decision, 'PENDING');
  assert.equal(snapshot.reviewVersion, prior.reviewVersion);
  assert.equal((await card()).historyId, prior.historyId);
  assert.equal(snapshot.reason, '补充动效和可读性依据。');
});
