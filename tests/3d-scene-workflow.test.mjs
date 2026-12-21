/** 核对场景工作流的单栈分发与实际安装后的引用。 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import YAML from 'yaml';
import { installSkills, SOURCE_ROOT, STACKS } from '../packages/installer/install-project-skills.mjs';

const supported = new Set(['unity', 'cocos', 'threejs', 'roblox']);
const catalog = JSON.parse(readFileSync(join(SOURCE_ROOT, 'packages', 'installer', 'catalog.json'), 'utf8'));

/** 递归收集技能文本，检查分发包内按需参考也可读取。 */
function markdownFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(path);
    return entry.isFile() && entry.name.endsWith('.md') ? [path] : [];
  });
}

for (const stack of STACKS) {
  test(`${stack} 单栈按能力分发三维场景工作流`, (t) => {
    const project = mkdtempSync(join(tmpdir(), `scene-workflow-${stack}-`));
    // 仅清理此用例自己创建的独立临时项目。
    t.after(() => rmSync(project, { recursive: true, force: true }));
    installSkills({ projectRoot: project, stacks: [stack] });

    const skills = join(project, '.agents', 'skills');
    const skillDir = join(skills, 'app-3d-scene-workflow');
    const profile = JSON.parse(readFileSync(join(skills, `app-stack-${stack}`, 'profile.json'), 'utf8'));
    const capabilities = catalog.stacks[stack].capabilitySkills;
    assert.deepEqual(profile.capabilitySkills, capabilities);
    assert.equal(capabilities.includes('app-3d-scene-workflow'), supported.has(stack));
    assert.equal(existsSync(skillDir), supported.has(stack));
    // Phaser 的三维宿主也执行环境检查，但无需随二维项目安装整套建模技能。
    if (supported.has(stack) || stack === 'phaser') {
      const controller = join(skills, 'app-workflow-control');
      const guide = readFileSync(join(controller, 'references/environment-rendering.md'), 'utf8');
      for (const stage of ['v1', 'v2', 'v3', 'v4']) assert.ok(guide.includes(`id="${stage}"`));
      assert.ok(existsSync(join(controller, 'scripts/runtime/world3d-environment.mjs')));
      assert.ok(existsSync(join(skills, 'app-score-to-target/references/rubrics.json')));
    }
    if (!supported.has(stack)) return;

    assert.ok(!profile.nativeAdapters.some((adapter) => adapter.capability === 'app-3d-scene-workflow'));
    const entry = readFileSync(join(skillDir, 'SKILL.md'), 'utf8');
    const header = entry.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
    assert.ok(header, '缺少技能元数据');
    const metadata = YAML.parse(header[1]);
    assert.equal(metadata.name, 'app-3d-scene-workflow');
    assert.ok(metadata.description);
    const interfacePath = join(skillDir, 'agents', 'openai.yaml');
    if (existsSync(interfacePath)) {
      const data = YAML.parse(readFileSync(interfacePath, 'utf8'));
      assert.notEqual(data.policy?.allow_implicit_invocation, false);
    }
    for (const path of markdownFiles(skillDir)) {
      const content = readFileSync(path, 'utf8');
      for (const match of content.matchAll(/\]\(([^)]+)\)/g)) {
        const target = match[1].split('#')[0];
        if (!target || /^(https?:|mailto:)/i.test(target)) continue;
        assert.ok(existsSync(resolve(dirname(path), decodeURI(target))), `${stack} 中 ${path} 的引用不存在：${target}`);
      }
    }
  });
}
