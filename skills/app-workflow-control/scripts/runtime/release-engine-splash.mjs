import { readFileSync } from 'node:fs';
import { fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { releaseFile, releaseFileCurrent } from './platform-release-files.mjs';

/** 仅处理引擎内建闪屏，系统启动屏和渠道加载入口由各自的宿主管理。 */
export function needsEngineSplash(stack, request) {
  return ['unity', 'cocos'].includes(stack) && (request.action === 'generate-startup'
    || (request.action === 'export' && request.mode === 'release'));
}

/** 同时用于待办消息和聊天取回请求，避免没有单独生成图片时遗漏默认标识。 */
export function splashInstructions(stack, request) {
  if (!needsEngineSplash(stack, request)) return '';
  const task = request.action === 'generate-startup' ? '将生成的正式图片配置为自定义启动图。'
    : '构建前默认关闭引擎启动页，已选启动图或已有正式定制时使用定制图并移除默认引擎标识。';
  const editor = stack === 'unity' ? '在 Unity Player Settings 的 Splash Image 中关闭 Show Splash Screen，定制时关闭 Show Unity Logo 并绑定正式 Sprite。'
    : '在 Cocos Creator 的闪屏设置和当前平台构建选项中关闭或替换默认 Logo，回读导出设置。';
  return task + editor + '保留系统启动屏。版本或许可不允许时报告阻塞，不绕过限制。按 platform-release-review.md#engine-splash 在 evidencePath 的 JSON 中回填 engineSplash。';
}

/** 大小上限针对项目设置和内嵌启动图，避免把整个安装包当作配置读取。 */
function readSource(repo, ref) {
  if (ref.bytes > 48 * 1024 * 1024) throw new WorkflowError('引擎启动页配置或图片过大');
  return readFileSync(repoPath(repo, ref.path).absolute);
}

/** 只认 PlayerSettings 真实开关和已导入的启动图，不能把自定义图叠在默认 Unity 标识上。 */
function unitySettings(repo, settings, image) {
  const name = 'ProjectSettings/ProjectSettings.asset';
  if (settings.path !== name && !settings.path.endsWith('/' + name)) throw new WorkflowError('请提供 Unity 工程的 ProjectSettings/ProjectSettings.asset');
  const yaml = readSource(repo, settings).toString('utf8').replaceAll('\r\n', '\n');
  const switches = [...yaml.matchAll(/^  m_ShowUnitySplashScreen: ([01]) *$/gm)];
  if (!/^PlayerSettings: *$/m.test(yaml) || switches.length !== 1 || switches[0][1] !== (image ? '1' : '0')) {
    throw new WorkflowError('Unity 引擎启动页实际开关与关闭或替换方式不符');
  }
  if (!image) return [];
  const logos = [...yaml.matchAll(/^  m_ShowUnitySplashLogo: ([01]) *$/gm)];
  if (logos.length !== 1 || logos[0][1] !== '0') throw new WorkflowError('Unity 自定义启动页必须关闭 Show Unity Logo');
  if (!image.path.startsWith(settings.path.slice(0, -name.length) + 'Assets/')) throw new WorkflowError('Unity 启动图须使用当前工程导入的正式图片');
  const meta = releaseFile(repo, image.path + '.meta');
  const guid = /^guid: ([a-f\d]{32}) *$/mi.exec(readSource(repo, meta).toString('utf8'))?.[1];
  const list = /^  m_SplashScreenLogos: *\n((?:(?:  - |    )[^\n]*(?:\n|$))+)/m.exec(yaml)?.[1] ?? '';
  const sprites = [...list.matchAll(/^  - (?:logo|m_Logo): *\{fileID: *-?[1-9]\d*, *guid: *([a-f\d]{32}),[^}\n]*\}/gmi)];
  // 自定义序列仍可能夹有默认 Logo 或空引用，不能只找一张匹配的图就算通过。
  if (!guid || /^0+$/.test(guid) || sprites.length !== (list.match(/^  - /gm) ?? []).length
    || sprites.some(match => /^0+$/.test(match[1])) || !sprites.some(match => match[1] === guid)) {
    throw new WorkflowError('Unity 启动图 GUID 与已配置的启动 Sprite 不一致或仍有默认条目');
  }
  return [meta];
}

