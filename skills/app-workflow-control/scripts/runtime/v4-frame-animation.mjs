import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { listAdapterFiles } from '../../../app-domain-toolkit/scripts/animation/atlas-editor/server.mjs';
import {
  buildWorkflowBundle, encodePng, loadSourceSequence, loadWorkflow, verifyWorkflowBundle,
} from '../../../app-domain-toolkit/scripts/animation/atlas-editor/workflow.mjs';
import { repoPath, WorkflowError } from './io.mjs';

const HASH = /^[a-f0-9]{64}$/;
const TARGETS = new Set(['cocos', 'phaser', 'threejs', 'unity']);
const ROTATING = new Set(['cocos', 'threejs']);
const MAX_SOURCE_BYTES = 128 * 1024 * 1024;

/** 把实际字节绑定到当前导出及其上游输入。 */
function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 把输入引用限制为项目相对路径及实际 SHA-256。 */
function reference(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || typeof value.path !== 'string' || !value.path.trim() || !HASH.test(value.sha256 ?? '')) {
    throw new WorkflowError(`${label}需要项目路径和 SHA-256`);
  }
  return { path: value.path, sha256: value.sha256 };
}

/** 规范化卡片的来源声明，避免把任意字段传给文件加载器。 */
export function normalizeV4Animation(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !['source', 'report'].includes(value.sourceKind) || !TARGETS.has(value.target)) {
    throw new WorkflowError('帧动画来源或目标引擎无效');
  }
  if (value.sourceKind === 'source' && value.sheet !== undefined) throw new WorkflowError('帧序列来源不能指定图集');
  return { sourceKind: value.sourceKind, source: reference(value.source, '帧动画来源'), target: value.target,
    ...(value.sheet === undefined ? {} : { sheet: reference(value.sheet, '帧动画图集') }) };
}

/** 检查实际普通文件、摘要和大小；路径解析同时限制符号链接边界。 */
async function readRef(repo, ref, label) {
  const path = repoPath(repo, ref.path, label);
  const stat = await lstat(path.absolute);
  if (!stat.isFile() || stat.size === 0 || stat.size > MAX_SOURCE_BYTES) throw new WorkflowError(`${label}不是允许大小的普通文件`);
  const bytes = await readFile(path.absolute);
  if (!bytes.length || bytes.length > MAX_SOURCE_BYTES || digest(bytes) !== ref.sha256) {
    throw new WorkflowError(`${label}内容已变化或超出允许大小`);
  }
  return bytes;
}

/** 对所有来源文件和真实图像做校验，供预览和导出各自使用。 */
export async function loadV4Animation(repo, declaration) {
  const root = await realpath(repo);
  const input = normalizeV4Animation(declaration);
  await readRef(root, input.source, '帧动画来源');
  if (input.sheet) await readRef(root, input.sheet, '帧动画图集');
  const options = { projectRoot: root, target: input.target,
    ...(input.sourceKind === 'source' ? { source: input.source.path } : { report: input.source.path }),
    ...(input.sheet ? { sheet: input.sheet.path } : {}) };
  const workflow = input.sourceKind === 'source' ? await loadSourceSequence(options) : await loadWorkflow(options);
  // 加载器返回其实际读取版本，防止来源在预检和读取之间被替换。
  const { sourceSha256, reportSha256, sheetSha256 } = workflow.project.origin;
  if ((sourceSha256 ?? reportSha256) !== `sha256:${input.source.sha256}`
    || (input.sheet && sheetSha256 !== `sha256:${input.sheet.sha256}`)) {
    throw new WorkflowError('帧动画实际加载的来源与审阅清单不一致');
  }
  return { ...workflow, v4Declaration: input, repo: root };
}

/** 只向界面展示帧标识、尺寸和编辑需要的播放信息。 */
export function animationCardState(workflow) {
  const project = workflow.project;
  return { name: project.name, fps: project.fps, loop: project.loop, canvas: project.canvas,
    anchor: project.anchor, target: project.settings.target,
    rotationSupported: ROTATING.has(project.settings.target),
    frames: project.frames.map(({ id, source, width, height, durationMs, offset }) => ({
      id, name: source, width, height, durationMs, offset: { ...offset },
    })) };
}

