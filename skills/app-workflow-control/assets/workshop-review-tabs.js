'use strict';

/** 按文档顺序显示同级内容，方向键切换时让目标标签获得焦点。 */
function createWorkshopReviewTabs({ list, panel, onSelect }) {
  const buttons = new Map();
  let ids = [];
  let selected = null;
  list.classList.add('workshop-review-tabs');
  list.setAttribute('role', 'tablist');

  /** 读取当前顺序，键盘切换不依赖标签标题或画面位置。 */
  list.addEventListener('keydown', (event) => {
    if (ids.length < 2) return;
    const index = ids.indexOf(selected);
    const targets = { Home: 0, End: ids.length - 1,
      ArrowLeft: (index + ids.length - 1) % ids.length, ArrowRight: (index + 1) % ids.length };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    const id = ids[targets[event.key]];
    onSelect(id);
    buttons.get(id)?.focus?.();
    buttons.get(id)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });

  return {
    /** 保留已有按钮节点，让保存和刷新状态时的键盘焦点保持稳定。 */
    render(items, selectedId) {
      const next = items.map(({ id }) => id);
      selected = selectedId;
      list.hidden = next.length < 2;
      if (next.length < 2) {
        buttons.clear();
        list.replaceChildren();
        ids = [];
        panel?.removeAttribute?.('role');
        panel?.removeAttribute?.('aria-labelledby');
        return;
      }
      if (next.length !== ids.length || next.some((id, index) => ids[index] !== id)) {
        buttons.clear();
        ids = next;
        list.replaceChildren(...items.map(({ id }, index) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.id = `${list.id || 'review-tabs'}-${index}`;
          button.setAttribute('role', 'tab');
          if (panel?.id) button.setAttribute('aria-controls', panel.id);
          button.append(document.createElement('span'), document.createElement('small'));
          button.addEventListener('click', () => onSelect(id));
          buttons.set(id, button);
          return button;
        }));
      }
      for (const { id, label, status } of items) {
        const button = buttons.get(id);
        button.children[0].textContent = label;
        button.children[1].textContent = status || '';
        button.children[1].hidden = !status;
        button.tabIndex = id === selectedId ? 0 : -1;
        button.setAttribute('aria-selected', String(id === selectedId));
      }
      if (panel && buttons.has(selectedId)) {
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', buttons.get(selectedId).id);
      }
    },
  };
}

/** 创建可单独保存的条目编辑器，网格和单条详情共用相同的操作。 */
function createWorkshopReviewEditor(root, handlers, renderDescription, mode) {
  let item;
  let initialValue;
  const actions = document.createElement('div');
  actions.className = 'tab-action-buttons';
  const subject = document.createElement('p');
  const summary = document.createElement('div');
  summary.className = 'review-grid-description';
  const form = document.createElement('div');
  const description = document.createElement('textarea');
  description.setAttribute('data-workshop-attachments', '');
  description.placeholder = mode === 'label' ? '填写数字标签说明' : '填写修改说明';
  const status = document.createElement('div');
  status.className = 'tab-action-status';
  status.setAttribute('role', 'status');

  /** 生成一个有明确操作名的按钮，编辑区与标签切换保持分离。 */
  function button(label, click) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.addEventListener('click', click);
    return node;
  }

  const edit = button(mode === 'label' ? '修改' : '编辑', () => handlers.edit(item.id, initialValue));
  const remove = button('删除', () => { void handlers.persist(item.id, 'delete'); });
  const clear = button('撤销', () => { void handlers.persist(item.id, 'clear'); });
  const save = button('保存', () => { void handlers.persist(item.id, 'edit', description.value.trim()); });
  const cancel = button('取消编辑', () => handlers.cancel(item.id));
  const formButtons = document.createElement('div');
  formButtons.className = 'tab-action-buttons';
  formButtons.append(save, cancel);
  form.append(description, formButtons);
  if (mode !== 'chapter') actions.append(edit, remove);
  actions.append(clear);
  subject.className = 'tab-action-subject';
  root.append(actions, form, status, subject, summary);
  description.addEventListener('input', () => handlers.input(item.id, description.value, initialValue));

  return {
    /** 把条目的保存、草稿和删除状态同步到当前编辑控件。 */
    render(entry, { draft, saved, busy, message, readOnly }) {
      item = entry;
      initialValue = saved?.description ?? (mode === 'label' ? entry.description : '') ?? '';
      subject.textContent = entry.label;
      if (renderDescription) renderDescription(summary, entry.description, entry.descriptionHtml, entry);
      else summary.textContent = entry.description || '';
      subject.hidden = mode === 'chapter';
      summary.hidden = mode === 'chapter' || (!entry.description && !entry.artifacts?.length);
      description.setAttribute('aria-label', mode === 'chapter' ? `${entry.label}的修改说明` : `编辑${entry.label}`);
      edit.setAttribute('aria-label', `${edit.textContent}${entry.label}`);
      remove.setAttribute('aria-label', `删除${entry.label}`);
      clear.setAttribute('aria-label', `撤销${entry.label}的修改`);
      edit.disabled = busy || Boolean(draft);
      remove.disabled = busy || Boolean(draft);
      clear.hidden = !saved;
      clear.disabled = busy || Boolean(draft);
      actions.hidden = readOnly || (mode === 'chapter' && !saved);
      form.hidden = readOnly || (mode !== 'chapter' && !draft);
      const value = draft?.value ?? initialValue;
      if (description.value !== value) description.value = value;
      description.disabled = busy;
      save.disabled = busy || !draft?.value.trim() || (Boolean(mode) && draft.value === draft.original);
      cancel.hidden = mode === 'chapter' && !draft;
      cancel.disabled = busy;
      status.textContent = message || saved?.description || (saved?.operation === 'delete' ? '已标记删除。' : '');
      if (!message && saved?.description) window.workshopReviewVisual?.compact(status, '查看已保存的修改意见');
    },
    /** 启动编辑后将焦点移到对应条目的输入区域。 */
    focus() { description.focus?.(); },
  };
}

