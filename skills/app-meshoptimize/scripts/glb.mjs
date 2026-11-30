const COMPONENTS = {
  5120: { size: 1, read: 'readInt8' },
  5121: { size: 1, read: 'readUInt8' },
  5122: { size: 2, read: 'readInt16LE' },
  5123: { size: 2, read: 'readUInt16LE' },
  5125: { size: 4, read: 'readUInt32LE' },
  5126: { size: 4, read: 'readFloatLE' },
};
const WIDTHS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** 返回经过四字节对齐的长度。 */
function align4(value) {
  return Math.ceil(value / 4) * 4;
}

/** 拒绝会影响保真但尚未实现的 glTF 扩展。 */
function rejectExtensions(value) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) rejectExtensions(item);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === 'extras') continue;
    if (key === 'extensions' && child && Object.keys(child).length) {
      throw new Error('暂不支持包含 glTF 扩展的模型');
    }
    if ((key === 'extensionsUsed' || key === 'extensionsRequired') && child?.length) {
      throw new Error('暂不支持声明 glTF 扩展的模型');
    }
    rejectExtensions(child);
  }
}

/** 校验整数和取值范围。 */
function integer(value, name, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} 无效`);
  }
  return value;
}

/** 解析 GLB 容器并验证块边界。 */
function parseContainer(input) {
  const data = Buffer.from(input);
  if (data.length < 20 || data.readUInt32LE(0) !== 0x46546c67 || data.readUInt32LE(4) !== 2 || data.readUInt32LE(8) !== data.length) {
    throw new Error('无效的 GLB 2.0 文件头');
  }
  let offset = 12;
  const chunks = [];
  while (offset < data.length) {
    if (offset + 8 > data.length) throw new Error('GLB 数据块头不完整');
    const length = data.readUInt32LE(offset);
    const type = data.readUInt32LE(offset + 4);
    offset += 8;
    if (length % 4 !== 0 || offset + length > data.length) throw new Error('GLB 数据块长度无效');
    chunks.push({ type, bytes: data.subarray(offset, offset + length) });
    offset += length;
  }
  if (chunks.length !== 2 || chunks[0].type !== 0x4e4f534a || chunks[1].type !== 0x004e4942) {
    throw new Error('GLB 必须包含一个 JSON 块和一个 BIN 块');
  }
  let json;
  try {
    json = JSON.parse(chunks[0].bytes.toString('utf8'));
  } catch {
    throw new Error('GLB 的 JSON 块无效');
  }
  return { json, binary: chunks[1].bytes };
}

/** 获取并校验缓冲区视图。 */
function getView(json, binary, viewIndex) {
  const view = json.bufferViews?.[integer(viewIndex, 'bufferView 索引')];
  if (!view || view.buffer !== 0) throw new Error('bufferView 引用无效或使用外部缓冲区');
  const start = integer(view.byteOffset ?? 0, 'bufferView 偏移');
  const length = integer(view.byteLength, 'bufferView 长度', 1);
  if (start + length > json.buffers[0].byteLength || start + length > binary.length) {
    throw new Error('bufferView 超出缓冲区');
  }
  return { view, bytes: binary.subarray(start, start + length) };
}

/** 按 accessor 读取紧密排列的原始组件，保留归一化属性的编码。 */
function readAccessor(json, binary, accessorIndex, isIndex = false) {
  const accessor = json.accessors?.[integer(accessorIndex, 'accessor 索引')];
  if (!accessor || accessor.sparse || accessor.bufferView === undefined) {
    throw new Error('accessor 无效，暂不支持稀疏或无缓冲数据');
  }
  const component = COMPONENTS[accessor.componentType];
  const width = WIDTHS[accessor.type];
  if (!component || !width) throw new Error('不支持的 accessor 类型');
  const count = integer(accessor.count, 'accessor 数量', 1);
  const elementSize = component.size * width;
  const { view, bytes } = getView(json, binary, accessor.bufferView);
  const offset = integer(accessor.byteOffset ?? 0, 'accessor 偏移');
  const stride = view.byteStride === undefined ? elementSize : integer(view.byteStride, '字节步长', 4, 252);
  if (stride < elementSize || stride % component.size || offset % component.size || offset + (count - 1) * stride + elementSize > bytes.length) {
    throw new Error('accessor 超出 bufferView 或字节布局无效');
  }
  if (isIndex && (accessor.type !== 'SCALAR' || ![5121, 5123, 5125].includes(accessor.componentType) || accessor.normalized || view.byteStride !== undefined)) {
    throw new Error('三角形索引 accessor 类型无效');
  }
  const packed = Buffer.alloc(count * elementSize);
  for (let i = 0; i < count; i += 1) bytes.copy(packed, i * elementSize, offset + i * stride, offset + i * stride + elementSize);
  return { accessor, component, width, count, elementSize, bytes: packed };
}

/** 读取各 UV 通道，转换为与处理后顶点顺序一致的实数数组。 */
function readTexcoords(attributes, originalVertices) {
  const names = Object.keys(attributes).filter((name) => /^TEXCOORD_\d+$/.test(name));
  names.sort((first, second) => Number(first.slice(9)) - Number(second.slice(9)));
  return names.map((name) => {
    const attribute = attributes[name];
    const { componentType, normalized, type } = attribute.accessor;
    const isFloat = componentType === 5126 && !normalized;
    const isNormalizedInteger = [5121, 5123].includes(componentType) && normalized === true;
    if (type !== 'VEC2' || (!isFloat && !isNormalizedInteger)) {
      throw new Error(`${name} 必须是 FLOAT 或归一化无符号整数 VEC2`);
    }
    const result = new Float64Array(originalVertices.length * 2);
    const divisor = isFloat ? 1 : 2 ** (attribute.component.size * 8) - 1;
    for (let vertex = 0; vertex < originalVertices.length; vertex += 1) {
      const offset = originalVertices[vertex] * attribute.elementSize;
      for (let axis = 0; axis < 2; axis += 1) {
        const value = attribute.bytes[attribute.component.read](offset + axis * attribute.component.size) / divisor;
        if (!Number.isFinite(value)) throw new Error(`${name} 包含非有限数值`);
        result[vertex * 2 + axis] = value;
      }
    }
    return result;
  });
}

/** 读取三角图元，按完整顶点属性焊接非索引网格。 */
function readPrimitive(json, binary, primitive, meshIndex, primitiveIndex) {
  if ((primitive.mode ?? 4) !== 4 || primitive.targets?.length) throw new Error('仅支持无形变目标的三角形网格');
  if (!primitive.attributes || primitive.attributes.POSITION === undefined) throw new Error('网格缺少 POSITION 属性');
  const attributes = Object.fromEntries(Object.entries(primitive.attributes).map(([name, index]) => [name, readAccessor(json, binary, index)]));
  const position = attributes.POSITION;
  if (position.accessor.componentType !== 5126 || position.accessor.type !== 'VEC3' || position.accessor.normalized) {
    throw new Error('POSITION 必须是未归一化的 FLOAT VEC3');
  }
  for (const attribute of Object.values(attributes)) {
    if (attribute.count !== position.count) throw new Error('同一图元的顶点属性数量不一致');
  }
  const rawIndices = primitive.indices === undefined ? null : readAccessor(json, binary, primitive.indices, true);
  if (primitive.material !== undefined) {
    const materialIndex = integer(primitive.material, '材质索引');
    if (!json.materials?.[materialIndex]) throw new Error('图元引用的材质不存在');
  }
  const count = rawIndices?.count ?? position.count;
  if (count % 3 !== 0) throw new Error('三角形索引数量不是 3 的倍数');
  const indices = new Uint32Array(count);
  const positions = [];
  const originalVertices = [];
  const verticesByAttributes = new Map();
  const names = Object.keys(attributes).sort();
  for (let i = 0; i < count; i += 1) {
    const originalIndex = rawIndices ? rawIndices.bytes[rawIndices.component.read](i * rawIndices.elementSize) : i;
    if (rawIndices && originalIndex === 2 ** (rawIndices.component.size * 8) - 1) throw new Error('三角形索引使用了保留值');
    if (originalIndex >= position.count) throw new Error('三角形索引超出顶点数量');
    // 索引网格可能有意分离完全相同的顶点，只有非索引网格需要按全部属性焊接。
    const key = rawIndices ? originalIndex : names.map((name) => {
      const attribute = attributes[name];
      return attribute.bytes.subarray(originalIndex * attribute.elementSize, (originalIndex + 1) * attribute.elementSize).toString('hex');
    }).join(':');
    let vertex = verticesByAttributes.get(key);
    if (vertex === undefined) {
      vertex = originalVertices.length;
      originalVertices.push(originalIndex);
      verticesByAttributes.set(key, vertex);
      for (let axis = 0; axis < 3; axis += 1) {
        const value = position.bytes.readFloatLE(originalIndex * 12 + axis * 4);
        if (!Number.isFinite(value)) throw new Error('POSITION 包含非有限数值');
        positions.push(value);
      }
    }
    indices[i] = vertex;
  }
  return {
    meshIndex,
    primitiveIndex,
    material: primitive.material ?? null,
    positions: new Float32Array(positions),
    indices,
    texcoords: readTexcoords(attributes, originalVertices),
    attributes,
    originalVertices,
  };
}

/** 读取静态 GLB，供减面核心处理。 */
export function readGlb(input) {
  const { json, binary } = parseContainer(input);
  if (json.asset?.version !== '2.0') throw new Error('仅支持 glTF 2.0');
  rejectExtensions(json);
  if (json.animations?.length || json.skins?.length || json.nodes?.some((node) => node.skin !== undefined || node.weights !== undefined) || json.meshes?.some((mesh) => mesh.weights !== undefined)) {
    throw new Error('暂不支持动画、蒙皮或形变模型');
  }
  if (!Array.isArray(json.buffers) || json.buffers.length !== 1 || json.buffers[0].uri !== undefined) throw new Error('仅支持 GLB 内嵌的单个缓冲区');
  const declaredLength = integer(json.buffers[0].byteLength, '缓冲区长度', 1);
  if (binary.length < declaredLength || binary.length > align4(declaredLength)) throw new Error('GLB BIN 块长度与缓冲区不一致');
  for (const node of json.nodes ?? []) {
    if (node.mesh !== undefined && !json.meshes?.[integer(node.mesh, '节点网格索引')]) throw new Error('节点引用的网格不存在');
  }
  for (const image of json.images ?? []) {
    if (image.uri !== undefined && !image.uri.startsWith('data:')) throw new Error('暂不支持外部图片');
    if (image.bufferView !== undefined) getView(json, binary, image.bufferView);
    else if (image.uri === undefined) throw new Error('图片缺少内嵌数据');
  }
  const primitives = [];
  for (const [meshIndex, mesh] of (json.meshes ?? []).entries()) {
    if (!Array.isArray(mesh.primitives) || !mesh.primitives.length) throw new Error('网格缺少图元');
    for (const [primitiveIndex, primitive] of mesh.primitives.entries()) {
      primitives.push(readPrimitive(json, binary, primitive, meshIndex, primitiveIndex));
    }
  }
  if (!primitives.length) throw new Error('GLB 没有可处理的网格');
  return { json, binary, primitives };
}

/** 将二进制数据追加到对齐后的输出缓冲区。 */
function appendBuffer(state, bytes, metadata = {}) {
  const padding = align4(state.length) - state.length;
  if (padding) state.parts.push(Buffer.alloc(padding));
  state.length += padding;
  const index = state.views.length;
  state.views.push({ buffer: 0, byteOffset: state.length, byteLength: bytes.length, ...metadata });
  state.parts.push(bytes);
  state.length += bytes.length;
  return index;
}

/** 将按档位筛选的索引写回 GLB，并移除未引用的顶点数据。 */
export function writeGlb(asset, reducedIndices) {
  if (!Array.isArray(reducedIndices) || reducedIndices.length !== asset.primitives.length) throw new Error('输出图元数量不匹配');
  const json = structuredClone(asset.json);
  const state = { parts: [], length: 0, views: [] };
  const accessors = [];
  // 图片仍引用原有的 bufferView，先复制图片，再重建网格所需的视图。
  for (const image of json.images ?? []) {
    if (image.bufferView !== undefined) {
      const { bytes } = getView(asset.json, asset.binary, image.bufferView);
      image.bufferView = appendBuffer(state, bytes);
    }
  }
  for (const [primitiveIndex, source] of asset.primitives.entries()) {
    const sourceIndices = reducedIndices[primitiveIndex];
    if (!(sourceIndices instanceof Uint32Array) || sourceIndices.length === 0 || sourceIndices.length % 3 !== 0) throw new Error('输出三角形索引无效');
    const remap = new Map();
    const vertices = [];
    const indices = new Uint32Array(sourceIndices.length);
    for (let i = 0; i < sourceIndices.length; i += 1) {
      const oldIndex = sourceIndices[i];
      if (oldIndex >= source.originalVertices.length) throw new Error('输出索引超出顶点数量');
      let newIndex = remap.get(oldIndex);
      if (newIndex === undefined) {
        newIndex = vertices.length;
        vertices.push(oldIndex);
        remap.set(oldIndex, newIndex);
      }
      indices[i] = newIndex;
    }
    const primitive = json.meshes[source.meshIndex].primitives[source.primitiveIndex];
    primitive.attributes = Object.create(null);
    for (const [name, attribute] of Object.entries(source.attributes)) {
      // 顶点属性每个元素须按四字节对齐，小于四字节或非四字节倍数的元素用 stride 填充。
      const stride = align4(attribute.elementSize);
      const bytes = Buffer.alloc(vertices.length * stride);
      for (let i = 0; i < vertices.length; i += 1) {
        const originalIndex = source.originalVertices[vertices[i]];
        attribute.bytes.copy(bytes, i * stride, originalIndex * attribute.elementSize, (originalIndex + 1) * attribute.elementSize);
      }
      const viewMetadata = { target: 34962 };
      if (stride !== attribute.elementSize) viewMetadata.byteStride = stride;
      const accessor = { ...attribute.accessor, bufferView: appendBuffer(state, bytes, viewMetadata), byteOffset: 0, count: vertices.length };
      delete accessor.min;
      delete accessor.max;
      if (name === 'POSITION') {
        accessor.min = [Infinity, Infinity, Infinity];
        accessor.max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < vertices.length; i += 1) {
          for (let axis = 0; axis < 3; axis += 1) {
            const value = bytes.readFloatLE(i * 12 + axis * 4);
            accessor.min[axis] = Math.min(accessor.min[axis], value);
            accessor.max[axis] = Math.max(accessor.max[axis], value);
          }
        }
      }
      primitive.attributes[name] = accessors.push(accessor) - 1;
    }
    // 最大整数是图元重启的保留值，因此顶点数量达到该值时升级索引类型。
    const indexType = vertices.length <= 255 ? { size: 1, componentType: 5121, write: 'writeUInt8' }
      : vertices.length <= 65535 ? { size: 2, componentType: 5123, write: 'writeUInt16LE' }
        : { size: 4, componentType: 5125, write: 'writeUInt32LE' };
    const indexBytes = Buffer.alloc(indices.length * indexType.size);
    for (let i = 0; i < indices.length; i += 1) indexBytes[indexType.write](indices[i], i * indexType.size);
    primitive.indices = accessors.push({ bufferView: appendBuffer(state, indexBytes, { target: 34963 }), componentType: indexType.componentType, count: indices.length, type: 'SCALAR' }) - 1;
  }
  json.accessors = accessors;
  json.bufferViews = state.views;
  json.buffers = [{ byteLength: state.length }];
  const jsonBytes = Buffer.from(JSON.stringify(json));
  const jsonPadding = align4(jsonBytes.length) - jsonBytes.length;
  const binaryPadding = align4(state.length) - state.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBytes.length + jsonPadding + 8 + state.length + binaryPadding, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBytes.length + jsonPadding, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binaryHeader = Buffer.alloc(8);
  binaryHeader.writeUInt32LE(state.length + binaryPadding, 0);
  binaryHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonBytes, Buffer.alloc(jsonPadding, 0x20), binaryHeader, ...state.parts, Buffer.alloc(binaryPadding)]);
}
