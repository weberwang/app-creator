#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readGlb } from '../../app-meshoptimize/scripts/glb.mjs';

/** 求顶点集合的轴对齐包围盒。 */
function bounds(points) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const point of points) for (let axis = 0; axis < 3; axis += 1) {
    min[axis] = Math.min(min[axis], point[axis]);
    max[axis] = Math.max(max[axis], point[axis]);
  }
  return { min, max, size: max.map((value, axis) => value - min[axis]) };
}

/** 把各图元共享坐标的三角面分组成连通组件。 */
function components(primitives) {
  const faces = [];
  const byPosition = new Map();
  const parent = [];
  /** 路径压缩使大模型中共享顶点的归并接近线性。 */
  function root(index) {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  }
  for (const primitive of primitives) {
    for (let start = 0; start < primitive.indices.length; start += 3) {
      const points = Array.from({ length: 3 }, (_, corner) => {
        const offset = primitive.indices[start + corner] * 3;
        return Array.from(primitive.positions.subarray(offset, offset + 3));
      });
      const face = faces.length;
      faces.push(points);
      parent.push(face);
      for (const point of points) {
        const key = point.map((value) => Object.is(value, -0) ? 0 : value).join(',');
        if (byPosition.has(key)) parent[root(face)] = root(byPosition.get(key));
        else byPosition.set(key, face);
      }
    }
  }
  const groups = new Map();
  for (let face = 0; face < faces.length; face += 1) {
    const key = root(face);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(...faces[face]);
  }
  return [...groups.values()].map((points, index) => ({ id: index + 1, triangles: points.length / 3, points, bounds: bounds(points) }));
}

/** 检查单节点静态 GLB，避免把未应用的变换当成世界坐标。 */
export function inspectGeneratedFloor(bytes, options = {}) {
  const { json, primitives } = readGlb(bytes);
  const nodes = json.nodes ?? [];
  if (nodes.length !== 1 || nodes[0].mesh !== 0 || nodes[0].children?.length || (json.meshes?.length ?? 0) !== 1) {
    throw new Error('仅支持一个独立网格节点，请先导出主体的独立静态模型');
  }
  const scene = json.scenes?.[json.scene ?? 0];
  if (!scene || scene.nodes?.length !== 1 || scene.nodes[0] !== 0) throw new Error('默认场景必须且只能包含该网格节点');
  const node = nodes[0];
  const identity = (values, expected) => values === undefined || (Array.isArray(values) && values.length === expected.length && values.every((v, i) => v === expected[i]));
  if (!identity(node.translation, [0, 0, 0]) || !identity(node.rotation, [0, 0, 0, 1]) || !identity(node.scale, [1, 1, 1]) || !identity(node.matrix, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])) {
    throw new Error('节点存在未应用的变换，请先烘焙变换');
  }
  const up = options.up ?? 'y';
  const axis = { x: 0, y: 1, z: 2 }[up];
  if (axis === undefined) throw new Error('向上轴须为 x、y 或 z');
  const horizontal = [0, 1, 2].filter((value) => value !== axis);
  const groups = components(primitives);
  const all = groups.flatMap((group) => group.points);
  const original = bounds(all);
  const height = original.size[axis];
  if (!(height > 0)) throw new Error('模型在向上轴上的尺寸必须大于零');
  const ceiling = original.min[axis] + height * 0.08;
  const standing = all.filter((point) => point[axis] > ceiling);
  if (!standing.length) throw new Error('模型没有高于低位带的主体');
  const body = bounds(standing);
  if (horizontal.some((index) => body.size[index] <= 0)) throw new Error('主体水平范围退化，无法比较占幅');
  const candidates = groups.filter((group) => group.bounds.max[axis] <= ceiling && group.bounds.size[axis] <= height * 0.02 &&
    horizontal.every((index) => group.bounds.size[index] >= body.size[index] * 1.5));
  const candidateIds = new Set(candidates.map((candidate) => candidate.id));
  const remaining = groups.filter((group) => !candidateIds.has(group.id)).flatMap((group) => group.points);
  if (!remaining.length) throw new Error('筛查后没有剩余主体');
  return {
    schemaVersion: 'generated-floor-v1', status: candidates.length ? 'REVIEW' : 'PASS', up,
    sourceSha256: createHash('sha256').update(bytes).digest('hex'),
    criteria: { lowBandFraction: 0.08, maxThicknessFraction: 0.02, minimumFootprintRatio: 1.5 },
    originalBounds: original, bodyBounds: body, projectedBounds: bounds(remaining),
    candidates: candidates.map(({ id, triangles, bounds: box }) => ({ id, triangles, bounds: box,
      footprintRatios: horizontal.map((index) => box.size[index] / body.size[index]) })),
    limitations: '按完全相同的顶点坐标连接三角面。仅几何筛查，宽底座也可能入选，语义和外观需人工核对。',
  };
}

/** 在标准输出报告结果，任何读取或格式限制都报告未执行。 */
async function main(args) {
  try {
    if (args.length !== 1 && !(args.length === 3 && args[1] === '--up')) throw new Error('用法：generated-floor.mjs 模型.glb [--up x|y|z]');
    const bytes = await readFile(resolve(args[0]));
    const report = inspectGeneratedFloor(bytes, { up: args[2] });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ schemaVersion: 'generated-floor-v1', status: 'NOT_RUN', reason: error.message }, null, 2)}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main(process.argv.slice(2));
