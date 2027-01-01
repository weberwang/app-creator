import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { STACKS } from '../../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { engineeringInventory } from '../../skills/app-workflow-control/scripts/runtime/deletion-baseline.mjs';
import { previewEdits } from '../../skills/app-workflow-control/scripts/runtime/change-preview.mjs';

/** 每栈提供一组真实文件。只删除目标，消费端保持原样，以验证反查而非仅检查本轮改过的文本。 */
const cases = {
  nodejs: ['src/index.ts', "import './core.js';", 'src/core.ts'],
  expo: ['app.json', '{"expo":{"icon":"./assets/logo.png"}}', 'assets/logo.png'],
  taro: ['src/app.config.ts', "export default {tabBar:{list:[{iconPath:'icons/home.png'}]}}", 'src/icons/home.png'],
  phaser: ['src/play.ts', "this.load.image('hero','assets/player.png');", 'public/assets/player.png'],
  threejs: ['src/main.js', "new GLTFLoader().load('/assets/room.glb');", 'public/assets/room.glb'],
  flutter: ['pubspec.yaml', 'name: demo\nflutter:\n  assets:\n    - assets/home.png\n', 'assets/home.png'],
  esp32: ['main/CMakeLists.txt', 'idf_component_register(SRCS "screen.c")', 'main/screen.c'],
  roblox: ['default.project.json', '{"tree":{"Shared":{"$path":"src/shared.luau"}}}', 'src/shared.luau'],
  cocos: ['assets/scripts/Game.ts', "import './rules';", 'assets/scripts/rules.ts'],
  unity: ['Assets/play.unity', 'm_Sprite: {fileID: 1, guid: 12345678901234567890123456789012, type: 3}', 'Assets/logo.png'],
};

/** 与控制器共用真实工程快照、变更影响分析及验证命令映射，不执行工程脚本。 */
function project(t, stack, initial) {
  const repo = mkdtempSync(join(tmpdir(), 'workshop-project-links-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  /** 修改隔离工程中的指定文件。 */
  function put(path, value) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), value);
  }
  const work = { globalState: 'IMPLEMENTING', stack, workItemType: 'FOUNDATION', workItemId: 'demo', projectId: 'test',
    implementationPackageRef: { path: '.workflow-control/package.json' }, evidenceRoot: '.workflow-control/proof',
    allowedPaths: ['**'], forbiddenPaths: [] };
  const executionUnits = Object.keys(initial).map((path, i) => ({
    unitId: 'task' + i, paths: [path], acceptanceCommands: ['verify-' + i], resultPath: work.evidenceRoot + '/' + i + '.json',
  }));
  const pack = { workItemId: work.workItemId, executionUnits, systemCoverage: {
    modules: executionUnits.map((unit, i) => ({ status: 'implement', moduleId: 'item' + i, dependsOn: [],
      implementationUnitIds: [unit.unitId], verifications: [{ unitId: unit.unitId, command: 'verify-' + i }] })),
  } };
  put(work.implementationPackageRef.path, JSON.stringify(pack));
  for (const [path, value] of Object.entries(initial)) put(path, value);
  const state = { activeBatch: ['task0'], units: executionUnits.map(unit => ({ unitId: unit.unitId, status: 'PENDING' })),
    engineeringInventory: engineeringInventory(repo, work, pack) };
  /** 模拟 status 与 assess-change 对同一编辑现场的只读检查。 */
  const inspect = (detailed = true) => previewEdits(repo, 'work.json', work, () => undefined, { detailed, execution: { pack, state } });
  return { repo, inspect, put };
}

