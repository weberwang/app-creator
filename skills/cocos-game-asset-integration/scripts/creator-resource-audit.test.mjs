import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { validateProductionContract } from '../../cocos-domain-contracts/scripts/visual-production-contract.mjs';
import { auditCreatorResources, resourceErrors } from './creator-resource-audit.mjs';
import { assertCreatorResources } from '../../app-workflow-control/scripts/runtime/creator-resource-gate.mjs';
import { resourceProject, planResource } from '../../../tests/control/creator-resource-fixture.mjs';

/** 为每个测试提供相互隔离的导入主资源、子资源及场景引用。 */
function project(t) {
  const { root, put } = resourceProject(t);
  /** 使用可区分的主资源和子资源标识，验证实际引用数组。 */
  function asset(file, uuid, data = []) {
    put(file, data);
    put(file + '.meta', { uuid, subMetas: { frame: { uuid: uuid + '@frame' } } });
    return { __uuid__: uuid };
  }
  /** 脚本只作为源码输入，不执行项目代码。 */
  const script = source => put('assets/scripts/Entry.ts', "import {resources, assetManager, SpriteFrame, Prefab, AudioClip, JsonAsset, instantiate} from 'cc';\n" + source);
  const audit = options => auditCreatorResources(root, options);
  return { root, put, asset, audit, script };
}

/** 单次报告必须保留可定位原因。 */
function rejects(report, pattern) {
  assert.notEqual(report.status, 'PASS');
  assert.match(resourceErrors(report).join('；'), pattern);
}

test('新项目不创建特殊目录，固定图片、弹窗、音效、头像数组和 JSON 保留实际 UUID 引用', t => {
  const f = project(t);
  assert.equal(f.audit({ stage: 'plan' }).status, 'PASS');
  const popup = f.asset('assets/prefabs/dialog.prefab', 'dialog');
  const sfx = f.asset('assets/audio/fx.wav', 'fx');
  const data = f.asset('assets/data/levels.json', 'levels', { levels: [1, 2] });
  const frames = ['button', 'a', 'b'].map(id => {
    f.asset('assets/textures/' + id + '.png', id);
    return { __uuid__: id + '@frame', __expectedType__: 'cc.SpriteFrame' };
  });
  f.put('assets/scenes/main.scene', [{ __type__: 'cc.Sprite', _spriteFrame: frames[0] },
    { popup, sfx, data, avatars: frames.slice(1) }]);
  f.script('instantiate(this.popup); this.audio.playOneShot(this.sfx); this.avatar.spriteFrame = this.avatars[id]; use(this.data.json);');
  const manifest = { assets: ['prefabs/dialog.prefab', 'audio/fx.wav', 'data/levels.json', 'textures/button.png', 'textures/a.png', 'textures/b.png']
    .map(file => ({ runtime_file: 'assets/' + file })) };
  const report = f.audit({ manifest });
  assert.equal(report.status, 'PASS', JSON.stringify(report.issues));
  assert.equal(report.references.length, 6);
  assert.deepEqual(report.calls, []);
  for (const name of ['resources', 'bundles']) assert.equal(existsSync(join(f.root, 'assets', name)), false);
  f.put('assets/scenes/main.scene', [{ popup, sfx, data }]);
  rejects(f.audit({ manifest }), /UUID/);
});

test('正式清单前的区域生产合同也必须命中预先规划的入口', t => {
  const f = project(t);
  const file = 'assets/resources/lobby/card.png';
  const contract = { expected_assets: [{ asset_id: 'card', runtime_file: file }] };
  // 独立检查目录决策，其他视觉字段由生产合同原有的完整用例覆盖。
  const gate = () => validateProductionContract(contract, {}, { projectRoot: f.root })
    .filter(message => message.includes('事前动态加载决策'));
  assert.equal(gate().length, 1);
  planResource(f.root, file, 'lobby/card/spriteFrame');
  assert.deepEqual(gate(), []);
});

