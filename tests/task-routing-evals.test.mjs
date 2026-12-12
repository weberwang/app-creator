/** 检查自然语言路由用例及已安装的技能入口，语义选择由实际代理单独评估。 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { COMMON_SKILLS, installSkills, SOURCE_ROOT, STACKS } from '../packages/installer/install-project-skills.mjs';
import { extractMarkdownSection } from '../skills/app-skill-runtime/native-contracts.mjs';

/** 评估样本集与覆盖类型。 */
const cases = JSON.parse(readFileSync(new URL('./fixtures/task-routing-cases.json', import.meta.url), 'utf8'));
const kinds = ['direct', 'near-miss', 'combo', 'none'];
const entryPath = 'app-creator-workflow/SKILL.md';
const routingPath = 'app-creator-workflow/references/task-routing.md';

/** 校验用例的身份、覆盖与期望的一致性，拼写错误不能被当作有效负例。 */
function validateCases() {
  assert.equal(new Set(cases.map(({ id }) => id)).size, cases.length);
  assert.deepEqual(new Set(cases.map(({ kind }) => kind)), new Set(kinds));
  assert.deepEqual(new Set(cases.flatMap(({ expected }) => expected.stack ?? [])), new Set(STACKS));
  // 统计实际主责和协作入口，技术栈、编排与控制能力通常不承担业务主责。
  const referenced = new Set(cases.flatMap(({ expected }) => [expected.primary, ...expected.required].filter(Boolean)));
  // 栈由 stack 字段单独评分，避免要求预测者再把同一技术栈列为协作者。
  for (const { expected } of cases) if (expected.stack) referenced.add(`app-stack-${expected.stack}`);
  const skillDirs = readdirSync(join(SOURCE_ROOT, 'skills'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(SOURCE_ROOT, 'skills', entry.name, 'SKILL.md')))
    .map(({ name }) => name);
  for (const name of skillDirs) assert.ok(referenced.has(name), `${name} 缺少主责或协作用例`);
  for (const { id, kind, stacks, evidence, prompt, expected } of cases) {
    const { stack, mode, primary, required, excluded } = expected;
    assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)+$/);
    assert.ok(evidence.trim() && prompt.trim(), `${id} 缺少项目线索或请求`);
    assert.ok(stacks.length && stacks.every((item) => STACKS.includes(item)), `${id} 的安装技术栈无效`);
    assert.equal(new Set(stacks).size, stacks.length, `${id} 的安装技术栈有重复`);
    if (kind === 'none') {
      assert.deepEqual([stack, mode, primary, required], [null, 'direct', null, []], `${id} 应直接处理`);
    } else if (stack === null) {
      // 离线减面随三维栈安装，但输入文件本身不决定引擎；下方仍检查实际安装产物。
      assert.equal(mode, 'direct');
      assert.ok([primary, ...required].every((name) => COMMON_SKILLS.includes(name) || name === 'app-meshoptimize'), `${id} 需要独立能力`);
    } else {
      assert.ok(stacks.includes(stack), `${id} 的目标栈须已安装`);
      const standaloneModel = primary === 'app-3d-modeling' && mode === 'direct';
      assert.ok((standaloneModel || ['light', 'standard'].includes(mode)) && primary, `${id} 缺少编排模式或主能力`);
    }
    const capabilities = [...(primary ? [primary] : []), ...required, ...excluded];
    assert.equal(new Set(capabilities).size, capabilities.length, `${id} 重复声明能力或期望互斥`);
    for (const capability of capabilities) {
      assert.match(capability, /^(?:app-[a-z0-9]+(?:-[a-z0-9]+)*|grilling)$/);
      assert.ok(existsSync(join(SOURCE_ROOT, 'skills', capability, 'SKILL.md')), `${id} 引用未知能力 ${capability}`);
    }
    if (kind === 'combo') assert.ok(required.length > 0, `${id} 缺少必须协作的能力`);
    if (kind === 'near-miss') assert.ok(excluded.length > 0, `${id} 缺少应避开的能力`);
  }
}

/** 通过真实安装产物验证工作流中的两条按需路由。 */
function checkRoutingEntry(root) {
  const entry = readFileSync(join(root, entryPath), 'utf8');
  const routing = readFileSync(join(root, routingPath), 'utf8');
  // Codex 按 UTF-8 字节截断技能主提示，检查完整安装文件可保留全部入口指令。
  assert.ok(Buffer.byteLength(entry, 'utf8') <= 8000, '统一技能入口超过 Codex 的 8,000 字节主提示上限');
  for (const section of ['stack-evidence', 'task-ownership']) {
    assert.ok(entry.includes(`(references/task-routing.md#${section})`), `统一入口缺少路由链接 ${section}`);
    assert.ok(extractMarkdownSection(routing, section).trim(), `路由参考缺少目标章节 ${section}`);
  }
  const specialist = readFileSync(join(root, 'app-creator-workflow/references/specialist-routing.md'), 'utf8');
  for (const section of ['planning-and-foundation', 'visual-and-content', 'maintenance-and-release']) {
    assert.ok(entry.includes(`(references/specialist-routing.md#${section})`), `统一入口缺少专项链接 ${section}`);
    assert.ok(extractMarkdownSection(specialist, section).includes('| 任务 | 入口 |'), `专项入口缺少路由 ${section}`);
  }
  for (const reference of ['game-production-extensions', 'other-game-engines']) {
    assert.ok(entry.includes(`(references/${reference}.md)`), `统一入口缺少按需参考 ${reference}`);
    assert.ok(existsSync(join(root, 'app-creator-workflow/references', `${reference}.md`)), `未分发 ${reference}`);
  }
}

