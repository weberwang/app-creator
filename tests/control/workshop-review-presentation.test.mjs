import assert from 'node:assert/strict';
import { Script } from 'node:vm';
import test from 'node:test';
import { appWorkshopResources, PROJECT_WORKSHOP_UI, readAppWorkshopResource } from '../../skills/app-workflow-control/scripts/runtime/app-workshop-tools.mjs';
import { V4_ASSET_UI } from '../../skills/app-workflow-control/scripts/runtime/stage5-review-tools.mjs';
import { workshopResourceUri } from '../../skills/app-workflow-control/scripts/runtime/workshop-ui.mjs';

/** 独立组件、卡内编辑器与 Codex 的窗口能力不同，图解与表单不应取决于聊天插件是否启用。 */
const hosts = [
  ['独立组件', {}],
  ['卡内编辑器', { sharedCardClient: true }],
  ['Codex', { codexPreview: true }],
];

test('每种资源均使用新缓存地址，旧版总览和卡片无法混用', async () => {
  assert.equal(new Set(appWorkshopResources.map(({ uri }) => uri)).size, appWorkshopResources.length);
  for (const { uri } of appWorkshopResources) {
    assert.equal(uri, workshopResourceUri(uri.split('/').at(-1)));
    assert.ok(uri.startsWith('ui://app-workshop/v5/'));
    await assert.rejects(readAppWorkshopResource(uri.replace('/v5/', '/v4/')), /未知/u);
  }
});

for (const [label, options] of hosts) {
  test(label + ' 每种卡共享一次图解、布局和原文组件，操作权限由父级提供', async () => {
    for (const { uri, name } of appWorkshopResources) {
      // 正式资产页使用与阶段 5 相同的模板，离线模型包在插件的构建测试中另行验证。
      if (uri === V4_ASSET_UI.resourceUri) continue;
      const { contents: [page] } = await readAppWorkshopResource(uri, options);
      assert.equal(page.uri, uri);
      const html = page.text;
      assert.equal((html.match(/window\.workshopViewer = /gu) || []).length, 1, name);
      assert.match(html, /dialog\.workshop-viewer/u, name);
      assert.equal((html.match(/window\.workshopReviewVisual = /gu) || []).length, 1, name);
      assert.equal((html.match(/window\.workshopReviewGuide = /gu) || []).length, 1, name);
      assert.equal(html.includes('window.workshopReviewShell = '), uri === PROJECT_WORKSHOP_UI.resourceUri, name);
      assert.match(html, /class="workshop-review-surface"/u, name);
      assert.match(html, /\.workshop-visual-tree /u, name);
      assert.match(html, /\.workshop-detail-summary/u, name);
      assert.match(html, /@container \(min-width: 38rem\)/u, name);
      assert.match(html, /@media \(pointer: coarse\)/u, name);
      assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=|<script\s+type="module"|<link\s+rel="stylesheet"/iu, name);
      assert.equal(html.includes('window.workshopCardClient = '), Boolean(options.codexPreview || options.sharedCardClient), name);
      // 同一卡片中的脚本共享全局作用域，检查新组件不会与任何专项卡重复声明。
      const code = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)].map((match) => match[1]).join('\n;\n');
      assert.doesNotThrow(() => new Script('((document,window) => {\n' + code + '\n});'), name);
      if (uri === PROJECT_WORKSHOP_UI.resourceUri) {
        assert.match(html, /确认重置草稿/u);
        assert.match(html, /preview_app_workshop_review_reset/u);
        assert.match(html, /apply_app_workshop_review_reset/u);
      }
    }
  });
}
