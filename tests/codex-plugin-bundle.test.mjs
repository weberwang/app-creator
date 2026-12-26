import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import test from 'node:test';
import { parse as parseToml } from 'smol-toml';
import { buildCodexPlugin } from '../packages/codex-plugin/build.mjs';
import { STACKS } from '../packages/installer/install-project-skills.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
// 每个专用角色必须连同可用任务技能一起交付。
const workshopAgentSkills = {
  character_animator: 'app-animation',
  game_designer: 'app-product-planning',
  level_designer_2d: 'app-level-design-2d',
  level_designer_3d: 'app-3d-scene-workflow',
  live_ops_designer: 'app-release',
  modeler_3d: 'app-3d-modeling',
  multiplayer_engineer: 'app-architecture',
  narrative_designer: 'app-product-planning',
  product_planner: 'app-product-planning',
  rigger_2d: 'app-character-rigging',
  rigger_3d: 'app-character-rigging',
  technical_artist: 'app-asset-workflow',
  vfx_artist: 'app-feedback',
};
const workshopAgentFiles = Object.keys(workshopAgentSkills).map((name) => `${name}.toml`).sort();
const originalWorkshopRoles = ['character_animator', 'level_designer_3d', 'modeler_3d', 'rigger_2d'];
// 角色配置与任务能力分开校验，避免打包后退回旧模型或丢失专项规范。
const effortByRole = {
  character_animator: 'high',
  vfx_artist: 'high',
  narrative_designer: 'high',
  level_designer_2d: 'high',
  live_ops_designer: 'medium',
};

/** 读取真实清单与控制器输出。 */
function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** 将源码放入独立目录，模拟插件与目标项目分别安装。 */
function createFixture(t) {
  const tempRoot = resolve(tmpdir());
  const temp = mkdtempSync(join(tempRoot, 'app-creator-codex-plugin-'));
  t.after(() => {
    assert.ok(temp.startsWith(join(tempRoot, 'app-creator-codex-plugin-')));
    rmSync(temp, { recursive: true, force: true });
  });
  // 覆盖终端单引号、路径空格及 HTML 实体转义。
  const source = join(temp, "App's & source");
  const project = join(temp, 'game project');
  mkdirSync(join(source, 'packages', 'codex-plugin'), { recursive: true });
  mkdirSync(project);
  cpSync(join(root, 'skills'), join(source, 'skills'), {
    recursive: true,
    filter: (path) => !/[\\/]node_modules$/.test(path),
  });
  for (const file of ['plugin.json', 'mcp.json', 'init-project-agents.mjs', 'restart-workshop.mjs']) {
    cpSync(join(root, 'packages', 'codex-plugin', file), join(source, 'packages', 'codex-plugin', file));
  }
  for (const directory of ['agents', 'assets', 'skills']) {
    cpSync(join(root, 'packages', 'codex-plugin', directory), join(source, 'packages', 'codex-plugin', directory), { recursive: true });
  }
  for (const path of ['.git', 'output', 'node_modules', 'skills/app-workflow-control/node_modules']) {
    const directory = join(source, path);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'local-only.txt'), '本地文件');
  }
  return { source, project };
}

