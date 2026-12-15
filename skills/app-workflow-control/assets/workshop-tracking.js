(() => {
  'use strict';

  const labels = { open: '待处理', retest: '待复验', resolved: '已解决' };

  /** 项目提供的内容一律作为纯文本填入，历史记录也不能执行脚本。 */
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  /** 宿主表单中的操作只触发指定回调。 */
  function button(text, action) {
    const node = element('button', text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  /** 选择器仅显示本项目已登记的工作项或阶段。 */
  function selector(title, choices, selected) {
    const node = element('select');
    node.setAttribute('aria-label', title);
    for (const [value, text] of choices) {
      const option = element('option', text);
      option.value = value;
      node.append(option);
    }
    node.value = selected;
    return node;
  }

  /** 仅标出两侧共同前后文之间的变更区，长文档保持线性处理。 */
  function renderComparison(area, { previous, current }) {
    area.replaceChildren();
    const before = previous?.text ?? '';
    const after = current.text;
    let start = 0;
    let end = 0;
    const shorter = Math.min(before.length, after.length);
    while (start < shorter && before[start] === after[start]) start++;
    while (end < shorter - start && before.at(-1 - end) === after.at(-1 - end)) end++;
    const grid = element('div', undefined, 'tracking-compare');
    if (!previous) area.append(element('p', '尚未保存对比基准。可在修改前保存当前预览。', 'workshop-muted'));
    for (const item of [previous, current].filter(Boolean)) {
      const column = element('section');
      column.append(element('h3', item === current ? '当前预览' : '修改前 · ' + new Date(item.savedAt).toLocaleString()));
      const text = element('pre');
      const value = item.text;
      if (!previous || before === after) text.textContent = value;
      else text.append(value.slice(0, start), element('mark', value.slice(start, value.length - end)), value.slice(value.length - end));
      const images = item.images.filter((image) => /^data:image\/webp;base64,[a-z0-9+/=]+$/i.test(image.url));
      if (!images.length && window.workshopReviewVisual) {
        const diagram = element('div', undefined, 'workshop-review-evidence');
        window.workshopReviewVisual.render(diagram, { title: item === current ? '当前预览' : '修改前', text: value });
        column.append(diagram);
      }
      for (const image of images) {
        const node = element('img');
        node.alt = image.title;
        node.src = image.url;
        column.append(element('p', image.title), node);
      }
      // 版本差异的高亮仍留在完整原文中，不根据图解判断修改是否合格。
      const body = element('div');
      body.append(text);
      window.workshopReviewVisual?.compact(body, '查看原文与差异');
      column.append(body);
      if (item.omitted) column.append(element('p', '有内容未完整展示，请回到阶段成果核对原件。', 'workshop-muted'));
      grid.append(column);
    }
    area.append(grid);
  }

  /** 延迟读取跟踪信息，单独选择来源工作项，浏览问题不会改变当前审阅或推进状态。 */
  window.mountWorkshopTracking = function mountWorkshopTracking({ root, callTool, projectPath, snapshot }) {
    if (!root) return;
    root.replaceChildren();
    const current = snapshot.current;
    if (!current) return;
    const items = snapshot.workItems.filter((item) => item.projectId === current.projectId);
    const panel = element('details', undefined, 'workshop-tracking');
    const title = element('summary', '问题复验、需求变更与版本对比');
    const source = selector('来源工作项', items.map((item) => [item.path, item.stageLabel + ' · ' + item.title]), current.path);
    const toolbar = element('div', undefined, 'tracking-row');
    const content = element('section');
    const status = element('p', '', 'workshop-muted');
    status.setAttribute('role', 'status');
    panel.append(title, toolbar, status, content);
    root.append(panel);
    let mode = 'list';
    let busy = false;
    let loaded = false;

    /** 串行处理当前面板操作，写入失败时保留输入，不重复发送。 */
    async function request(action, payload, render, save = false) {
      if (busy) return;
      busy = true;
      const controls = [...panel.querySelectorAll('button:not(:disabled),select,textarea,input')];
      controls.forEach((node) => { node.disabled = true; });
      status.textContent = save ? '正在保存…' : '正在读取…';
      try {
        const data = await callTool(save ? 'save_workshop_tracking' : 'read_workshop_tracking',
          { projectPath, projectId: current.projectId, workItemPath: source.value, action, ...payload });
        status.textContent = save ? '已保存跟踪记录，项目阶段与审阅结论未变。' : '';
        render(data);
        loaded = true;
      } catch (error) {
        status.textContent = error.message || '跟踪操作失败，请重新加载。';
      } finally {
        controls.forEach((node) => { node.disabled = false; });
        busy = false;
      }
    }

    /** 说明必须由用户填写，复验结果可追溯至每一次提交。 */
    function noteInput(placeholder) {
      const node = element('textarea');
      node.maxLength = 2000;
      node.placeholder = placeholder;
      node.setAttribute('aria-label', placeholder);
      return node;
    }

    /** 其他模块的问题只读，切换来源后才可处理。 */
    function showRecords({ records, version }) {
      const list = element('section');
      const blocked = records.filter((row) => row.blocking && row.status !== 'resolved').length;
      const pending = records.filter((row) => row.status !== 'resolved').length;
      title.textContent = `问题复验、需求变更与版本对比 · ${pending} 待处理 · ${blocked} 标记阻塞`;
      if (!records.length) list.append(element('p', '当前项目暂无问题或变更记录。', 'workshop-muted'));
      for (const row of records) {
        const details = element('details');
        const marked = row.blocking && row.status !== 'resolved' ? ' · 标记阻塞' : '';
        const noteTitle = Array.from(row.history[0].note.replace(/\s+/gu, ' '));
        const shortNote = noteTitle.length > 52 ? noteTitle.slice(0, 52).join('') + '…' : noteTitle.join('');
        details.append(element('summary', `${labels[row.status]}${marked} · ${row.kind === 'issue' ? '问题' : '变更'} · ${shortNote}`));
        details.append(element('p', [row.source.title, row.source.visualStage, row.source.workItemId].filter(Boolean).join(' · '), 'workshop-muted'));
        if (row.impact) details.append(element('p', '自' + row.impact.start + '起需核对的工作项：'
          + (row.impact.targets.map((item) => item.title).join('、') || '暂无已登记工作项')));
        const full = element('div');
        for (const event of row.history) {
          full.append(element('p', [new Date(event.at).toLocaleString(), event.revision != null ? '版本 ' + event.revision : '',
            labels[event.status], event.note].filter(Boolean).join(' · ')));
        }
        window.workshopReviewVisual?.compact(full, '查看完整记录');
        details.append(full);
        if (source.value === row.source.workItemPath) {
          const note = noteInput('修复说明、复验结果或重新打开的原因');
          const actions = element('div', undefined, 'tracking-row');
          const next = row.status === 'open' ? [['retest', '提交复验']] :
            row.status === 'retest' ? [['resolved', '复验通过'], ['open', '复验未通过']] : [['open', '重新打开']];
          for (const [target, label] of next) actions.append(button(label, () => request('transition',
            { version, note: note.value, id: row.id, status: target }, showRecords, true)));
          details.append(note, actions);
        } else details.append(element('p', '切换至来源工作项后可处理。', 'workshop-muted'));
        list.append(details);
      }
      const form = element('div', undefined, 'tracking-row');
      const note = noteInput(mode === 'change' ? '填写拟变更的需求和原因' : '填写问题、复现条件和预期结果');
      const mark = element('label', '标记阻塞');
      const blocking = element('input');
      blocking.type = 'checkbox';
      mark.prepend(blocking);
      const impact = element('div');
      /** 预览过的范围随起始阶段或描述变化立即失效。 */
      function resetPreview() { impact.replaceChildren(); }
      if (mode === 'change') {
        const stage = selector('变更起始阶段', snapshot.stages.map(({ id, label }) => [id, label]), snapshot.stages[1].id);
        stage.addEventListener('change', resetPreview);
        note.addEventListener('input', resetPreview);
        form.append(stage, mark, button('预览影响范围', () => request('impact', { stageId: stage.value }, (plan) => {
          const targets = element('ul');
          for (const item of plan.targets) targets.append(element('li', item.title));
          const sequence = plan.stages.map((item) => item.label).join(' → ');
          const diagram = element('div', undefined, 'workshop-review-evidence');
          window.workshopReviewVisual?.render(diagram, { title: '变更影响范围', text: sequence });
          impact.replaceChildren(element('p', '按阶段顺序列出可能影响的范围，请逐项核对实际依赖。', 'workshop-muted'),
            diagram, element('p', sequence), targets,
            button('登记变更，不重置阶段', () => request('change',
              { note: note.value, blocking: blocking.checked, stageId: stage.value, preview: plan.preview, version }, showRecords, true)));
        })));
      } else form.append(mark, button('登记问题', () => request('issue',
        { note: note.value, blocking: blocking.checked, version }, showRecords, true)));
      content.replaceChildren(note, form, impact, list);
    }

    /** 只保存工坊可展示的有限预览，原材料和历史确认均不改动。 */
    function showComparison(data) {
      const area = element('div');
      renderComparison(area, data);
      const save = button(data.previous ? '替换对比基准' : '保存当前预览为基准', () => {
        if (data.previous && !save.dataset.confirm) {
          save.dataset.confirm = 'true';
          save.textContent = '确认覆盖原基准';
          return;
        }
        void request('baseline', { version: data.version }, showComparison, true);
      });
      content.replaceChildren(element('p', '比较所选工作项当前步骤的审阅摘要、文档预览和最多三张图片。', 'workshop-muted'), area, save);
    }

    /** 切换视图时清除旧工作项数据，防止加载失败后仍向新范围发送旧操作。 */
    function load(next) {
      if (busy) return;
      mode = next;
      content.replaceChildren();
      for (const node of toolbar.querySelectorAll('button')) node.setAttribute('aria-pressed', String(node.dataset.mode === mode));
      if (next === 'compare') void request('compare', {}, showComparison);
      else void request('list', {}, showRecords);
    }
    toolbar.append(source);
    for (const [key, text] of [['list', '问题复验'], ['change', '需求变更'], ['compare', '版本对比']]) {
      const node = button(text, () => load(key));
      node.dataset.mode = key;
      toolbar.append(node);
    }
    source.addEventListener('change', () => load(mode));
    panel.addEventListener('toggle', () => { if (panel.open && !loaded) load(mode); });
  };
})();
