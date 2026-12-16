import assert from 'node:assert/strict';
import test from 'node:test';
import { freezeReviewContent } from '../../skills/app-workflow-control/scripts/runtime/workshop-history-content.mjs';
import { setup } from './stage5-review-fixture.mjs';

test('V1 清单夹带对照和同名图片不能越权获取 V4 视图', async (t) => {
  const { call, save, manifest } = await setup(t);
  const item = manifest.items[0];
  await save({ comparison: { views: [{ id: item.id, label: '实际运行画面', image: item.image }] } });
  const card = await call('show_stage5_review');
  assert.equal(card.comparison, undefined);
  const args = { token: card.token, itemId: item.id };
  assert.equal(call('read_stage5_review_image', args).mimeType, 'image/png');
  assert.throws(() => call('read_stage5_review_image', { ...args, source: 'comparison' }), /没有图片/);
  assert.throws(() => call('read_stage5_review_image', { ...args, source: 'comparison', path: item.image.path }), /视图标识/);
  assert.throws(() => call('read_stage5_review_image', { ...args, source: 'unknown' }), /没有图片/);
});

test('历史只保留当轮公开对照信息，失效令牌不回退到清单路径，旧终审不补图', async () => {
  const original = { kind: 'runtime-acceptance', stage: 'V4', title: '终审', items: [] };
  const old = await freezeReviewContent('.', original, assert.fail);
  assert.deepEqual(old, { content: original, assets: [] });
  const comparison = {
    stateId: 'playing', viewport: { width: 600, height: 800 },
    views: ['master', 'assembled', 'runtime'].map(id => ({ id, label: id })),
    components: [{ id: 'pet', name: '猫咪', groupId: 'board', bounds: { x: 10, y: 10, width: 60, height: 60 } }],
  };
  const { content, assets } = await freezeReviewContent('.', {
    ...original, comparison: { ...comparison, views: comparison.views.map(view => ({
      ...view, image: { path: 'forbidden.png', sha256: '1'.repeat(64) },
    })) },
  }, assert.fail);
  assert.deepEqual(assets, []);
  assert.deepEqual(content.comparison, comparison);
  assert.equal(content.unavailable.length, 3);
  assert.doesNotMatch(JSON.stringify(content), /forbidden|sha256/);
});
