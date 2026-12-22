import loadDependency from '../../../app-skill-runtime/dependencies.cjs';

let parser;

/** 限制预览中的 HTML、链接和图片，避免项目文档触发框架导航或自动加载资源。 */
function createPreviewParser() {
  const MarkdownIt = loadDependency('markdown-it');
  const markdown = new MarkdownIt({ html: false });
  markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content);
  markdown.renderer.rules.link_open = (tokens, index, options, _env, renderer) => {
    const link = tokens[index];
    const href = link.attrGet('href') ?? '';
    if (/^https?:\/\//i.test(href)) {
      link.attrSet('target', '_blank');
      link.attrSet('rel', 'noopener noreferrer');
    } else {
      // 相对链接没有宿主文件上下文，保留链接文字供用户阅读。
      link.attrs = link.attrs.filter(([name]) => name !== 'href');
    }
    return renderer.renderToken(tokens, index, options);
  };
  return markdown;
}

/** 在服务端生成预览正文，仅在首次读取 Markdown 时加载解析器。 */
export function renderWorkshopMarkdown(text) {
  parser ??= createPreviewParser();
  return parser.render(text);
}

/** 分章展示时沿用同一文档的引用定义，链接可定义在其他章节或文末。 */
export function createWorkshopMarkdownRenderer(text) {
  parser ??= createPreviewParser();
  const context = {};
  parser.parse(text, context);
  return (section) => parser.render(section, context);
}

/** 提取标题的可读文字，供不能直接放入 Markdown 块的导航标签使用。 */
export function workshopMarkdownLabel(text) {
  parser ??= createPreviewParser();
  return parser.parseInline(text, {})[0].children.map(({ type, content }) =>
    type === 'softbreak' || type === 'hardbreak' ? ' ' : content).join('').trim() || text;
}

/** 只读实际 Markdown 链接，避免把代码里的示例当作审阅工件。 */
export function workshopMarkdownLinks(text) {
  parser ??= createPreviewParser();
  return parser.parse(text, {}).flatMap(({ children }) => (children ?? []).flatMap((token, index) => {
    const label = children[index + 1];
    if (token.type !== 'link_open' || label?.type !== 'text' || children[index + 2]?.type !== 'link_close') return [];
    return [{ label: label.content, href: token.attrGet('href') }];
  }));
}

/** 只识别顶层文档标题，避免把代码示例或引用中的标题当成审阅章节。 */
export function workshopMarkdownHeadingRanges(text, allLevels = false) {
  parser ??= createPreviewParser();
  const tokens = parser.parse(text, {});
  return tokens.flatMap((token, index) => {
    if (token.type !== 'heading_open' || token.level !== 0 || (!allLevels && !['h1', 'h2'].includes(token.tag))) return [];
    const [start, end] = token.map;
    return [{ start, end, tag: token.tag, title: tokens[index + 1].content.trim() }];
  });
}

/** 工件声明仅在正文生效，屏蔽围栏和缩进代码，保留原行号以便对照源文件。 */
export function workshopMarkdownBodyLines(text) {
  parser ??= createPreviewParser();
  const lines = text.split(/\r?\n/u);
  for (const token of parser.parse(text, {})) {
    if (token.type === 'fence' || token.type === 'code_block') lines.fill('', ...token.map);
  }
  return lines;
}

/** 按卡片实际渲染的顶层表格读取单元格，忽略代码示例、引用和列表内的表格。 */
export function workshopMarkdownTables(text) {
  parser ??= createPreviewParser();
  const tables = [];
  let rows;
  for (const token of parser.parse(text, {})) {
    if (token.type === 'table_open' && token.level === 0) {
      rows = [];
      tables.push(rows);
    } else if (token.type === 'table_close') rows = undefined;
    else if (rows && token.type === 'tr_open') rows.push([]);
    else if (rows && token.type === 'inline') rows.at(-1).push(token.content.trim());
  }
  return tables;
}

/** 从真实 Markdown 标题生成审阅层级，代码围栏中的井号仍属于正文。 */
export function markdownReviewSections(text, globalFields, digest) {
  const root = { children: [], lines: [] };
  const stack = [{ level: 0, node: root }];
  let fence;
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = undefined;
      stack.at(-1).node.lines.push(line);
      continue;
    }
    const heading = !fence && line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/);
    if (!heading) {
      stack.at(-1).node.lines.push(line);
      continue;
    }
    const level = heading[1].length;
    while (stack.at(-1).level >= level) stack.pop();
    const parent = stack.at(-1).node;
    const title = heading[2].trim();
    const id = `section-${digest(`${parent.id ?? 'root'}\n${title}\n${parent.children.length}`).slice(0, 20)}`;
    const node = { id, title, heading: line, lines: [], children: [] };
    parent.children.push(node);
    stack.push({ level, node });
  }
  // 唯一文档标题作为外层说明，章节从其真实下级标题开始展示。
  let container = root;
  const overview = [...root.lines];
  if (root.children.length === 1 && root.children[0].children.length) {
    container = root.children[0];
    overview.push(container.heading, ...container.lines);
  }
  if (container.children.length < 2 && !container.children[0]?.children.length) return undefined;
  const renderMarkdown = createWorkshopMarkdownRenderer(text);
  // 保留原文和章节标识供版本校验，显示内容统一使用经过工坊解析的 Markdown。
  const project = (node) => {
    const description = node.lines.join('\n').trim();
    return { id: node.id, title: workshopMarkdownLabel(node.title), description, descriptionHtml: renderMarkdown(description),
      // 属性面板跟随引用清单的实际章节，方案表格和其他章节仍按原层级展示。
      ...(globalFields && description.includes(globalFields.linkText) && { globalEntities: globalFields.entities }),
      ...(node.children.length ? { children: node.children.map(project) } : {}) };
  };
  const reviewOverview = overview.join('\n').trim();
  return { items: container.children.map(project), reviewOverview, reviewBodyHtml: renderMarkdown(reviewOverview) };
}