for (const stack of STACKS) {
  test(stack + ' 目标删除后提前提示，恢复后清除，静态引用不扩大实际交付', t => {
    const [source, content, target] = cases[stack];
    const initial = { [source]: content, [target]: '' };
    if (stack === 'unity') initial[target + '.meta'] = 'guid: 12345678901234567890123456789012\n';
    const { repo, inspect, put } = project(t, stack, initial);
    unlinkSync(join(repo, target));
    const quick = inspect(false);
    assert.equal(quick.resourceCheck, 'pending');
    const result = inspect();
    assert.equal(result.incomplete, undefined);
    assert.equal(result.resourceCheck, 'checked');
    assert.deepEqual(result.paths, [target]);
    assert.ok(result.consumers.includes(source), JSON.stringify(result.consumers));
    assert.ok(result.issues.some(issue => issue.path === source && issue.reason.includes(target)), JSON.stringify(result.issues));
    assert.ok(result.verification.commands.includes('verify-0'));
    assert.equal(existsSync(join(repo, target)), false);
    put(target, '');
    assert.equal(inspect().changedCount, 0);
  });
}

test('跨模块反查沿循环引用去重，无关历史错误、凭据及工程脚本都不参与交付', t => {
  const { repo, inspect, put } = project(t, 'nodejs', {
    'src/index.ts': "import './bridge';", 'src/bridge.ts': "export * from './core'; import './index';",
    'src/core.ts': 'export const cost = 1;', 'src/old.ts': "import './already-missing';",
  });
  const marker = join(repo, 'never-run');
  put('src/core.ts', "require('node:fs').writeFileSync(" + JSON.stringify(marker) + ",''); import './.env';");
  const result = inspect();
  assert.deepEqual(result.consumers.sort(), ['src/bridge.ts', 'src/index.ts']);
  assert.deepEqual(result.paths, ['src/core.ts']);
  assert.equal(result.issueCount, 0);
  assert.deepEqual(result.verification.commands.sort(), ['verify-0', 'verify-1', 'verify-2']);
  assert.equal(existsSync(marker), false);
});

test('常规状态预检能在修改服务入口时发现缺项，修正后不重复提示', t => {
  const { inspect, put } = project(t, 'nodejs', { 'package.json': '{}', 'src/index.js': 'export {}' });
  put('package.json', '{"main":"src/missing.js"}');
  const quick = inspect(false);
  assert.equal(quick.resourceCheck, 'pending');
  assert.match(quick.issues[0].reason, /服务入口.*src\/missing.js/);
  put('package.json', '{"main":"src/index.js","bin":{"ctl":"./src/index.js"}}');
  assert.deepEqual(inspect(false).issues, []);
  put('src/index.js', 'import "./missing.js";');
  assert.match(inspect(false).issues[0].reason, /脚本引用.*missing.js/);
});

test('仅文档改动跳过源码扫描，超出读取限制保留未核实状态', t => {
  const { inspect, put } = project(t, 'nodejs', { 'docs/rules.md': 'v1', 'src/index.js': 'export {}' });
  put('docs/rules.md', 'v2');
  assert.equal(inspect().resourceCheck, undefined);
  put('src/index.js', Buffer.from([0, 255, 10]));
  const incomplete = inspect();
  assert.equal(incomplete.resourceCheck, 'incomplete');
  assert.match(incomplete.incomplete, /未检查/);
  assert.equal(incomplete.verification.expanded, true);
});

test('Unity 重导入后回查旧 GUID，重绑场景后风险消失', t => {
  const [scene, data, asset] = cases.unity;
  const old = '12345678901234567890123456789012', next = 'a'.repeat(32);
  const { inspect, put } = project(t, 'unity', {
    [scene]: data, [scene + '.meta']: 'guid: ' + 'b'.repeat(32), [asset]: 'img', [asset + '.meta']: 'guid: ' + old,
  });
  put(asset + '.meta', 'guid: ' + next);
  const changed = inspect();
  assert.ok(changed.issues.some(issue => issue.path === scene && issue.reason.includes('已失效')));
  assert.deepEqual(changed.consumers, [scene]);
  put(scene, data.replace(old, next));
  assert.deepEqual(inspect().issues, []);
  put(asset + '.meta', 'guid: ' + 'b'.repeat(32));
  assert.ok(inspect().issues.some(issue => issue.reason.includes('相同的 Unity GUID')));
});
