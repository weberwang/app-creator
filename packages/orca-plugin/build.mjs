#!/usr/bin/env node
import { copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { workshopReviewPresentation } from '../../skills/app-workflow-control/scripts/runtime/workshop-review-presentation.mjs';
import { publishPluginBundle, stageWorkshopRuntime } from '../codex-plugin/build.mjs';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** 复用 Codex 工坊片段，并提供 Orca 备用面板沙箱允许的内联脚本。 */
export function writeOrcaPanel(source, destination, viewer = '') {
  const viewMarker = '<!-- WORKSHOP_OVERVIEW_VIEW -->';
  const scriptMarker = '<!-- WORKSHOP_PANEL_SCRIPT -->';
  const template = readFileSync(join(source, 'panel.html'), 'utf8');
  if (!template.includes(viewMarker) || !template.includes(scriptMarker)) throw new Error('Orca 面板模板缺少工坊插入位置');
  const workshop = readFileSync(join(source, '../../skills/app-workflow-control/assets/app-workshop.html'), 'utf8');
  // 视图放进模板，工作区切换时可以重新挂载；共享函数只在页面加载时定义一次。
  const view = workshop.match(/^([\s\S]*?)<script>([\s\S]*)<\/script>\s*$/u);
  if (!view) throw new Error('工坊预览片段缺少挂载脚本');
  const presentation = workshopReviewPresentation({ dashboard: true });
  const adapter = readFileSync(join(source, 'panel.mjs'), 'utf8');
  const review = readFileSync(join(source, 'review-view.mjs'), 'utf8').replace(/^export (?=(?:async )?function )/gm, '');
  const releaseCss = readFileSync(join(source, '../../skills/app-workflow-control/assets/workshop-platform-release.css'), 'utf8');
  const releaseJs = readFileSync(join(source, '../../skills/app-workflow-control/assets/workshop-platform-release.js'), 'utf8');
  const imageJs = readFileSync(join(source, '../../skills/app-workflow-control/assets/workshop-image-generation.js'), 'utf8');
  const historyJs = readFileSync(join(source, '../../skills/app-workflow-control/assets/workshop-history.js'), 'utf8');
  const historyCss = readFileSync(join(source, '../../skills/app-workflow-control/assets/workshop-history.css'), 'utf8');
  const trackingJs = readFileSync(join(source, '../../skills/app-workflow-control/assets/workshop-tracking.js'), 'utf8');
  const trackingCss = readFileSync(join(source, '../../skills/app-workflow-control/assets/workshop-tracking.css'), 'utf8');
  const cardActions = readFileSync(join(source, '../../skills/app-workflow-control/assets/workshop-card-actions.js'), 'utf8');
  const overview = readFileSync(join(source, '../../skills/app-workflow-control/assets/workshop-stage-overview.html'), 'utf8');
  const overviewParts = overview.match(/^([\s\S]*?)<script>([\s\S]*)<\/script>\s*$/u);
  if (!overviewParts) throw new Error('工坊阶段概览缺少渲染脚本');
  const orcaReview = readFileSync(join(source, '../../skills/app-workflow-control/assets/workshop-orca-review.js'), 'utf8');
  const script = `window.workshopOrcaNative = true;\n${presentation.script}\n${cardActions}\n${releaseJs}\n${imageJs}\n${viewer}\n${historyJs}\n${trackingJs}\n${overviewParts[2]}\n${orcaReview}\n${view[2]}\n${review}\n${adapter}`.replace(/<(?=\/script)/gi, '\\x3c');
  const html = template.replace('</head>', () => `<style>${presentation.style}</style></head>`)
    .replace(viewMarker, () => view[1].replace('<!-- WORKSHOP_PLATFORM_RELEASE -->', () => `<style>${releaseCss}\n${historyCss}\n${trackingCss}</style>`)
    .replace('<!-- WORKSHOP_IMAGE_GENERATION -->', '')
    .replace('<!-- WORKSHOP_STAGE_OVERVIEW -->', () => overviewParts[1]))
    .replace(scriptMarker, () => `<script>\n(() => {\n'use strict';\n${script}\n})();\n</script>`);
  writeFileSync(join(destination, 'panel.html'), html);
}

/** 生成可注册到 Orca 的原生包和本机共享运行时。 */
export function buildOrcaPlugin({ root = PROJECT_ROOT, installRuntime } = {}) {
  const projectRoot = resolve(root);
  const source = join(projectRoot, 'packages', 'orca-plugin');
  const output = join(projectRoot, '.agents', 'orca-plugins', 'app-creator-workshop');
  const plugin = join(output, 'plugin');
  const skills = join(output, 'runtime', 'skills');
  publishPluginBundle(output, (stage) => {
    const destination = join(stage, 'plugin');
    mkdirSync(destination);
    for (const name of ['panel.html', 'panel.mjs', 'worker.mjs']) {
      const file = join(source, name);
      if (!lstatSync(file).isFile()) throw new Error(`Orca 插件入口须为普通文件：${file}`);
    }
    copyFileSync(join(source, 'worker.mjs'), join(destination, 'worker.mjs'));
    const manifest = JSON.parse(readFileSync(join(source, 'orca-plugin.json'), 'utf8'));
    manifest.version = JSON.parse(readFileSync(join(projectRoot, 'packages', 'codex-plugin', 'plugin.json'), 'utf8')).version;
    // Orca 1.4.291 不展开插件根路径，技能运行时放在原生插件文件数量限制之外。
    manifest.contributes.mcpServers = [{
      name: 'app-creator-workshop-orca',
      command: process.execPath,
      args: [join(skills, 'app-workflow-control', 'scripts', 'module-entity-review-mcp.mjs')],
      env: { APP_WORKSHOP_ORCA_NATIVE: '1' },
    }];
    writeFileSync(join(destination, 'orca-plugin.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    writeFileSync(join(destination, 'runtime-location.mjs'), `/** 构建时绑定当前机器的工坊运行时。 */\nexport const workshopSkillsPath = ${JSON.stringify(skills)};\n`);
    const runtime = join(stage, 'runtime');
    stageWorkshopRuntime(runtime, join(projectRoot, 'skills'), installRuntime);
    writeOrcaPanel(source, destination, readFileSync(join(runtime, 'skills/app-workflow-control/assets/v4-model-viewer.bundle.js'), 'utf8'));
    writeFileSync(join(runtime, 'plugin.json'), `${JSON.stringify({ version: manifest.version })}\n`);
  });
  return { plugin, skills };
}

/** 命令入口输出应在 Orca 插件管理中添加的目录。 */
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 2) throw new Error('Orca 插件构建命令不接受额外参数');
    const { plugin } = buildOrcaPlugin();
    console.log(`Orca 原生插件构建完成：${plugin}`);
  } catch (error) {
    console.error(`Orca 原生插件构建失败：${error.message}`);
    process.exitCode = 1;
  }
}
