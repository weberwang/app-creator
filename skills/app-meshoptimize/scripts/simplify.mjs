// 减面核心只保留原顶点，因此输出索引可以直接复用输入顶点属性。

/** 按误差维护可延迟失效的候选边。 */
class MinHeap {
  /** 创建空的候选边队列。 */
  constructor() {
    this.items = [];
  }

  /** 插入候选边。 */
  push(item) {
    const items = this.items;
    let index = items.length;
    items.push(item);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (items[parent].cost <= item.cost) break;
      items[index] = items[parent];
      index = parent;
    }
    items[index] = item;
  }

  /** 取出误差最小的候选边。 */
  pop() {
    const items = this.items;
    if (!items.length) return undefined;
    const result = items[0];
    const last = items.pop();
    if (items.length) {
      let index = 0;
      while (index * 2 + 1 < items.length) {
        let child = index * 2 + 1;
        if (child + 1 < items.length && items[child + 1].cost < items[child].cost) child++;
        if (items[child].cost >= last.cost) break;
        items[index] = items[child];
        index = child;
      }
      items[index] = last;
    }
    return result;
  }
}

/** 返回顶点的三维坐标。 */
function position(positions, vertex) {
  const offset = vertex * 3;
  return [positions[offset], positions[offset + 1], positions[offset + 2]];
}

