/** 比较同一游戏轨迹中的镜头冲击和无冲击采样。 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 读取有限数字，避免无效数据被当作通过。 */
function finite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`${label} 必须是有限数字`);
  }
  return value;
}

/** 读取指定长度的数值向量。 */
function vector(value, length, label) {
  if (!Array.isArray(value) || value.length !== length) {
    throw new Error(`${label} 必须包含 ${length} 个数字`);
  }
  return value.map((number, index) => finite(number, `${label}[${index}]`));
}

/** 检查位姿并标准化四元数，避免缩放改变旋转结果。 */
function pose(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} 必须是对象`);
  const position = vector(value.position, 3, `${label}.position`);
  const quaternion = vector(value.quaternion, 4, `${label}.quaternion`);
  const length = Math.hypot(...quaternion);
  if (!Number.isFinite(length) || length < 1e-12) throw new Error(`${label}.quaternion 长度无效`);
  const fov = finite(value.fov, `${label}.fov`);
  if (fov <= 0 || fov >= 180) throw new Error(`${label}.fov 必须在 0 到 180 度之间`);
  return { position, quaternion: quaternion.map(number => number / length), fov };
}

/** 比较位置、朝向和视野，四元数取正负等价的较小夹角。 */
function difference(first, second) {
  const position = Math.hypot(...first.position.map((number, index) => number - second.position[index]));
  // 用四元数距离计算小角度，避免 acos 在相同姿态附近放大浮点误差。
  const same = Math.hypot(...first.quaternion.map((number, index) => number - second.quaternion[index]));
  const opposite = Math.hypot(...first.quaternion.map((number, index) => number + second.quaternion[index]));
  const rotationRadians = 4 * Math.asin(Math.min(1, Math.min(same, opposite) / 2));
  const fovDegrees = Math.abs(first.fov - second.fov);
  if (![position, rotationRadians, fovDegrees].every(Number.isFinite)) throw new Error('位姿差值超出有限数字范围');
  return { position, rotationRadians, fovDegrees };
}

/** 校验项目指定的容差。 */
function readTolerances(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('tolerances 必须是对象');
  const tolerances = {};
  for (const key of ['position', 'rotationRadians', 'fovDegrees']) {
    tolerances[key] = finite(value[key], `tolerances.${key}`);
    if (tolerances[key] < 0) throw new Error(`tolerances.${key} 不能为负`);
  }
  return tolerances;
}

/** 验证采样身份，以免拿不同输入或不同时间的镜头比较。 */
function readTake(take, label) {
  if (!take || typeof take !== 'object' || Array.isArray(take)) throw new Error(`${label} 必须是对象`);
  for (const key of ['revision', 'initialState', 'inputTrace']) {
    if (typeof take[key] !== 'string' || !take[key].trim()) throw new Error(`${label}.${key} 必须是非空字符串`);
  }
  if (!['pause', 'disable_feedback'].includes(take.action)) throw new Error(`${label}.action 必须是 pause 或 disable_feedback`);
  const timeSeconds = finite(take.timeSeconds, `${label}.timeSeconds`);
  if (timeSeconds < 0) throw new Error(`${label}.timeSeconds 不能为负`);
  if (!Number.isSafeInteger(take.frame) || take.frame < 0) throw new Error(`${label}.frame 必须是非负安全整数`);
  return { ...take, timeSeconds, before: pose(take.before, `${label}.before`), after: pose(take.after, `${label}.after`) };
}

/** 判断全部实测差值是否处于项目的容差内。 */
function within(delta, tolerances) {
  return Object.keys(tolerances).every(key => delta[key] <= tolerances[key]);
}

/** 执行冲击仍在进行时的同帧清理比较。 */
export function compareCameraRegression(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('输入必须是对象');
  const tolerances = readTolerances(input.tolerances);
  const baseline = readTake(input.baseline, 'baseline');
  const impact = readTake(input.impact, 'impact');
  for (const key of ['revision', 'initialState', 'inputTrace', 'action', 'timeSeconds', 'frame']) {
    if (baseline[key] !== impact[key]) throw new Error(`baseline.${key} 与 impact.${key} 不一致`);
  }
  // 先证明冲击正在改变镜头，避免两份无冲击采样得出伪通过。
  const before = difference(baseline.before, impact.before);
  if (within(before, tolerances)) throw new Error('操作前未观察到超出容差的冲击，不能验证清理');
  const after = difference(baseline.after, impact.after);
  return { status: within(after, tolerances) ? 'PASS' : 'FAIL', before, after, tolerances };
}

/** 执行命令行入口并输出机器可读报告。 */
function main() {
  try {
    if (process.argv.length !== 3) throw new Error('用法：node camera-regression.mjs <采样JSON>');
    const result = compareCameraRegression(JSON.parse(readFileSync(process.argv[2], 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== 'PASS') process.exitCode = 1;
  } catch (error) {
    console.log(JSON.stringify({ status: 'ERROR', reason: error.message }, null, 2));
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
