import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { encodePng, verifyWorkflowBundle } from '../../skills/app-domain-toolkit/scripts/animation/atlas-editor/workflow.mjs';
import {
  animationCardState, exportV4Animation, loadV4Animation, normalizeV4Animation,
  readV4AnimationFrame, verifyV4AnimationExport,
} from '../../skills/app-workflow-control/scripts/runtime/v4-frame-animation.mjs';

/** 计算工作项中约定的裸 SHA-256。 */
function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 生成含可辨别像素和透明边的帧。 */
function pixels(seed) {
  const data = new Uint8Array(8 * 8 * 4);
  for (let y = 2; y < 5; y += 1) {
    for (let x = 1; x < 6; x += 1) {
      data.set([seed, x, y, 255], (y * 8 + x) * 4);
    }
  }
  return data;
}

/** 构造隔离来源和审阅身份，测试无需启动编辑器服务。 */
async function fixture(t, target = 'threejs') {
  const repo = await mkdtemp(join(tmpdir(), 'v4-card-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  await mkdir(join(repo, 'sources'));
  await mkdir(join(repo, 'exports'));
  const frames = [];
  for (let index = 0; index < 3; index += 1) {
    const path = `sources/${index}.png`;
    const bytes = await encodePng({ width: 8, height: 8, data: pixels(30 + index) });
    await writeFile(join(repo, path), bytes);
    frames.push({ file: path, sha256: `sha256:${hash(bytes)}` });
  }
  const source = Buffer.from(JSON.stringify({ schema: 'frame-atlas-source/1', name: 'walk',
    fps: 12, loop: true, canvas: { width: 8, height: 8 }, anchor: { x: 4, y: 7 }, frames }));
  await writeFile(join(repo, 'source.json'), source);
  const manifest = Buffer.from('当前审阅清单');
  await writeFile(join(repo, 'manifest.json'), manifest);
  const declaration = { sourceKind: 'source', source: { path: 'source.json', sha256: hash(source) }, target };
  const context = { workItemId: 'sample', manifestRef: { path: 'manifest.json', sha256: hash(manifest) }, generation: 'current' };
  return { repo, declaration, context };
}

test('选帧排序、逐帧位移、裁透明和适配器均随导出复建', async (t) => {
  const { repo, declaration, context } = await fixture(t);
  const workflow = await loadV4Animation(repo, declaration);
  const card = animationCardState(workflow);
  assert.equal(card.frames.length, 3);
  assert.equal(card.rotationSupported, true);
  assert.equal((await readV4AnimationFrame(workflow, 'frame-1')).mimeType, 'image/png');
  const result = await exportV4Animation(repo, workflow, {
    frames: [{ id: 'frame-2', x: -2, y: 4 }, { id: 'frame-0', x: 1, y: 0 }], allowRotation: false,
  }, 'exports/walk', context);
  assert.equal(result.frameCount, 2);
  assert.equal(result.rotatedCount, 0);
  assert.ok(result.files.some(({ path }) => path.includes('/adapter/threejs/frame-atlas.mjs')));
  const manifest = JSON.parse(await readFile(join(repo, 'exports/walk/animation.json'), 'utf8'));
  assert.deepEqual(manifest.frames.map(({ id }) => id), ['frame-2', 'frame-0']);
  assert.deepEqual(manifest.frames[0].offset, { x: -2, y: 4 });
  assert.deepEqual(manifest.frames[0].trimRect, { x: 1, y: 2, width: 5, height: 3 });
  assert.deepEqual(await verifyV4AnimationExport(repo, result.exportRef, context), result);
  await assert.rejects(verifyV4AnimationExport(repo, result.exportRef, { ...context, generation: 'old' }), /当前审阅不匹配/);
  const project = JSON.parse(await readFile(join(repo, 'exports/walk/project.json'), 'utf8'));
  await verifyWorkflowBundle(workflow, project, join(repo, 'exports/walk/animation.json'), repo);
  await assert.rejects(verifyWorkflowBundle(workflow, {
    ...project, settings: { ...project.settings, target: 'phaser' },
  }, join(repo, 'exports/walk/animation.json'), repo), /目标引擎/);
  await assert.rejects(exportV4Animation(repo, workflow, { frames: [{ id: 'frame-1', x: 0, y: 0 }] },
    'exports/walk', context), /已存在/);
  await writeFile(join(repo, 'exports/walk/adapter/threejs/frame-atlas.mjs'), 'changed');
  await assert.rejects(verifyV4AnimationExport(repo, result.exportRef, context), /内容已变化/);
});

test('来源变化、审阅身份不符和不支持旋转时阻断导出', async (t) => {
  const { repo, declaration, context } = await fixture(t, 'phaser');
  const workflow = await loadV4Animation(repo, declaration);
  assert.equal(animationCardState(workflow).rotationSupported, false);
  await assert.rejects(exportV4Animation(repo, workflow, {
    frames: [{ id: 'frame-0', x: 0, y: 0 }], allowRotation: true,
  }, 'exports/no', context), /不支持图集旋转/);
  await assert.rejects(exportV4Animation(repo, workflow, { frames: [] }, 'exports/no', context), /至少一个有效帧/);
  await assert.rejects(exportV4Animation(repo, workflow, { frames: [
    { id: 'frame-0', x: 0, y: 0 }, { id: 'frame-0', x: 0, y: 0 },
  ] }, 'exports/no', context), /帧标识/);
  await writeFile(join(repo, 'sources/0.png'), 'changed');
  await assert.rejects(exportV4Animation(repo, workflow, { frames: [{ id: 'frame-0', x: 0, y: 0 }] },
    'exports/no', context), /SHA-256/);
  assert.throws(() => normalizeV4Animation({ ...declaration, sheet: { path: 'x', sha256: 'a'.repeat(64) } }), /不能指定图集/);
});
