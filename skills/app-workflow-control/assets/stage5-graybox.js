/** 显示层只核对可渲染结构，不重新判定灰盒是否达到审批条件。 */
window.validStage5Graybox = function validStage5Graybox(data) {
  return ['play', 'partial', 'skip'].includes(data.mode)
    && ['flow', 'links', 'gaps', 'focus', 'statuses', 'gameplay'].every(key => data[key] === undefined
      || (Array.isArray(data[key]) && data[key].every(text => typeof text === 'string')))
    && ['metrics', 'scores', 'checklist'].every(key => data[key] === undefined
      || (Array.isArray(data[key]) && data[key].every(row => row && typeof row === 'object')));
};

// 仅记录本快照的方案分节点。集中审阅可并列多批，复评不能覆盖另一批的指标。
const grayboxPlanScores = new WeakMap();

/** 只响应评分工具已保存的同卡玩法量表，不用其他量表、未评分项或自动检查补分。 */
globalThis.refreshStage5GrayboxScore = function refreshStage5GrayboxScore(snapshot) {
  const target = grayboxPlanScores.get(snapshot);
  if (!target) return;
  const items = snapshot.quality.items.filter(item => item.rubric === 'gameplay');
  target.textContent = items.length && items.every(item => Number.isFinite(item.score))
    ? (items.reduce((sum, item) => sum + item.score, 0) / items.length).toFixed(1) + '/10' : '待验证';
};

/** 单卡与集中审阅共用同一份展示逻辑。状态和五项指标都由控制器回传，浏览或勾选不改变结论。 */
window.renderStage5Graybox = function renderStage5Graybox(root, snapshot, feedback, make) {
  const { graybox: data, decision } = snapshot;
  root.replaceChildren();
  root.hidden = !data;
  if (!data) return;
  const title = { play: '完整玩法灰盒', partial: '局部验证灰盒', skip: '跳过灰盒申请' }[data.mode];
  root.className = 'stage5-graybox';
  root.setAttribute('aria-label', '灰盒试玩 · ' + title);
  const header = make('div', 'graybox-heading');
  header.append(make('h2', '', '灰盒试玩 · ' + title));
  header.append(make('span', 'meta', '版本 ' + (data.version || '待验证')));
  root.append(header);
  if (data.mode === 'partial') {
    root.append(make('strong', 'graybox-limit', (decision === 'PENDING' ? '本次仅申请局部验证。' : '')
      + '须补齐完整玩法并重新送审，才能进入 V2。'));
  }
  if (data.statuses?.length) root.append(make('p', 'graybox-status', data.statuses.join(' · ')));

  /** 入口可能是路径或操作说明，统一作为可复制的文本，不能执行其中的命令或链接。 */
  function line(label, value) {
    if (!value) return;
    const paragraph = make('p');
    paragraph.append(make('strong', '', label + '　'), make('span', '', value));
    root.append(paragraph);
  }

  /** 逐条展示体验问题与联动，空清单不推定已通过。 */
  function list(label, values) {
    if (!values?.length) return line(label, '未列出');
    const rows = make('ul');
    for (const value of values) rows.append(make('li', '', value));
    root.append(make('h3', '', label), rows);
  }

  line('本批范围', data.scope);
  line('判断依据', data.reason);
  line(data.mode === 'partial' ? '局部验证要求' : '已有依据', data.basis);
  if (data.gameplay?.length) list('已选玩法', data.gameplay);
  line('试玩入口', data.entry || '待验证');
  line('操作说明', data.controls || '待验证');
  if (data.focus?.length) list('体验重点', data.focus);
  if (data.flow?.length) {
    // 每条循环分别编号，避免把互斥路径串成一次游玩；沿用工坊图解排版，不截断步骤。
    const figure = make('figure', 'workshop-visual workshop-visual-flow');
    figure.append(make('figcaption', 'workshop-visual-caption', '完整玩法流程图'));
    for (const [route, path] of data.flow.entries()) {
      const steps = make('ol', 'workshop-visual-list');
      steps.setAttribute('role', 'list');
      steps.setAttribute('aria-label', '玩法路径 ' + (route + 1));
      for (const [index, step] of path.split(' → ').entries()) {
        const row = make('li', 'workshop-visual-node');
        row.append(make('span', 'workshop-visual-number', index + 1), make('span', 'workshop-visual-content', step));
        steps.append(row);
      }
      figure.append(steps);
    }
    root.append(figure);
  }
  if (data.total !== undefined) {
    root.append(make('h3', '', '玩法覆盖情况'), make('p', 'graybox-counts',
      `共 ${data.total} 项 · 核心 ${data.coreCount} 项 · 已实现 ${data.implementedCount} 项 · 可试玩 ${data.playableCount} 项`));
  }

  /** 覆盖率只格式化分子分母，不适用项保留原由，不能按全覆盖计算。 */
  function coverage({ passed, total, reason }) {
    if (!total) return '不适用' + (reason ? ' · ' + reason : '');
    const rate = Math.round(passed / total * 1000) / 10;
    return `${passed}/${total} · ${rate === 100 && passed < total ? '<100' : rate}%`;
  }

  /** 保持每项指标与自己的标签对应，不折算成综合分。 */
  function indicators(rows, format) {
    const grid = make('dl', 'graybox-indicators');
    for (const row of rows) {
      const cell = make('div');
      const value = make('dd', '', format(row));
      if (rows === data.scores && row.label === '玩法方案质量') grayboxPlanScores.set(snapshot, value);
      cell.append(make('dt', '', row.label), value);
      grid.append(cell);
    }
    root.append(grid);
  }
  if (data.metrics?.length) indicators(data.metrics, coverage);
  if (data.checklist?.length) {
    const details = make('details');
    details.append(make('summary', '', '逐项核对玩法清单（' + data.checklist.length + ' 项）'));
    for (const item of data.checklist) {
      const row = make('div', 'graybox-check');
      row.append(make('strong', '', [item.id, item.name, item.system].filter(Boolean).join(' · ')),
        make('p', '', `实现 · ${item.implementation}　试玩 · ${item.playability}　验证 · ${item.verification}`));
      if (item.missing) row.append(make('p', '', '缺口 · ' + item.missing));
      details.append(row);
    }
    root.append(details);
  }
  if (data.links) list('已验证联动', data.links);
  if (data.gaps) list('当前缺口', data.gaps);
  line('占位内容', data.placeholders);
  line('自动验证结果', data.automation || '待验证');
  line('试玩样本', data.sample);
  line('运行输出', data.log);
  line('未验证内容', data.unverified);
  line('风险', data.risks);
  line('后续安排', data.followUp);
  if (data.scores?.length) {
    root.append(make('h3', '', '独立评估指标'));
    indicators(data.scores, row => row.value);
  }
  if (decision !== 'PENDING') return;
  const edit = make('button', '', '填写灰盒修改意见');
  edit.type = 'button';
  edit.setAttribute('aria-controls', feedback.id || 'feedback');
  // 使用本批既有意见框，跳转时保留草稿，不代为勾选或提交。
  edit.addEventListener('click', () => {
    if (feedback.disabled) return;
    feedback.focus();
    feedback.scrollIntoView({ block: 'center' });
  });
  root.append(edit);
};
