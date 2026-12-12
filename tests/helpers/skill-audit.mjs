#!/usr/bin/env node
/** 检查技能入口的元数据、相对链接与入口体积。 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import YAML from 'yaml';
import { extractMarkdownSection } from '../../skills/app-skill-runtime/native-contracts.mjs';

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const markdown = new MarkdownIt();
const byteBudget = 8000;

/** 按交付布局映射插件设置技能的兄弟技能引用。 */
function resolveTarget(root, source, target) {
  const plugin = join(root, 'packages/codex-plugin/skills');
  if (source.startsWith(`${plugin}${sep}`)) {
    const virtualSource = join(root, 'skills', relative(plugin, source));
    const virtualTarget = resolve(dirname(virtualSource), target);
    const setupRoot = join(root, 'skills/app-workshop-setup');
    if (virtualTarget === setupRoot || virtualTarget.startsWith(`${setupRoot}${sep}`)) {
      return join(plugin, relative(join(root, 'skills'), virtualTarget));
    }
    return virtualTarget;
  }
  return resolve(dirname(source), target);
}

/** 遍历技能入口，保留插件设置和 Flutter 项目模板中的独立入口。 */
function findEntries(root) {
  const skills = join(root, 'skills');
  const entries = existsSync(skills) ? readdirSync(skills, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(skills, entry.name, 'SKILL.md')))
    .map((entry) => join(skills, entry.name, 'SKILL.md')) : [];
  for (const entry of [
    join(skills, 'flutter-project-init/assets/flutter-dev/SKILL.md'),
    join(root, 'packages/codex-plugin/skills/app-workshop-setup/SKILL.md'),
  ]) if (existsSync(entry)) entries.push(entry);
  return entries.sort();
}

/** 检查指定仓库的技能入口并返回可供命令行与测试消费的结果。 */
export function auditSkills(root = defaultRoot) {
  root = resolve(root);
  const errors = [];
  const warnings = [];
  let linkCount = 0;
  let anchorCount = 0;
  const entries = findEntries(root);
  // 入口下沉的专项规则也要校验，否则移动造成的相对路径失效会被遗漏。
  const details = entries.map((entry) => join(dirname(entry), 'references/task-details.md')).filter((path) => existsSync(path));
  for (const source of [...entries, ...details]) {
    const file = relative(root, source).split(sep).join('/');
    const text = readFileSync(source, 'utf8');
    if (basename(source) === 'SKILL.md') {
      const bytes = Buffer.byteLength(text);
      if (bytes > byteBudget) warnings.push({ file, message: `入口 ${bytes} 字节，超过 ${byteBudget} 字节预算` });
      const frontmatter = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
      try {
        if (!frontmatter) throw new Error('缺少 YAML frontmatter');
        const metadata = YAML.parse(frontmatter[1]);
        if (!metadata || typeof metadata !== 'object') throw new Error('frontmatter 必须是映射');
        if (metadata.name !== basename(dirname(source))) throw new Error('name 与技能目录名不一致');
        if (typeof metadata.description !== 'string' || !metadata.description.trim()) throw new Error('description 为空或不是字符串');
      } catch (error) {
        errors.push({ file, message: `元数据无效：${error.message}` });
      }
    }
    // Markdown 解析器会排除代码块，避免把示例中的路径当作实际引用。
    for (const block of markdown.parse(text, {})) {
      for (const token of block.children ?? []) {
        if (!['link_open', 'image'].includes(token.type)) continue;
        const href = token.attrGet(token.type === 'image' ? 'src' : 'href');
        if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) continue;
        linkCount += 1;
        const line = (block.map?.[0] ?? 0) + 1;
        try {
          const [pathAndQuery, fragment] = href.split('#', 2);
          const targetPath = decodeURIComponent(pathAndQuery.split('?')[0]);
          const target = targetPath ? resolveTarget(root, source, targetPath) : source;
          if (!existsSync(target)) throw new Error(`目标不存在：${href}`);
          if (fragment) {
            anchorCount += 1;
            if (extname(target).toLowerCase() !== '.md') throw new Error(`章节目标不是 Markdown：${href}`);
            extractMarkdownSection(readFileSync(target, 'utf8'), decodeURIComponent(fragment));
          }
        } catch (error) {
          errors.push({ file, line, message: `${href}：${error.message}` });
        }
      }
    }
  }
  if (!entries.length) errors.push({ file: 'skills', message: '没有发现技能入口' });
  return { skillCount: entries.length, linkCount, anchorCount, errors, warnings };
}

/** 运行命令行并区分错误与体积警告。 */
function main(args) {
  let root = defaultRoot;
  let json = false;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--json') json = true;
    else if (args[index] === '--root' && args[index + 1]) root = args[++index];
    else throw new Error(`未知或不完整的参数：${args[index]}`);
  }
  const result = auditSkills(root);
  if (json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`技能 ${result.skillCount} 个，链接 ${result.linkCount} 个，章节 ${result.anchorCount} 个，错误 ${result.errors.length} 个，警告 ${result.warnings.length} 个`);
    for (const [label, items] of [['错误', result.errors], ['警告', result.warnings]]) {
      for (const item of items) console.log(`${label} ${item.file}${item.line ? `:${item.line}` : ''} ${item.message}`);
    }
  }
  if (result.errors.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