test('动态 Prefab 的普通依赖和双用途入口可通过，依赖被迁入 resources 后阻断', t => {
  const f = project(t);
  const file = 'assets/resources/zones/a.prefab';
  const dep = 'assets/textures/zone.png';
  const dependency = f.asset(dep, 'zone');
  const prefab = f.asset(file, 'entry', [{ picture: dependency }]);
  f.put('assets/main.scene', [{ first: prefab }]);
  f.script("resources.load('zones/a', Prefab, done);");
  planResource(f.root, file, 'zones/a', 'Prefab', { dependencies: [dep] });
  const manifest = { assets: [{ runtime_file: file, resource_loading: { method: 'resources.load', decision: 'daily' } }] };
  const report = f.audit({ manifest });
  assert.equal(report.status, 'PASS', JSON.stringify(report.issues));
  assert.deepEqual(report.uses[0].staticConsumers, ['assets/main.scene']);
  f.put('assets/another.scene', [{ unrelated: dependency }]);
  f.put(file, []);
  rejects(f.audit({ manifest }), /当前入口的序列化引用/);
  const misplaced = f.asset('assets/resources/zones/art.png', 'bad');
  f.put(file, [{ picture: dependency, other: misplaced }]);
  rejects(f.audit({ manifest }), /仅有静态引用/);
});

test('独立 Asset Bundle 绑定目录配置、消费脚本、资源类型和清单，不能只声明包名', t => {
  const f = project(t);
  const file = 'assets/bundles/chapter/zone.prefab';
  f.asset(file, 'entry');
  f.put('assets/bundles/chapter.meta', { uuid: 'folder', userData: { isBundle: true, bundleName: 'chapter' } });
  f.script("assetManager.loadBundle('chapter', (err, pack) => pack.load('zone', Prefab, done));");
  rejects(f.audit(), /分包或生命周期/);
  planResource(f.root, file, 'zone', 'Prefab', { method: 'bundle.load', need: 'lifecycle', root: 'assets/bundles/chapter', bundle: 'chapter' });
  const report = f.audit({ manifest: { assets: [{ runtime_file: file, resource_loading: { method: 'bundle.load', decision: 'daily' } }] } });
  assert.equal(report.status, 'PASS', JSON.stringify(report.issues));
  f.script("assetManager.loadBundle('chapter', (err, pack) => pack.load('zone', AudioClip, done));");
  rejects(f.audit(), /实际加载调用/);
});

test('只有静态引用、无消费者、仅有声明、仅预加载查询和无依据的后补调用均不能放行', t => {
  const f = project(t);
  const file = 'assets/resources/bad.png';
  const ref = f.asset(file, 'bad');
  rejects(f.audit(), /没有有效消费者/);
  f.put('assets/dialog.prefab', [{ icon: ref }]);
  rejects(f.audit(), /仅有静态/);
  f.script("resources.load('bad/spriteFrame', SpriteFrame, done);");
  const manifest = { assets: [{ runtime_outputs: [file], resource_loading: { method: 'resources.load' } }] };
  rejects(f.audit({ manifest }), /决策/);
  for (const reason of ['实现方便', '统一管理', '便于扩展', '运行时需要', '配置驱动', '根据 ID 查找', '减少编辑器操作', '项目已经存在 resources 目录']) {
    planResource(f.root, file, 'bad/spriteFrame', 'SpriteFrame', { reason });
    rejects(f.audit(), /具体的 reason/);
  }
  planResource(f.root, file, 'bad/spriteFrame');
  f.script("resources.preload('bad/spriteFrame', SpriteFrame); resources.get('bad/spriteFrame', SpriteFrame);");
  rejects(f.audit(), /实际加载调用/);
  f.script("function fake() { resources.load('bad/spriteFrame', SpriteFrame, done); }");
  rejects(f.audit(), /实际加载调用/);
  f.script("resources.load('bad/spriteFrame', SpriteFrame, done);");
  f.put('docs/requirements.md', '已改成静态图');
  rejects(f.audit(), /原文不符/);
});

