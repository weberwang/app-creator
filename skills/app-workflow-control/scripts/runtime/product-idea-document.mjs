import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { workshopMarkdownHeadingRanges } from './app-workshop-markdown.mjs';
import { repoPath, WorkflowError } from './io.mjs';

/** 用文档同一份 Markdown 解析结果定位章节，代码示例和引用中的标题不能截断正式需求。 */
function locate(text) {
  const headings = workshopMarkdownHeadingRanges(text);
  const matches = headings.filter(row => row.tag === 'h2' && row.title === '已选创意');
  if (matches.length > 1) throw new WorkflowError('产品文档存在多处「已选创意」，请先合并');
  if (!matches.length) return;
  const { start } = matches[0];
  const lines = text.split(/\r?\n/u);
  const end = headings.find(row => row.start > start)?.start ?? lines.length;
  return { start, end, lines, content: lines.slice(start, end).join('\n').trimEnd() };
}

/** 分组审阅、末组冻结与用户改稿始终以同一段正文为准。 */
export function ideaSection(text) {
  return locate(text)?.content ?? '';
}

/** 单行用户输入只作为文字写入，避免被解释成远程图片、链接和流程指令。 */
function plain(text) {
  return text.replace(/[\\\x60*_[\]<>|~]/gu, '\\$&');
}

/** 标题和配套关系直接进入正式需求，分组与必要依赖都用中文名称表达。 */
export function selectedIdeaText(ideas) {
  if (!ideas.length) return '';
  const titles = new Map(ideas.map(row => [row.id, row.title]));
  const lines = ['## 已选创意', ''];
  for (const { title, description, groupTitle, requires } of ideas) {
    const note = description === title ? '' : '。' + plain(description);
    const dependencies = requires.length ? '（需要' + requires.map(id => plain(titles.get(id))).join('、') + '）' : '';
    lines.push('- ' + plain(groupTitle) + ' · **' + plain(title) + '**' + dependencies + note);
  }
  return lines.join('\n');
}

/** 重开时只替换上次由工坊写入且未被外部编辑的段落，保留其他章节和换行风格。 */
export function ideaDocumentWrite(repo, product, selected, previous) {
  const { absolute, relative } = repoPath(repo, product.path, '产品文档');
  const stat = lstatSync(absolute);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536) throw new WorkflowError('产品文档须为 64 KiB 以内的普通文件');
  const bytes = readFileSync(absolute);
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const section = locate(text);
  const next = selectedIdeaText(selected);
  if ((section?.content ?? '') === next) return;
  if (section && createHash('sha256').update(section.content).digest('hex') !== previous) {
    throw new WorkflowError('「已选创意」已被另外编辑，请保留人工内容并移至对应规则章节后再确认');
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let updated;
  if (section) {
    const { start, end, lines } = section;
    const suffix = lines.slice(end);
    updated = [...lines.slice(0, start), ...(next ? [next, ''] : []), ...suffix].join(eol);
  } else {
    updated = text + (text.endsWith('\n') ? eol : eol + eol) + next + eol;
  }
  updated = updated.replace(/\r?\n/gu, eol);
  if (Buffer.byteLength(updated) > 65536 || ideaSection(updated) !== next) {
    throw new WorkflowError('无法完整写入已选创意，请检查产品文档大小或未闭合的 Markdown 代码块');
  }
  return { path: relative, bytes: Buffer.from(updated), expectedSha256: createHash('sha256').update(bytes).digest('hex') };
}