/** 计算三角形的未归一化法线。 */
function normal(positions, vertices) {
  const [a, b, c] = vertices.map((vertex) => position(positions, vertex));
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/** 使用唯一顺序表示无向边。 */
function edgeKey(a, b) {
  return a < b ? `${a},${b}` : `${b},${a}`;
}

/** 使用唯一顺序表示三角形，检测折叠产生的重面。 */
function faceKey(vertices) {
  return [...vertices].sort((a, b) => a - b).join(',');
}

/** 把平面误差矩阵累加到顶点矩阵。 */
function addPlane(quadric, plane) {
  let index = 0;
  for (let row = 0; row < 4; row++) {
    for (let column = row; column < 4; column++) {
      quadric[index++] += plane[row] * plane[column];
    }
  }
}

/** 计算两个端点合并后，在候选位置的二次误差。 */
function errorAt(first, second, point) {
  const v = [point[0], point[1], point[2], 1];
  let error = 0;
  let index = 0;
  for (let row = 0; row < 4; row++) {
    for (let column = row; column < 4; column++) {
      error += (first[index] + second[index]) * v[row] * v[column] * (row === column ? 1 : 2);
      index++;
    }
  }
  return Math.max(0, error);
}

/** 初始化一个独立材质分组的几何、邻接关系和保护顶点。 */
function createState(primitive) {
  const { positions, indices } = primitive;
  if (!positions || positions.length % 3 !== 0 || !indices || indices.length % 3 !== 0) {
    throw new Error('网格位置和三角形索引必须是三元组');
  }
  const count = positions.length / 3;
  const vertices = Array.from({ length: count }, () => ({
    faces: new Set(), quadric: new Float64Array(10), locked: false, removed: false, revision: 0,
  }));
  const faces = [];
  const edges = new Map();
  const locations = new Map();
  for (let vertex = 0; vertex < count; vertex++) {
    const point = position(positions, vertex);
    if (!point.every(Number.isFinite)) throw new Error('顶点坐标必须为有限数值');
    const key = point.join(',');
    if (locations.has(key)) {
      // 坐标相同但索引不同可能是 UV、法线或其他属性接缝。
      vertices[vertex].locked = true;
      vertices[locations.get(key)].locked = true;
    } else {
      locations.set(key, vertex);
    }
  }
  for (let offset = 0; offset < indices.length; offset += 3) {
    const triangle = [indices[offset], indices[offset + 1], indices[offset + 2]];
    if (triangle.some((vertex) => !Number.isInteger(vertex) || vertex < 0 || vertex >= count) || new Set(triangle).size !== 3) {
      throw new Error('三角形索引无效');
    }
    const faceNormal = normal(positions, triangle);
    const length = Math.hypot(...faceNormal);
    if (!Number.isFinite(length) || length === 0) throw new Error('输入网格包含退化三角形');
    const unit = faceNormal.map((component) => component / length);
    const point = position(positions, triangle[0]);
    const plane = [...unit, -(unit[0] * point[0] + unit[1] * point[1] + unit[2] * point[2])];
    const face = { vertices: triangle, removed: false };
    const faceIndex = faces.push(face) - 1;
    for (const vertex of triangle) {
      vertices[vertex].faces.add(faceIndex);
      addPlane(vertices[vertex].quadric, plane);
    }
    for (let index = 0; index < 3; index++) {
      const a = triangle[index];
      const b = triangle[(index + 1) % 3];
      const key = edgeKey(a, b);
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push({ a, b, face: faceIndex });
    }
  }
  // 原始开放边界、非流形边及朝向不一致的边固定，防止缝合或消除材质边界。
  for (const entries of edges.values()) {
    if (entries.length !== 2 || entries[0].a === entries[1].a) {
      vertices[entries[0].a].locked = true;
      vertices[entries[0].b].locked = true;
    }
  }
  // 仅共享一个顶点的多个闭合扇区属于非流形顶点，应整体保护。
  for (let vertex = 0; vertex < count; vertex++) {
    const incident = vertices[vertex].faces;
    if (vertices[vertex].locked || incident.size === 0) continue;
    const seen = new Set();
    const pending = [incident.values().next().value];
    while (pending.length) {
      const faceIndex = pending.pop();
      if (seen.has(faceIndex)) continue;
      seen.add(faceIndex);
      for (const neighbor of faces[faceIndex].vertices) {
        if (neighbor === vertex) continue;
        for (const entry of edges.get(edgeKey(vertex, neighbor))) {
          if (!seen.has(entry.face)) pending.push(entry.face);
        }
      }
    }
    if (seen.size !== incident.size) vertices[vertex].locked = true;
  }
  const texcoords = primitive.texcoords ?? [];
  if (texcoords.some((uv) => uv.length !== count * 2)) throw new Error('UV 数量与顶点数量不一致');
  return { positions, vertices, faces, texcoords, triangleCount: faces.length };
}

/** 将当前局部拓扑中的双向折叠候选加入全局优先队列。 */
function enqueueEdge(heap, state, a, b) {
  const first = state.vertices[a];
  const second = state.vertices[b];
  if (a === b || first.removed || second.removed) return;
  for (const [from, to] of [[a, b], [b, a]]) {
    // 边界和接缝顶点不可移除，内部顶点可以折叠到这些位置，固定边仍原样保留。
    if (state.vertices[from].locked) continue;
    heap.push({
      state, from, to,
      fromRevision: state.vertices[from].revision,
      toRevision: state.vertices[to].revision,
      cost: errorAt(first.quadric, second.quadric, position(state.positions, to)),
    });
  }
}

/** 查询顶点邻居及与另一端共同拥有的三角形。 */
function neighborhood(state, vertex, other) {
  const neighbors = new Set();
  const shared = [];
  for (const faceIndex of state.vertices[vertex].faces) {
    const triangle = state.faces[faceIndex].vertices;
    for (const item of triangle) if (item !== vertex) neighbors.add(item);
    if (triangle.includes(other)) shared.push(faceIndex);
  }
  return { neighbors, shared };
}

/** UV 有向面积的符号决定纹理映射方向，也能识别映射退化。 */
function uvArea(uv, [a, b, c]) {
  const ax = a * 2;
  const bx = b * 2;
  const cx = c * 2;
  return (uv[bx] - uv[ax]) * (uv[cx + 1] - uv[ax + 1]) -
    (uv[bx + 1] - uv[ax + 1]) * (uv[cx] - uv[ax]);
}

/** 验证链接条件、几何与贴图朝向和重面，保护局部拓扑。 */
function canCollapse(state, from, to, remainingBudget) {
  const first = neighborhood(state, from, to);
  const second = neighborhood(state, to, from);
  if (first.shared.length !== 2 || first.shared.length > remainingBudget) return false;
  const common = [...first.neighbors].filter((vertex) => second.neighbors.has(vertex));
  const opposite = new Set(first.shared.flatMap((faceIndex) => state.faces[faceIndex].vertices.filter((vertex) => vertex !== from && vertex !== to)));
  if (common.length !== 2 || opposite.size !== 2 || common.some((vertex) => !opposite.has(vertex))) return false;

  const affected = new Set([...state.vertices[from].faces, ...state.vertices[to].faces]);
  const unique = new Set();
  for (const faceIndex of affected) {
    const original = state.faces[faceIndex].vertices;
    if (original.includes(from) && original.includes(to)) continue;
    const changed = original.map((vertex) => vertex === from ? to : vertex);
    const key = faceKey(changed);
    if (unique.has(key)) return false;
    unique.add(key);
    if (!original.includes(from)) continue;
    const before = normal(state.positions, original);
    const after = normal(state.positions, changed);
    const beforeLength = Math.hypot(...before);
    const afterLength = Math.hypot(...after);
    const dot = before[0] * after[0] + before[1] * after[1] + before[2] * after[2];
    if (afterLength <= beforeLength * 1e-12 || dot <= beforeLength * afterLength * 1e-6) return false;
    for (const uv of state.texcoords) {
      const orientation = Math.sign(uvArea(uv, original));
      // 已退化的原 UV 无确定朝向，其余三角形须保持各通道纹理映射方向。
      if (orientation !== 0 && Math.sign(uvArea(uv, changed)) !== orientation) return false;
    }
  }
  return true;
}

/** 折叠边并更新受影响顶点的邻接、误差矩阵与候选版本。 */
function collapse(heap, state, from, to) {
  const affectedFaces = new Set([...state.vertices[from].faces, ...state.vertices[to].faces]);
  const affectedVertices = new Set([from, to]);
  for (const faceIndex of affectedFaces) {
    const face = state.faces[faceIndex];
    for (const vertex of face.vertices) {
      affectedVertices.add(vertex);
      state.vertices[vertex].faces.delete(faceIndex);
    }
    if (face.vertices.includes(from) && face.vertices.includes(to)) {
      face.removed = true;
      state.triangleCount--;
    } else {
      face.vertices = face.vertices.map((vertex) => vertex === from ? to : vertex);
      for (const vertex of face.vertices) state.vertices[vertex].faces.add(faceIndex);
    }
  }
  const removed = state.vertices[from];
  const kept = state.vertices[to];
  for (let index = 0; index < kept.quadric.length; index++) kept.quadric[index] += removed.quadric[index];
  removed.removed = true;
  for (const vertex of affectedVertices) state.vertices[vertex].revision++;
  const enqueued = new Set();
  for (const vertex of affectedVertices) {
    for (const faceIndex of state.vertices[vertex].faces) {
      const triangle = state.faces[faceIndex].vertices;
      for (let index = 0; index < 3; index++) {
        const a = triangle[index];
        const b = triangle[(index + 1) % 3];
        if (!affectedVertices.has(a) && !affectedVertices.has(b)) continue;
        const key = edgeKey(a, b);
        if (enqueued.has(key)) continue;
        enqueued.add(key);
        enqueueEdge(heap, state, a, b);
      }
    }
  }
}

/** 对全部材质分组共享三角形预算，返回引用原顶点的简化索引。 */
export function simplify(primitives, targetTriangles) {
  if (!Array.isArray(primitives) || !Number.isInteger(targetTriangles) || targetTriangles < 0) {
    throw new Error('目标三角形数量必须是非负整数');
  }
  const states = primitives.map(createState);
  let actualTriangles = states.reduce((sum, state) => sum + state.triangleCount, 0);
  const heap = new MinHeap();
  for (const state of states) {
    const edges = new Set();
    for (const face of state.faces) {
      for (let index = 0; index < 3; index++) {
        const a = face.vertices[index];
        const b = face.vertices[(index + 1) % 3];
        const key = edgeKey(a, b);
        if (edges.has(key)) continue;
        edges.add(key);
        enqueueEdge(heap, state, a, b);
      }
    }
  }
  // 受保护的开放边不能折叠，内部边每次消除两面。剩余一面的预算不可再用。
  while (actualTriangles - targetTriangles >= 2) {
    const candidate = heap.pop();
    if (!candidate) break;
    const { state, from, to } = candidate;
    if (state.vertices[from].removed || state.vertices[to].removed ||
        state.vertices[from].revision !== candidate.fromRevision ||
        state.vertices[to].revision !== candidate.toRevision) continue;
    if (!canCollapse(state, from, to, actualTriangles - targetTriangles)) continue;
    const before = state.triangleCount;
    collapse(heap, state, from, to);
    actualTriangles -= before - state.triangleCount;
  }
  return {
    indices: states.map((state) => Uint32Array.from(state.faces.filter((face) => !face.removed).flatMap((face) => face.vertices))),
    reason: actualTriangles <= targetTriangles ? 'target-reached' : 'constraints',
    actualTriangles,
  };
}
