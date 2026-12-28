import assert from 'node:assert/strict';
import { join } from 'node:path';
import { callStage4StyleReviewTool } from '../../skills/app-workflow-control/scripts/runtime/stage4-style-review-tools.mjs';
import { uiRecipe, uiInputs } from '../../skills/app-workflow-control/scripts/runtime/global-ui-standards.mjs';
import { frozenReview, put, putJson } from './controller-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';
import { syntheticDesignPng } from './visual-image-fixture.mjs';

/** 测试与卡片一致地按编号选择，故意不依赖图片排列顺序。 */
export function answers(id) {
  return [{ groupId: 'q1', optionIds: [{ 'ui-a': 'o1', 'ui-b': 'o2', 'ui-c': 'o3' }[id]] }];
}

/** 分别经游戏画法卡与应用三轴卡确认方向，共用后续的三张测试图。 */
export async function stage4ArtFixture(t, stack = 'phaser', context) {
  const { repo, work, workPath, save, call } = context ?? await setup(t, { type: 'FOUNDATION', stack, designImageMethod: 'host-tool' });
  const root = context?.root ?? 'approval/';
  const app = ['flutter','expo','taro','esp32'].includes(stack);
  const tokenKey = app ? 'STAGE4_APP_STYLE_REVIEW_TOKENS_DIR' : 'STAGE4_STYLE_REVIEW_TOKENS_DIR';
  const oldTokens = process.env[tokenKey];
  process.env[tokenKey] = join(repo, 'style-tokens');
  t.after(() => {
    if (oldTokens === undefined) delete process.env[tokenKey];
    else process.env[tokenKey] = oldTokens;
  });
  const source = { fileRef: await frozenReview(repo, await put(repo, root + 'reference.md', '世界设定与玩法依据')) };
  const visualResearchRef = await frozenReview(repo, await putJson(repo, root + 'research.json', {
    schemaVersion: '1.0', stack: work.stack, projectId: work.projectId,
    productResearch: Object.fromEntries(['market', 'competitor', 'audience'].map((id) => [id, { finding: '目标清晰', source }])),
    artReferences: [{ source, observation: '背景低饱和', applicability: '突出交互目标' }],
  }));
  const proposalPath = await putJson(repo, root + 'style.json', {
    schemaVersion: '1.0', workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, visualResearchRef,
    ...(app ? { recommendedId: 'platform-native', reason: '使用熟悉的导航',
      recommendedPresentationId: 'task-form-list', presentationReason: '突出当前任务' } : { recommendedId: 'pixel-art', reason: '像素剪影' }),
  });
  const tool = app ? 'stage4_app_style_review' : 'stage4_style_review';
  const style = await callStage4StyleReviewTool(repo, `show_${tool}`, { workItemPath: workPath, proposalPath });
  const confirmed = await callStage4StyleReviewTool(repo, `submit_${tool}`, {
    token: style.token, decision: 'APPROVED', selectedId: style.recommendedId,
  });
  if (app) assert.deepEqual([confirmed.selectedId, confirmed.recommendedPresentationId, confirmed.selectedPaletteId, confirmed.selectedPresentationId],
    ['platform-native', 'task-form-list', undefined, undefined]);
  const images = [];
  for (const index of [1, 2, 3]) {
    const path = await put(repo, root + `sketch-${index}.png`, syntheticDesignPng(`草图${index}`, 24, 24));
    images.push({ id: `sketch-${index}`, title: `草图 ${index}`, image: await frozenReview(repo, path) });
  }
  const sketchPath = root + 'sketches.json';
  const sketch = { stage: '4', kind: 'global-style-sketches', reviewId: 'sketches', title: '风格草图',
    mode: 'select-one', hasCharacters: true, styleDecisionRef: confirmed.decisionRef, items: images };
  const sketchArgs = { workItemPath: workPath, manifestPath: sketchPath };
  /** 使用独立的测试文件验证各图的身份和摘要，不判断显示效果。 */
  async function page(id, title) {
    const path = await put(repo, root + id + '.png', syntheticDesignPng(id, 24, 24));
    return { id, title, description: title + '的项目依据', image: await frozenReview(repo, path) };
  }
  const comparison = { scene: '港口', task: '选择航线', state: '等待出发', data: '航线三条', viewport: '320×480',
    requirements: '选择路线并确认', controls: [
      { id: 'start', role: '确认出发', states: ['常态', '按下'], identity: '船锚' },
      { id: 'ticket', role: '船票', states: ['已持有'], identity: '剪角票根' },
    ] };
  const boards = { stage: '4', kind: 'global-art-boards', reviewId: 'boards', title: '专项设定', mode: 'all',
    uiContext: '同一港口任务，进入航线列表', items: await Promise.all([
      page('environment', '港口原画'), page('ui-c', '航线表'), page('ui-b', '明信片'), page('ui-a', '航海图'),
    ]) };
  for (const item of boards.items.slice(1)) {
    const accent = { 'ui-a': '深蓝扁平', 'ui-b': '明黄浮雕', 'ui-c': '浅绿纸张' }[item.id];
    Object.assign(item, { comparison, styleImageRef: images[0].image, controlIds: ['start', 'ticket'],
      features: { colors: accent, shape: '弧线', material: accent + '质感', edges: '细边', lighting: '右上光',
        icons: '正视', typography: '粗体标题', decoration: '波浪', depth: accent + '层次' } });
  }
  const baseline = { stage: '4', kind: 'global-visual-baseline', reviewId: 'baseline', title: '完整合成稿',
    items: [await page('composite', '启航')] };
  /** 每批清单沿用自己的位置，模拟原卡返修和跨卡来源校验。 */
  async function show(manifest) {
    const manifestPath = root + manifest.reviewId + '.json';
    await save(manifest, manifestPath);
    return call('show_art_review', { workItemPath: workPath, manifestPath });
  }
  /** 按原卡返回的令牌提交，避免测试绕过真实决定的验签。 */
  function submit(card, args = {}) {
    return call('submit_stage5_review', { token: card.token, decision: 'APPROVED', ...args });
  }
  /** 按实际用户选项组装原图、提示和本图依赖，测试只验证绑定。 */
  async function uiManifest(id, artDecisionRef, standards, uiStandardsDecisionRef, suffix = '') {
    const chosen = boards.items.find(item => item.id === id);
    const recipe = uiRecipe({ manifest: boards, decision: { choiceAnswers: answers(id) } }, standards && { manifest: standards });
    const kind = standards ? 'global-visual-baseline' : 'global-ui-standards';
    const uiReference = { id, title: chosen.title, image: chosen.image, styleImageRef: chosen.styleImageRef, features: chosen.features, impact: '所有使用航线的页面' };
    const items = [];
    for (const [i, control] of comparison.controls.entries()) {
      const item = await page((standards ? 'screen-' : 'control-') + control.id + suffix, control.role);
      item.id = (standards ? 'screen-' : 'control-') + control.id;
      if (!standards) item.category = i ? '图标' : '按钮';
      item.controlIds = [control.id];
      const task = { schemaVersion: '1.0', workItemId: work.workItemId, kind, itemId: item.id, imageRef: item.image,
        ...uiInputs(recipe, item.controlIds), prompt: recipe.prompt + '绘制' + item.title,
        checks: { identity: '船锚和票根逐项对应', appearance: '核对表面和图标透视', readability: '数字与底色分开', interaction: '检查热区与叠放' } };
      item.generationRef = await frozenReview(repo, await putJson(repo, root + item.id + suffix + '.task.json', task));
      items.push(item);
    }
    return { stage: '4', kind, reviewId: standards ? 'baseline' : 'standards', title: standards ? '完整合成' : '公共 UI 规范',
      mode: 'all', artDecisionRef, uiReference, items, ...(uiStandardsDecisionRef && { uiStandardsDecisionRef }) };
  }
  /** 走真实卡片取得选中的 UI 方向，测试不判定实际视觉效果。 */
  async function approveUI(id) {
    const selected = await submit(await show(sketch), { selectedId: 'sketch-1' });
    const board = await submit(await show({ ...boards, sketchDecisionRef: selected.decisionRef }), { choiceAnswers: answers(id) });
    const spec = await uiManifest(id, board.decisionRef);
    const standards = await submit(await show(spec));
    const final = await uiManifest(id, board.decisionRef, spec, standards.decisionRef);
    return { board, standards, baseline: await submit(await show(final)), spec, final };
  }
  /** 无 UI 场景仍由用户先确认适用性与环境。 */
  async function withoutUI() {
    const selected = await submit(await show(sketch), { selectedId: 'sketch-1' });
    return submit(await show({ ...boards, uiContext: undefined, uiOmittedReason: '静态演出没有可交互界面',
      items: boards.items.slice(0, 1), sketchDecisionRef: selected.decisionRef }));
  }
  return { repo, work, workPath, save, call, images, sketch, sketchPath, sketchArgs, proposalPath, style,
    boards, baseline, show, submit, page, uiManifest, approveUI, withoutUI };
}
