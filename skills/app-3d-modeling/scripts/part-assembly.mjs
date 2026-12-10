#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

/** 拒绝未实现的字段，避免调用方误以为缩放或其他变换已参与计算。 */
function fields(object, allowed, name) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) throw new Error(`${name} 必须是对象`);
  const unknown = Object.keys(object).filter((key) => !allowed.includes(key));
  if (unknown.length) throw new Error(`${name} 包含不支持的字段：${unknown.join('、')}`);
}

/** 检查有限三维向量，避免无效数值进入包围盒计算。 */
function vector(value, name) {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new Error(`${name} 必须是三个有限数值组成的数组`);
  }
  return value;
}

/** 计算两个三维向量之和。 */
function add(a, b) {
  return a.map((value, axis) => value + b[axis]);
}

/** 计算矩阵与向量的乘积。 */
function transform(matrix, value) {
  return matrix.map((row) => row.reduce((sum, component, axis) => sum + component * value[axis], 0));
}

/** 相乘旋转矩阵，得到父子层级的世界旋转。 */
function multiply(a, b) {
  return a.map((row) => b[0].map((_, column) => row.reduce((sum, n, axis) => sum + n * b[axis][column], 0)));
}

/** 对正交旋转矩阵求逆，用于将接合后的位置转回父空间。 */
function transpose(matrix) {
  return matrix[0].map((_, column) => matrix.map((row) => row[column]));
}

/** 欧拉角按局部 X、Y、Z 顺序作用于顶点，角度单位为度。 */
function rotationMatrix(rotation) {
  const [x, y, z] = rotation.map((angle) => (angle % 360) * Math.PI / 180);
  const [cx, cy, cz] = [Math.cos(x), Math.cos(y), Math.cos(z)];
  const [sx, sy, sz] = [Math.sin(x), Math.sin(y), Math.sin(z)];
  return [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx],
  ];
}

/** 将八个局部边界角点变换为世界轴对齐包围盒。 */
function bounds(geometry, matrix, position) {
  const corners = [];
  for (const x of [geometry.min[0], geometry.max[0]]) {
    for (const y of [geometry.min[1], geometry.max[1]]) {
      for (const z of [geometry.min[2], geometry.max[2]]) {
        corners.push(add(transform(matrix, [x, y, z]), position));
      }
    }
  }
  return {
    min: [0, 1, 2].map((axis) => Math.min(...corners.map((corner) => corner[axis]))),
    max: [0, 1, 2].map((axis) => Math.max(...corners.map((corner) => corner[axis]))),
  };
}

/** 返回包围盒在指定轴上的一侧或中心坐标。 */
function face(box, axis, side) {
  if (side === 'min') return box.min[axis];
  if (side === 'max') return box.max[axis];
  return (box.min[axis] + box.max[axis]) / 2;
}

/** 校验单个部件的声明字段及可选质量门槛。 */
function validatePart(part) {
  if (!part || typeof part !== 'object' || Array.isArray(part) || typeof part.id !== 'string' || !part.id.trim()) {
    throw new Error('每个部件必须有非空字符串 id');
  }
  fields(part, ['id', 'bounds', 'position', 'rotation', 'parent', 'attach', 'triangles', 'triangleBudget', 'minThickness'], part.id);
  fields(part.bounds, ['min', 'max'], `${part.id}.bounds`);
  const min = vector(part.bounds?.min, `${part.id}.bounds.min`);
  const max = vector(part.bounds?.max, `${part.id}.bounds.max`);
  if (min.some((value, axis) => value >= max[axis] || !Number.isFinite(max[axis] - value))) {
    throw new Error(`${part.id} 的包围盒尺寸必须大于零且为有限数值`);
  }
  vector(part.position ?? [0, 0, 0], `${part.id}.position`);
  vector(part.rotation ?? [0, 0, 0], `${part.id}.rotation`);
  if (part.parent !== undefined && (typeof part.parent !== 'string' || !part.parent.trim())) {
    throw new Error(`${part.id}.parent 必须是非空部件 id`);
  }
  if (part.attach !== undefined) {
    fields(part.attach, ['to', 'axis', 'my', 'their', 'gap'], `${part.id}.attach`);
    const { to, axis, my = 'min', their = 'max', gap = 0 } = part.attach ?? {};
    if (typeof to !== 'string' || !to.trim() || !['x', 'y', 'z'].includes(axis)
      || !['min', 'mid', 'max'].includes(my) || !['min', 'mid', 'max'].includes(their)
      || !Number.isFinite(gap)) throw new Error(`${part.id}.attach 无效`);
  }
  for (const field of ['triangles', 'triangleBudget']) {
    if (part[field] !== undefined && (!Number.isSafeInteger(part[field]) || part[field] < 0)) {
      throw new Error(`${part.id}.${field} 必须是非负整数`);
    }
  }
  if (part.triangleBudget !== undefined && part.triangles === undefined) throw new Error(`${part.id} 缺少 triangles，无法检查预算`);
  if (part.minThickness !== undefined && (!Number.isFinite(part.minThickness) || part.minThickness <= 0)) {
    throw new Error(`${part.id}.minThickness 必须为正的有限数值`);
  }
}

