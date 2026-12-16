/** 对照插件规范、技术清单和逐项审查，避免发布后存在断链或同一编号指向不同规则。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { STAGE2_MONETIZATION_OPTIONS } from '../skills/app-workflow-control/scripts/runtime/constants.mjs';
import { readTechnicalRoutes } from '../skills/app-workflow-control/scripts/runtime/stage3-technical-routes.mjs';

/** 从测试文件定位工程，避免依赖执行者的当前目录。 */
const root = new URL('../', import.meta.url);
const references = new URL('skills/app-creator-workflow/references/', root);

/** 统一换行符，仅规范化文档读取，不修改冻结文件。 */
function read(url) {
  return readFileSync(url, 'utf8').replaceAll('\r\n', '\n');
}

/** 行内链接与章节标题均采用仓库已有的相对路径约定。 */
function links(markdown, base) {
  return [...markdown.matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/g)].map(([, target]) => new URL(target, base));
}

/** 允许已有显式锚点或由中文标题生成的锚点，重复的显式标识会造成跳转歧义。 */
function checkTarget(url) {
  const text = read(url);
  if (!url.hash) return;
  const id = decodeURIComponent(url.hash.slice(1));
  const explicit = text.split('<a id="' + id + '"></a>').length - 1;
  if (explicit) return assert.equal(explicit, 1, url.href);
  const headings = [...text.matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
    heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s+/g, '-'));
  assert.ok(headings.includes(id), '缺少目标章节 ' + url.href);
}

/** 两份表格排列不同，以稳定编号对齐，拒绝覆盖重复编号。 */
function rows(file) {
  const url = new URL('docs/' + file, root);
  const result = new Map();
  for (const line of read(url).split('\n').filter(line => /^\| [A-P]\d\d /.test(line))) {
    const cells = line.split('|').slice(1, -1).map(cell => cell.trim());
    const [id] = cells;
    assert.equal(cells.length, 5, line);
    assert.ok(!result.has(id), '重复编号 ' + id);
    const [target] = links(line, url);
    assert.ok(target?.hash && target.href.startsWith(new URL('skills/', root).href), line);
    result.set(id, { cells, target });
  }
  return result;
}

/** 对照目录声明的每组数量生成预期编号，防止删掉中间条目后总数仍相等。 */
test('技术清单和审查记录逐项指向相同的插件章节，分组统计一致', () => {
  const rules = rows('technical-decision-rules.md');
  const audit = rows('technical-decision-review.md');
  const summary = read(new URL('docs/technical-decision-review.md', root));
  const groups = [...summary.matchAll(/^\| \[([A-P]) [^\n]+?\]\(#audit-\w\) \| (\d+) \| (\d+) \| (\d+) \| (.+?) \|$/gm)];
  assert.equal(groups.map(match => match[1]).join(''), 'ABCDEFGHIJKLMNOP');
  assert.equal(rules.size, 167);
  assert.equal(audit.size, rules.size);
  for (const [, group, keep, add, fix, ids] of groups) {
    const outcomes = { 保留: [], 补充: [], 修正: [] };
    const total = Number(keep) + Number(add) + Number(fix);
    for (let i = 1; i <= total; i++) {
      const id = group + String(i).padStart(2, '0');
      const rule = rules.get(id);
      const review = audit.get(id);
      assert.ok(rule && review, id);
      assert.equal(rule.target.href, review.target.href, id);
      checkTarget(rule.target);
      outcomes[review.cells[2]].push(id);
    }
    assert.deepEqual(Object.values(outcomes).map(list => list.length), [keep, add, fix].map(Number), group);
    assert.equal(outcomes.修正.join('、') || '无', ids, group);
  }
});

/** 从技能入口沿索引检查随插件交付的专项页，清单摘要应与各条正文一致。 */
test('专项判定可从插件入口访问，每条均有有效依据，摘要与清单同步', () => {
  const entry = new URL('../SKILL.md', references);
  const index = new URL('decision-index.md', references);
  assert.ok(links(read(entry), entry).some(url => url.href === index.href));
  const topics = links(read(index), index);
  topics.forEach(checkTarget);
  const rules = rows('technical-decision-rules.md');
  const ids = new Set();
  for (const file of new Set(topics.map(url => url.href.split('#')[0]).filter(path => /\/decision-[a-p]\.md$/.test(path)))) {
    const text = read(new URL(file));
    assert.doesNotMatch(text, /[ \t]+$/m, file);
    for (const section of text.split(/^<a id="decision-/m).slice(1)) {
      const id = section.slice(0, 3).toUpperCase();
      assert.ok(!ids.has(id), id);
      ids.add(id);
      const { cells, target } = rules.get(id);
      assert.equal(target.href, file + '#decision-' + id.toLowerCase());
      assert.equal(section.match(/^\*\*判定\*\* (.+)$/m)?.[1], cells[3], id);
      assert.equal(section.match(/^\*\*核对\*\* (.+)$/m)?.[1], cells[4], id);
      const sources = links(section, file);
      assert.ok(sources.length, id);
      sources.forEach(checkTarget);
    }
  }
  assert.equal(ids.size, 137);
});

/** 选项以控制器实际提供的中文标签为准，新增选项时提醒更新工作流说明。 */
test('B03 覆盖阶段 2 的全部盈利模式', () => {
  const rule = rows('technical-decision-rules.md').get('B03');
  for (const { label } of STAGE2_MONETIZATION_OPTIONS) assert.ok(rule.cells[3].includes(label), label);
});

/** 用送审时的实际解析器检查文档示例，避免候选字段、链接或受影响章节与实现脱节。 */
test('阶段 3 的技术路线示例可以在原技术方案中直接送审', () => {
  const directory = new URL('skills/app-workflow-control/references/', root);
  const guide = read(new URL('game-project-stages.md', directory));
  const stage = guide.split('## 阶段 3 审阅卡片')[1].split('\n## ')[0];
  const [, link] = stage.match(/`(\[技术路线\]\(\.\/technical-routes\.json\))`/u);
  const [, pending] = stage.match(/`(- 待选路线：[^`]+)`/u);
  // 使用技能实际分发的候选文件，防止可复制的示例和文档引用各自演变。
  const [, example] = stage.match(/\[完整候选文件示例\]\((\.\/technical-routes\.json)\)/u);
  const json = read(new URL(example, directory));
  const source = [link, pending, '## 模块规划', '在终端导出报表。', '## 验证方法', '断网导出并核对行数。'].join('\n');
  const plan = readTechnicalRoutes(fileURLToPath(directory), { path: 'architecture.md' }, source);
  assert.deepEqual(plan.goals, JSON.parse(json).technicalRoutes);
  assert.doesNotMatch(plan.body, /待选路线/u);
});
