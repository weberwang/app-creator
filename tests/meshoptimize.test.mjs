/** 覆盖静态 GLB 减面的输出结构、边界保护和失败事务。 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import sharp from 'sharp';
import { readGlb, writeGlb } from '../skills/app-meshoptimize/scripts/glb.mjs';
import { simplify } from '../skills/app-meshoptimize/scripts/simplify.mjs';
import { createTreeGlb, decodeGlb, encodeGlb } from './fixtures/meshoptimize/tree.mjs';

const CLI = fileURLToPath(new URL('../packages/meshoptimize/cli.mjs', import.meta.url));

/** 每个测试使用独立的临时目录，结束后核实路径再清理。 */
function fixture(t, content = createTreeGlb()) {
  const root = mkdtempSync(join(tmpdir(), 'meshoptimize-test-'));
  t.after(() => {
    const actual = realpathSync(root);
    assert.equal(dirname(actual), realpathSync(tmpdir()));
    assert.ok(basename(actual).startsWith('meshoptimize-test-'));
    rmSync(actual, { recursive: true, force: true });
  });
  const input = join(root, 'tree.glb');
  const out = join(root, 'lods');
  writeFileSync(input, content);
  return { root, input, out };
}

/** 调用 CLI 并收集可供断言的进程状态和诊断。 */
function run(input, out, keep = '100%,50%,20%') {
  const result = spawnSync(process.execPath, [CLI, input, '--keep', keep, '--out', out], { encoding: 'utf8', windowsHide: true });
  assert.ifError(result.error);
  return result;
}

/** 从输出 GLB 独立读取索引，校验每个索引落在顶点范围内。 */
function inspectPrimitive(glb, primitive) {
  const positions = glb.accessor(primitive.attributes.POSITION);
  const uv = glb.accessor(primitive.attributes.TEXCOORD_0);
  const indices = primitive.indices === undefined ? positions.map((_, index) => index) : glb.accessor(primitive.indices).flat();
  assert.equal(uv.length, positions.length);
  assert.equal(indices.length % 3, 0);
  for (const index of indices) assert.ok(Number.isInteger(index) && index >= 0 && index < positions.length);
  for (let i = 0; i < indices.length; i += 3) assert.equal(new Set(indices.slice(i, i + 3)).size, 3);
  return { positions, uv, indices, triangles: indices.length / 3 };
}

/** 追加独立访问器，以生成接缝、压紧属性和非索引的针对性样例。 */
function appendAccessor(state, rows, { type, componentType, normalized = false, stride } = {}) {
  const componentSize = componentType === 5126 ? 4 : componentType === 5123 ? 2 : 1;
  const elementSize = rows[0].length * componentSize;
  const rowSize = stride ?? elementSize;
  const offset = Math.ceil(state.binary.length / 4) * 4;
  const data = Buffer.alloc(rows.length * rowSize);
  rows.forEach((row, rowIndex) => row.forEach((value, componentIndex) => {
    const position = rowIndex * rowSize + componentIndex * componentSize;
    if (componentType === 5126) data.writeFloatLE(value, position);
    else if (componentType === 5123) data.writeUInt16LE(value, position);
    else data.writeUInt8(value, position);
  }));
  state.binary = Buffer.concat([state.binary, Buffer.alloc(offset - state.binary.length), data]);
  const view = { buffer: 0, byteOffset: offset, byteLength: data.length };
  if (stride) view.byteStride = stride;
  const bufferView = state.document.bufferViews.push(view) - 1;
  const accessor = { bufferView, componentType, count: rows.length, type };
  if (normalized) accessor.normalized = true;
  if (type === 'VEC3' && componentType === 5126) {
    accessor.min = [0, 1, 2].map(axis => Math.min(...rows.map(row => row[axis])));
    accessor.max = [0, 1, 2].map(axis => Math.max(...rows.map(row => row[axis])));
  }
  return state.document.accessors.push(accessor) - 1;
}

/** 按给定修改生成独立的 GLB，二进制长度以实际访问器末尾为准。 */
function treeVariant(modify) {
  const { document, binary } = decodeGlb(createTreeGlb());
  const state = { document, binary: Buffer.from(binary) };
  modify(state);
  document.buffers[0].byteLength = state.binary.length;
  return encodeGlb(document, state.binary);
}

test('夹具内嵌 PNG 可由图像解码器读取', async () => {
  const { document, binary } = decodeGlb(createTreeGlb());
  const view = document.bufferViews[document.images[0].bufferView];
  const { data, info } = await sharp(binary.subarray(view.byteOffset, view.byteOffset + view.byteLength)).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 1);
  assert.equal(info.height, 1);
  assert.deepEqual([...data], [80, 110, 45, 255]);
});

