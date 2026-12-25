'use strict';

/** 评分仅绑定当前容器和当前快照，不接管卡片的审阅决定。 */
(() => {
  /** 各等级的下限与文字同时用于标题、筛选和详情。 */
  const grades = [[9.5, '卓越'], [9, '优秀'], [8, '良好'], [7, '尚可'], [6, '待改进'], [0, '较差']];
  const methods = { ai: 'AI 评估', measured: '实测', human: '人工评价' };

  /** 项目名、证据和反馈可能包含用户输入，统一当作纯文本。 */
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  /** 等级只适用于已核算的总分，空分不能隐式转成零分。 */
  function grade(score) {
    return Number.isFinite(score) ? grades.find(([min]) => score >= min)?.[1] : undefined;
  }

  /** 人工评价和缺少实测依据都不计入分数，分别提示后续工作。 */
  function pending(items) {
    return items.some(item => item.criteria?.some(c => c.method === 'human' && c.score === null))
      ? '待人工评价' : '未验证';
  }

  /** 上轮缺分时不显示变化，也不从当前摘要倒推历史分。 */
  function change({ score, previousScore }) {
    if (!Number.isFinite(score) || !Number.isFinite(previousScore)) return '';
    const delta = score - previousScore;
    return delta === 0 ? '与上次持平' : '较上次 ' + (delta > 0 ? '+' : '') + delta.toFixed(1);
  }

  /** 总览和标题使用一行纯文本，未评完时只给出进度。 */
  function compact(quality) {
    if (!quality) return '';
    const { score, items = [quality], scored, total, minimum } = quality;
    const level = grade(score);
    const delta = change(quality);
    const parts = [level ? score.toFixed(1) + ' 分 ' + level : pending(items)];
    if (total > 1 && !level) parts.push('已评 ' + scored + '/' + total);
    if (total > 1 && level && Number.isFinite(minimum)) parts.push('最低 ' + minimum.toFixed(1));
    if (delta) parts.push(delta);
    return parts.join(' · ');
  }

  /** 只给实际分数着色，等级文字在没有颜色的环境下也可识别。 */
  function scoreLabel(record, text) {
    const label = element('strong', text, 'quality-score');
    const level = grade(record.score);
    if (level) label.setAttribute('data-grade', level);
    return label;
  }

  /** 按加权失分挑选两项，排序只作用于新列表，原对象与维度顺序保持不变。 */
  function deductions(items) {
    const losses = [];
    for (const item of items) {
      // 不同量表的权重和可能为 5 或 100，按各自折合到十分制的损失跨对象比较。
      const criteria = item.criteria || [];
      const scale = Math.max(...criteria.map(c => c.weight ?? 1));
      const total = criteria.reduce((sum, c) => sum + (c.weight ?? 1) / scale, 0);
      for (const c of criteria) {
        if (!Number.isFinite(c.score)) continue;
        const loss = (2 - c.score) * ((c.weight ?? 1) / scale) * 5 / total;
        if (loss > 0) losses.push({ loss, text: (items.length > 1 ? item.label + ' · ' : '') + c.label + ' ' + c.score.toFixed(1) + '/2' });
      }
    }
    return losses.sort((a, b) => b.loss - a.loss).slice(0, 2).map(entry => entry.text);
  }

  /** 限定一位小数，显式区分尚未输入和有效零分。 */
  function numberInput(label, max) {
    const input = element('input');
    input.type = 'number';
    input.min = '0';
    input.max = String(max);
    input.step = '0.1';
    input.placeholder = '0–' + max;
    input.setAttribute('aria-label', label);
    return input;
  }

  /** 卡片可能嵌在其他表单内，不通过表单提交触发或校验请求。 */
  function readScore(input) {
    const value = Number(input.value);
    if (!input.value.trim() || value < 0 || value > Number(input.max) || !Number.isInteger(value * 10)) {
      throw new Error('请输入 0 至 ' + input.max + ' 分，最多一位小数');
    }
    return value;
  }

  /** 防止重复点击，回执只反映请求状态，分数由宿主下次渲染更新。 */
  function addAction(parent, label, submit) {
    const button = element('button', label);
    button.type = 'button';
    const status = element('span', '', 'quality-status');
    status.setAttribute('role', 'status');
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;
      status.textContent = '正在发送…';
      try {
        await submit();
        status.textContent = '请求已发出';
      } catch (error) {
        status.textContent = error?.message || '发送失败，请重试';
      } finally {
        button.disabled = false;
      }
    });
    parent.append(button, status);
  }

  /** 仅为待人工评价的维度提供输入，提交时保留原维度索引。 */
  function addCriteria(body, item, onRate) {
    const fields = [];
    for (const [index, c] of (item.criteria || []).entries()) {
      const row = element('div', undefined, 'quality-criterion');
      const points = Number.isFinite(c.score) ? c.score.toFixed(1) + '/2' : c.method === 'human' ? '待人工评价' : '未验证';
      const weight = Number.isFinite(c.weight) ? ' · 权重 ' + c.weight : '';
      row.append(element('strong', c.label + ' · ' + points), element('span', methods[c.method] + weight, 'quality-note'));
      if (c.reason) row.append(element('div', c.reason));
      if (c.evidence) row.append(element('div', '依据 · ' + c.evidence, 'quality-note'));
      if (onRate && c.method === 'human' && c.score === null) {
        const inputs = element('div', undefined, 'quality-controls');
        const score = numberInput(c.label + '人工评分', 2);
        const reason = element('input');
        reason.type = 'text';
        reason.placeholder = '评分理由';
        reason.setAttribute('aria-label', c.label + '评分理由');
        inputs.append(score, reason);
        row.append(inputs);
        fields.push({ index, score, reason });
      }
      body.append(row);
    }
    if (fields.length) {
      const actions = element('div', undefined, 'quality-controls');
      addAction(actions, '提交人工评分', () => {
        const ratings = fields.map(({ index, score, reason }) => {
          const value = readScore(score);
          if (!reason.value.trim()) throw new Error('请填写评分理由');
          return { index, score: value, reason: reason.value.trim() };
        });
        return onRate({ id: item.id, ratings });
      });
      body.append(actions);
    }
    for (const tip of item.suggestions || []) body.append(element('div', '建议 · ' + tip, 'quality-tip'));
  }

  /** 多对象默认只展开对象名和分数，选择框与折叠开关分开以免误选。 */
  function itemView(item, multiple, onRate, optimize) {
    const row = element('div', undefined, 'quality-item');
    row.setAttribute('data-object-id', item.id);
    let checkbox;
    if (multiple && optimize && Number.isFinite(item.score)) {
      checkbox = element('input');
      checkbox.type = 'checkbox';
      checkbox.setAttribute('aria-label', '选择改进 ' + item.label);
      row.append(checkbox);
    }
    const body = element(multiple ? 'details' : 'div');
    const title = element(multiple ? 'summary' : 'div', item.label);
    if (multiple) title.append(scoreLabel(item, compact(item)));
    body.append(title);
    addCriteria(body, item, onRate);
    if (checkbox) {
      const actions = element('div', undefined, 'quality-controls');
      addAction(actions, '改进此项', () => optimize([item]));
      body.append(actions);
    }
    row.append(body);
    return { item, row, checkbox };
  }

  /** 筛选只控制可见性，防止切换后丢失已填写的评分理由。 */
  function addFilter(controls, rows, target, targetInput) {
    const select = element('select');
    select.setAttribute('aria-label', '筛选评分');
    const choices = [['all', '全部对象']];
    if (Number.isFinite(target) || targetInput) choices.push(['below', '未达标']);
    for (const [min, level] of grades) choices.push([level, level + '（' + min.toFixed(1) + ' 分起）']);
    choices.push(['pending', '待评分']);
    for (const [value, label] of choices) {
      const option = element('option', label);
      option.value = value;
      select.append(option);
    }
    const empty = element('span', '没有符合条件的对象', 'quality-note');
    empty.hidden = true;
    /** 修改改进目标时同步筛选范围，留空期间不把空字符串当成零分。 */
    function applyFilter() {
      const threshold = targetInput ? Number.parseFloat(targetInput.value) : target;
      for (const { item, row, checkbox } of rows) {
        const level = grade(item.score);
        const match = select.value === 'below' ? level && item.score < threshold : select.value === (level || 'pending');
        row.hidden = select.value !== 'all' && !match;
        // 隐藏后取消选择，避免提交用户当前看不到的对象。
        if (row.hidden && checkbox) checkbox.checked = false;
      }
      empty.hidden = rows.some(({ row }) => !row.hidden);
    }
    select.addEventListener('change', applyFilter);
    targetInput?.addEventListener('change', applyFilter);
    controls.append(select, empty);
  }

  /** 快捷入口和逐项操作共用本卡目标。已发送的同一对象和目标不重复请求，失败可重试。 */
  function addOptimization(panel, items, target, onOptimize) {
    const controls = element('div', undefined, 'quality-controls');
    const input = numberInput('改进目标分数', 10);
    input.value = target.toFixed(1);
    const sent = new Map();
    let sending = false;

    /** 以点击时的分数筛选，不把缺证据的对象视为低分，也不改写审批状态。 */
    async function optimize(selected) {
      if (sending) throw new Error('正在发送改进请求，请稍候');
      if (!selected.length) throw new Error('请先选择改进对象');
      const goal = readScore(input);
      const below = selected.filter(item => Number.isFinite(item.score) && item.score < goal);
      if (!below.length) throw new Error('已达到目标，可提高目标分数');
      const requested = below.filter(item => !sent.get(goal)?.has(item));
      if (!requested.length) throw new Error('请求已发出');
      sending = true;
      try {
        await onOptimize({ target: goal, items: requested });
        if (!sent.has(goal)) sent.set(goal, new Set());
        for (const item of requested) sent.get(goal).add(item);
      } finally {
        sending = false;
      }
    }

    controls.append(element('span', '目标分数'), input);
    addAction(controls, items.length > 1 ? '改进未达标项' : '按评分改进', () => optimize(items));
    panel.append(controls);
    return { optimize, input };
  }

  /** 每次替换专属容器，历史卡允许展开和筛选，但不创建写操作控件。 */
  function render(container, quality, options = {}) {
    if (!container) return;
    // 同稿复评时保留尚未提交的人工分、理由和展开位置，按对象及量表维度匹配。
    const drafts = new Map();
    for (const row of container.querySelectorAll?.('.quality-item') ?? []) {
      const inputs = new Map([...row.querySelectorAll('.quality-criterion input')].map(input => [input.getAttribute('aria-label'), input.value]));
      drafts.set(row.getAttribute('data-object-id'), { inputs, open: row.querySelector('details')?.open });
    }
    const expanded = container.querySelector?.('.workshop-quality > details')?.open;
    container.replaceChildren();
    container.hidden = !quality;
    if (!quality) return;
    const { items = [], target, met, total } = quality;
    const panel = element('div', undefined, 'workshop-quality');
    const summary = element('div', total > 1 && Number.isFinite(quality.score) ? '质量均分' : '质量评分', 'quality-summary');
    summary.append(scoreLabel(quality, compact(quality)));
    if (Number.isFinite(target)) {
      const progress = Number.isFinite(met) ? ' · 达标 ' + met + '/' + total : '';
      summary.append(element('span', '目标 ' + target.toFixed(1) + progress, 'quality-note'));
    }
    const losses = deductions(items);
    if (losses.length) summary.append(element('span', '主要扣分 · ' + losses.join('、'), 'quality-loss'));
    panel.append(summary);
    const { onRate, onOptimize } = options.readOnly ? {} : options;
    const { optimize, input } = onOptimize && items.some(item => Number.isFinite(item.score))
      ? addOptimization(panel, items, target ?? 9, onOptimize) : {};
    const rows = items.map(item => itemView(item, items.length > 1, onRate, optimize));
    const details = element('details');
    details.append(element('summary', '评分详情'));
    if (rows.length > 1) {
      const controls = element('div', undefined, 'quality-controls');
      addFilter(controls, rows, target, input);
      if (optimize) {
        addAction(controls, '改进所选项', () => optimize(rows.filter(entry => entry.checkbox?.checked).map(entry => entry.item)));
      }
      details.append(controls);
    }
    if (expanded) details.open = true;
    for (const { row, item } of rows) {
      const draft = drafts.get(item.id);
      if (draft) {
        const section = row.querySelector('details');
        if (section && draft.open) section.open = true;
        for (const input of row.querySelectorAll('.quality-criterion input')) {
          input.value = draft.inputs.get(input.getAttribute('aria-label')) ?? '';
        }
      }
      details.append(row);
    }
    if (rows.length) panel.append(details);
    container.append(panel);
  }

  globalThis.WorkshopQuality = { render, compact };
})();
