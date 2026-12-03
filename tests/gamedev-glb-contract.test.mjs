/** 验证声明节点的层级、材质与动画身份回读。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTreeGlb, decodeGlb, encodeGlb } from './fixtures/meshoptimize/tree.mjs';

const script = fileURLToPath(new URL('../skills/app-stack-threejs/scripts/glb-contract.mjs', import.meta.url));

test('检测丢失、重复及层级变化，并拒绝空合同', t => {
  const root = mkdtempSync(join(tmpdir(), 'glb-contract-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { document, binary } = decodeGlb(createTreeGlb());
  document.nodes = [{ name: 'Root', children: [1] }, { name: 'WeaponSocket', mesh: 0 }];
  document.scenes = [{ name: 'Main', nodes: [0] }, { name: 'Alternate', nodes: [0] }];
  document.scene = 0;
  document.animations = [{ name: 'Run' }];
  document.materials[0].name = 'Body';
  const first = join(root, 'before.glb');
  const second = join(root, 'after.glb');
  const contract = join(root, 'contract.json');
  writeFileSync(first, encodeGlb(document, binary));
  writeFileSync(second, encodeGlb(document, binary));
  writeFileSync(contract, JSON.stringify({ nodes: ['WeaponSocket'], animations: ['Run'], materials: ['Body'] }));
  const run = () => spawnSync(process.execPath, [script, first, second, contract], { encoding: 'utf8' });
  assert.equal(run().status, 0);
  document.scenes[0].nodes = [];
  writeFileSync(second, encodeGlb(document, binary));
  assert.equal(run().status, 1);
  writeFileSync(contract, JSON.stringify({ scene: 'Alternate', nodes: ['WeaponSocket'], animations: ['Run'], materials: ['Body'] }));
  assert.equal(run().status, 0);
  writeFileSync(contract, JSON.stringify({ nodes: ['WeaponSocket'], animations: ['Run'], materials: ['Body'] }));
  document.scenes[0].nodes = [0];
  document.nodes[0].children = [];
  writeFileSync(second, encodeGlb(document, binary));
  assert.equal(run().status, 1);
  document.nodes[0].children = [1];
  document.animations.push({ name: 'Run' });
  writeFileSync(second, encodeGlb(document, binary));
  assert.equal(run().status, 1);
  document.animations = [];
  writeFileSync(second, encodeGlb(document, binary));
  assert.equal(run().status, 1);
  writeFileSync(contract, '{}');
  assert.equal(run().status, 1);
});
