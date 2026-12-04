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
