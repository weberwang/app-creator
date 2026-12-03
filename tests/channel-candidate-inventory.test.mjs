/** 验证发行候选清点会拒绝缺失、空入口及越界路径。 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { installSkills } from '../packages/installer/install-project-skills.mjs';
import { inventoryCandidate } from '../skills/app-release/scripts/channel-candidate-inventory.mjs';
import { checkSteamVdf } from '../skills/app-release/scripts/steam-vdf-preflight.mjs';

test('只读清点真实候选并核对多个入口', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'channel-inventory-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'web'));
  writeFileSync(join(root, 'Game.exe'), 'candidate');
  writeFileSync(join(root, 'web', 'index.html'), 'html');
  writeFileSync(join(root, 'empty'), '');
  const result = inventoryCandidate(root, ['Game.exe', 'web/index.html']);
  assert.deepEqual(result.files.map((file) => file.path), ['Game.exe', 'empty', 'web/index.html']);
  assert.equal(result.totalBytes, 13);
  assert.throws(() => inventoryCandidate(root, ['missing.exe']), /不存在或为空/);
  assert.throws(() => inventoryCandidate(root, ['empty']), /不存在或为空/);
  assert.throws(() => inventoryCandidate(root, ['../secret']), /位于候选内/);
  assert.throws(() => inventoryCandidate(root, []), /至少一个入口/);
});

test('Steam 离线预检验证内联和外部 depot 声明', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'steam-preflight-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'content'));
  const file = join(root, 'app.vdf');
  writeFileSync(join(root, 'depot.vdf'), '"DepotBuild" { "DepotID" "102" "FileMapping" { "LocalPath" "*" "DepotPath" "." } }');
  writeFileSync(file, '"AppBuild" { "AppID" "100" "ContentRoot" "content" "Depots" { "101" { "FileMapping" { "LocalPath" "*" "DepotPath" "." } } "102" "depot.vdf" } }');
  assert.equal(checkSteamVdf(file).depots.length, 2);
  writeFileSync(join(root, 'depot.vdf'), '"DepotBuild" { "DepotID" "999" "FileMapping" { "LocalPath" "*" "DepotPath" "." } }');
  assert.throws(() => checkSteamVdf(file), /DepotID 不一致/);
  writeFileSync(file, '"AppBuild" { "AppID" "100" "ContentRoot" "missing" "Depots" { "101" { "FileMapping" { "LocalPath" "*" "DepotPath" "." } } } }');
  assert.throws(() => checkSteamVdf(file));
});

test('离线检查拒绝网络、设备路径和目录联接', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'channel-offline-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, 'target');
  mkdirSync(target);
  writeFileSync(join(target, 'index.html'), 'html');
  const junction = join(root, 'junction');
  symlinkSync(target, junction, 'junction');
  for (const path of ['\\\\unreachable.invalid\\share', '//unreachable.invalid/share', '\\\\?\\C:\\target', '//./C:/target', '\\??\\C:\\target']) {
    assert.throws(() => inventoryCandidate(path, ['index.html']), /离线检查拒绝网络或设备路径/);
    assert.throws(() => checkSteamVdf(path), /离线检查拒绝网络或设备路径/);
  }
  assert.throws(() => inventoryCandidate(junction, ['index.html']), /重解析点/);
  assert.throws(() => checkSteamVdf(join(junction, 'build.vdf')), /重解析点/);
  const file = join(root, 'app.vdf');
  const app = (content) => `"AppBuild" { "AppID" "100" "ContentRoot" "${content}" "Depots" { "101" { "FileMapping" { "LocalPath" "*" "DepotPath" "." } } } }`;
  for (const path of ['\\\\unreachable.invalid\\share', '//unreachable.invalid/share', junction]) {
    writeFileSync(file, app(path));
    assert.throws(() => checkSteamVdf(file), /离线检查拒绝/);
  }
  writeFileSync(file, '"AppBuild" { "AppID" "100" "Depots" { "101" "//unreachable.invalid/depot.vdf" } }');
  assert.throws(() => checkSteamVdf(file), /离线检查拒绝/);
});

test('所选客户端栈安装两个按需发布入口及离线清点工具', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'channel-install-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const stack of ['unity', 'cocos', 'phaser', 'threejs', 'flutter', 'expo']) {
    const project = join(root, stack);
    mkdirSync(project);
    installSkills({ projectRoot: project, stacks: [stack] });
    const skillsRoot = join(project, '.agents', 'skills');
    assert.ok(existsSync(join(skillsRoot, 'app-release/scripts/channel-candidate-inventory.mjs')));
    assert.ok(existsSync(join(skillsRoot, 'app-release/scripts/steam-vdf-preflight.mjs')));
    const manifest = JSON.parse(readFileSync(join(skillsRoot, 'app-release/native-adapters.json'), 'utf8'));
    const { loadNativeMode } = await import(pathToFileURL(join(skillsRoot, 'app-skill-runtime/read-native-mode.mjs')).href);
    const sourceSkill = manifest.adapters[stack][0].sourceSkill;
    const loaded = loadNativeMode({ skillsRoot, stack, capability: 'app-release', sourceSkill });
    for (const channel of ['steam', 'itchio']) {
      const path = `app-release/references/channel-platforms/${channel}.md`;
      assert.equal(loaded.resources.find((item) => item.path === path)?.available, true, `${stack} 缺少 ${channel}`);
      assert.ok(!loaded.documents.some((item) => item.path === path));
    }
  }
});