/** 从已核对来源按帧编码 PNG，避免向卡片暴露文件路径。 */
export async function readV4AnimationFrame(workflow, frameId) {
  const frame = workflow.project.frames.find(({ id }) => id === frameId);
  if (!frame || !workflow.images.has(frameId)) throw new WorkflowError('找不到当前动画的来源帧');
  const bytes = await encodePng({ ...frame, data: workflow.images.get(frameId) });
  return { mimeType: 'image/png', data: bytes.toString('base64') };
}

/** 用稳定帧身份构造编辑工程，选择、顺序和位移均由用户提交。 */
function editedProject(workflow, edits) {
  if (!edits || !Array.isArray(edits.frames) || !edits.frames.length
    || edits.frames.length > workflow.project.frames.length
    || (edits.allowRotation !== undefined && typeof edits.allowRotation !== 'boolean')) {
    throw new WorkflowError('动画编辑需要至少一个有效帧和旋转设置');
  }
  if (edits.allowRotation && !ROTATING.has(workflow.project.settings.target)) {
    throw new WorkflowError('当前目标引擎不支持图集旋转');
  }
  const frames = new Map(workflow.project.frames.map((frame) => [frame.id, frame]));
  const chosen = edits.frames.map((entry) => {
    const frame = frames.get(entry?.id);
    if (!frame || !Number.isFinite(entry.x) || !Number.isFinite(entry.y)
      || Math.abs(entry.x) > 1e7 || Math.abs(entry.y) > 1e7) {
      throw new WorkflowError('动画帧标识或位移无效');
    }
    frames.delete(entry.id);
    return { ...frame, offset: { x: entry.x, y: entry.y } };
  });
  return { ...workflow.project, frames: chosen,
    settings: { ...workflow.project.settings, ...(edits.allowRotation === undefined ? {} : { allowRotation: edits.allowRotation }) } };
}

/** 确保导出记录绑定同一工作项、当前清单及该卡片代次。 */
function validContext(context) {
  if (!context || typeof context.workItemId !== 'string' || !context.workItemId.trim()
    || typeof context.generation !== 'string' || !context.generation.trim()) {
    throw new WorkflowError('帧动画导出缺少当前审阅身份');
  }
  return { workItemId: context.workItemId, manifestRef: reference(context.manifestRef, '审阅清单'), generation: context.generation };
}

