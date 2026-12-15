import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateTaro } from '../../skills/app-workflow-control/scripts/runtime/taro-domain-check.mjs';

/** 通过正式 CLI 创建工作项，验证技术栈分类和显示层身份。 */
test('Taro 工作项通过正式入口初始化并拒绝游戏场景', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'taro-init-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const entry = new URL('../../skills/app-workflow-control/scripts/workflow-control.mjs', import.meta.url);
  const run = (type, extra = []) => {
    const args = [fileURLToPath(entry), 'init', '--repo', repo, '--stack', 'taro', '--id', type.toLowerCase(), '--type', type, '--objective', '验证技术栈', ...extra];
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', windowsHide: true });
    const output = result.stdout || result.stderr;
    assert.ok(output, `${type} 入口没有响应：${result.error?.message}`);
    return JSON.parse(output);
  };
  for (const type of ['PROJECT', 'MODULE', 'PAGE', 'DISPLAY_LAYER']) {
    const extra = type === 'DISPLAY_LAYER'
      ? ['--host-id', 'home', '--layer-type', 'popup']
      : type === 'PROJECT' ? ['--design-image-method', 'host-tool', '--project-id', 'project-only'] : [];
    const result = run(type, extra);
    assert.equal(result.status, 'PASS', JSON.stringify(result));
    if (['PAGE', 'DISPLAY_LAYER'].includes(type)) assert.equal(result.metadata.stackProfile, 'Taro');
    if (type === 'PROJECT') {
      const early = run('MODULE', ['--project-id', 'project-only']);
      assert.equal(early.status, 'BLOCKED');
      assert.match(early.blocking.join(' '), /尚未完成/);
    }
  }
  const rejected = run('SCENE');
  assert.equal(rejected.status, 'BLOCKED');
  assert.match(rejected.blocking.join(' '), /SCENE/);
});

/** 在隔离目录生成可核验的阶段证据引用。 */
function fixture(t, platform = 'weapp') {
  const repo = mkdtempSync(join(tmpdir(), 'taro-domain-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const save = (path, value) => {
    const bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    writeFileSync(join(repo, path), bytes);
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
  };
  const identity = (root, ref) => {
    assert.equal(root, repo);
    assert.ok(ref?.path && ref.sha256);
    assert.equal(createHash('sha256').update(readFileSync(join(root, ref.path))).digest('hex'), ref.sha256);
    return ref.path;
  };
  const platformProfileRef = save('platform.json', { schemaVersion: '1.0', platform, taroVersion: '4.0', framework: 'react', buildTool: 'webpack5' });
  const figmaDesignRef = save('figma.json', {});
  const layoutSpecRef = save('layout.json', { schemaVersion: '1.0', objectId: 'screen', platformProfileRef, figmaDesignRef, nodes: [{ id: 'root' }], sourcePath: 'screen.tsx' });
  save('screen.tsx', 'export default Screen');
  const layoutSourceRef = save('screen.snapshot', 'export default Screen');
  const assetManifestRef = save('assets.json', { schemaVersion: '1.0', objectId: 'screen', platformProfileRef, layoutSpecRef, items: [], nativeOnlyReason: '使用原生组件' });
  const doc = { platformProfileRef, figmaDesignRef, layoutSpecRef, layoutSourceRef, assetManifestRef };
  const work = { workItemId: 'home', workItemType: 'PAGE', visual: { objectId: 'screen', candidateId: 'v1', reviews: {} } };
  work.visual.reviews.V2 = save('review-v2.json', { platformProfileRef });
  work.visual.reviews.ASSETS = save('review-v4.json', { assetManifestRef });
  const refs = { platformProfileRef, layoutSpecRef, layoutSourceRef, assetManifestRef };
  const artifactRef = save('artifact.js', 'compiled output');
  const buildLogRef = save('build.log', 'build completed');
  const buildIdentityRef = save('build.json', { schemaVersion: '1.0', platform, buildKind: 'production', sourceRevision: 'commit', ...refs, artifactRef, buildLogRef });
  const runEvidenceRef = save('run.log', '运行状态');
  const interactionEvidenceRef = save('interaction.log', '交互结果');
  const runtime = { schemaVersion: '1.0', workItemId: 'home', objectId: 'screen', candidateId: 'v1', platform, environment: platform === 'weapp' ? 'wechat-devtools' : 'web-browser', buildKind: 'production', ...refs, buildIdentityRef, runEvidenceRef, interactionEvidenceRef };
  doc.runtimeContextRef = save('runtime.json', runtime);
  work.visual.reviews.V3 = save('review-runtime.json', { runtimeContextRef: doc.runtimeContextRef });
  return { repo, save, identity, doc, work, runtime };
}

test('Taro 原生证据逐阶段绑定平台、源码、资源和运行结果', (t) => {
  const { repo, work, doc, identity, save, runtime } = fixture(t);
  for (const stage of ['V2', 'LAYOUT', 'ASSETS', 'V3']) assert.doesNotThrow(() => validateTaro(repo, work, stage, doc, identity));
  const wrongPlatform = save('wrong.json', { ...runtime, platform: 'h5' });
  assert.throws(() => validateTaro(repo, work, 'V3', { ...doc, runtimeContextRef: wrongPlatform }, identity), /平台/);
  const device = save('device.json', { ...runtime, environment: 'wechat-device' });
  assert.throws(() => validateTaro(repo, work, 'V3', { ...doc, runtimeContextRef: device }, identity), /授权/);
  assert.throws(() => validateTaro(repo, work, 'ASSETS', { ...doc, assetManifestRef: undefined }, identity));
  save('screen.tsx', 'changed');
  assert.throws(() => validateTaro(repo, work, 'ASSETS', doc, identity), /快照不一致/);
  assert.doesNotThrow(() => validateTaro(repo, work, 'ASSETS', doc, identity, { historical: true }));
});

test('H5 运行环境、过期确认与构建身份不能混用', (t) => {
  const { repo, work, doc, identity, save, runtime } = fixture(t, 'h5');
  assert.doesNotThrow(() => validateTaro(repo, work, 'V3', doc, identity));
  const wrongEnv = save('wrong-env.json', { ...runtime, environment: 'wechat-devtools' });
  assert.throws(() => validateTaro(repo, work, 'V3', { ...doc, runtimeContextRef: wrongEnv }, identity), /运行环境/);
  const stale = save('stale-review.json', { platformProfileRef: { ...doc.platformProfileRef, sha256: '0'.repeat(64) } });
  assert.throws(() => validateTaro(repo, { ...work, visual: { ...work.visual, reviews: { ...work.visual.reviews, V2: stale } } }, 'V2', doc, identity));
  const differentBuild = save('wrong-build.json', { schemaVersion: '1.0', platform: 'weapp', buildKind: 'production' });
  const badRuntime = save('bad-runtime.json', { ...runtime, buildIdentityRef: differentBuild });
  assert.throws(() => validateTaro(repo, work, 'V3', { ...doc, runtimeContextRef: badRuntime }, identity), /构建身份/);
});
