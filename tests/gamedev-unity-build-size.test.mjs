/** 验证 Unity 构建报告与候选文件身份。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/app-stack-unity/scripts/build-size-report.mjs', import.meta.url));

/** 获取夹具的文件摘要。 */
function digest(value) { return createHash('sha256').update(value).digest('hex'); }

test('以摘要绑定单次完整报告，分别计量报告及文件', t => {
  const root = mkdtempSync(join(tmpdir(), 'unity-size-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const log = 'Build Report\nUncompressed usage by category (Percentages based on user generated assets only):\nTextures  2.0 mb  50.0%\nMeshes  2.0 mb  50.0%\nTotal User Assets  4.0 mb  100.0%\nComplete build size  6.0 mb\nUsed Assets and files from the Resources folder\n 1.0 mb  25.0% Assets/Test.png\n--------------------\n';
  const artifact = 'zip-content';
  const logPath = join(root, 'build.log');
  const artifactPath = join(root, 'game.zip');
  writeFileSync(logPath, log);
  writeFileSync(artifactPath, artifact);
  const args = [script, logPath, digest(log), artifactPath, digest(artifact)];
  const run = () => spawnSync(process.execPath, args, { encoding: 'utf8' });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.artifact.bytes, Buffer.byteLength(artifact));
  assert.equal(report.report.completeBytes, 6 * 1024 * 1024);
  assert.equal(report.report.userAssetsBytes, 4 * 1024 * 1024);
  assert.deepEqual(report.report.categories.map(category => category.name), ['Textures', 'Meshes']);
  assert.equal(report.report.assetDetails, 'AVAILABLE');
  assert.equal(report.report.assets[0].path, 'Assets/Test.png');
  args[4] = '0'.repeat(64);
  assert.equal(run().status, 2);
  args[4] = digest(artifact);
  writeFileSync(artifactPath, '');
  args[4] = digest('');
  assert.equal(run().status, 2);
  writeFileSync(artifactPath, artifact);
  args[4] = digest(artifact);
  const noDetails = 'Build Report\nTextures 2 mb 50%\nComplete build size 4 mb\n--------------------\n';
  writeFileSync(logPath, noDetails);
  args[2] = digest(noDetails);
  assert.equal(JSON.parse(run().stdout).report.assetDetails, 'NOT_AVAILABLE');
  writeFileSync(logPath, `${log}${log}`);
  args[2] = digest(`${log}${log}`);
  assert.equal(run().status, 2);
  writeFileSync(logPath, 'Build Report\nTextures 2 mb 50%\n');
  args[2] = digest('Build Report\nTextures 2 mb 50%\n');
  assert.equal(run().status, 2);
});
