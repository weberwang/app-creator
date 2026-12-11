import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../../skills/app-release/scripts/run-app-store-preflight.mjs', import.meta.url));
const requestId = 'e38587bb-db60-4a01-a07f-6c58913cf628';

/** 用绝对路径启动 Node.js 并清空 PATH，验证预检无需外部解释器。 */
function run(root, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH'));
  return spawnSync(process.execPath, [entry, root, requestId, ...args], { encoding: 'utf8', timeout: 20_000, env: { ...env, PATH: '' } });
}

test('App Store 预检保存实际扫描中的严重发现及受限输入目录', (t) => {
  const root = mkdtempSync(join(tmpdir(), '工坊提审预检-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'iOS 客户端');
  mkdirSync(source);
  writeFileSync(join(source, 'Camera.swift'), 'import AVFoundation\nlet capture = AVCaptureSession()\n');

  const result = run(root, '--source', 'iOS 客户端');
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.evidencePath, `.workflow-control/platform-release/preflight/${requestId}.json`);
  const report = JSON.parse(readFileSync(join(root, output.evidencePath), 'utf8'));
  assert.equal(report.requestId, requestId);
  assert.deepEqual(report.tool, { name: 'app-store-preflight', version: '1.0.0' });
  assert.equal(report.source, 'iOS 客户端');
  assert.equal(report.scannerExitCode, 2);
  assert.deepEqual(report.summary, output.summary);
  assert.ok(report.findings.some(({ ruleId, file }) => ruleId === 'IOS-PLIST-001' && file === 'Camera.swift'));
  assert.ok(report.manualChecks.length > 0);
});

test('App Store 预检拒绝项目外扫描路径', (t) => {
  const root = mkdtempSync(join(tmpdir(), '工坊预检边界-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = run(root, '--source', '../other-project');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /不能包含/u);
  assert.equal(result.stdout, '');
});

test('App Store 预检识别二进制 plist、调试分支和本地商店元数据', (t) => {
  const root = mkdtempSync(join(tmpdir(), '工坊预检元数据-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // 二进制 Info.plist 含相机用途、启动配置和可合法出现的负整数。
  const binaryPlist = 'YnBsaXN0MDDVAQIDBAUGBwgJClxDRkJ1bmRsZU5hbWVfEB1JVFNBcHBVc2VzTm9uRXhlbXB0RW5jcnlwdGlvbl8QGE5TQ2FtZXJhVXNhZ2VEZXNjcmlwdGlvbltPdGhlck51bWJlcl5VSUxhdW5jaFNjcmVlblREZW1vCF8QH1NjYW4gcmVjZWlwdHMgd2l0aCB5b3VyIGNhbWVyYS4T/////////+rQCBMgQFtndnt8nqcAAAAAAAABAQAAAAAAAAALAAAAAAAAAAAAAAAAAAAAqA==';
  writeFileSync(join(root, 'Info.plist'), Buffer.from(binaryPlist, 'base64'));
  writeFileSync(join(root, 'Camera.swift'), 'import AVFoundation\n#if DEBUG\nlet local = "http://localhost:3000"\n#endif\nlet camera = AVCaptureSession()\n');
  const metadata = join(root, 'fastlane', 'metadata', 'en-US');
  mkdirSync(metadata, { recursive: true });
  writeFileSync(join(metadata, 'name.txt'), 'A'.repeat(31));
  writeFileSync(join(metadata, 'privacy_url.txt'), 'https://demo-app.invalid/privacy');
  writeFileSync(join(metadata, 'support_url.txt'), 'https://demo-app.invalid/support');

  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  const { evidencePath } = JSON.parse(result.stdout);
  const report = JSON.parse(readFileSync(join(root, evidencePath), 'utf8'));
  assert.equal(report.scannerExitCode, 0);
  assert.deepEqual(report.stacks, ['ios-native']);
  assert.deepEqual(report.findings.map(({ ruleId, file }) => [ruleId, file]), [['IOS-META-001', 'fastlane/metadata/en-US/name.txt']]);
});
