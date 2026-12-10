/** 比较正式源和导入结果在同一采样时刻的变形与关节数据。 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** 读取非空文本以明确样本来源及比较条件。 */
export function requireText(value, name) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${name} 需要非空字符串`);
  return value;
}

/** 读取有限数值及任务自定的下限。 */
export function requireNumber(value, name, minimum = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
    throw new Error(`${name} 必须是大于等于 ${minimum} 的有限数值`);
  }
  return value;
}

/** 检查坐标或四元数的维度和数值。 */
export function requireVector(value, size, name) {
  if (!Array.isArray(value) || value.length !== size || !value.every(Number.isFinite)) {
    throw new Error(`${name} 需要 ${size} 个有限数值`);
  }
  return value;
}

/** 检查网格顶点数量及坐标。 */
function requireVertices(value, name, count) {
  if (!Array.isArray(value) || value.length !== count) throw new Error(`${name} 的顶点数量不一致`);
  value.forEach((vertex, index) => requireVector(vertex, 3, `${name}[${index}]`));
}

/** 依据线性插值计算分位数，使样本较少时仍能稳定比较。 */
function quantile(values, fraction) {
  const ordered = [...values].sort((left, right) => left - right);
  const index = (ordered.length - 1) * fraction;
  const lower = Math.floor(index);
  const remainder = index - lower;
  return ordered[lower] * (1 - remainder) + ordered[Math.ceil(index)] * remainder;
}

/** 从三角形去重无向边，保留可比较的实际拓扑。 */
function collectEdges(triangles, vertexCount) {
  if (!Array.isArray(triangles) || triangles.length === 0) throw new Error('geometry.triangles 需要非空三角形列表');
  const edges = new Map();
  for (const [index, triangle] of triangles.entries()) {
    if (!Array.isArray(triangle) || triangle.length !== 3 || new Set(triangle).size !== 3 ||
        triangle.some(vertex => !Number.isSafeInteger(vertex) || vertex < 0 || vertex >= vertexCount)) {
      throw new Error(`geometry.triangles[${index}] 包含无效顶点索引`);
    }
    for (const [first, second] of [[triangle[0], triangle[1]], [triangle[1], triangle[2]], [triangle[2], triangle[0]]]) {
      const pair = [Math.min(first, second), Math.max(first, second)];
      edges.set(pair.join(','), pair);
    }
  }
  return [...edges.values()];
}

/** 计算同一坐标空间内的欧氏距离。 */
export function distance(first, second) {
  const result = Math.hypot(...first.map((value, index) => value - second[index]));
  if (!Number.isFinite(result)) throw new Error('坐标距离超出有限数值范围');
  return result;
}

/** 计算四元数的最短旋转角，处理 q 与 -q 表示同一姿态。 */
function angleDegrees(first, second, name) {
  requireVector(first, 4, `${name}.reference`);
  requireVector(second, 4, `${name}.candidate`);
  const lengthA = Math.hypot(...first);
  const lengthB = Math.hypot(...second);
  if (!Number.isFinite(lengthA) || !Number.isFinite(lengthB) || lengthA < 1e-12 || lengthB < 1e-12) {
    throw new Error(`${name} 的四元数长度必须有限且大于零`);
  }
  // 直接比较归一化后的弦长，避免相同旋转的点积舍入使零容差误报。
  const normalizedA = first.map(value => value / lengthA);
  const normalizedB = second.map(value => value / lengthB);
  const difference = Math.hypot(...normalizedA.map((value, index) => value - normalizedB[index]));
  const opposite = Math.hypot(...normalizedA.map((value, index) => value + normalizedB[index]));
  return 4 * Math.asin(Math.min(1, Math.min(difference, opposite) / 2)) * 180 / Math.PI;
}

/** 对采样帧中的唯一边计算静置到变形的长度比例。 */
function meshMetrics(rest, samples, edges, name) {
  const usable = edges.map(edge => ({ edge, length: distance(rest[edge[0]], rest[edge[1]]) }))
    .filter(item => item.length > 1e-12);
  if (usable.length === 0) throw new Error(`${name} 没有长度大于零的边`);
  const ratios = [];
  let maximum = 0;
  let minimum = Infinity;
  for (const [index, sample] of samples.entries()) {
    requireVertices(sample.vertices, `${name}.samples[${index}].vertices`, rest.length);
    for (const item of usable) {
      const ratio = distance(sample.vertices[item.edge[0]], sample.vertices[item.edge[1]]) / item.length;
      if (!Number.isFinite(ratio)) throw new Error(`${name} 的边长比例超出有限数值范围`);
      ratios.push(ratio);
      maximum = Math.max(maximum, ratio);
      minimum = Math.min(minimum, ratio);
    }
  }
  return {
    edgeCount: usable.length,
    skippedZeroLengthEdges: edges.length - usable.length,
    sampleCount: samples.length,
    stretchP99: quantile(ratios, 0.99),
    stretchMax: maximum,
    compressionP01: quantile(ratios, 0.01),
    compressionMin: minimum,
  };
}

/** 检查两组真实采样的对应关系，输出各项测量和项目容差结论。 */
export function compareAnimation(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('输入需要 JSON 对象');
  const unit = requireText(input.unit, 'unit');
  const space = requireText(input.space, 'space');
  const reference = input.reference;
  const candidate = input.candidate;
  if (!reference || !candidate || !input.tolerances || typeof input.tolerances !== 'object') {
    throw new Error('需要 reference、candidate 和 tolerances');
  }
  const clip = requireText(reference.clip, 'reference.clip');
  if (requireText(candidate.clip, 'candidate.clip') !== clip) throw new Error('两组采样的 Clip 不一致');
  requireText(reference.source, 'reference.source');
  requireText(candidate.source, 'candidate.source');
  if (!Array.isArray(reference.samples) || reference.samples.length === 0 ||
      !Array.isArray(candidate.samples) || candidate.samples.length !== reference.samples.length) {
    throw new Error('两组采样需要数量相同且非空的时间点');
  }
  const timeTolerance = requireNumber(input.tolerances.timeSec, 'tolerances.timeSec');
  let previousReference = -1;
  let previousCandidate = -1;
  for (let index = 0; index < reference.samples.length; index++) {
    const left = reference.samples[index];
    const right = candidate.samples[index];
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') throw new Error('采样帧必须是对象');
    const leftTime = requireNumber(left.time, `reference.samples[${index}].time`);
    const rightTime = requireNumber(right.time, `candidate.samples[${index}].time`);
    if (leftTime <= previousReference || rightTime <= previousCandidate || Math.abs(leftTime - rightTime) > timeTolerance) {
      throw new Error(`采样时间不匹配或未递增：第 ${index} 帧`);
    }
    previousReference = leftTime;
    previousCandidate = rightTime;
  }
  const hasGeometry = input.geometry !== undefined;
  const hasJoints = reference.samples[0].joints !== undefined || candidate.samples[0].joints !== undefined;
  if (!hasGeometry && !hasJoints) throw new Error('需要几何采样或关节采样');
  for (const sample of [...reference.samples, ...candidate.samples]) {
    if (!hasJoints && sample.joints !== undefined) throw new Error('关节数据需要覆盖全部采样帧');
    if (!hasGeometry && sample.vertices !== undefined) throw new Error('顶点采样需要 geometry 中的静置网格和拓扑');
  }
  const failures = [];
  const result = { clip, unit, space, referenceSource: reference.source, candidateSource: candidate.source, failures };
  if (hasGeometry) {
    const geometry = input.geometry;
    if (!geometry || !Array.isArray(geometry.referenceRest) || geometry.referenceRest.length < 3) throw new Error('geometry.referenceRest 需要至少三个顶点');
    const count = geometry.referenceRest.length;
    requireVertices(geometry.referenceRest, 'geometry.referenceRest', count);
    requireVertices(geometry.candidateRest, 'geometry.candidateRest', count);
    const edges = collectEdges(geometry.triangles, count);
    // 两组使用相同有效边才能解释统计差值，退化边发生变化时应先修复拓扑或映射。
    if (edges.some(([first, second]) =>
      (distance(geometry.referenceRest[first], geometry.referenceRest[second]) > 1e-12) !==
      (distance(geometry.candidateRest[first], geometry.candidateRest[second]) > 1e-12))) {
      throw new Error('源和候选的零长度边不一致');
    }
    const referenceMesh = meshMetrics(geometry.referenceRest, reference.samples, edges, 'reference');
    const candidateMesh = meshMetrics(geometry.candidateRest, candidate.samples, edges, 'candidate');
    const maxStretch = requireNumber(input.tolerances.maxStretch, 'tolerances.maxStretch');
    const minCompression = requireNumber(input.tolerances.minCompression, 'tolerances.minCompression');
    if (minCompression > maxStretch) throw new Error('minCompression 不得大于 maxStretch');
    result.geometry = { reference: referenceMesh, candidate: candidateMesh, p99Change: candidateMesh.stretchP99 - referenceMesh.stretchP99 };
    if (candidateMesh.stretchMax > maxStretch) failures.push('候选网格最大边长比例超过 maxStretch');
    if (candidateMesh.compressionMin < minCompression) failures.push('候选网格最小边长比例低于 minCompression');
  }
  if (hasJoints) {
    const maxPosition = requireNumber(input.tolerances.position, 'tolerances.position');
    let maxDistance = 0;
    let maxAngle = 0;
    let rotationMode;
    let names;
    for (let index = 0; index < reference.samples.length; index++) {
      const left = reference.samples[index].joints;
      const right = candidate.samples[index].joints;
      if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) || Array.isArray(right)) {
        throw new Error(`第 ${index} 帧需要两组关节对象`);
      }
      const currentNames = Object.keys(left).sort();
      if (!currentNames.length || currentNames.some(name => !name.trim()) ||
          JSON.stringify(currentNames) !== JSON.stringify(Object.keys(right).sort()) ||
          (names && JSON.stringify(names) !== JSON.stringify(currentNames))) throw new Error('各采样帧的关节名称不一致');
      names = currentNames;
      for (const name of names) {
        const first = left[name];
        const second = right[name];
        if (!first || !second) throw new Error(`关节 ${name} 数据缺失`);
        requireVector(first.position, 3, `${name}.reference.position`);
        requireVector(second.position, 3, `${name}.candidate.position`);
        maxDistance = Math.max(maxDistance, distance(first.position, second.position));
        const hasRotation = first.rotation !== undefined && second.rotation !== undefined;
        if ((first.rotation !== undefined) !== (second.rotation !== undefined) ||
            (rotationMode !== undefined && rotationMode !== hasRotation)) throw new Error('关节旋转需要在每个样本中成对提供');
        rotationMode = hasRotation;
        if (hasRotation) maxAngle = Math.max(maxAngle, angleDegrees(first.rotation, second.rotation, name));
      }
    }
    result.joints = { names, maxPositionError: maxDistance };
    if (maxDistance > maxPosition) failures.push('关节最大位置偏差超过 position');
    if (rotationMode) {
      const angleLimit = requireNumber(input.tolerances.angleDegrees, 'tolerances.angleDegrees');
      result.joints.maxAngleDegrees = maxAngle;
      if (maxAngle > angleLimit) failures.push('关节最大角度偏差超过 angleDegrees');
    }
  }
  result.ok = failures.length === 0;
  return result;
}

/** 命令行从采样文件读取数据，失败时输出结构化原因。 */
function main() {
  try {
    if (process.argv.length !== 3) throw new Error('用法：node animation-readback.mjs <采样 JSON>');
    const result = compareAnimation(JSON.parse(readFileSync(process.argv[2], 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error.message }));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
