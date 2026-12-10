import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { inspectGeneratedFloor } from '../skills/app-3d-modeling/scripts/generated-floor.mjs';

/** 构造带独立主体及底座的真实 GLB 三角网格。 */
function makeGlb(baseWidth, modify = () => {}) {
  const vertices = [];
  const indices = [];
  /** 给每个长方体添加独立顶点与三角面。 */
  function box(width, height, bottom) {
    const first = vertices.length / 3;
    for (const [x, y, z] of [[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1],[-1,1,-1],[1,1,-1],[1,1,1],[-1,1,1]]) {
      vertices.push(x * width / 2, bottom + y * height, z * width / 2);
    }
    for (const i of [0,1,2,0,2,3,4,6,5,4,7,6,0,4,5,0,5,1,1,5,6,1,6,2,2,6,7,2,7,3,3,7,4,3,4,0]) indices.push(first + i);
  }
  box(0.5, 2, 0.1);
  if (baseWidth) box(baseWidth, 0.01, 0);
  const positions = Buffer.alloc(vertices.length * 4);
  vertices.forEach((value, index) => positions.writeFloatLE(value, index * 4));
  const triangles = Buffer.alloc(indices.length * 2);
  indices.forEach((value, index) => triangles.writeUInt16LE(value, index * 2));
  const bin = Buffer.concat([positions, triangles]);
  const data = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length }, { buffer: 0, byteOffset: positions.length, byteLength: triangles.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: vertices.length / 3, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: indices.length, type: 'SCALAR' }] };
  modify(data);
  const encoded = Buffer.from(JSON.stringify(data));
  const json = Buffer.alloc(Math.ceil(encoded.length / 4) * 4, 0x20);
  encoded.copy(json);
  const binary = Buffer.alloc(Math.ceil(bin.length / 4) * 4);
  bin.copy(binary);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + json.length + 8 + binary.length, 8);
  const jhead = Buffer.alloc(8); jhead.writeUInt32LE(json.length, 0); jhead.writeUInt32LE(0x4e4f534a, 4);
  const bhead = Buffer.alloc(8); bhead.writeUInt32LE(binary.length, 0); bhead.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jhead, json, bhead, binary]);
}

test('真实 GLB 的宽薄地面进入候选，报告投影尺寸与面数', () => {
  const report = inspectGeneratedFloor(makeGlb(3));
  assert.equal(report.status, 'REVIEW');
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].triangles, 12);
  assert.equal(report.originalBounds.size[0], 3);
  assert.equal(report.projectedBounds.size[0], 0.5);
});

test('窄底座和单体模型未标候选，宽底座的几何歧义如实报告', () => {
  assert.equal(inspectGeneratedFloor(makeGlb(0.6)).status, 'PASS');
  assert.equal(inspectGeneratedFloor(makeGlb(0)).status, 'PASS');
  const wide = inspectGeneratedFloor(makeGlb(2));
  assert.equal(wide.status, 'REVIEW');
  assert.match(wide.limitations, /宽底座/);
});

test('变换、非默认场景和不支持的 GLB 扩展报告错误', () => {
  assert.throws(() => inspectGeneratedFloor(makeGlb(3, (data) => { data.nodes[0].translation = [0, 1, 0]; })), /变换/);
  assert.throws(() => inspectGeneratedFloor(makeGlb(3, (data) => { data.scenes[0].nodes = []; })), /场景/);
  assert.throws(() => inspectGeneratedFloor(makeGlb(3, (data) => { data.extensionsUsed = ['KHR_draco_mesh_compression']; })), /扩展/);
});

test('命令行只读输入并对无效参数输出 NOT_RUN', () => {
  const directory = mkdtempSync(join(tmpdir(), 'generated-floor-'));
  try {
    const path = join(directory, 'model.glb');
    const source = makeGlb(3);
    writeFileSync(path, source);
    const script = resolve('skills/app-3d-modeling/scripts/generated-floor.mjs');
    const run = spawnSync(process.execPath, [script, path, '--up', 'y'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(run.stdout).status, 'REVIEW');
    assert.deepEqual(readFileSync(path), source);
    const bad = spawnSync(process.execPath, [script, path, '--up', 'invalid'], { encoding: 'utf8' });
    assert.equal(bad.status, 2);
    assert.equal(JSON.parse(bad.stdout).status, 'NOT_RUN');
  } finally {
    const actual = realpathSync(directory);
    assert.equal(dirname(actual), realpathSync(tmpdir()));
    assert.ok(basename(actual).startsWith('generated-floor-'));
    rmSync(actual, { recursive: true, force: true });
  }
});