test('完整 Codex 插件保留全部技能与 MCP 入口，能从独立项目调用', { timeout: 60000 }, (t) => {
  const { source, project } = createFixture(t);
  const { output } = buildCodexPlugin({
    root: source,
    /** CI 使用锁文件检查代替联网安装，共享依赖由正式构建命令准备。 */
    installRuntime(runtimePath) {
      assert.ok(readJson(join(runtimePath, 'package-lock.json')).packages['node_modules/ajv']);
      assert.ok(readJson(join(runtimePath, 'package-lock.json')).packages['node_modules/markdown-it']);
    },
  });
  const market = readJson(join(root, '.agents/plugins/marketplace.json'));
  const manifest = readJson(join(output, 'plugin.json'));
  const [registered] = market.plugins;
  assert.equal(market.plugins.length, 1);
  assert.equal(`${manifest.name}@${market.name}`, 'app-creator-workshop@app-creator');
  assert.equal(market.interface.displayName, 'App Creator');
  assert.equal(registered.name, manifest.name);
  assert.equal(resolve(source, registered.source.path), output);
  const presentation = manifest.extensions['com.openai'].interface;
  assert.equal(presentation.developerName, 'App Creator');
  assert.equal(presentation.displayName, 'App 制作工坊');
  assert.equal(presentation.composerIcon, './skills/app-workflow-control/assets/workshop-sidebar-icon.png');
  assert.equal(presentation.logo, './assets/workshop-icon.png');
  const sideIcon = readFileSync(join(output, presentation.composerIcon));
  assert.deepEqual(sideIcon, readFileSync(join(source, presentation.composerIcon)));
  assert.deepEqual(
    readFileSync(join(output, presentation.logo)),
    readFileSync(join(source, 'packages', 'codex-plugin', presentation.logo)),
  );
  assert.ok(manifest.extensions['com.openai'].requires_local_executor);
  const onboarding = manifest.extensions['com.openai'].onboardingSkill;
  assert.equal(onboarding, './skills/app-workshop-setup/SKILL.md');
  assert.ok(existsSync(join(output, onboarding)));
  assert.deepEqual(readdirSync(join(output, 'agents')).sort(), workshopAgentFiles);
  for (const [name, skill] of Object.entries(workshopAgentSkills)) {
    const config = parseToml(readFileSync(join(output, 'agents', `${name}.toml`), 'utf8'));
    assert.equal(config.name, name);
    assert.ok(config.developer_instructions.trim());
    assert.equal(config.model, 'gpt-6.3-astra', `${name} 模型配置错误`);
    assert.equal(config.model_reasoning_effort, effortByRole[name] ?? 'xhigh', `${name} 推理强度错误`);
    const skillPath = join(output, 'skills', skill, 'SKILL.md');
    assert.ok(existsSync(skillPath), `${name} 缺少任务技能 ${skill}`);
    const rolePath = join(output, 'skills', skill, 'references', 'roles', `${name}.md`);
    assert.ok(config.developer_instructions.includes(`app-creator-workshop:${skill}`), `${name} 缺少插件技能标识`);
    assert.ok(config.developer_instructions.includes(`${skill}/SKILL.md`), `${name} 缺少主责技能入口`);
    assert.ok(config.developer_instructions.includes(`references/roles/${name}.md`), `${name} 缺少角色专项入口`);
    assert.ok(existsSync(rolePath), `${name} 的角色专项未随插件交付`);
    const roleText = readFileSync(rolePath, 'utf8');
    assert.ok(roleText.trim(), `${name} 的角色专项为空`);
    // 对本地 Markdown 链接检查同文件循环，章节内自引仍可能有合理用途。
    for (const [, href] of roleText.matchAll(/\]\(([^)]+)\)/g)) {
      const target = href.split('#')[0];
      if (!target || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) continue;
      const linked = resolve(dirname(rolePath), decodeURIComponent(target));
      assert.notEqual(linked, resolve(rolePath), `${name} 的角色专项存在自循环`);
      assert.ok(existsSync(linked), `${name} 的角色专项引用缺失 ${href}`);
    }
    if (!originalWorkshopRoles.includes(name)) {
      assert.ok(config.developer_instructions.includes(skill), `${name} 未引用任务技能 ${skill}`);
      assert.ok(readFileSync(skillPath, 'utf8').includes(name), `${skill} 未接入专用角色 ${name}`);
    }
  }
  /** 从构建成品运行显式初始化命令，避免测试误用仓库源码中的模板。 */
  function initProjectAgents(target, env = process.env) {
    return spawnSync(process.execPath, [join(output, 'init-project-agents.mjs'), '--project', target], {
      cwd: project, encoding: 'utf8', env,
    });
  }

  const installedAgents = join(project, '.codex', 'agents');
  mkdirSync(installedAgents, { recursive: true });
  const conflict = join(installedAgents, 'rigger_2d.toml');
  writeFileSync(conflict, '# 项目已有自定义配置\n');
  const rejected = initProjectAgents(project);
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /rigger_2d\.toml/u);
  assert.deepEqual(readdirSync(installedAgents), ['rigger_2d.toml']);
  assert.equal(readFileSync(conflict, 'utf8'), '# 项目已有自定义配置\n');
  rmSync(conflict);
  for (const attempt of [1, 2]) {
    const installed = initProjectAgents(project);
    assert.equal(installed.status, 0, `第 ${attempt} 次初始化: ${installed.stderr}`);
    assert.deepEqual(readdirSync(installedAgents).sort(), workshopAgentFiles);
    for (const file of workshopAgentFiles) {
      const installedRole = readFileSync(join(installedAgents, file));
      assert.deepEqual(installedRole, readFileSync(join(output, 'agents', file)));
      assert.ok(installedRole.toString().includes(`name = "${file.slice(0, -5)}"`));
    }
  }
  // 以独立项目为当前目录，全局角色通过插件提供的技能目录解析相对规范。
  const resolutionHome = join(dirname(project), 'role resolution home');
  const globalResolution = spawnSync(process.execPath, [join(output, 'init-project-agents.mjs'), '--global'], {
    cwd: project, encoding: 'utf8', env: { ...process.env, CODEX_HOME: resolutionHome },
  });
  assert.equal(globalResolution.status, 0, globalResolution.stderr);
  for (const [name, skill] of Object.entries(workshopAgentSkills)) {
    const config = parseToml(readFileSync(join(resolutionHome, 'agents', `${name}.toml`), 'utf8'));
    const instructions = config.developer_instructions;
    // 拒绝绑定本机仓库或某次安装的缓存版本，插件升级后应继续可解析。
    assert.doesNotMatch(instructions, /(?:[a-z]:[\\/]|\/(?:Users|home|mnt)\/|\.codex[\\/]plugins[\\/]cache)/i, `${name} 引用了本机绝对路径或插件缓存`);
    const pluginName = instructions.match(/app-creator-workshop:(app-[a-z0-9-]+)/)?.[1];
    const entryName = instructions.match(/(app-[a-z0-9-]+)\/SKILL\.md/)?.[1];
    const relativeReference = instructions.match(/references\/roles\/[a-z0-9_]+\.md/)?.[0];
    assert.equal(pluginName, skill, `${name} 的插件技能标识不匹配`);
    assert.equal(entryName, skill, `${name} 的技能入口不匹配`);
    assert.equal(relativeReference, `references/roles/${name}.md`, `${name} 的角色规范路径不匹配`);
    const installedEntry = join(output, 'skills', entryName, 'SKILL.md');
    const installedReference = resolve(dirname(installedEntry), relativeReference);
    assert.ok(existsSync(installedEntry), `${name} 的插件技能入口不存在`);
    assert.ok(existsSync(installedReference), `${name} 的插件角色规范无法解析`);
  }

  const linkedProject = join(source, 'linked-project');
  const outside = join(source, 'outside');
  mkdirSync(linkedProject);
  mkdirSync(outside);
  symlinkSync(outside, join(linkedProject, '.codex'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.notEqual(initProjectAgents(linkedProject).status, 0);
  assert.deepEqual(readdirSync(outside), []);
  const customHome = join(outside, '.codex');
  const protectedHome = initProjectAgents(outside, { ...process.env, CODEX_HOME: customHome });
  assert.notEqual(protectedHome.status, 0);
  assert.match(protectedHome.stderr, /CODEX_HOME/u);
  assert.equal(existsSync(customHome), false);

  const globalHome = join(outside, 'isolated codex home');
  const globalAgents = join(globalHome, 'agents');
  mkdirSync(globalAgents, { recursive: true });
  const namedRole = join(globalAgents, 'my-modeler.toml');
  const sameFile = join(globalAgents, 'rigger_2d.toml');
  const namedConfig = "# 自定义角色文件名\nname = 'modeler_3d'\ndescription = '已有建模角色'\ndeveloper_instructions = '保留原项目约定'\n";
  const sameFileConfig = '# 本机已有配置\n';
  writeFileSync(namedRole, namedConfig);
  writeFileSync(sameFile, sameFileConfig);
  /** 使用隔离的全局目录，避免读取或修改测试机的个人角色。 */
  function initGlobalAgents(...options) {
    return spawnSync(process.execPath, [join(output, 'init-project-agents.mjs'), '--global', ...options], {
      cwd: project, encoding: 'utf8', env: { ...process.env, CODEX_HOME: globalHome },
    });
  }
  assert.notEqual(initGlobalAgents('--project', project).status, 0);
  assert.deepEqual(readdirSync(globalAgents).sort(), ['my-modeler.toml', 'rigger_2d.toml']);
  const globalTemplateFiles = workshopAgentFiles.filter((file) => !['modeler_3d.toml', 'rigger_2d.toml'].includes(file));
  for (const attempt of [1, 2]) {
    const installed = initGlobalAgents();
    assert.equal(installed.status, 0, `第 ${attempt} 次全局初始化: ${installed.stderr}`);
    assert.match(installed.stdout, /my-modeler\.toml/u);
    assert.match(installed.stdout, /rigger_2d\.toml/u);
    assert.deepEqual(readdirSync(globalAgents).sort(), [...globalTemplateFiles, 'my-modeler.toml', 'rigger_2d.toml'].sort());
    assert.equal(readFileSync(namedRole, 'utf8'), namedConfig);
    assert.equal(readFileSync(sameFile, 'utf8'), sameFileConfig);
    for (const file of globalTemplateFiles) {
      assert.deepEqual(readFileSync(join(globalAgents, file)), readFileSync(join(output, 'agents', file)));
    }
  }
  const customizedDesigner = join(globalAgents, 'game_designer.toml');
  const customDesignerConfig = "# 项目团队的策划配置\nname = 'game_designer'\n";
  writeFileSync(customizedDesigner, customDesignerConfig);
  const reinstalled = initGlobalAgents();
  assert.equal(reinstalled.status, 0, reinstalled.stderr);
  assert.match(reinstalled.stdout, /game_designer\.toml/u);
  assert.equal(readFileSync(customizedDesigner, 'utf8'), customDesignerConfig);

  assert.deepEqual(
    readdirSync(join(output, 'skills')).sort(),
    [...readdirSync(join(source, 'skills')), 'app-workshop-setup'].sort(),
  );
  for (const directory of ['.git', 'output', 'node_modules', 'skills/app-workflow-control/node_modules']) {
    assert.equal(existsSync(join(output, directory)), false);
  }
  for (const name of ['app-creator-workflow', 'app-workflow-control']) {
    assert.ok(existsSync(join(output, 'skills', name, 'SKILL.md')), name);
  }
  assert.ok(existsSync(join(output, 'skills/app-creator-workflow/references/module-entity-review.md')));
  for (const stack of STACKS) {
    assert.ok(existsSync(join(output, 'skills', `app-stack-${stack}`, 'profile.json')), stack);
  }

  const controller = join(output, 'skills/app-workflow-control/scripts/workflow-control.mjs');
  /** 在没有项目技能的目录中运行包内控制器，读取其 JSON 响应。 */
  const run = (args) => JSON.parse(execFileSync(process.execPath, [controller, ...args, '--repo', project], {
    cwd: project, encoding: 'utf8',
  }));
  // 从成品模板绑定场景，验证首关、模块进度和运行时都读到同一份合同。
  const scope = readJson(join(output, 'skills/app-workflow-control/templates/level-production-scope.json'));
  scope.stack = 'unity';
  writeFileSync(join(project, 'level-scope.json'), JSON.stringify(scope));
  const initialized = run([
    'init', '--stack', 'unity', '--id', 'scene', '--type', 'SCENE', '--objective', '验证插件场景入口',
    '--design-route', 'world-3d', '--object-id', 'shore', '--project-id', scope.projectId,
    '--production-scope', 'level-scope.json', '--production-batch', 'shore-first',
  ]);
  const { metadata } = run(['status', '--work-item', initialized.metadata.workItemPath]);
  assert.match(initialized.next.join(' '), /design\.feedback/u);
  assert.equal(metadata.levelPlan.scenes[0].editor.kind, 'none');
  assert.equal(metadata.levelPlan.levelCount, 1);
  assert.equal(metadata.levelPlan.firstSceneCount, 2);
  assert.match(metadata.levelPlan.summary, /首关共 2 个场景.*V4 人工验收/);
  assert.deepEqual(metadata.sceneWorkflow, {
    path: join(output, 'skills/app-3d-scene-workflow/SKILL.md'), stage: 'V1', anchor: 'stage-v1',
  });
  assert.equal(existsSync(join(project, '.agents', 'skills')), false);

  const { mcpServers } = readJson(join(output, 'mcp.json'));
  const server = mcpServers['app-creator-workshop'];
  assert.equal(server.type, 'stdio');
  assert.deepEqual(server.args, ['${PLUGIN_ROOT}/skills/app-workflow-control/scripts/module-entity-review-mcp.mjs', '--compact-tools']);
  assert.deepEqual(Object.keys(server).sort(), ['args', 'command', 'type']);
  assert.deepEqual(manifest.extensions['com.openai'].interface.capabilities, ['Interactive', 'Read', 'Write']);
  const args = server.args.map((arg) => arg.replace('${PLUGIN_ROOT}', output));
  const requests = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {} } },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'resources/list' },
    { id: 4, method: 'tools/call', params: { name: 'read_app_workshop', arguments: { projectPath: project } } },
    { id: 5, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/entity-file.html' } },
    { id: 6, method: 'tools/call', params: { name: 'show_app_workshop', arguments: { projectPath: project } } },
    { id: 7, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/v2-sketch-review.html' } },
    { id: 8, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/stage5-review.html' } },
    { id: 9, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/stage2-review.html' } },
    { id: 10, method: 'tools/call', params: { name: 'read_app_workshop_stage', arguments: { projectPath: project, stageId: 'commercial-initiation' } } },
    { id: 11, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/v3-review.html' } },
    { id: 12, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/stage3-review-entities.html' } },
    { id: 13, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/stage4-style-review.html' } },
    { id: 14, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/v4-asset-review.html' } },
    { id: 15, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/v4-frame-animation.html' } },
    { id: 16, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/stage4-app-recommendation.html' } },
    { id: 17, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/project-workshop.html' } },
    { id: 18, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/workshop.html' } },
    { id: 19, method: 'tools/call', params: { name: 'open_app_workshop', arguments: {} } },
    { id: 20, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/v0-review.html' } },
    { id: 21, method: 'tools/call', params: { name: 'show_app_workshop', arguments: {
      projectPath: project, unknownSession: 'test-id',
    } } },
    { id: 22, method: 'resources/read', params: { uri: 'ui://app-workshop/v4/project-workshop.html' } },
    { id: 23, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/stage1-concept-review.html' } },
    { id: 24, method: 'resources/read', params: { uri: 'ui://app-workshop/v5/game-balance.html' } },
    { id: 25, method: 'tools/call', params: { name: 'read_app_workshop_stage', arguments: {
      projectPath: project, workItemPath: initialized.metadata.workItemPath, stageId: 'scene-production', visualStage: 'V1',
    } } },
  ];
  const input = requests.map((request) => JSON.stringify({ jsonrpc: '2.0', ...request })).join('\n') + '\n';
  const env = { ...process.env };
  // 在隔离的 MCP 子进程内拦截监听和外部启动，即使发生回归也不会真的打开浏览器。
  const guard = `
    import { Server } from 'node:net';
    import { ChildProcess } from 'node:child_process';
    /** 首次送审与读取卡片资源只使用现有 stdio 通道。 */
    function forbidExternalPage() { throw new Error('Codex 卡片不允许开启本机服务或启动子进程'); }
    Server.prototype.listen = ChildProcess.prototype.spawn = forbidExternalPage;
  `;
  const guardedArgs = ['--import', 'data:text/javascript,' + encodeURIComponent(guard), ...args];
  // 这里一次接收全部卡片、内嵌图集和工具清单的 UTF-8 输出，累计缓冲区与单卡大小限制独立。
  const replies = execFileSync(process.execPath, guardedArgs, { cwd: project, env, input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    .trim().split('\n').map((line) => JSON.parse(line));
  // 发布版本应同时出现在 Codex 安装清单和运行时握手中。
  const handshake = replies.find(({ id }) => id === 1).result;
  assert.equal(handshake.serverInfo.version, manifest.version);
  const tools = replies.find(({ id }) => id === 2).result.tools;
  // 以整个插件为单位验证可见入口，防止多个服务合并后再次截断审阅卡。
  assert.deepEqual(Object.keys(mcpServers), ['app-creator-workshop']);
  const visible = tools.filter((tool) => !tool._meta?.ui?.visibility || tool._meta.ui.visibility.includes('model'));
  assert.ok(visible.length <= 32);
  const lookup = visible.find((tool) => tool.name === 'read_workshop');
  const methods = lookup.inputSchema.properties.query.enum;
  assert.equal(methods.length, 11);
  assert.ok(methods.includes('read_workshop_chat'));
  assert.ok(visible.some(({ name }) => name === 'request_workshop_chat_review'));
  assert.deepEqual(tools.find(({ name }) => name === 'set_workshop_review_editing')._meta.ui.visibility, ['app']);
  assert.ok(!tools.some(({ name }) => name === 'restart_workshop_service'));
  assert.ok(methods.includes('read_stage4_style_review'));
  assert.ok(methods.every((name) => tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint));
  assert.deepEqual(visible.filter(({ name }) => name.startsWith('show_')).map(({ name }) => name), ['show_app_workshop']);
  // 统一查询不能透传提交指令，也不能绕过各查询必填项。
  const probes = [requests[0], ...['submit_stage4_style_review', 'read_stage4_style_review'].map((query, i) => ({
    id: 90 + i, method: 'tools/call', params: { name: 'read_workshop', arguments: { query } },
  }))];
  const probeInput = probes.map((row) => JSON.stringify({ jsonrpc: '2.0', ...row })).join('\n') + '\n';
  const errors = execFileSync(process.execPath, args, { cwd: project, env, input: probeInput, encoding: 'utf8' })
    .trim().split('\n').map((line) => JSON.parse(line)).filter(({ id }) => id >= 90);
  assert.equal(errors.length, 2);
  assert.ok(errors.every(({ result }) => result.isError));
  assert.match(errors.find(({ id }) => id === 91).result.content[0].text, /workItemPath/);
  const globalEntries = tools.filter((tool) => tool._meta?.['openai/ui']?.entrypoints?.some(({ type }) => type === 'global'));
  assert.deepEqual(globalEntries, []);
  assert.equal(tools.find(({ name }) => name === 'open_app_workshop'), undefined);
  assert.ok(!replies.find(({ id }) => id === 3).result.resources.some(({ uri }) => uri === 'ui://app-workshop/v5/workshop.html'));
  assert.ok(replies.find(({ id }) => id === 18).error);
  assert.equal(replies.find(({ id }) => id === 19).result.isError, true);
  const projectWorkshop = tools.find(({ name }) => name === 'show_app_workshop');
  assert.equal(projectWorkshop.inputSchema.properties.projectPath.type, 'string');
  assert.equal(projectWorkshop.annotations.readOnlyHint, false);
  // 工坊只接受当前工具声明的参数，不能从外部指定任意会话。
  const foreignSession = replies.find(({ id }) => id === 21).result;
  assert.equal(foreignSession.isError, true);
  assert.equal(foreignSession.content[0].text, '不支持的参数：unknownSession');
  for (const name of ['open_workshop_inline_review', 'call_workshop_inline_review']) {
    assert.deepEqual(tools.find((item) => item.name === name)._meta.ui.visibility, ['app']);
  }
  assert.ok(!tools.some(({ name }) => ['open_workshop_editor', 'open_workshop_pending_review', 'read_workshop_editor_handoff'].includes(name)));
  assert.ok(replies.find(({ id }) => id === 22).error, '旧预览资源不能继续复用');
  const resources = replies.find(({ id }) => id === 3).result.resources;
  // 内部组件仍可由工坊按需加载，公开展示工具只绑定项目工坊。
  const boundUris = new Set(requests.filter(({ method, id }) => method === 'resources/read' && id !== 22 && id !== 18).map(({ params }) => params.uri));
  assert.deepEqual(new Set(resources.map(({ uri }) => uri)), boundUris);
  const views = replies.flatMap(({ result }) => result?.contents ?? []);
  assert.deepEqual(new Set(views.map(({ uri }) => uri)), boundUris);
  // 只有历史模型入口和独立资产卡需要模型引擎，实体文件复用页面外壳时不要携带整份引擎。
  const viewer = readFileSync(join(output, 'skills/app-workflow-control/assets/v4-model-viewer.bundle.js'), 'utf8')
    .replace(/<\/script/gi, '<\\/script');
  for (const view of views) {
    assert.ok(view.uri.startsWith('ui://app-workshop/v5/'), view.uri);
    assert.equal(view.mimeType, 'text/html;profile=mcp-app');
    assert.equal(view.text.includes(viewer), /\/(?:project-workshop|v4-asset-review)\.html$/u.test(view.uri), view.uri);
    // 精调脚本只下发到可以展示设计图或独立资产的卡片，避免其他卡片携带像素运算代码。
    assert.equal(view.text.includes('window.WorkshopVisualTuner ='), /\/(?:stage5-review|v4-asset-review)\.html$/u.test(view.uri), view.uri);
    // 在实际 MCP 返回的资源上核对内联图解、共用外观和父卡专属导航，包含构建后的三维资产卡。
    assert.match(view.text, /class="workshop-review-surface"/u, view.uri);
    assert.equal((view.text.match(/window\.workshopReviewVisual = /gu) || []).length, 1, view.uri);
    assert.equal(view.text.includes('window.workshopReviewShell = '), view.uri.endsWith('/project-workshop.html'), view.uri);
    assert.equal(view.text.includes('restart-workshop.mjs'), view.uri.endsWith('/project-workshop.html'), view.uri);
    // 实体文件复用了隐藏的总览模板，只有项目工坊应挂载重启命令按钮的监听器。
    assert.equal(view.text.includes("restartButton.addEventListener('click',"), view.uri.endsWith('/project-workshop.html'), view.uri);
    assert.doesNotMatch(view.text, /restart_workshop_service/u, view.uri);
    if (view.uri.endsWith('/project-workshop.html')) assert.match(view.text, /id="workshop-restart"/u);
    assert.doesNotMatch(view.text, /<script\b[^>]*\bsrc\s*=/iu, view.uri);
    assert.doesNotMatch(view.text, /open_workshop_editor|open_workshop_pending_review|http:\/\/127\.0\.0\.1/, view.uri);
  }
  const fileEntry = tools.find(({ name }) => name === 'open_v1_entity_file');
  assert.deepEqual(fileEntry._meta['openai/ui'].entrypoints, [{ type: 'file', extensions: ['.appentity'] }]);
  const routes = projectWorkshop.inputSchema.properties.review.enum;
  assert.deepEqual(routes.slice().sort(), [
    'v0_review', 'v1_entity', 'stage4_global_entities', 'stage1_concept_review', 'stage2_review', 'stage3_review',
    'stage4_style_review', 'stage4_app_style_review', 'production_sketch_review', 'stage5_review', 'art_review',
    'production_asset_review', 'production_frame_animation_review', 'production_decomposition_review', 'production_layout_review',
    'workflow_evidence_review', 'game_balance',
  ].sort());
  assert.ok(projectWorkshop.inputSchema.properties.previousReview);
  // 工坊只能传预选，最终的语言清单由卡片随盈利选择一并提交。
  const languageDefaults = projectWorkshop.inputSchema.properties.languageDefaults;
  assert.deepEqual(languageDefaults.required, ['languages', 'defaultLanguage']);
  const languageChoice = tools.find(({ name }) => name === 'submit_stage2_review').inputSchema.properties.selectionDetails;
  assert.deepEqual(languageChoice.oneOf[0].properties, languageDefaults.properties);
  assert.ok(languageChoice.oneOf[1].properties.settings);
  assert.match(handshake.instructions, /show_app_workshop/);
  assert.ok(tools.some(tool => tool.name === 'review_workshop_cleanup' && !tool._meta?.ui));
  for (const name of ['submit_v1_entity_panel', 'submit_production_sketch_review', 'submit_stage5_review', 'read_stage5_review_image',
    'preview_workshop_item_deletion', 'apply_workshop_item_deletion',
    'save_stage5_visual_tuning', 'read_stage5_review_model', 'read_production_animation_frame', 'export_production_animation_atlas', 'submit_stage2_review',
    'read_workshop_tracking', 'save_workshop_tracking', 'read_workshop_designs', 'save_workshop_design',
    'read_product_expansion', 'confirm_product_expansion']) {
    assert.deepEqual(tools.find((item) => item.name === name)._meta.ui.visibility, ['app']);
  }
  const [stage3View] = replies.find(({ id }) => id === 12).result.contents;
  assert.equal(stage3View.uri, 'ui://app-workshop/v5/stage3-review-entities.html');
  assert.match(stage3View.text, /renderWorkshopReviewMarkdown\(elements\.concept, overview \? snapshot\.reviewBodyHtml : undefined, overview\)/u);
  assert.doesNotMatch(stage3View.text, /function createGameCameraReview/);
  assert.match(stage3View.text, /<table aria-label="数据属性">[\s\S]*?<tbody id="fields">/u);
  assert.match(stage3View.text, /id="section-groups"[\s\S]*?id="section-items"[\s\S]*?id="feedback"/u);
  assert.match(stage3View.text, /id="approve"[^>]* type="button">确认审阅<\/button>/u);
  assert.match(stage3View.text, /function createWorkshopEntityReview/u);
  assert.match(stage3View.text, /id="entity-delete"/u);
  assert.match(stage3View.text, /<\/table>[\s\S]*?id="field-add"[\s\S]*?<textarea id="field-add-description"/u);
  assert.equal(tools.find(({ name }) => name === 'read_stage3_review').annotations.readOnlyHint, true);
  assert.deepEqual(tools.find(({ name }) => name === 'submit_stage3_review')._meta.ui.visibility, ['app']);
  const routeDraft = tools.find(({ name }) => name === 'save_stage3_route_draft');
  assert.deepEqual(routeDraft._meta.ui.visibility, ['app']);
  const approvalFields = tools.find(({ name }) => name === 'submit_stage3_review').inputSchema.properties;
  assert.deepEqual(approvalFields.selectionDetails, routeDraft.inputSchema.properties.selectionDetails);
  assert.deepEqual(approvalFields.selectionDetails.properties.technicalRoutes.items.required, ['targetId', 'optionId']);
  assert.equal(approvalFields.routeDraftVersion.type, 'integer');
  assert.ok(tools.find(({ name }) => name === 'read_stage4_style_review').inputSchema.required.includes('proposalPath'));
  assert.equal(tools.find(({ name }) => name === 'read_stage4_style_review').annotations.readOnlyHint, true);
  assert.deepEqual(tools.find(({ name }) => name === 'submit_stage4_style_review')._meta.ui.visibility, ['app']);
  assert.deepEqual(tools.find(({ name }) => name === 'submit_stage4_app_style_review')._meta.ui.visibility, ['app']);
  const projectResult = replies.find(({ id }) => id === 6).result;
  assert.deepEqual(projectResult._meta.ui, projectWorkshop._meta.ui);
  assert.deepEqual(projectResult.structuredContent.workItems.map(({ id }) => id), ['scene']);
  assert.match(projectResult.structuredContent.editorSession, /^[a-f0-9]{64}$/);
  const [projectResource] = replies.find(({ id }) => id === 17).result.contents;
  assert.equal(projectResource.uri, projectWorkshop._meta.ui.resourceUri);
  assert.match(projectResource.text, /const projectView = true;/);
  // 从已退出的 MCP 返回的卡片中取出命令。只在路径和内容完全匹配时才在临时用户目录运行。
  const encoded = projectResource.text.match(/<code id="workshop-restart-command" hidden>([^<]+)<\/code>/u)?.[1];
  assert.ok(encoded?.includes('&amp; source'));
  const command = encoded.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  const windows = process.platform === 'win32';
  const paths = [process.execPath, join(output, 'restart-workshop.mjs')];
  const expected = paths.map(path => "'" + path.replaceAll("'", windows ? "''" : "'\\''") + "'").join(' ');
  assert.equal(command, (windows ? '& ' : '') + expected);
  const home = join(source, 'isolated-codex');
  mkdirSync(home);
  const enabled = '[plugins."app-creator-workshop@app-creator"]\nenabled = true\n';
  writeFileSync(join(home, 'config.toml'), enabled);
  const restart = spawnSync(windows ? 'pwsh.exe' : '/bin/sh',
    windows ? ['-NoProfile', '-NonInteractive', '-Command', command] : ['-c', command], {
      cwd: project, encoding: 'utf8', env: { ...process.env, CODEX_HOME: home, HOME: home, USERPROFILE: home },
    });
  assert.ifError(restart.error);
  assert.equal(restart.status, 0, restart.stderr);
  assert.match(restart.stdout, /已先关闭再启用/);
  assert.equal(readFileSync(join(home, 'config.toml'), 'utf8'), enabled);
  const stageReader = tools.find(({ name }) => name === 'read_app_workshop_stage');
  assert.equal(stageReader.annotations.readOnlyHint, true);
  assert.deepEqual(stageReader.inputSchema.properties.visualStage.enum, ['V0', 'V1', 'V2', 'V3', 'V4']);
  const stageResult = replies.find(({ id }) => id === 25).result;
  assert.ok(!stageResult.isError, stageResult.content[0]?.text);
  const { summaries, reviews } = stageResult.structuredContent;
  assert.ok(summaries.some(({ title, text }) => title === '关卡计划' && /shore-first/u.test(text)));
  assert.deepEqual(reviews, []);
  assert.equal(existsSync(join(output, 'skills/app-workflow-control/assets/workshop-sidebar-mask.png')), false);
  const resource = projectResource;
  assert.equal(resource.mimeType, 'text/html;profile=mcp-app');
  assert.match(resource.text, /read_app_workshop/);
  assert.match(resource.text, /read_app_workshop_stage/);
  assert.match(resource.text, /workshop-platform-release/);
  assert.match(resource.text, /request_platform_release_action/);
  assert.match(resource.text, /function mountWorkshopImageGeneration/);
  assert.ok(tools.some(({ name }) => name === 'record_workshop_image'));
  assert.match(resource.text, /open_workshop_inline_review/);
  assert.doesNotMatch(resource.text, /open_workshop_editor/);
  assert.equal(existsSync(join(output, 'skills/app-workflow-control/assets/workshop-editor-preview.js')), false);
  assert.match(resource.text, /App 制作工坊/);
  assert.match(resource.text, /const fileView = false;/);
  const [fileResource] = replies.find(({ id }) => id === 5).result.contents;
  assert.equal(fileResource.mimeType, resource.mimeType);
  assert.match(fileResource.text, /const fileView = true;/);
  assert.match(fileResource.text, /ui\/notifications\/tool-result/);
  assert.match(fileResource.text, /submit_v1_entity_panel/);
  const [sketchResource] = replies.find(({ id }) => id === 7).result.contents;
  assert.equal(sketchResource.uri, 'ui://app-workshop/v5/v2-sketch-review.html');
  assert.equal(sketchResource.mimeType, resource.mimeType);
  assert.match(sketchResource.text, /submit_production_sketch_review/);
  const [stage5Resource] = replies.find(({ id }) => id === 8).result.contents;
  assert.equal(stage5Resource.uri, 'ui://app-workshop/v5/stage5-review.html');
  assert.equal(stage5Resource.mimeType, resource.mimeType);
  assert.match(stage5Resource.text, /submit_stage5_review/);
  assert.match(stage5Resource.text, /function renderStage4ArtProgress/);
  const [stage2Resource] = replies.find(({ id }) => id === 9).result.contents;
  assert.equal(stage2Resource.uri, 'ui://app-workshop/v5/stage2-review.html');
  assert.equal(stage2Resource.mimeType, resource.mimeType);
  assert.match(stage2Resource.text, /submit_stage2_review/);
  assert.match(stage2Resource.text, /function createGameCameraReview\(/);
  assert.doesNotMatch(stage2Resource.text, /<!-- GAME_CAMERA_REVIEW -->/);
  assert.match(stage2Resource.text, /id="language-list"[\s\S]*id="default-language"/);
  const [v3Resource] = replies.find(({ id }) => id === 11).result.contents;
  assert.equal(v3Resource.mimeType, resource.mimeType);
  assert.match(v3Resource.text, /submit_stage5_review/);
  const [stage3Resource] = replies.find(({ id }) => id === 12).result.contents;
  assert.equal(stage3Resource.uri, 'ui://app-workshop/v5/stage3-review-entities.html');
  assert.equal(stage3Resource.mimeType, resource.mimeType);
  assert.match(stage3Resource.text, /submit_stage3_review/);
  assert.match(stage3Resource.text, /function createStage3RouteReview/);
  assert.match(stage3Resource.text, /save_stage3_route_draft/);
  assert.match(stage3Resource.text, /id="technical-route-navigation"[\s\S]*?id="plan-review-body"/);
  assert.doesNotMatch(stage2Resource.text, /function createStage3RouteReview/);
  const [stage4Resource] = replies.find(({ id }) => id === 13).result.contents;
  assert.match(stage4Resource.text, /id="style-source-keywords"/);
  assert.equal(stage4Resource.mimeType, resource.mimeType);
  assert.match(stage4Resource.text, /submit_stage4_style_review/);
  assert.match(stage4Resource.text, /function renderStage4ArtProgress/);
  assert.equal(stage4Resource._meta.ui.csp?.resourceDomains, undefined);
  const [, atlas] = /data:image\/webp;base64,([A-Za-z0-9+/=]+)/.exec(stage4Resource.text) ?? [];
  assert.ok(atlas);
  assert.deepEqual(Buffer.from(atlas, 'base64'), readFileSync(join(output, 'skills/app-workflow-control/assets/game-style-references.webp')));
  const styleCatalog = readJson(join(output, 'skills/app-workflow-control/assets/game-style-presets.json'));
  assert.equal(styleCatalog.presets.length, 12);
  const appPresets = readJson(join(output, 'skills/app-workflow-control/assets/app-style-presets.json')).presets;
  assert.equal(new Set(appPresets.map(({ id }) => id)).size, 9);
  const colorPresetsPath = 'skills/app-workflow-control/assets/stage4-palette-presets.json';
  assert.deepEqual(readJson(join(output, colorPresetsPath)), readJson(join(source, colorPresetsPath)));
  // 出稿门禁会按实际目录字节绑定决定，打包后必须保留两分支的承载目录。
  const presentationPresetsPath = 'skills/app-workflow-control/assets/stage4-presentation-presets.json';
  assert.deepEqual(readFileSync(join(output, presentationPresetsPath)), readFileSync(join(source, presentationPresetsPath)));
  // 离线案例与两个卡片共用的处理指引须出现在实际插件包中。
  for (const path of ['skills/app-asset-workflow/references/game-ui-reference-cases.md',
    'skills/app-workflow-control/references/visual-reference-research.md']) {
    assert.deepEqual(readFileSync(join(output, path)), readFileSync(join(source, path)));
  }
  assert.match(stage4Resource.text, /stage4-online-reference/);
  assert.match(sketchResource.text, /v2-online-reference/);
  assert.match(stage4Resource.text, /id="style-plan"/);
  const [stage4AppResource] = replies.find(({ id }) => id === 16).result.contents;
  assert.equal(stage4AppResource.mimeType, resource.mimeType);
  assert.equal(stage4AppResource._meta.ui.csp?.resourceDomains, undefined);
  assert.match(stage4AppResource.text, /"submitTool":"submit_stage4_app_style_review"/);
  assert.match(stage4AppResource.text, /id="presentation-reason"/);
  assert.doesNotMatch(stage4AppResource.text, /id="(?:random-palette|palette-grid|style-grid|custom-direction)"/);
  const [, appAtlas] = /data:image\/webp;base64,([A-Za-z0-9+/=]+)/.exec(stage4AppResource.text) ?? [];
  assert.ok(appAtlas);
  assert.deepEqual(Buffer.from(appAtlas, 'base64'), readFileSync(join(output, 'skills/app-workflow-control/assets/app-style-references.webp')));
  const [v4Asset] = replies.find(({ id }) => id === 14).result.contents;
  const [v4FrameAnimation] = replies.find(({ id }) => id === 15).result.contents;
  assert.match(v4Asset.text, /Permission is hereby granted/);
  assert.match(v4Asset.text, /<script data-workshop-model-viewer>/u);
  assert.doesNotMatch(v4Asset.text, /\/\* V4_MODEL_VIEWER \*\//);
  assert.match(v4Asset.text, /read_stage5_review_model/);
  assert.match(v4FrameAnimation.text, /export_production_animation_atlas/);
  for (const view of views) {
    for (const [, script] of view.text.matchAll(/<script(?: data-workshop-model-viewer)?>([\s\S]*?)<\/script>/g)) new Script(script);
  }
  const workshopResult = replies.find(({ id }) => id === 4).result;
  assert.ok(!workshopResult.isError, JSON.stringify(workshopResult));
  const workshop = workshopResult.structuredContent;
  assert.equal(workshop.current.path, initialized.metadata.workItemPath);
  assert.equal(workshop.stages.length, 8);
  assert.equal(workshop.stages.at(-1).id, 'release');
  const stagePreview = replies.find(({ id }) => id === 10).result.structuredContent;
  assert.equal(stagePreview.stageId, 'commercial-initiation');
  assert.deepEqual(stagePreview.outputs, []);
  // 缺少项目路径时不能读取插件目录对应的工作流。
  const unboundInput = [requests[0], { id: 4, method: 'tools/call', params: { name: 'read_app_workshop', arguments: {} } }]
    .map((request) => JSON.stringify({ jsonrpc: '2.0', ...request })).join('\n') + '\n';
  const unbound = execFileSync(process.execPath, args, {
    cwd: output, input: unboundInput, encoding: 'utf8', env: { ...process.env, PLUGIN_ROOT: output },
  }).trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(unbound.find(({ id }) => id === 4).result.isError, true);

  const configPath = join(source, 'packages/codex-plugin/plugin.json');
  writeFileSync(configPath, JSON.stringify({ ...manifest, version: '9.9.9' }));
  const parent = join(source, '.agents', 'plugins');
  const lock = join(parent, '.app-creator-build.lock');
  assert.throws(() => buildCodexPlugin({
    root: source,
    /** 模拟正式安装依赖中途失败。 */
    installRuntime() {
      assert.equal(readFileSync(lock, 'utf8').trim(), String(process.pid));
      assert.throws(() => buildCodexPlugin({ root: source }), new RegExp(`PID ${process.pid}`));
      throw new Error('模拟依赖安装失败');
    },
  }), /模拟依赖安装失败/);
  assert.deepEqual(readJson(join(output, 'plugin.json')), manifest);
  assert.equal(existsSync(lock), false);
  assert.ok(!readdirSync(parent).some((name) => name.startsWith('.app-creator-build-')));
});