/** 在目标父目录中完整准备产物，成功后一次性移动到新的导出目录。 */
export async function exportV4Animation(repo, workflow, edits, outputDir, context) {
  const root = await realpath(repo);
  if (workflow.repo !== root) throw new WorkflowError('帧动画来源不属于当前项目');
  const bound = validContext(context);
  await readRef(root, bound.manifestRef, '审阅清单');
  const current = await loadV4Animation(root, workflow.v4Declaration);
  const project = editedProject(current, edits);
  const bundle = await buildWorkflowBundle(current, project);
  const target = repoPath(root, outputDir, '动画导出目录');
  try {
    await lstat(target.absolute);
    throw new WorkflowError('动画导出目录已存在');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  // 仅使用已存在的项目内父目录，防止意外创建范围外的路径。
  const parent = dirname(target.absolute);
  if (!(await lstat(parent)).isDirectory()) throw new WorkflowError('动画导出父目录不存在');
  const staging = await mkdtemp(join(parent, '.frame-atlas-card-'));
  const files = [];
  /** 先写完整候选，再以其真实字节建立导出引用。 */
  async function add(name, bytes) {
    await mkdir(dirname(join(staging, name)), { recursive: true });
    await writeFile(join(staging, name), bytes, { flag: 'wx' });
    files.push({ path: `${target.relative}/${name}`, sha256: digest(bytes) });
  }
  try {
    for (const item of bundle.files) await add(item.file, item.bytes);
    await add('project.json', Buffer.from(JSON.stringify(bundle.project, null, 2) + '\n'));
    await add('animation.json', Buffer.from(JSON.stringify(bundle.manifest, null, 2) + '\n'));
    const adapters = await listAdapterFiles(bundle.manifest.target);
    if (!adapters.length) throw new WorkflowError('目标引擎缺少图集适配器');
    for (const adapter of adapters) await add(`adapter/${bundle.manifest.target}/${adapter.name}`, await readFile(adapter.path));
    const record = { schemaVersion: '1.0', context: bound, declaration: current.v4Declaration,
      target: bundle.manifest.target, files, frameCount: bundle.manifest.frames.length,
      rotatedCount: bundle.manifest.frames.filter((frame) => frame.packingRotation === 90).length };
    const bytes = Buffer.from(JSON.stringify(record, null, 2) + '\n');
    await writeFile(join(staging, 'export.json'), bytes, { flag: 'wx' });
    // 重查清单和目录，避免导出期间源文件更新或路径被改指。
    await readRef(root, bound.manifestRef, '审阅清单');
    await loadV4Animation(root, current.v4Declaration);
    repoPath(root, outputDir, '动画导出目录');
    await rename(staging, target.absolute);
    return { exportRef: { path: `${target.relative}/export.json`, sha256: digest(bytes) },
      files, target: record.target, frameCount: record.frameCount, rotatedCount: record.rotatedCount };
  } finally {
    // 暂存目录由本次调用唯一创建，成功移动后该路径已不存在。
    await rm(staging, { recursive: true, force: true });
  }
}

/** 复读导出清单、所有实际文件与当前来源，重建图集并核对适配器。 */
export async function verifyV4AnimationExport(repo, exportRef, context) {
  const root = await realpath(repo);
  const ref = reference(exportRef, '动画导出记录');
  const bound = validContext(context);
  await readRef(root, bound.manifestRef, '审阅清单');
  const bytes = await readRef(root, ref, '动画导出记录');
  let record;
  try { record = JSON.parse(bytes); } catch { throw new WorkflowError('动画导出记录不是有效 JSON'); }
  if (record?.schemaVersion !== '1.0' || !isDeepStrictEqual(record.context, bound)
    || !Array.isArray(record.files) || !TARGETS.has(record.target)) throw new WorkflowError('动画导出记录与当前审阅不匹配');
  const directory = ref.path.slice(0, ref.path.lastIndexOf('/'));
  if (!directory || ref.path !== `${directory}/export.json`) throw new WorkflowError('动画导出记录路径无效');
  const seen = new Set();
  for (const item of record.files) {
    const entry = reference(item, '动画导出文件');
    if (!entry.path.startsWith(`${directory}/`) || seen.has(entry.path)) throw new WorkflowError('动画导出文件路径重复或不属于导出目录');
    seen.add(entry.path);
    await readRef(root, entry, '动画导出文件');
  }
  const find = (suffix) => record.files.find((entry) => entry.path === `${directory}/${suffix}`);
  const projectRef = find('project.json');
  const runtimeRef = find('animation.json');
  if (!projectRef || !runtimeRef) throw new WorkflowError('动画导出缺少工程或运行时清单');
  const source = await loadV4Animation(root, record.declaration);
  if (source.v4Declaration.target !== record.target) throw new WorkflowError('动画目标引擎已变化');
  const project = JSON.parse(await readRef(root, projectRef, '动画工程'));
  const runtimePath = repoPath(root, runtimeRef.path, '动画运行时清单').absolute;
  const manifest = await verifyWorkflowBundle(source, project, runtimePath, root, await readRef(root, runtimeRef, '动画运行时清单'));
  if (manifest.frames.length !== record.frameCount
    || manifest.frames.filter((frame) => frame.packingRotation === 90).length !== record.rotatedCount
    || manifest.pages.some(({ file }) => !find(file))) throw new WorkflowError('动画图集页与导出记录不一致');
  const adapters = await listAdapterFiles(record.target);
  if (!adapters.length) throw new WorkflowError('目标引擎缺少图集适配器');
  for (const adapter of adapters) {
    const exported = find(`adapter/${record.target}/${adapter.name}`);
    if (!exported || exported.sha256 !== digest(await readFile(adapter.path))) {
      throw new WorkflowError('动画导出缺少匹配的目标引擎适配器');
    }
  }
  return { exportRef: ref, files: record.files, target: record.target,
    frameCount: record.frameCount, rotatedCount: record.rotatedCount };
}
