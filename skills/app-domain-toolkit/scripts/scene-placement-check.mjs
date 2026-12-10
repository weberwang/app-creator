/** 检查正式关卡记录中的旋转占地和地面接触。 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** 读取长度、角度和容差时拒绝非有限值及字符串。 */
function number(value, name, min = -Infinity) {
  if (!Number.isFinite(value)) throw new Error(`${name} 必须是有限数值`);
  if (value < min) throw new Error(`${name} 不能小于 ${min}`);
  return value;
}

/** 校验测量用的位置、尺寸和高度向量。 */
function vector(value, name, length, min) {
  if (!Array.isArray(value) || value.length !== length) throw new Error(`${name} 必须有 ${length} 项`);
  return Array.from(value, (item, index) => number(item, `${name}[${index}]`, min));
}

/** 以旋转矩形和垂直区间表达一个实例，坐标以项目导出的 XZ 地面和 Y 高度为准。 */
function placement(item) {
  const id = item?.id;
  if (typeof id !== 'string' || !id.trim()) throw new Error('每个实例必须有非空 id');
  const center = vector(item.centerXZ, `${id}.centerXZ`, 2);
  const half = vector(item.halfSizeXZ, `${id}.halfSizeXZ`, 2, 0);
  const [bottom, top] = vector(item.yRange, `${id}.yRange`, 2);
  if (half.some(size => size === 0) || top <= bottom) throw new Error(`${id} 的占地和高度必须为正`);
  const yaw = number(item.yawDeg, `${id}.yawDeg`) % 360 * Math.PI / 180;
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  return { id, center, half, bottom, top, axes: [[cos, -sin], [sin, cos]] };
}

/** 消除允许重叠对的声明顺序差异。 */
function pairKey(a, b) {
  return JSON.stringify([a, b].sort());
}

/** 求二维向量在单位轴上的投影。 */
function dot([x, z], [ax, az]) {
  return x * ax + z * az;
}

/** 计算旋转矩形投影到指定单位轴的半径。 */
function radius({ axes, half }, axis) {
  return half[0] * Math.abs(dot(axes[0], axis)) + half[1] * Math.abs(dot(axes[1], axis));
}

/** 用分离轴检查实际占地，避免轴对齐包围盒将交错摆放误报为相交。 */
function horizontalPenetration(first, second) {
  const offset = [second.center[0] - first.center[0], second.center[1] - first.center[1]];
  return Math.min(...[...first.axes, ...second.axes].map(axis =>
    radius(first, axis) + radius(second, axis) - Math.abs(dot(offset, axis))));
}

/** 核对已有宿主探针测得的接触偏差，保留未采样与查询未命中的区别。 */
function checkGround(ground, knownIds) {
  if (ground === undefined) return { status: 'not_measured', samples: [], issues: [] };
  const tolerance = number(ground?.tolerance, 'ground.tolerance', 0);
  if (!Array.isArray(ground.samples) || !ground.samples.length) {
    throw new Error('声明 ground 时必须提供至少一个实际采样结果');
  }

  const issues = [];
  const samples = ground.samples.map((sample, index) => {
    if (!knownIds.has(sample?.id)) throw new Error(`地面采样 ${index} 引用了未知实例`);
    const xz = vector(sample.xz, `ground.samples[${index}].xz`, 2);
    const footY = number(sample.footY, `ground.samples[${index}].footY`);
    const expectedGap = number(sample.expectedGap === undefined ? 0 : sample.expectedGap,
      `ground.samples[${index}].expectedGap`);
    if (sample.groundY === null) {
      issues.push({ code: 'ground_miss', id: sample.id, xz });
      return { id: sample.id, xz, footY, groundY: null, expectedGap, error: null };
    }
    const groundY = number(sample.groundY, `ground.samples[${index}].groundY`);
    const error = footY - groundY - expectedGap;
    if (Math.abs(error) > tolerance) issues.push({ code: 'ground_gap', id: sample.id, xz, error });
    return { id: sample.id, xz, footY, groundY, expectedGap, error };
  });
  return { status: issues.length ? 'failed' : 'passed', samples, issues };
}

/** 检查一次正式 3D 数据装配的占地与提供的地面采样，返回带实例 ID 的诊断。 */
export function checkScenePlacement(input) {
  if (!Array.isArray(input?.placements) || input.placements.length === 0) {
    throw new Error('placements 必须至少包含一个正式场景实例');
  }
  const tolerance = number(input.penetrationTolerance, 'penetrationTolerance', 0);
  const items = input.placements.map(placement);
  const knownIds = new Set(items.map(item => item.id));
  if (knownIds.size !== items.length) throw new Error('场景实例 id 重复');

  const pairs = input.allowedOverlaps === undefined ? [] : input.allowedOverlaps;
  if (!Array.isArray(pairs)) throw new Error('allowedOverlaps 必须是实例 ID 对的数组');
  const allowed = new Set();
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1]
      || pair.some(id => !knownIds.has(id))) throw new Error('allowedOverlaps 必须引用两个不同的已知实例');
    const key = pairKey(...pair);
    if (allowed.has(key)) throw new Error('allowedOverlaps 中出现重复的实例对');
    allowed.add(key);
  }

  const overlaps = [];
  for (const [index, first] of items.entries()) {
    for (let next = index + 1; next < items.length; next++) {
      const second = items[next];
      const vertical = Math.min(first.top - second.bottom, second.top - first.bottom);
      if (vertical <= tolerance) continue;
      const horizontal = horizontalPenetration(first, second);
      if (horizontal <= tolerance) continue;
      overlaps.push({
        ids: [first.id, second.id],
        horizontal,
        vertical,
        allowed: allowed.has(pairKey(first.id, second.id)),
      });
    }
  }

  const ground = checkGround(input.ground, knownIds);
  const ok = overlaps.every(overlap => overlap.allowed) && ground.issues.length === 0;
  return { ok, placementsChecked: items.length, overlaps, ground };
}

/** 命令行读取单个关卡测量文件，始终输出可被验证步骤消费的 JSON。 */
function main(args) {
  try {
    if (args.length !== 1) throw new Error('用法：node scene-placement-check.mjs <场景测量.json>');
    const report = checkScenePlacement(JSON.parse(readFileSync(args[0], 'utf8')));
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: error.message }));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
