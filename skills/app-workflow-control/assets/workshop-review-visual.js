'use strict';

/** 图示只读取当前卡片快照，不持有跨标签缓存，也不参与提交和决定。 */
(() => {
  const maxNodes = 6;
  const arrow = /(?:→|⇒|➜|⟶|--?>|=>)/u;
  const ordered = /^(\d{1,3})(?:[、)）]|\.(?!\d))\s*/u;
  const step = /^(?:第\s*[一二三四五六七八九十百\d]+\s*步|步骤\s*[一二三四五六七八九十百\d]+|step\s+\d+)[\s.、:：-]*/iu;

  /** 原文与链接仍归正文负责。图示永远使用纯文本，避免把路径、脚本和长摘要当作业务节点。 */
  function plain(value) {
    if (typeof value !== 'string') return '';
    return value.slice(0, 1024)
      .replace(/!?\[([^\]\n]{1,180})\]\([^)\n]*\)/gu, '$1')
      .replace(/<[^>\n]{1,240}>/gu, ' ')
      .replace(/(?:https?:\/\/|data:\w+\/|file:\/+|[A-Za-z]:[\\/])\S+/giu, '')
      .replace(/(?:[\w.-]+\/){2,}[\w./-]+/gu, '')
      .replace(/\b(?:[0-9a-f]{20,}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\b/giu, '')
      .replace(/^\s*(?:#{1,6}|>+|[-*+])\s+/u, '')
      .replace(/(?:\x60+|\*\*|__|~~)/gu, '')
      .replace(/\s+/gu, ' ').trim();
  }

  /** 按字符截短摘要，保留原始正文，不在代理对中间切开。 */
  function brief(text, limit) {
    const letters = Array.from(plain(text));
    return letters.length > limit ? letters.slice(0, limit).join('').trimEnd() + '…' : letters.join('');
  }

  /** 限制每次切换的解析量，代码示例和图源引用不构成功能或步骤。 */
  function linesOf(value) {
    if (typeof value !== 'string') return [];
    const lines = [];
    let fence;
    for (const raw of value.slice(0, 24000).split(/\r?\n/u)) {
      const line = raw.trim();
      if (/^(?:\x60{3}|~~~)/u.test(line)) {
        if (!fence) fence = line[0];
        else if (line[0] === fence) fence = undefined;
        continue;
      }
      if (!line || fence || /^(?:[-*_]{3,}|!\[|\[?审阅图(?:源文件|预览)|[{\[]["{]|<[/!a-z])/iu.test(line)) continue;
      lines.push(line.slice(0, 1024));
      if (lines.length === 120) break;
    }
    return lines;
  }

  /** 从已净化的正文节点恢复真正的分段、表头与单元格。直接读 textContent 会把两段流程拼成一条。 */
  function sourceText(element) {
    if (!element?.querySelectorAll) return element?.textContent || '';
    const blocks = element.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,table');
    if (!blocks?.length) return element.textContent || '';
    const rows = [];
    for (const block of blocks) {
      if (rows.length >= 120) break;
      if (block.parentElement?.closest('li,table')) continue;
      const tag = block.tagName?.toLowerCase();
      if (tag === 'table') {
        const table = Array.from(block.rows || []).slice(0, 20);
        for (const [index, row] of table.entries()) {
          const cells = Array.from(row.cells).slice(0, 12).map((cell) => cell.textContent.trim().replaceAll('|', '｜').slice(0, 150));
          rows.push('| ' + cells.join(' | ') + ' |');
          if (!index && row.querySelector('th')) rows.push('| ' + cells.map(() => '---').join(' | ') + ' |');
        }
        continue;
      }
      const value = block.textContent.trim().slice(0, 1024);
      if (value) rows.push((/^h[1-6]$/u.test(tag) ? '## ' : '') + value);
    }
    return rows.join('\n') || element.textContent || '';
  }

  /** 多条原始路径保持各自的起讫，不把一条路径的结果误接成另一条路径的起点。 */
  function pathsOf(lines) {
    // 同一行也可能列出正常、取消等互斥路径。先断句，避免把后一句的起点连到上一个结果。
    const rows = lines.filter((line) => !line.startsWith('#') && !line.includes('|'))
      .flatMap((line) => line.split(/[。；;]|\.\s+/u)).filter((part) => arrow.test(part));
    const paths = [];
    for (const line of rows) {
      if (/[←↔]|<-|<=/u.test(line)) return [];
      const parts = line.split(arrow).map((part) => plain(part).replace(/[。；]$/u, ''));
      if (!parts.every((part) => part && part.length <= 64)) return [];
      paths.push(parts);
    }
    return paths;
  }

  /** 只有明确标成操作步骤的序列才相连，普通编号需求不推断先后。 */
  function flowOf(lines, title) {
    const rows = lines.filter((line) => !line.startsWith('#'));
    const steps = rows.map(plain).filter((line) => step.test(line));
    if (steps.length > 1) return steps.map((line) => line.replace(step, '') || line);
    if (/(?:流程|步骤|操作顺序|使用顺序|操作路径|旅程|flow|steps)/iu.test(title + (lines[0] || ''))
      && rows.length > 1 && rows.every((line, index) => Number(ordered.exec(line)?.[1]) === index + 1)) {
      return rows.map((line) => plain(line.replace(ordered, '')));
    }
    return [];
  }

  /** 将字段名与其值分开；无标签的句子整体作为一个事实。 */
  function fact(line) {
    const text = plain(line).replace(ordered, '');
    const pair = /^([^：:]{1,20})(?:：|:(?!\d))\s*(.+)$/u.exec(text);
    return pair ? { title: pair[1], description: pair[2] } : { title: text };
  }

  /** 表头是字段含义。按行展示第一列主体，补充后续列名和值，避免把表头误当成实体。 */
  function tableRows(lines) {
    /** Markdown 表格分隔符两侧的竖线都可以缺省。 */
    const cells = (line) => line.replace(/^\||\|$/gu, '').split(/(?<!\\)\|/u).map(plain);
    const index = lines.findIndex((line) => line.includes('|') && cells(line).every((part) => /^:?-{2,}:?$/u.test(part)));
    if (index < 1) return [];
    const labels = cells(lines[index - 1]);
    const rows = [];
    for (const line of lines.slice(index + 1)) {
      if (!line.includes('|')) break;
      const [title, ...values] = cells(line);
      const fields = values.map((value, i) => value && (labels[i + 1] ? labels[i + 1] + '：' + value : value));
      if (title) rows.push({ title, description: fields.filter(Boolean).join(' · ') });
    }
    return rows;
  }

  /** 沿用章节或原表结构，纯段落只取原文中的短句，不自动补全业务关系。 */
  function branchesOf(lines, title) {
    const sections = [];
    let section;
    for (const line of lines) {
      if (/^#{1,6}\s/u.test(line)) {
        section = { title: plain(line) };
        if (section.title && section.title !== title) sections.push(section);
      } else if (section && !section.description && !line.includes('|')) {
        section.description = plain(line);
      }
    }
    if (sections.length > 1) return sections;
    const table = tableRows(lines);
    if (table.length) return table;
    // 先去除清单编号再断句，防止把“1. 功能”中的序号单独画成一项。
    const facts = lines.filter((line) => !/^#{1,6}\s/u.test(line))
      .flatMap((line) => line.replace(ordered, '').split(/(?:[。；;]|\.\s+)/u))
      .map(fact).filter((item) => item.title && item.title !== title);
    return facts.length ? facts : sections;
  }

  /** 限定子层为真实的一层字段，避免把递归结构展开成一整页文字。 */
  function itemOf(item) {
    if (typeof item === 'string') return fact(item);
    const title = plain(item?.title);
    const description = linesOf(item?.description).slice(0, 3).map(plain).find((line) => line && line !== title);
    const children = Array.isArray(item?.children) ? item.children.slice(0, 4)
      .map((child) => brief(typeof child === 'string' ? child : child?.title, 16)).filter(Boolean) : [];
    return { title: title || description, description: title ? description : '', children };
  }

  /** 不把任何用户内容拼成 HTML、资源地址或选择器。 */
  function node(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  /** 每个流程步骤有可见编号，功能分支只以连线表示归属。 */
  function branch(item, index, flow) {
    const entry = node('li', 'workshop-visual-node');
    if (flow) {
      const number = node('span', 'workshop-visual-number', String(index + 1).padStart(2, '0'));
      number.setAttribute?.('aria-hidden', 'true');
      entry.append(number);
    }
    const content = node('div', 'workshop-visual-content');
    content.append(node('strong', 'workshop-visual-label', brief(item.title, flow ? 32 : 36)));
    if (item.description && item.description !== item.title) {
      content.append(node('span', 'workshop-visual-description', brief(item.description, 52)));
    }
    if (item.children?.length) {
      const chips = node('div', 'workshop-visual-fields');
      for (const field of item.children.slice(0, 3)) chips.append(node('span', 'workshop-visual-field', field));
      if (item.children.length > 3) chips.append(node('span', 'workshop-visual-field', '…'));
      content.append(chips);
    }
    entry.append(content);
    return entry;
  }

  /** 以已选内容生成一张有语义标签的图，换卡、清空和重绘均不复用上一版节点。 */
  function render(root, { title, text, items, kind, showTitle = true } = {}) {
    if (!root?.replaceChildren) return;
    const subject = plain(title);
    const category = /[\u3400-\u9fff]/u.test(kind || '') ? brief(kind, 18) : '';
    const lines = linesOf(text);
    const paths = pathsOf(lines);
    const steps = paths[0] || flowOf(lines, subject);
    const flow = steps.length > 1;
    let entries = flow ? steps.map((value) => ({ title: value })) : [];
    // 多实体列表只需多读一条有效分支就能提示节选，避免在每次编辑时处理整份字段说明。
    if (!flow && Array.isArray(items)) {
      for (const raw of items.slice(0, 120)) {
        const item = itemOf(raw);
        if (item.title && (item.title !== subject || item.description || item.children?.length)) entries.push(item);
        if (entries.length > maxNodes) break;
      }
    }
    if (!entries.length) entries = branchesOf(lines, subject);
    // 只有标题时没有关系可画，交由调用方提供实际字段、上下文或原始图件。
    root.hidden = !entries.length;
    if (root.hidden) {
      root.replaceChildren();
      return;
    }
    const type = flow ? '流程图' : '功能结构图';
    const name = brief(subject || category, 40);
    const figure = node('figure', 'workshop-visual ' + (flow ? 'workshop-visual-flow' : 'workshop-visual-tree'));
    figure.setAttribute?.('aria-label', [name, type].filter(Boolean).join(' · '));
    const caption = node('figcaption', 'workshop-visual-caption');
    caption.append(node('span', 'workshop-visual-type', category && category !== name ? category + ' · ' + type : type));
    // 卡片标题紧邻图解时只保留一次可见标题，图形的独立无障碍名称仍然完整。
    if (showTitle && name) caption.append(node('strong', 'workshop-visual-title', name));
    if (window.workshopViewer) caption.append(window.workshopViewer.trigger(figure));
    figure.append(caption);
    const routes = paths.length > 1 ? paths.slice(0, 3).map((path) => path.map((value) => ({ title: value }))) : [entries];
    const limit = routes.length > 1 ? 4 : maxNodes;
    for (const [routeIndex, points] of routes.entries()) {
      const list = node(flow ? 'ol' : 'ul', 'workshop-visual-list');
      list.setAttribute?.('role', 'list');
      if (routes.length > 1) list.setAttribute?.('aria-label', '路径 ' + (routeIndex + 1));
      for (const [index, item] of points.slice(0, limit).entries()) list.append(branch(item, index, flow));
      figure.append(list);
      if (points.length > limit) {
        figure.append(node('span', 'workshop-visual-count', '仅展示前 ' + limit + (flow ? ' 步' : ' 项')));
      }
    }
    if (paths.length > routes.length) figure.append(node('span', 'workshop-visual-count', '其余路径见原文'));
    root.replaceChildren(figure);
  }

  /** 共享原生折叠控件，明细只接受已安全渲染的节点。 */
  function disclosure(label, children) {
    const details = node('details', 'workshop-detail');
    const original = node('div', 'workshop-detail-content');
    original.append(...children);
    details.append(node('summary', 'workshop-detail-summary', label || '查看原文'), original);
    return details;
  }

  /** 在原容器内移动已安全渲染的正文，保留原始表格、链接、监听器和用户的展开状态。 */
  function compact(element, label, { force = false, diagram } = {}) {
    if (!element?.childNodes?.length || !element.replaceChildren) return;
    if (element.firstElementChild?.className === 'workshop-detail') return;
    // 即使强制折叠正文也不能吞掉确认入口、编辑器或独立媒体。
    if (element.querySelector?.('form, button, input, select, textarea, [contenteditable], iframe, audio, video, canvas, img, .workshop-visual')) return;
    const text = (element.textContent || '').trim();
    // 已经画出的纯箭头路径不再原样重复一遍。附加的简短操作说明仍直接可见。
    const lines = text.split(/\r?\n/u);
    const drawn = !diagram?.hidden && diagram?.firstElementChild?.className?.includes('workshop-visual-flow')
      && lines.every((line) => !line.trim() || arrow.test(line));
    if (!text || (!force && !drawn && text.length <= 120 && lines.length < 4
      && !element.querySelector?.('table, pre, li:nth-child(4), p:nth-of-type(4)'))) return;
    element.replaceChildren(disclosure(label, element.childNodes));
  }

  /** 阶段详情与原审阅卡复用相同的纯文本折叠视图，切换条目时先撤下旧方案。 */
  function feedback(root, plan, showExamples = true) {
    root.replaceChildren();
    root.hidden = true;
    if (!Array.isArray(plan?.details) || typeof plan.title !== 'string' || typeof plan.text !== 'string') return;
    const list = node('ul', 'workshop-summary-list');
    for (const value of plan.details) {
      if (typeof value === 'string' && value.trim()) list.append(node('li', '', value));
    }
    if (!list.children.length) return;
    root.hidden = false;
    root.append(node('h3', '', plan.title), node('p', 'workshop-review-text', plan.text));
    if (showExamples && Array.isArray(plan.items)) {
      const preview = node('ul', 'workshop-summary-list');
      for (const item of plan.items.slice(0, 3)) {
        if (typeof item === 'string' && item.trim()) preview.append(node('li', '', item));
      }
      if (preview.children.length) root.append(preview);
    }
    root.append(disclosure('查看全部事件与反馈', [list]));
  }

  /** 同一快照切换章节、编辑意见时保留展开状态，换稿或提交后撤下旧说明。 */
  const renderedPlans = new WeakMap();

  /** 只按服务端已判定的动作分组，不读取证据、内部标识或改变审阅条件。 */
  function impactPlan(root, plan) {
    if (!root || (plan && renderedPlans.get(root) === plan)) return;
    renderedPlans.delete(root);
    root.replaceChildren();
    root.hidden = true;
    if (!Array.isArray(plan?.rows)) return;
    const summary = plain(plan.summary);
    const next = plain(plan.next);
    const content = [];
    if (summary) content.push(node('p', '', summary));
    for (const [title, actions] of [
      ['需要你确认', ['review']], ['待核实', ['pending']],
      ['自动处理', ['sync', 'verify', 'modify']], ['保留项', ['keep']],
    ]) {
      const rows = [];
      for (const row of plan.rows) {
        if (!actions.includes(row?.action)) continue;
        const target = plain(row.target);
        const label = plain(row.label);
        const reason = plain(row.reason);
        if (!target || !label) continue;
        const item = node('li', '');
        item.append(node('strong', '', target + ' · ' + label));
        if (reason) item.append(node('p', 'meta', '依据 · ' + reason));
        rows.push(item);
      }
      if (!rows.length) continue;
      const list = node('ul', 'workshop-summary-list');
      list.append(...rows);
      content.push(node('h3', '', title), list);
    }
    if (next) content.push(node('p', '', '下一步 · ' + next));
    if (!content.length) return;
    root.append(disclosure('变更影响', content));
    root.hidden = false;
    renderedPlans.set(root, plan);
  }

  /** 每个工作项只在卡头展示一次。保留原决定中的比较符和特殊字符，不按 Markdown 或 HTML 解释。 */
  function moduleChanges(root, panel) {
    root.replaceChildren();
    const summary = panel.decision === 'PENDING' && panel.moduleChangeSummary;
    const impact = node('div', '');
    impactPlan(impact, summary?.impactPlan);
    root.hidden = !summary?.groups?.length && impact.hidden;
    if (!impact.hidden) root.append(impact);
    if (!summary?.groups?.length) return;
    root.append(node('h2', '', summary.title));
    for (const reason of summary.reasons) root.append(node('p', 'meta', '原因 · ' + reason));
    for (const group of summary.groups) {
      const list = node('ul', 'workshop-summary-list');
      for (const change of group.items) {
        const row = node('li', '');
        row.append(node('strong', '', change.object),
          node('p', '', '原决定 · ' + change.before),
          node('p', '', '本轮调整 · ' + change.after));
        if (change.consumers.length) row.append(node('p', 'meta', '影响范围 · ' + change.consumers.join('、')));
        list.append(row);
      }
      root.append(node('h3', '', group.title), list);
    }
    if (summary.verification.length) {
      const checks = node('ul', 'workshop-summary-list');
      for (const check of summary.verification) checks.append(node('li', '', check));
      root.append(node('h3', '', '复验范围'), checks);
    }
  }

  /** 只显示审阅所属工作项的真实 ID，不从路径、批次或素材名称推断。调用方每轮先重建标题。 */
  function moduleId(heading, id) {
    if (typeof id !== 'string' || !id.trim()) return;
    const label = node('span', 'workshop-module-id', '模块 ID ');
    label.append(node('code', '', id));
    heading.append(label);
  }

  window.workshopReviewVisual = { render, compact, sourceText, feedback, impactPlan, moduleChanges, moduleId };
})();
