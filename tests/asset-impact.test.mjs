/** 验证素材影响从当前文件与显式依赖计算，保持其他资产和历史文件不变。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import test from 'node:test';

const CLI = fileURLToPath(new URL('../skills/app-domain-toolkit/scripts/verification/asset-impact.mjs', import.meta.url));

/** 创建独立项目，在验证绝对路径与专用前缀后清理。 */
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'asset-impact-test-'));
  t.after(() => {
    const actual = realpathSync(root);
    assert.equal(dirname(actual), realpathSync(tmpdir()));
    assert.ok(basename(actual).startsWith('asset-impact-test-'));
    rmSync(actual, { recursive: true, force: true });
  });
  return root;
}

/** 模拟正式文件并返回其冻结时的 SHA-256。 */
function put(root, path, content) {
  const destination = join(root, path);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, content);
  return createHash('sha256').update(content).digest('hex');
}

/** 创建使用现有文件身份形状的临时投影节点。 */
function node(root, id, kind, path, dependencies = []) {
  return { id, kind, path, sha256: put(root, path, id), dependsOn: dependencies };
}

/** 调用正式 CLI 并读取结构化退出状态。 */
function run(root, projection) {
  put(root, 'tmp/impact.json', JSON.stringify(projection));
  const result = spawnSync(process.execPath, [CLI, '--repo', root, '--projection', 'tmp/impact.json'], {
    encoding: 'utf8', windowsHide: true,
  });
  assert.ifError(result.error);
  return { code: result.status, body: JSON.parse(result.stdout) };
}

/** 从报告取指定节点，减少测试依赖输出排序。 */
function resultNode(report, id) {
  const item = report.nodes.find((entry) => entry.id === id);
  assert.ok(item, `缺少 ${id} 结果`);
  return item;
}

test('参考图修改后传播到模型、动作与共享消费者，独立素材保持不受影响', (t) => {
  const root = fixture(t);
  const reference = node(root, 'reference', 'reference', 'art/reference.png');
  const model = node(root, 'model', 'asset', 'assets/model.glb', ['reference']);
  const animation = node(root, 'animation', 'asset', 'assets/walk.glb', ['model']);
  const scene = node(root, 'scene', 'consumer', 'src/scene.js', ['animation', 'model']);
  const menu = node(root, 'menu', 'consumer', 'src/menu.js', ['model']);
  const unrelated = node(root, 'tree', 'asset', 'assets/tree.glb');
  const projection = { nodes: [scene, animation, reference, unrelated, model, menu] };
  const frozen = readFileSync(join(root, 'assets/model.glb'));
  let output = run(root, projection);
  assert.equal(output.code, 0);
  assert.equal(output.body.status, 'PASS');
  put(root, 'art/reference.png', 'same-id-new-version');
  output = run(root, projection);
  assert.equal(output.code, 1);
  assert.equal(output.body.status, 'IMPACTED');
  assert.equal(resultNode(output.body, 'reference').file.state, 'changed');
  assert.equal(resultNode(output.body, 'tree').status, 'UNCHANGED');
  assert.deepEqual(resultNode(output.body, 'scene').causes[0].chain, ['reference', 'model', 'animation', 'scene']);
  assert.deepEqual(resultNode(output.body, 'menu').causes[0].chain, ['reference', 'model', 'menu']);
  assert.deepEqual(readFileSync(join(root, 'assets/model.glb')), frozen);
});

test('缺失文件及本期明确变化独立形成原因并传播到消费者', (t) => {
  const root = fixture(t);
  const projection = {
    nodes: [
      node(root, 'model', 'asset', 'assets/model.glb'),
      node(root, 'animation', 'asset', 'assets/animation.glb', ['model']),
      node(root, 'scene', 'consumer', 'scene/main.js', ['model', 'animation']),
    ],
    changed: [{ id: 'animation', reason: '本期动作状态约定已变更' }],
  };
  unlinkSync(join(root, 'assets/model.glb'));
  const { code, body } = run(root, projection);
  assert.equal(code, 1);
  assert.deepEqual(resultNode(body, 'model').file, {
    state: 'missing', reason: '已记录的本地文件不存在', path: 'assets/model.glb',
  });
  const causes = resultNode(body, 'scene').causes;
  assert.deepEqual(causes.map((cause) => cause.source).sort(), ['animation', 'model']);
  assert.equal(causes.find((cause) => cause.source === 'animation').reason, '本期动作状态约定已变更');
});

test('未映射与远程来源沿依赖保留待核实且不暴露远程凭据', (t) => {
  const root = fixture(t);
  const projection = {
    nodes: [
      { id: 'reference', kind: 'reference', unverified: true, dependsOn: [] },
      { id: 'remote', kind: 'asset', path: 'https://example.test/model?token=secret', sha256: 'a'.repeat(64), dependsOn: [] },
      node(root, 'scene', 'consumer', 'scene/main.js', ['reference', 'remote']),
    ],
  };
  const { code, body } = run(root, projection);
  assert.equal(code, 2);
  assert.equal(body.status, 'NOT_RUN');
  assert.equal(resultNode(body, 'scene').status, 'NOT_RUN');
  assert.equal(resultNode(body, 'scene').causes.length, 2);
  assert.doesNotMatch(JSON.stringify(body), /token=secret/);
  assert.match(body.limitations.join(' '), /动态加载/);
});

test('拒绝重复身份、未知依赖、重复依赖与循环，错误保留问题路径', (t) => {
  const root = fixture(t);
  const a = node(root, 'a', 'asset', 'assets/a', []);
  const b = node(root, 'b', 'asset', 'assets/b', ['a']);
  for (const [projection, error] of [
    [{ nodes: [a, a] }, /节点 id 重复：a/],
    [{ nodes: [{ ...a, dependsOn: ['missing'] }] }, /a 引用未知依赖：missing/],
    [{ nodes: [a, { ...b, dependsOn: ['a', 'a'] }] }, /重复依赖/],
    [{ nodes: [{ ...a, dependsOn: ['b'] }, b] }, /依赖循环：a → b → a/],
    [{ nodes: [a], changed: [{ id: 'missing', reason: '修改' }] }, /未知节点/],
    [{ nodes: [{ ...a, dependsOn: ['a'] }] }, /依赖循环：a → a/],
  ]) {
    const result = run(root, projection);
    assert.equal(result.code, 1);
    assert.equal(result.body.status, 'ERROR');
    assert.match(result.body.error, error);
  }
});

test('拒绝越界路径及通过符号链接读取文件', (t) => {
  const root = fixture(t);
  const a = node(root, 'a', 'asset', 'assets/a');
  for (const path of ['../outside', '.git/config', 'C:/outside']) {
    const result = run(root, { nodes: [{ ...a, path }] });
    assert.equal(result.body.status, 'ERROR', path);
  }
  try {
    symlinkSync(join(root, 'assets'), join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return t.skip('当前环境不支持创建符号链接');
    throw error;
  }
  const result = run(root, { nodes: [{ ...a, path: 'linked/a' }] });
  assert.equal(result.body.status, 'ERROR');
  assert.match(result.body.error, /符号链接|Junction|父级不是目录/);
});

test('导入模块不读取项目，缺少参数返回可解析的失败', async () => {
  const module = await import('../skills/app-domain-toolkit/scripts/verification/asset-impact.mjs');
  assert.equal(typeof module.inspectAssetImpact, 'function');
  const result = spawnSync(process.execPath, [CLI], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).status, 'ERROR');
});
