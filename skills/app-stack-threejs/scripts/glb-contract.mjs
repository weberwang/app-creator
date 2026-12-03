/** 比较两个 GLB 中正式消费者声明的节点、层级、动画与材质。 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

/** 读取 JSON 块并核对容器边界，兼容包含压缩扩展的模型。 */
function readModel(path) {
  const data = readFileSync(path);
  if (data.length < 20 || data.readUInt32LE(0) !== 0x46546c67 || data.readUInt32LE(4) !== 2 || data.readUInt32LE(8) !== data.length) throw new Error(`GLB 头无效：${path}`);
  const size = data.readUInt32LE(12);
  if (size % 4 || size > data.length - 20 || data.readUInt32LE(16) !== 0x4e4f534a) throw new Error(`GLB JSON 块无效：${path}`);
  let offset = 20 + size;
  while (offset < data.length) {
    if (offset + 8 > data.length) throw new Error(`GLB 数据块头不完整：${path}`);
    const length = data.readUInt32LE(offset);
    offset += 8;
    if (length % 4 || offset + length > data.length) throw new Error(`GLB 数据块越界：${path}`);
    offset += length;
  }
  return { document: JSON.parse(data.subarray(20, 20 + size).toString('utf8')), sha256: createHash('sha256').update(data).digest('hex') };
}

/** 名称必须唯一，避免 getObjectByName 绑定到不同对象。 */
function unique(items, name, kind) {
  const matches = (items ?? []).map((item, index) => ({ item, index })).filter(entry => entry.item.name === name);
  if (matches.length !== 1) throw new Error(`${kind}“${name}”数量为 ${matches.length}，需要唯一名称`);
  return matches[0];
}

/** 从直接父节点向上构造名称链，检测多父节点和循环。 */
function parents(document, index, sceneRoots) {
  const result = [];
  const seen = new Set([index]);
  while (true) {
    if (sceneRoots.has(index)) return result;
    const parentIndices = (document.nodes ?? []).map((node, candidate) => (node.children ?? []).includes(index) ? candidate : -1).filter(candidate => candidate >= 0);
    if (parentIndices.length > 1) throw new Error('节点存在多个父节点');
    if (!parentIndices.length) throw new Error('声明节点在所选场景中不可达');
    index = parentIndices[0];
    if (seen.has(index)) throw new Error('节点层级存在循环');
    seen.add(index);
    const name = document.nodes[index].name;
    if (!name) throw new Error('声明节点的父节点未命名，无法确定层级');
    unique(document.nodes, name, '父节点');
    result.push(name);
  }
}

/** 回读每个已声明消费者的精确结构，避免空合同产生误导性通过。 */
function inspect(document, contract) {
  const { nodes = [], animations = [], materials = [], scene } = contract;
  if (![nodes, animations, materials].every(Array.isArray) || nodes.length + animations.length + materials.length === 0) throw new Error('合同至少声明一个 nodes、animations 或 materials 条目');
  // GLTFLoader 默认使用 json.scene，没有设置时使用第一个场景。
  const sceneIndex = scene === undefined ? (document.scene ?? 0) : unique(document.scenes, scene, '场景').index;
  if (!Number.isSafeInteger(sceneIndex) || !document.scenes?.[sceneIndex]) throw new Error('所选场景不存在');
  if (!Array.isArray(document.scenes[sceneIndex].nodes ?? [])) throw new Error('场景根节点无效');
  const sceneRoots = new Set(document.scenes[sceneIndex].nodes ?? []);
  const observedNodes = nodes.map(name => {
    if (typeof name !== 'string' || !name) throw new Error('节点名称无效');
    const { item, index } = unique(document.nodes, name, '节点');
    let slots = [];
    if (item.mesh !== undefined) {
      const mesh = document.meshes?.[item.mesh];
      if (!mesh || !Array.isArray(mesh.primitives)) throw new Error(`节点“${name}”网格引用无效`);
      slots = mesh.primitives.map(primitive => {
        if (primitive.material === undefined) return null;
        const material = document.materials?.[primitive.material];
        if (!material?.name) throw new Error(`节点“${name}”材质缺少名称`);
        unique(document.materials, material.name, '材质');
        return material.name;
      });
    }
    return { name, parents: parents(document, index, sceneRoots), slots };
  });
  for (const name of animations) unique(document.animations, name, '动画');
  for (const name of materials) unique(document.materials, name, '材质');
  return { nodes: observedNodes, animations, materials };
}

try {
  const [beforePath, afterPath, contractPath] = process.argv.slice(2);
  if (process.argv.length !== 5) throw new Error('用法：node glb-contract.mjs <原GLB> <优化后GLB> <消费者合同JSON>');
  const before = readModel(beforePath);
  const after = readModel(afterPath);
  const contract = JSON.parse(readFileSync(contractPath, 'utf8'));
  const oldResult = inspect(before.document, contract);
  const newResult = inspect(after.document, contract);
  if (JSON.stringify(oldResult) !== JSON.stringify(newResult)) throw new Error('声明节点的层级或材质槽发生变化');
  console.log(JSON.stringify({ status: 'PASS', before: before.sha256, after: after.sha256, observed: newResult, scope: '仅检查声明的名称、层级和材质槽，运行时行为与视觉仍需另行验证' }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ status: 'FAIL', reason: error.message }));
  process.exitCode = 1;
}