test('共享位置的硬边和 UV 接缝在减面写出后仍保持独立', () => {
  const input = treeVariant(state => {
    const primitive = state.document.meshes[0].primitives[1];
    const positions = [[0, 1, 0], [1, 1, 0], [0, 2, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]];
    const uv = [[0, 0], [1, 0], [0, 1], [0.25, 0], [1, 1], [0.25, 1]];
    const normals = [[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 1, 0], [0, 1, 0], [0, 1, 0]];
    primitive.attributes.POSITION = appendAccessor(state, positions, { type: 'VEC3', componentType: 5126 });
    primitive.attributes.TEXCOORD_0 = appendAccessor(state, uv, { type: 'VEC2', componentType: 5126 });
    primitive.attributes.NORMAL = appendAccessor(state, normals, { type: 'VEC3', componentType: 5126 });
    primitive.indices = appendAccessor(state, [[0], [1], [2], [3], [4], [5]], { type: 'SCALAR', componentType: 5123 });
  });
  const asset = readGlb(input);
  const reduced = simplify(asset.primitives, 17);
  const output = decodeGlb(writeGlb(asset, reduced.indices));
  const primitive = output.document.meshes[0].primitives[1];
  const positions = output.accessor(primitive.attributes.POSITION);
  const uv = output.accessor(primitive.attributes.TEXCOORD_0);
  const normals = output.accessor(primitive.attributes.NORMAL);
  for (const position of [[1, 1, 0], [0, 2, 0]]) {
    const matching = positions.flatMap((row, index) => JSON.stringify(row) === JSON.stringify(position) ? [index] : []);
    assert.equal(matching.length, 2);
    assert.notDeepEqual(uv[matching[0]], uv[matching[1]]);
    assert.notDeepEqual(normals[matching[0]], normals[matching[1]]);
  }
});

test('归一化 UBYTE VEC3 顶点色写出为四字节步长并保留原始值', () => {
  const input = treeVariant(state => {
    const primitive = state.document.meshes[0].primitives[0];
    const positions = decodeGlb(createTreeGlb()).accessor(primitive.attributes.POSITION);
    const colors = positions.map(([x, y]) => [Math.round(x * 200), Math.round(y * 200), 173]);
    primitive.attributes.COLOR_0 = appendAccessor(state, colors, { type: 'VEC3', componentType: 5121, normalized: true, stride: 4 });
  });
  const asset = readGlb(input);
  const reduced = simplify(asset.primitives, 17);
  const output = decodeGlb(writeGlb(asset, reduced.indices));
  const primitive = output.document.meshes[0].primitives[0];
  const colorAccessor = output.document.accessors[primitive.attributes.COLOR_0];
  assert.equal(colorAccessor.componentType, 5121);
  assert.equal(colorAccessor.type, 'VEC3');
  assert.equal(colorAccessor.normalized, true);
  assert.equal(output.document.bufferViews[colorAccessor.bufferView].byteStride, 4);
  const positions = output.accessor(primitive.attributes.POSITION);
  const colors = output.accessor(primitive.attributes.COLOR_0);
  assert.deepEqual(colors, positions.map(([x, y]) => [Math.round(x * 200), Math.round(y * 200), 173]));
});

test('非索引展开的网格按完整顶点属性焊接后能够减面', () => {
  const original = decodeGlb(createTreeGlb());
  const originalPrimitive = original.document.meshes[0].primitives[0];
  const indices = original.accessor(originalPrimitive.indices).flat();
  const input = treeVariant(state => {
    const primitive = state.document.meshes[0].primitives[0];
    for (const [name, type] of [['POSITION', 'VEC3'], ['NORMAL', 'VEC3'], ['TEXCOORD_0', 'VEC2']]) {
      const values = original.accessor(originalPrimitive.attributes[name]);
      primitive.attributes[name] = appendAccessor(state, indices.map(index => values[index]), { type, componentType: 5126 });
    }
    delete primitive.indices;
  });
  const asset = readGlb(input);
  assert.equal(asset.primitives[0].positions.length / 3, 25);
  const reduced = simplify(asset.primitives, 17);
  assert.ok(reduced.indices[0].length < indices.length);
  const output = decodeGlb(writeGlb(asset, reduced.indices));
  assert.ok(inspectPrimitive(output, output.document.meshes[0].primitives[0]).triangles < indices.length / 3);
});

