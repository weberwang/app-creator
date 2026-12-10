#!/usr/bin/env node
import { resolve } from 'node:path';
import { isDirectEntry } from '../../../app-skill-runtime/direct-entry.mjs';
import { isExternal } from './asset-files.mjs';
import { inspectFile, parseFlags, readCheckedJson } from './file-identities.mjs';

/** 工具只读取本次明确提供的依赖，不推断动态加载或视觉结果。 */
const LIMITATIONS = [
  '仅覆盖投影中声明的文件、依赖和消费者，动态加载及未声明的外部依赖需另外核对。',
  '已列出的消费者是需要复查的对象，文件身份不能证明其真实引用、运行结果或人工视觉确认。',
];

/** 校验每种输入结构的字段，避免拼错依赖后误判无影响。 */
function fields(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}必须是对象`);
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length) throw new Error(`${label}包含未知字段：${unknown.join('、')}`);
}

/** 读取节点身份，禁止将空白身份当作合法引用。 */
function identity(value, label) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) throw new Error(`${label}必须是无首尾空白的非空字符串`);
  return value;
}

/** 读取现有来源与消费者的本次投影，确保每个身份和依赖都明确。 */
function readGraph(projection) {
  fields(projection, ['nodes', 'changed'], '影响投影');
  if (!Array.isArray(projection.nodes) || !projection.nodes.length) throw new Error('nodes 必须包含至少一个节点');
  const nodes = new Map();
  for (const node of projection.nodes) {
    fields(node, ['id', 'kind', 'path', 'sha256', 'dependsOn', 'unverified'], '节点');
    const id = identity(node.id, '节点 id');
    if (nodes.has(id)) throw new Error(`节点 id 重复：${id}`);
    if (!['reference', 'asset', 'consumer'].includes(node.kind)) throw new Error(`${id} 的 kind 必须是 reference、asset 或 consumer`);
    if (!Array.isArray(node.dependsOn)) throw new Error(`${id}.dependsOn 必须是数组`);
    const dependsOn = node.dependsOn.map((dependency) => identity(dependency, `${id} 的依赖`));
    if (new Set(dependsOn).size !== dependsOn.length) throw new Error(`${id} 存在重复依赖`);
    if (node.unverified !== undefined && node.unverified !== true) throw new Error(`${id}.unverified 只接受 true`);
    if (node.unverified === true) {
      if (node.path !== undefined || node.sha256 !== undefined) throw new Error(`${id} 未核实时不能同时声明文件身份`);
    } else {
      identity(node.path, `${id}.path`);
      if (!/^[a-f0-9]{64}$/.test(node.sha256 ?? '')) throw new Error(`${id}.sha256 必须是已记录的 SHA-256`);
    }
    nodes.set(id, { ...node, dependsOn });
  }
  for (const node of nodes.values()) {
    for (const dependency of node.dependsOn) {
      if (!nodes.has(dependency)) throw new Error(`${node.id} 引用未知依赖：${dependency}`);
    }
  }
  if (projection.changed !== undefined && !Array.isArray(projection.changed)) throw new Error('changed 必须是数组');
  const changed = new Map();
  for (const change of projection.changed ?? []) {
    fields(change, ['id', 'reason'], '明确变化');
    const id = identity(change.id, '明确变化 id');
    if (!nodes.has(id)) throw new Error(`明确变化引用未知节点：${id}`);
    if (changed.has(id)) throw new Error(`明确变化重复：${id}`);
    changed.set(id, identity(change.reason, `${id} 的变化原因`));
  }
  return { nodes, changed };
}

/** 根据依赖排序，并在回边出现时保留具体的循环路径。 */
function orderGraph(nodes) {
  const done = new Set();
  const active = new Map();
  const ordered = [];
  /** 访问前置节点后才输出消费者，供后续传播影响。 */
  function visit(id, path) {
    if (done.has(id)) return;
    if (active.has(id)) throw new Error(`依赖循环：${[...path.slice(active.get(id)), id].join(' → ')}`);
    active.set(id, path.length);
    const next = [...path, id];
    for (const dependency of nodes.get(id).dependsOn) visit(dependency, next);
    active.delete(id);
    done.add(id);
    ordered.push(id);
  }
  for (const id of nodes.keys()) visit(id, []);
  return ordered;
}

/** 对本地普通文件比较已登记的内容摘要，远程与未映射资源单独报告。 */
function measure(repo, node) {
  if (node.unverified) return { state: 'unverified', reason: '未提供可核对的文件身份' };
  if (isExternal(node.path)) return { state: 'unverified', reason: '外部资源未在本地读取' };
  try {
    const actual = inspectFile(repo, node.path, `节点 ${node.id}`);
    if (actual.sha256 !== node.sha256) return { state: 'changed', reason: '文件摘要与已记录版本不同', file: actual };
    return { state: 'unchanged', file: actual };
  } catch (error) {
    if (error.code === 'ENOENT') return { state: 'missing', reason: '已记录的本地文件不存在', path: node.path };
    throw error;
  }
}

/** 保留每个变化源到当前节点的一条完整依赖链，便于定位复查原因。 */
function appendCause(causes, cause) {
  if (!causes.some((item) => item.source === cause.source && item.state === cause.state)) causes.push(cause);
}

/** 根据既有文件身份及本期变化，计算明确依赖图中的受影响节点。 */
export function inspectAssetImpact(repo, projection) {
  const { nodes, changed } = readGraph(projection);
  const ordered = orderGraph(nodes);
  const results = new Map();
  for (const id of ordered) {
    const node = nodes.get(id);
    const file = measure(repo, node);
    const causes = [];
    if (changed.has(id)) appendCause(causes, { source: id, state: 'explicit', reason: changed.get(id), chain: [id] });
    if (file.state !== 'unchanged') appendCause(causes, { source: id, state: file.state, reason: file.reason, chain: [id] });
    for (const dependency of node.dependsOn) {
      for (const cause of results.get(dependency).causes) {
        appendCause(causes, { ...cause, chain: [...cause.chain, id] });
      }
    }
    const impact = causes.some((cause) => cause.state !== 'unverified');
    const uncertain = causes.some((cause) => cause.state === 'unverified');
    results.set(id, { id, kind: node.kind, file, status: impact ? 'IMPACTED' : uncertain ? 'NOT_RUN' : 'UNCHANGED', causes });
  }
  const items = ordered.map((id) => results.get(id));
  const status = items.some((item) => item.status === 'IMPACTED') ? 'IMPACTED'
    : items.some((item) => item.status === 'NOT_RUN') ? 'NOT_RUN' : 'PASS';
  return { schemaVersion: 'asset-impact-v1', status, nodes: items, limitations: LIMITATIONS };
}

/** 读取项目内的临时投影并输出结构化结果，调用者决定如何保存证据。 */
function main(tokens) {
  try {
    const flags = parseFlags(tokens, { single: ['repo', 'projection'] });
    if (!flags.repo || !flags.projection) throw new Error('必须提供 --repo 和 --projection');
    const repo = resolve(flags.repo);
    const projection = readCheckedJson(repo, flags.projection, '影响投影');
    const report = inspectAssetImpact(repo, projection);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report.status === 'PASS' ? 0 : report.status === 'IMPACTED' ? 1 : 2;
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ schemaVersion: 'asset-impact-v1', status: 'ERROR', error: error.message, limitations: LIMITATIONS }, null, 2)}\n`);
    return 1;
  }
}

// 只在直接执行时读取参数，导入模块不会扫描项目。
if (isDirectEntry(import.meta.url)) process.exitCode = main(process.argv.slice(2));
