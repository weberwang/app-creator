/** 构造独立的 GLB 夹具和读取器，供 CLI 回归测试与人工查看使用。 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 将 JSON 和二进制段封装为 GLB 2.0。 */
export function encodeGlb(document, binary) {
  const json = Buffer.from(JSON.stringify(document));
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const binaryLength = Math.ceil(binary.length / 4) * 4;
  const output = Buffer.alloc(12 + 8 + jsonLength + 8 + binaryLength);
  output.writeUInt32LE(0x46546c67, 0);
  output.writeUInt32LE(2, 4);
  output.writeUInt32LE(output.length, 8);
  output.writeUInt32LE(jsonLength, 12);
  output.writeUInt32LE(0x4e4f534a, 16);
  output.fill(0x20, 20, 20 + jsonLength);
  json.copy(output, 20);
  output.writeUInt32LE(binaryLength, 20 + jsonLength);
  output.writeUInt32LE(0x004e4942, 24 + jsonLength);
  binary.copy(output, 28 + jsonLength);
  return output;
}

/** 读取 GLB 容器与紧密或交错存储的标量、向量访问器。 */
export function decodeGlb(buffer) {
  if (buffer.readUInt32LE(0) !== 0x46546c67 || buffer.readUInt32LE(8) !== buffer.length) throw new Error('无效 GLB');
  const jsonLength = buffer.readUInt32LE(12);
  const document = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
  const binary = buffer.subarray(28 + jsonLength);
  const lengths = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const types = { 5121: [1, 'readUInt8'], 5123: [2, 'readUInt16LE'], 5125: [4, 'readUInt32LE'], 5126: [4, 'readFloatLE'] };
  /** 以原始分量值读取访问器，便于独立核对属性是否保真。 */
  function accessor(index) {
    const entry = document.accessors[index];
    const view = document.bufferViews[entry.bufferView];
    const [size, method] = types[entry.componentType];
    const count = lengths[entry.type];
    const stride = view.byteStride ?? size * count;
    return Array.from({ length: entry.count }, (_, row) => Array.from({ length: count }, (_, column) =>
      binary[method]((view.byteOffset ?? 0) + (entry.byteOffset ?? 0) + row * stride + column * size)));
  }
  return { document, binary, accessor };
}

/** 生成一个细分树干平面和一个双三角形叶片，两个节点共享同一网格。 */
export function createTreeGlb(mutate) {
  const document = {
    asset: { version: '2.0', generator: 'meshoptimize test fixture' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'root', children: [1, 2], translation: [1, 2, 3] }, { name: 'tree', mesh: 0 }, { name: 'copy', mesh: 0, translation: [5, 0, 0] }],
    materials: [{ name: 'bark', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }, { name: 'leaf', doubleSided: true }],
    textures: [{ source: 0 }],
    images: [],
    meshes: [{ primitives: [] }],
    accessors: [],
    bufferViews: [],
    buffers: [{ byteLength: 0 }],
  };
  const segments = [];
  let length = 0;
  /** 数据段按四字节对齐，符合 GLB 及 accessor 的布局要求。 */
  function append(buffer, target) {
    const padding = (4 - length % 4) % 4;
    if (padding) { segments.push(Buffer.alloc(padding)); length += padding; }
    const index = document.bufferViews.length;
    document.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: buffer.length, ...(target ? { target } : {}) });
    segments.push(buffer);
    length += buffer.length;
    return index;
  }
  /** 为一个标量或向量数组创建独立 bufferView 和访问器。 */
  function addAccessor(values, type, componentType, target) {
    const size = componentType === 5126 ? 4 : 2;
    const bytes = Buffer.alloc(values.length * size);
    values.forEach((value, index) => componentType === 5126 ? bytes.writeFloatLE(value, index * size) : bytes.writeUInt16LE(value, index * size));
    const widths = { SCALAR: 1, VEC2: 2, VEC3: 3 };
    const accessor = { bufferView: append(bytes, target), componentType, count: values.length / widths[type], type };
    if (type === 'VEC3' && componentType === 5126) {
      accessor.min = [0, 1, 2].map(axis => Math.min(...values.filter((_, index) => index % 3 === axis)));
      accessor.max = [0, 1, 2].map(axis => Math.max(...values.filter((_, index) => index % 3 === axis)));
    }
    document.accessors.push(accessor);
    return document.accessors.length - 1;
  }
  /** 写入一个独立材质 primitive，并为每个顶点保留法线与 UV。 */
  function addPrimitive(positions, uv, indices, material) {
    const normals = Array.from({ length: positions.length / 3 }, () => [0, 0, 1]).flat();
    document.meshes[0].primitives.push({
      attributes: { POSITION: addAccessor(positions, 'VEC3', 5126, 34962), NORMAL: addAccessor(normals, 'VEC3', 5126, 34962), TEXCOORD_0: addAccessor(uv, 'VEC2', 5126, 34962) },
      indices: addAccessor(indices, 'SCALAR', 5123, 34963), material,
    });
  }
  const positions = [];
  const uv = [];
  const indices = [];
  for (let y = 0; y <= 4; y += 1) {
    for (let x = 0; x <= 4; x += 1) {
      positions.push(x / 4, y / 4, 0);
      uv.push(x / 4, y / 4);
    }
  }
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      const a = y * 5 + x;
      indices.push(a, a + 1, a + 5, a + 1, a + 6, a + 5);
    }
  }
  addPrimitive(positions, uv, indices, 0);
  addPrimitive([0, 1, 0, 1, 1, 0, 0, 2, 0, 1, 2, 0], [0, 0, 1, 0, 0, 1, 1, 1], [0, 1, 2, 1, 3, 2], 1);
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWMIyNP9DwAD6AHr15aI8wAAAABJRU5ErkJggg==', 'base64');
  document.images.push({ bufferView: append(pixel), mimeType: 'image/png' });
  document.buffers[0].byteLength = length;
  const binary = Buffer.concat(segments);
  if (mutate) mutate(document, binary);
  return encodeGlb(document, binary);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('请指定输出 .glb 文件路径');
  writeFileSync(process.argv[2], createTreeGlb());
}