// 同一张卡有多个网格时共享已保存意见和写入锁，各网格仍管理自己的表单草稿。
const workshopReviewEditSessions = new Map();

/** 以稳定条目标识保留跨标签的草稿，正式决定由卡片底部统一提交。 */
function createWorkshopReviewTabEdits({ root, callTool, onChange, renderDescription, mode }) {
  const drafts = new Map();
  const messages = new Map();
  const editors = new Map();
  let currentItems = new Map();
  let state;
  let active = [];
  let blocked = false;

  /** 仅打开可见条目，避免标签切换时编辑到旧对象。 */
  function edit(id, original = savedEdit(id)?.description || '') {
    if (!state || state.busy || blocked || !editors.has(id)) return;
    if (!drafts.has(id)) drafts.set(id, { value: original, original });
    messages.delete(id);
    onChange();
    editors.get(id)?.focus();
  }

  const handlers = {
    edit,
    persist,
    /** 取消仅清理尚未保存的本条草稿。 */
    cancel(id) { drafts.delete(id); onChange(); },
    /** 更新本条输入，其他标签的草稿继续保留。 */
    input(id, value, original) {
      if (mode === 'chapter' || drafts.has(id)) drafts.set(id, { value, original });
      onChange();
    },
  };

  /** 同一标签最多保留一项操作，后一次保存替换上一项。 */
  function savedEdit(id) {
    return state?.edits.find((item) => item.id === id);
  }

  /** 等服务器保存成功后才更新标签状态，失败则保留草稿。 */
  async function persist(id, operation, feedback, change, submitting = false) {
    // 整卡提交已锁住交互，只有本次提交内部的草稿同步可以继续写入。
    if (!state || (blocked && !submitting) || state.busy || !id || (['edit', 'add'].includes(operation) && !feedback)) return false;
    const session = state;
    const token = session.token;
    session.busy = true;
    messages.delete(id);
    onChange();
    try {
      const result = session.transient
        ? { token, edits: editTransient(session, id, operation, feedback, change) }
        : await callTool('save_workshop_review_tab', {
          token, id, operation, ...(feedback && { description: feedback }), ...(change && { change }),
        });
      // 同轮重连时，父卡可用新凭据重试原请求。只接收原编辑会话的当前凭据回执。
      if (state !== session || result?.token !== session.token || !Array.isArray(result.edits)) return false;
      session.edits = result.edits;
      drafts.delete(id);
      messages.set(id, operation === 'delete' ? '已标记删除。' : '已保存当前条目的操作。');
      return true;
    } catch (error) {
      messages.set(id, error.message || '未能保存当前条目的操作。');
      return false;
    } finally {
      session.busy = false;
      onChange();
    }
  }

  /** 仅转发意见的卡片按条目组织文字，同一页会话内替换或撤销。 */
  function editTransient(session, id, operation, feedback, change) {
    const label = currentItems.get(id) ?? id;
    const edits = session.edits.filter((item) => item.id !== id);
    if (operation !== 'clear') edits.push({ id, label, operation, ...(feedback && { description: feedback }), ...(change && { change }) });
    return edits;
  }

  /** 同一令牌保持草稿，网格中各条目更新时保留其输入节点和焦点。 */
  function renderGrid(source, items, disabled = false) {
    if (source?.token !== state?.token) {
      if (source && !workshopReviewEditSessions.has(source.token)) {
        workshopReviewEditSessions.set(source.token, { ...source, busy: false });
      }
      state = source && workshopReviewEditSessions.get(source.token);
      drafts.clear();
      messages.clear();
    }
    blocked = disabled;
    currentItems = new Map(items.map(({ id, label }) => [id, label]));
    root.hidden = items.length === 0;
    // 数字标签两组始终保持网格，切换状态时单条也保留一致的卡片样式。
    const grid = mode === 'label' || items.length > 1;
    root.className = grid ? 'review-grid' : 'workshop-review-tab-actions';
    const ids = items.map(({ id }) => id);
    if (ids.length !== active.length || ids.some((id, index) => active[index] !== id)) {
      active = ids;
      editors.clear();
      root.replaceChildren();
      for (const { id } of items) {
        const container = grid ? document.createElement('article') : root;
        if (grid) {
          container.className = 'review-grid-item workshop-review-tab-actions';
          root.append(container);
        }
        editors.set(id, createWorkshopReviewEditor(container, handlers, renderDescription, mode));
      }
    }
    for (const item of items) {
      editors.get(item.id).render(item, {
        draft: drafts.get(item.id), saved: savedEdit(item.id), busy: blocked || !state || state.busy,
        message: messages.get(item.id), readOnly: !state,
      });
    }
  }

  return {
    /** 父卡已核实审阅代次，只有与整卡共用凭据的标签跟随换证，原编辑锁和草稿留在同一会话。 */
    reconnect(source, previous, next) {
      if (!source || source.token !== previous || state?.token !== previous) return;
      workshopReviewEditSessions.delete(previous);
      source.token = state.token = next;
      workshopReviewEditSessions.set(next, state);
    },
    /** 单项直接展示，多项按同级网格展示。 */
    render(source, item, disabled) { renderGrid(source, item ? [item] : [], disabled); },
    renderGrid,
    edit,
    /** 标签呈现草稿或已保存的操作状态。 */
    status(id) {
      const draft = drafts.get(id);
      if (draft && draft.value !== draft.original) return '未保存';
      const saved = savedEdit(id);
      return saved && ({ delete: '待删除', edit: '待修改' })[saved.operation];
    },
    /** 组装最终结果，不把尚未保存的文字提交为真实反馈。 */
    feedback() {
      const actions = { edit: '修改', delete: '删除', add: '新增' };
      return (state?.edits || []).filter(({ operation }) => Object.hasOwn(actions, operation)).map((item) =>
        `${actions[item.operation]}「${item.label}」[${item.id}]${item.description ? `：${item.description}` : ''}`).join('\n');
    },
    /** 防止统一提交遗漏正在写入或尚未保存的操作。 */
    pending() { return Boolean(state?.busy) || [...drafts.values()].some(({ value, original }) => value !== original); },
    /** V2 拆解继续使用原有结构化变更。 */
    saveChange: persist,
    /** 按顺序保存整卡中的结构化改动和跨标签文字，失败时保留未写入的输入供重试。 */
    async saveForSubmit(entries) {
      const session = state;
      const notes = [...drafts].flatMap(([id, { value, original }]) => {
        if (value === original) return [];
        const description = value.trim();
        return [{ id, operation: description ? 'edit' : 'clear', description }];
      });
      for (const { id, operation, description, change } of [...entries, ...notes]) {
        if (session !== state || !await persist(id, operation, description, change, true)) {
          throw new Error(messages.get(id) || '未能保存审阅修改，请重试。');
        }
      }
    },
    /** 章节和实体字段共用同一轮服务端保存状态。 */
    savedEdits() { return state?.edits ?? []; },
    /** 更新同一令牌的服务端结果，保留当前未提交输入和其他网格的共享状态。 */
    updateSaved(result) {
      if (!state || state.busy || result?.token !== state.token || !Array.isArray(result.edits)) return false;
      state.edits = result.edits;
      onChange();
      return true;
    },
    saving() { return Boolean(state?.busy); },
    message(id) { return messages.get(id); },
    /** 把服务器确认保存的结构化拆解变更交回原有终审工具。 */
    changes() { return (state?.edits || []).flatMap(({ change }) => change ? [change] : []); },
  };
}