/** Creator 以当前构建实际消费的 splashScreen 为准，不凭编辑器预览或缺字段推断已关闭。 */
function creatorSettings(repo, settings, image) {
  let splash;
  try { splash = JSON.parse(readSource(repo, settings).toString('utf8').replace(/^\uFEFF/, '')).splashScreen; }
  catch { throw new WorkflowError('Cocos Creator 引擎启动页需要有效的构建设置 JSON'); }
  if (!image) {
    if (splash?.totalTime !== 0 && splash?.logo?.type !== 'none') throw new WorkflowError('Cocos Creator 仍有默认标识或未证明引擎启动页已关闭');
    return [];
  }
  // 自定义 Logo 和无 Logo 的自定义背景均须能追溯到同一张实际交付图。
  const source = splash?.logo?.type === 'custom' ? splash.logo
    : splash?.logo?.type === 'none' && splash.background?.type === 'custom' ? splash.background : null;
  const encoded = source?.base64;
  if (!source || !splash.background || !Number.isFinite(splash.totalTime) || splash.totalTime <= 0 || typeof encoded !== 'string'
    || !readSource(repo, image).equals(Buffer.from(encoded.replace(/^data:image\/[^;,]+;base64,/i, ''), 'base64'))) {
    throw new WorkflowError('Cocos Creator 自定义启动图与构建设置不一致，不能保留默认 Logo');
  }
  return [];
}

/** 从既有工程报告回读原件。仅记录实际参与启动的配置、正式图片及绑定文件。 */
function verifySettings(repo, stack, proof, selectedImage) {
  if (!['disabled', 'custom'].includes(proof.mode) || (proof.mode === 'custom') !== Boolean(proof.imagePath)
    || (selectedImage && proof.imagePath !== selectedImage)) throw new WorkflowError('引擎启动页必须关闭或使用本次指定的自定义图');
  const settings = releaseFile(repo, proof.settingsPath);
  const image = proof.imagePath && releaseFile(repo, proof.imagePath);
  if (image && !/\.(png|jpe?g|webp)$/i.test(image.path)) throw new WorkflowError('请提供正式引擎启动页图片');
  const refs = stack === 'unity' ? unitySettings(repo, settings, image) : creatorSettings(repo, settings, image);
  return [settings, ...(image ? [image] : []), ...refs];
}

/** 核验本次平台请求，生成启动图与正式导出分别回读，不能跨平台、跨包套用。 */
export function verifyEngineSplash(repo, context, platformId, request, selectedImage) {
  const { evidence, output } = request;
  if (evidence.bytes > 4 * 1024 * 1024) throw new WorkflowError('引擎启动页工程报告过大');
  const proof = readJson(repo, evidence.path, '引擎启动页工程报告')?.engineSplash;
  const exporting = request.action === 'export';
  if (!proof || proof.stack !== context.stack || proof.platformId !== platformId || proof.requestId !== request.id
    || (exporting && proof.packagePath !== output.path)
    || fileIdentityKey(repo, proof.settingsPath) === fileIdentityKey(repo, evidence.path)) {
    throw new WorkflowError('引擎启动页 engineSplash 未绑定本轮引擎、平台、请求、独立配置或候选包');
  }
  return verifySettings(repo, context.stack, proof, exporting ? selectedImage : output.path);
}

/** 展示时检查原件状态，正式放行还会重新解析其真实内容。 */
export function splashCurrent(repo, refs) {
  return Array.isArray(refs) && refs.length > 0 && refs.every(ref => releaseFileCurrent(repo, ref));
}

/** 独立发布同样检查实际目标与包，避免绕过平台卡直接进入批准或发布。 */
export function assertPublishSplash(repo, work, manifest) {
  if (work.workItemType !== 'RELEASE' || work.releaseIntent !== 'publish' || !['unity', 'cocos'].includes(work.stack)) return;
  const items = manifest.items.filter(row => row.category === 'engine-splash');
  if (items.length !== 1 || items[0].status !== 'PASS') throw new WorkflowError('正式发布缺少当前候选的 engine-splash 引擎启动页检查');
  const proof = readJson(repo, items[0].path, '正式发布引擎启动页检查')?.engineSplash;
  if (!proof || proof.stack !== work.stack || proof.workItemId !== work.workItemId || !proof.target
    || proof.target !== work.action?.target) throw new WorkflowError('引擎启动页证据未绑定发布工作项和目标');
  releaseFile(repo, proof.packagePath, { format: true });
  verifySettings(repo, work.stack, proof);
}