/** 根据部件间的父子和接合依赖求解世界位置与局部位置。 */
export function resolveAssembly(input) {
  fields(input, ['units', 'parts'], '输入');
  if (!input || input.units !== 'm' || !Array.isArray(input.parts) || input.parts.length === 0) {
    throw new Error('输入必须声明 units 为 m，且 parts 为非空数组');
  }
  const parts = new Map();
  for (const part of input.parts) {
    validatePart(part);
    if (parts.has(part.id)) throw new Error(`部件 id 重复：${part.id}`);
    parts.set(part.id, part);
  }
  const resolved = new Map();
  const active = new Set();
  const failures = [];
  const identity = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

  /** 先求解所有依赖，循环和缺失目标都在计算前明确报告。 */
  function visit(id) {
    if (resolved.has(id)) return resolved.get(id);
    const part = parts.get(id);
    if (!part) throw new Error(`引用的部件不存在：${id}`);
    if (active.has(id)) throw new Error(`父子或接合依赖存在循环：${[...active, id].join(' → ')}`);
    active.add(id);
    const parent = part.parent === undefined ? null : visit(part.parent);
    const target = part.attach === undefined ? null : visit(part.attach.to);
    const parentMatrix = parent?.worldRotation ?? identity;
    const parentPosition = parent?.worldPosition ?? [0, 0, 0];
    const worldRotation = multiply(parentMatrix, rotationMatrix(part.rotation ?? [0, 0, 0]));
    let worldPosition = add(parentPosition, transform(parentMatrix, part.position ?? [0, 0, 0]));
    if (target) {
      const axis = ['x', 'y', 'z'].indexOf(part.attach.axis);
      const my = part.attach.my ?? 'min';
      const their = part.attach.their ?? 'max';
      const gap = part.attach.gap ?? 0;
      // 仅移动指定世界轴，其他坐标仍由原局部位置与父级决定。
      const current = bounds(part.bounds, worldRotation, worldPosition);
      worldPosition = [...worldPosition];
      worldPosition[axis] += face(target.worldBounds, axis, their) - face(current, axis, my)
        + (my === 'max' ? -gap : gap);
    }
    const localPosition = transform(transpose(parentMatrix), worldPosition.map((value, axis) => value - parentPosition[axis]));
    vector(worldPosition, `${id}.worldPosition`);
    vector(localPosition, `${id}.localPosition`);
    const worldBounds = bounds(part.bounds, worldRotation, worldPosition);
    vector(worldBounds.min, `${id}.worldBounds.min`);
    vector(worldBounds.max, `${id}.worldBounds.max`);
    const localSize = part.bounds.max.map((value, axis) => value - part.bounds.min[axis]);
    if (part.minThickness !== undefined && Math.min(...localSize) < part.minThickness) {
      failures.push(`${id} 的声明包围盒最薄尺寸 ${Math.min(...localSize)} m 小于 ${part.minThickness} m`);
    }
    if (part.triangleBudget !== undefined && part.triangles > part.triangleBudget) {
      failures.push(`${id} 的声明三角面 ${part.triangles} 超过预算 ${part.triangleBudget}`);
    }
    const result = { id, parent: part.parent ?? null, localPosition, localRotation: part.rotation ?? [0, 0, 0],
      worldPosition, worldRotation, worldBounds };
    active.delete(id);
    resolved.set(id, result);
    return result;
  }
  const results = input.parts.map((part) => visit(part.id));
  return { ok: failures.length === 0, units: 'm', parts: results, failures };
}

/** 命令行输出报告，验证失败时以非零状态结束。 */
async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || args[0] === '--help') {
    console.log('用法：node part-assembly.mjs <部件规格.json>');
    if (args[0] !== '--help') process.exitCode = 1;
    return;
  }
  const report = resolveAssembly(JSON.parse(await readFile(args[0], 'utf8')));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`部件装配失败：${error.message}`);
    process.exitCode = 1;
  });
}