test('动态映射与跨文件封装能追踪，未知键保持待核实且不会移动文件', t => {
  const f = project(t);
  const file = 'assets/resources/actors/hero.png';
  f.asset(file, 'hero');
  planResource(f.root, file, 'actors/hero/spriteFrame');
  f.put('assets/scripts/Loader.ts', "import { resources } from 'cc'; export const pull = (name, type) => resources.load('actors/' + name, type, done);");
  f.script("import { pull } from './Loader'; const map = { hero: 'hero' }; pull(map.hero + '/spriteFrame', SpriteFrame);");
  assert.equal(f.audit().status, 'PASS');
  f.put(file + '.meta', { importer: 'image', uuid: 'hero', subMetas: {} });
  rejects(f.audit(), /实际导入类型或子资源/);
  f.put(file + '.meta', { importer: 'image', uuid: 'hero', subMetas: { frame: { importer: 'sprite-frame', uuid: 'hero@frame' } } });
  assert.equal(f.audit().status, 'PASS');
  f.script("import { pull } from './Loader'; pull(remote.key, SpriteFrame);");
  const report = f.audit();
  assert.equal(report.status, 'PENDING', JSON.stringify(report.issues));
  assert.ok(existsSync(join(f.root, file)));
});

test('整目录加载必须逐一绑定已规划的实际入口，不把整棵目录自动视为合规', t => {
  const f = project(t);
  const file = 'assets/resources/voices/hello.wav';
  f.asset(file, 'hello');
  f.script("resources.loadDir('voices', AudioClip, done);");
  planResource(f.root, file, 'voices', 'AudioClip', { method: 'resources.loadDir', need: 'directory' });
  assert.equal(f.audit().status, 'PASS');
  f.asset('assets/resources/voices/unknown.wav', 'unknown');
  rejects(f.audit(), /缺少独立/);
});

test('导入器统一输出必须阻断，旧目录不授权新增静态图，其他工作项历史问题单列', t => {
  const f = project(t);
  f.put('tools/import.ts', "const outputRoot = 'assets/resources';");
  f.asset('assets/resources/old.png', 'old');
  const file = 'assets/resources/new.png';
  f.put('assets/main.scene', [{ icon: f.asset(file, 'new') }]);
  const report = f.audit();
  assert.equal(report.status, 'BLOCKED');
  assert.ok(report.issues.some(row => row.file === 'tools/import.ts'));
  const active = f.audit({ scope: path => path === file });
  assert.ok(active.issues.some(row => row.file.endsWith('old.png') && !row.blocking));
  rejects(active, /new.png/);
});

test('真实同步工程门要求事前冻结计划和依据，后补加载代码不生效，其他栈不受影响', t => {
  const f = project(t);
  const file = 'assets/resources/zone.prefab';
  const work = { workItemId: 'zone', stack: 'cocos', implementationPackageRef: { path: 'plan.json' } };
  const unit = { unitId: 'zone', sequence: 1, paths: [file, 'assets/scripts/Entry.ts'], resultPath: 'evidence/result.json' };
  const module = { implementationUnitIds: ['zone'], designRefs: [] };
  const pack = { executionUnits: [unit], systemCoverage: { modules: [module] } };
  assert.doesNotThrow(() => assertCreatorResources(f.root, { stack: 'phaser' }, pack, 'verify'));
  assert.throws(() => assertCreatorResources(f.root, work, pack, 'plan'), /预先授权/);
  const { ref, requirements } = planResource(f.root, file, 'zone', 'Prefab');
  f.script("resources.load('zone', Prefab, done);");
  f.asset(file, 'zone');
  // 验收阶段从实际单元结果回读资源，不能用预先列出的路径代替产物。
  f.put(unit.resultPath, { schemaVersion: '1.0', workItemId: work.workItemId, stack: work.stack,
    implementationPackageRef: work.implementationPackageRef.path, unitId: unit.unitId,
    sequence: unit.sequence, status: 'PASS', exitCode: 0, files: [...unit.paths, file + '.meta'] });
  assert.throws(() => assertCreatorResources(f.root, work, pack, 'verify'), /冻结/);
  pack.systemCoverage.requirementsRef = requirements;
  module.designRefs.push(ref);
  assert.doesNotThrow(() => assertCreatorResources(f.root, work, pack, 'plan'));
  assert.doesNotThrow(() => assertCreatorResources(f.root, work, pack, 'verify'));
  f.script("resources.load('other', Prefab, done);");
  assert.throws(() => assertCreatorResources(f.root, work, pack, 'verify'), /实际加载调用/);
});
