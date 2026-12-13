/** 验证声明反馈能力的技术栈可在独立安装后读取对应分流规则。 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { installSkills, SOURCE_ROOT, STACKS } from '../packages/installer/install-project-skills.mjs';
import { extractMarkdownSection } from '../skills/app-skill-runtime/native-contracts.mjs';

const REFERENCE = 'app-feedback/references/interaction-feedback.md';
const SECTION = '资源与视觉流程分流';

for (const stack of STACKS) {
  /** 从实际安装的读取器验证直接依赖闭包，避免源仓库掩盖遗漏或锚点断链。 */
  test(`${stack} 按能力声明加载反馈模式并保持安装边界`, async (t) => {
    const project = mkdtempSync(join(tmpdir(), `feedback-native-${stack}-`));
    // 仅回收测试独占临时目录，不触碰真实项目或启动引擎与服务。
    t.after(() => rmSync(project, { recursive: true, force: true }));
    installSkills({ projectRoot: project, stacks: [stack] });
    const skillsRoot = join(project, '.agents/skills');
    const profile = JSON.parse(readFileSync(join(skillsRoot, `app-stack-${stack}/profile.json`), 'utf8'));
    if (!profile.capabilitySkills.includes('app-feedback')) {
      // 无视觉能力的服务端不安装无关反馈或布局技能；其他栈按各自声明判断。
      assert.equal(existsSync(join(skillsRoot, 'app-feedback')), false);
      if (!profile.capabilitySkills.includes('app-ui-layout')) assert.equal(existsSync(join(skillsRoot, 'app-ui-layout')), false);
      return;
    }
    const { loadNativeMode } = await import(pathToFileURL(join(skillsRoot, 'app-skill-runtime/read-native-mode.mjs')).href);
    const result = loadNativeMode({ skillsRoot, stack, capability: 'app-feedback' });
    // 游戏专项按需读取。普通应用不引入游戏编排，也不暴露调参模式。
    const games = ['unity', 'cocos', 'roblox', 'phaser', 'threejs'];
    const topics = ['game-feel', 'genre-feedback', 'feedback-tuning', 'native-tuning', 'feedback-validation']
      .map((name) => 'app-feedback/references/' + name + '.md');
    for (const path of topics) {
      assert.ok(!result.documents.some((item) => item.path === path));
      assert.equal(result.resources.some((item) => item.path === path && item.available), games.includes(stack));
    }
    if (games.includes(stack)) {
      const selectedTopics = loadNativeMode({ skillsRoot, stack, capability: 'app-feedback', references: topics });
      for (const path of topics) {
        assert.ok(selectedTopics.documents.some((item) => item.path === path));
        // 在单栈交付目录内解析二级参考，避免源仓库的全量技能掩盖缺件。
        const source = join(skillsRoot, path);
        for (const [, href] of readFileSync(source, 'utf8').matchAll(/\]\(([^)]+)\)/g)) {
          if (/^https?:/.test(href)) continue;
          const [target, section] = href.split('#');
          const file = target ? resolve(dirname(source), target) : source;
          assert.ok(existsSync(file), stack + ' 未安装 ' + href);
          if (section) assert.ok(extractMarkdownSection(readFileSync(file, 'utf8'), section).trim());
        }
      }
      const check = spawnSync(process.execPath, ['scripts/validate-feedback.mjs',
        ...['profile','event','timeline'].map((name) => 'templates/feedback-' + name + '.json')], {
        cwd: join(skillsRoot, 'app-feedback'), encoding: 'utf8', windowsHide: true,
      });
      assert.equal(check.status, 0, check.stderr);
      assert.equal(JSON.parse(check.stdout).handoff, true);
      const bridge = { unity: 'FeedbackBridge.cs', roblox: 'FeedbackBridge.luau' }[stack] ?? 'feedback-bridge.mjs';
      for (const path of ['assets/feedback-tuner.html', 'templates/bridges/' + bridge,
        'scripts/validate-feedback.mjs', 'scripts/analyze-feedback.mjs', 'scripts/compare-feedback.mjs']) {
        assert.ok(existsSync(join(skillsRoot, 'app-feedback', path)), stack + ' 未分发 ' + path);
      }
    }
    const native = result.documents.filter((document) => document.kind === 'native');
    assert.equal(native.length, 1);
    assert.equal(native[0].path, `app-stack-${stack}/references/native-contracts.md`);

    // 从单栈安装目录核对缓动入口与配套示例，避免开发仓库掩盖交付缺件。
    if (stack === 'unity') {
      assert.ok(profile.frameworkPolicy.some((rule) => rule.includes('DOTween')));
      assert.match(native[0].content, /engineering\.md#unity-tween/);
      const engineering = readFileSync(join(skillsRoot, 'app-stack-unity/references/engineering.md'), 'utf8');
      assert.match(extractMarkdownSection(engineering, 'unity-tween'), /DOTween/);
      assert.ok(existsSync(join(skillsRoot, 'app-feedback/templates/bridges/DOTweenScaleFeedback.cs')));
    }

    // Expo 引用完整参考，按本次任务选择分流片段；其他栈直接引用该章节。
    const selected = stack === 'expo'
      ? loadNativeMode({ skillsRoot, stack, capability: 'app-feedback', references: [`${REFERENCE}#${SECTION}`] })
      : result;
    const references = selected.documents.filter((document) => document.path === REFERENCE && (!document.section || document.section === SECTION));
    const expected = extractMarkdownSection(readFileSync(join(SOURCE_ROOT, 'skills', REFERENCE), 'utf8'), SECTION);
    assert.equal(references.length, 1, '原生入口应可加载实际选择的公共分流正文');
    assert.equal(extractMarkdownSection(references[0].content, SECTION), expected);
    for (const other of STACKS.filter((name) => name !== stack)) {
      assert.ok(!result.documents.some((document) => document.path.startsWith(`app-stack-${other}/`)), '不能串读其他栈手册');
    }
  });
}