/** 从安装目录读取能力并解析当前栈的原生章节，防止源码环境掩盖交付缺失。 */
async function checkInstalledCapabilities(root, { stack, primary, required, nativeReference }) {
  if (!stack) {
    for (const capability of [primary, ...required].filter(Boolean)) {
      assert.ok(existsSync(join(root, capability, 'SKILL.md')), `缺少已安装的公共技能 ${capability}`);
    }
    return;
  }
  assert.ok(existsSync(join(root, `app-stack-${stack}/SKILL.md`)), `未安装技术栈入口 ${stack}`);
  const profile = JSON.parse(readFileSync(join(root, `app-stack-${stack}/profile.json`), 'utf8'));
  const { loadNativeMode } = await import(pathToFileURL(join(root, 'app-skill-runtime/read-native-mode.mjs')).href);
  for (const capability of [primary, ...required]) {
    assert.ok(existsSync(join(root, capability, 'SKILL.md')), `缺少已安装技能 ${capability}`);
    // 技术栈入口本身不经过公共能力适配器。
    if (capability === `app-stack-${stack}`) continue;
    // 按源清单区分跨栈方法，避免安装产物漏发适配文件时误跳过原生模式检查。
    const hasAdapter = existsSync(join(SOURCE_ROOT, 'skills', capability, 'native-adapters.json'));
    if (COMMON_SKILLS.includes(capability) && !hasAdapter) continue;
    assert.ok(profile.capabilitySkills.includes(capability), `${stack} 未声明能力 ${capability}`);
    // 没有适配清单的专项入口直接按已选栈交接，仍验证技能已分发。
    if (!hasAdapter) continue;
    const manifest = JSON.parse(readFileSync(join(root, capability, 'native-adapters.json'), 'utf8'));
    const sourceManifest = JSON.parse(readFileSync(join(SOURCE_ROOT, 'skills', capability, 'native-adapters.json'), 'utf8'));
    const modes = manifest.adapters[stack];
    // 该栈未声明原生模式时沿用公共流程和技术栈入口，不能虚构模式或跳过指定的原生资料。
    if (!sourceManifest.adapters[stack]?.length) {
      assert.ok(capability !== primary || !nativeReference, `${stack}/${capability} 未声明所需原生资料`);
      continue;
    }
    assert.ok(modes?.length, `${stack}/${capability} 缺少已声明的原生模式`);
    for (const { sourceSkill } of modes) {
      const result = loadNativeMode({ stack, capability, sourceSkill, skillsRoot: root });
      assert.equal(result.sourceSkill, sourceSkill);
      if (capability === primary && nativeReference) {
        assert.ok(result.resources.some(({ path, available }) => path === nativeReference && available),
          `${stack}/${capability} 原生模式缺少可读取的 ${nativeReference}`);
      }
    }
  }
}

test('自然语言路由用例可从目标安装组合读取', async (t) => {
  validateCases();
  const tempRoot = mkdtempSync(join(tmpdir(), 'app-creator-task-routing-'));
  // 清理范围限于本次新建的临时项目，不递归处理用户项目目录。
  t.after(() => {
    assert.equal(dirname(tempRoot), tmpdir());
    assert.ok(basename(tempRoot).startsWith('app-creator-task-routing-'));
    rmSync(tempRoot, { recursive: true, force: true });
  });
  const installations = new Map();
  for (const { id, stacks, expected, installedFiles = [] } of cases) {
    await t.test(id, async () => {
      const key = [...stacks].sort().join('-');
      if (!installations.has(key)) {
        const projectRoot = join(tempRoot, key);
        mkdirSync(projectRoot);
        const { destination } = installSkills({ projectRoot, stacks });
        checkRoutingEntry(destination);
        installations.set(key, destination);
      }
      const installedRoot = installations.get(key);
      await checkInstalledCapabilities(installedRoot, expected);
      for (const path of installedFiles) {
        assert.ok(existsSync(join(installedRoot, path)), `${id} 未分发 ${path}`);
      }
    });
  }
});

test('游戏开发技能对照含 79 项与路由器，且当前落点确实存在', () => {
  const mapping = new URL('../docs/gamedev-skill-integration.md', import.meta.url);
  const rows = Array.from(readFileSync(mapping, 'utf8').matchAll(
    /^\| \[`([^\x60]+)`\]\(https:\/\/github\.com\/gamedev-skills\/awesome-gamedev-agent-skills\/blob\/[a-f0-9]{40}\/[^)]+\/SKILL\.md\) \| ([^|]+) \| \[[^\]]+\]\((\.\.\/skills\/[^)]+)\) \|$/gm,
  ));
  assert.equal(rows.length, 80);
  assert.equal(new Set(rows.map(([, id]) => id)).size, 80);
  assert.equal(rows.filter(([, , type]) => type === '按需参考').length, 28);
  for (const [, id, , target] of rows) {
    const file = new URL(target, mapping);
    file.hash = '';
    assert.ok(existsSync(file), `${id} 对照引用缺失 ${target}`);
  }
});