test('生成多档 GLB，保留共享节点、材质、贴图和顶点 UV', (t) => {
  const { input, out } = fixture(t);
  const result = run(input, out);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const source = readFileSync(input);
  assert.deepEqual(readFileSync(join(out, 'tree_LOD0.glb')), source);
  const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
  assert.equal(report.sourceTriangles, 34);
  assert.deepEqual(report.levels.map(level => level.keepPercent), [100, 50, 20]);
  assert.equal(report.levels[0].reason, 'original');
  const sourceDoc = decodeGlb(source);
  const sourceParts = sourceDoc.document.meshes[0].primitives.map(primitive => inspectPrimitive(sourceDoc, primitive));
  for (let levelIndex = 0; levelIndex < report.levels.length; levelIndex += 1) {
    const level = report.levels[levelIndex];
    const file = `tree_LOD${levelIndex}.glb`;
    assert.equal(level.file, file);
    const glb = decodeGlb(readFileSync(join(out, file)));
    const document = glb.document;
    assert.deepEqual(document.nodes, sourceDoc.document.nodes);
    assert.deepEqual(document.scenes, sourceDoc.document.scenes);
    assert.deepEqual(document.materials, sourceDoc.document.materials);
    assert.deepEqual(document.textures, sourceDoc.document.textures);
    const imageView = document.bufferViews[document.images[0].bufferView];
    const sourceImageView = sourceDoc.document.bufferViews[sourceDoc.document.images[0].bufferView];
    assert.deepEqual(glb.binary.subarray(imageView.byteOffset, imageView.byteOffset + imageView.byteLength), sourceDoc.binary.subarray(sourceImageView.byteOffset, sourceImageView.byteOffset + sourceImageView.byteLength));
    const primitives = document.meshes[0].primitives;
    assert.deepEqual(primitives.map(primitive => primitive.material), [0, 1]);
    const parts = primitives.map(primitive => inspectPrimitive(glb, primitive));
    assert.equal(parts[1].triangles, 2, '叶片开放边界应得到保护');
    assert.equal(level.actualTriangles, parts.reduce((sum, part) => sum + part.triangles, 0));
    assert.equal(level.primitives.length, 2);
    for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
      const part = parts[partIndex];
      const original = sourceParts[partIndex];
      assert.equal(level.primitives[partIndex].actualTriangles, part.triangles);
      assert.equal(level.primitives[partIndex].sourceTriangles, original.triangles);
      assert.equal(level.primitives[partIndex].material, partIndex);
      // 样例中的端点折叠应保留位置及对应 UV，避免材质接缝错位。
      for (const index of part.indices) {
        const originalIndex = original.positions.findIndex(position => JSON.stringify(position) === JSON.stringify(part.positions[index]));
        assert.notEqual(originalIndex, -1);
        assert.deepEqual(part.uv[index], original.uv[originalIndex]);
      }
    }
  }
  assert.ok(report.levels[1].actualTriangles < 34, '树干应发生减面');
  assert.ok(report.levels[2].actualTriangles > report.levels[2].targetTriangles, '边界约束使极低目标不可达');
  assert.equal(report.levels[2].reason, 'constraints');
});

test('输入索引越界时失败，且不留下部分输出', (t) => {
  const invalid = createTreeGlb((document, binary) => {
    const accessor = document.accessors[document.meshes[0].primitives[0].indices];
    binary.writeUInt16LE(65535, document.bufferViews[accessor.bufferView].byteOffset);
  });
  const { input, out } = fixture(t, invalid);
  const result = run(input, out);
  assert.notEqual(result.status, 0);
  assert.ok(!existsSync(out) || readdirSync(out).length === 0);
});

test('蒙皮输入被拒绝，且不留下部分输出', (t) => {
  const skinned = createTreeGlb(document => {
    document.nodes[1].skin = 0;
    document.skins = [{ joints: [2] }];
  });
  const { input, out } = fixture(t, skinned);
  const result = run(input, out);
  assert.notEqual(result.status, 0);
  assert.ok(!existsSync(out) || readdirSync(out).length === 0);
});

test('坏文件和无效比例均失败且不产生输出', (t) => {
  const { input, out } = fixture(t, Buffer.from('invalid'));
  assert.notEqual(run(input, out).status, 0);
  assert.ok(!existsSync(out) || readdirSync(out).length === 0);
  writeFileSync(input, createTreeGlb());
  assert.notEqual(run(input, out, '100%,101%').status, 0);
  assert.ok(!existsSync(out) || readdirSync(out).length === 0);
});

test('目标文件已存在时不覆盖现有文件或写出其他档位', (t) => {
  const { input, out } = fixture(t);
  mkdirSync(out);
  const existing = join(out, 'tree_LOD1.glb');
  writeFileSync(existing, 'existing');
  const result = run(input, out);
  assert.notEqual(result.status, 0);
  assert.equal(readFileSync(existing, 'utf8'), 'existing');
  assert.deepEqual(readdirSync(out), ['tree_LOD1.glb']);
});
/** 扭曲第二套 UV，使保持几何朝向的折叠也可能反转纹理三角形。 */
function shearedUvGrid() {
  const positions = [];
  const indices = [];
  const regular = [];
  const sheared = [];
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 5; x++) {
      positions.push(x, y, 0);
      regular.push(x / 4, y / 4);
      sheared.push((x + (y === 2 ? 10 : 0)) / 20, y / 5);
      if (x < 4 && y < 4) {
        const a = y * 5 + x;
        indices.push(a, a + 1, a + 5, a + 1, a + 6, a + 5);
      }
    }
  }
  return { positions, indices, texcoords: [regular, sheared] };
}

test('简化保持第二套 UV 的朝向与非零面积', () => {
  const grid = shearedUvGrid();
  const output = simplify([grid], 20);
  assert.ok(output.actualTriangles < 32);
  const uv = grid.texcoords[1];
  const indices = output.indices[0];
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.slice(i, i + 3).map((vertex) => vertex * 2);
    const area = (uv[b] - uv[a]) * (uv[c + 1] - uv[a + 1]) - (uv[b + 1] - uv[a + 1]) * (uv[c] - uv[a]);
    assert.ok(area > 0, '原正向 UV 三角形在减面后必须仍保持正向');
  }
});
