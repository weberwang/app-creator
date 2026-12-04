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

/** 同级标签独立保存修改意图；最后的卡片决定才交给工作流回写。 */
function createWorkshopReviewTabEdits({ root, callTool, onChange }) {
  const drafts = new Map();
  let state;
  let current;
  let busy = false;
  let blocked = false;
  let message = '';
  root.className = 'workshop-review-tab-actions';
  const actions = document.createElement('div');
  actions.className = 'tab-action-buttons';
  const subject = document.createElement('p');
  const form = document.createElement('div');
  const description = document.createElement('textarea');
  description.setAttribute('aria-label', '当前标签的修改说明');
  description.placeholder = '填写当前条目的修改说明';
  const status = document.createElement('p');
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

  const edit = button('修改当前项', () => {
    if (!current) return;
    const saved = savedEdit(current.id)?.description || '';
    drafts.set(current.id, { value: saved, original: saved });
    onChange();
    description.focus?.();
  });
  const remove = button('标记删除', () => { if (current) void persist(current.id, 'delete'); });
  const clear = button('撤销已保存操作', () => { if (current) void persist(current.id, 'clear'); });
  const save = button('保存当前项', () => {
    if (current) void persist(current.id, 'edit', drafts.get(current.id)?.value.trim());
  });
  const cancel = button('取消编辑', () => {
    if (!current) return;
    drafts.delete(current.id);
    onChange();
  });
  const formButtons = document.createElement('div');
  formButtons.className = 'tab-action-buttons';
  formButtons.append(save, cancel);
  form.append(description, formButtons);
  actions.append(edit, remove, clear);
  subject.className = 'tab-action-subject';
  root.append(actions, form, status, subject);
  description.addEventListener('input', () => {
    const draft = drafts.get(current?.id);
    if (draft) draft.value = description.value;
    onChange();
  });

  /** 同一标签最多保留一项操作，后一次保存替换上一项。 */
  function savedEdit(id) {
    return state?.edits.find((item) => item.id === id);
  }

  /** 等服务器保存成功后才更新标签状态，失败则保留草稿。 */
  async function persist(id, operation, feedback, change) {
    if (!state || blocked || busy || !id || (operation === 'edit' && !feedback)) return false;
    const token = state.token;
    busy = true;
    message = '';
    onChange();
    try {
      const result = await callTool('save_workshop_review_tab', {
        token, id, operation, ...(feedback && { description: feedback }), ...(change && { change }),
      });
      if (state?.token !== token || result?.token !== token || !Array.isArray(result.edits)) return false;
      state = result;
      drafts.delete(id);
      message = '已保存当前标签的操作。';
      return true;
    } catch (error) {
      message = error.message || '未能保存当前标签的操作。';
      return false;
    } finally {
      busy = false;
      onChange();
    }
  }

  return {
    /** 同一令牌维持最新保存状态；打开新版时重新绑定可编辑范围。 */
    render(source, active, disabled = false) {
      if (source?.token !== state?.token) {
        state = source;
        drafts.clear();
        message = '';
      }
      if (current?.id !== active?.id) message = '';
      current = active;
      blocked = disabled;
      root.hidden = !state || !active || disabled;
      if (root.hidden) return;
      const draft = drafts.get(active.id);
      const saved = savedEdit(active.id);
      subject.textContent = active.label;
      edit.disabled = busy || Boolean(draft);
      remove.disabled = busy || Boolean(draft);
      clear.hidden = !saved;
      clear.disabled = busy || Boolean(draft);
      form.hidden = !draft;
      if (draft && description.value !== draft.value) description.value = draft.value;
      description.disabled = busy;
      save.disabled = busy || !draft?.value.trim();
      cancel.disabled = busy;
      status.textContent = message || saved?.description || (saved?.operation === 'delete' ? '已标记删除。' : '');
    },
    /** 标签呈现草稿或已保存的操作状态。 */
    status(id) {
      const draft = drafts.get(id);
      if (draft && draft.value !== draft.original) return '未保存';
      const saved = savedEdit(id);
      return saved && (saved.operation === 'delete' ? '待删除' : '待修改');
    },
    /** 组装最终结果，不把尚未保存的文字提交为真实反馈。 */
    feedback() {
      return (state?.edits || []).map((item) =>
        `${item.operation === 'delete' ? '删除' : '修改'}「${item.label}」[${item.id}]${item.description ? `：${item.description}` : ''}`).join('\n');
    },
    /** 防止统一提交遗漏正在写入或尚未保存的操作。 */
    pending() { return busy || [...drafts.values()].some(({ value, original }) => value !== original); },
    /** V3 拆解继续使用原有结构化变更。 */
    saveChange: persist,
    /** 把服务器确认保存的结构化拆解变更交回原有终审工具。 */
    changes() { return (state?.edits || []).flatMap(({ change }) => change ? [change] : []); },
  };
}
