/** 阶段 2 定位确认后收集创意，只有确认时才写入正式产品文档。 */
(() => {
  'use strict';

  const panels = new WeakMap();

  /** 所有用户文字和生成内容均以纯文本展示。 */
  function node(tag, text = '', className = '') {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  }

  /** 按钮只操作本卡，避免触发外层表单提交。 */
  function button(text, action, primary = false) {
    const control = node('button', text, primary ? 'expansion-primary' : '');
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  }

  /** 同名操作的无障碍标签带上目标名称，内部编号只用于工具请求。 */
  function action(text, target, callback) {
    const control = button(text, callback);
    control.setAttribute('aria-label', text + ' · ' + target);
    return control;
  }

  /** 原生复选框支持键盘操作和点击整段标签。 */
  function checkbox(label, checked, change) {
    const control = node('input');
    control.type = 'checkbox';
    control.checked = checked;
    control.setAttribute('aria-label', label);
    control.addEventListener('change', () => change(control.checked));
    return control;
  }

  /** 按草稿字段约束限制长度，拓展输入允许换行。 */
  function field(label, limit, rows, value = '') {
    const control = node(rows ? 'textarea' : 'input');
    control.setAttribute('aria-label', label);
    control.placeholder = label;
    control.maxLength = limit;
    control.value = value;
    if (rows) control.rows = rows;
    else control.type = 'text';
    return control;
  }

  /** 子项可先于父项返回，先按父项索引再按照同级原始顺序展开。 */
  function branches(ideas) {
    const children = new Map();
    const ids = new Set(ideas.map(idea => idea.id));
    for (const idea of ideas) {
      const parent = ids.has(idea.parentId) ? idea.parentId : undefined;
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(idea);
    }
    const stack = (children.get(undefined) || []).map(idea => ({ idea, depth: 0 })).reverse();
    const rows = [];
    while (stack.length) {
      const row = stack.pop();
      rows.push(row);
      const next = children.get(row.idea.id) || [];
      for (let i = next.length - 1; i >= 0; i--) stack.push({ idea: next[i], depth: row.depth + 1 });
    }
    return rows;
  }

  /** 行内编辑仅更新当前创意的文字，保留所属分组与勾选状态。 */
  function editor(idea, save, cancel) {
    const box = node('div', '', 'expansion-editor');
    const title = field('创意标题', 60, 0, idea.title);
    const description = field('一句说明', 160, 0, idea.description);
    box.append(title, description);
    const actions = node('div', '', 'expansion-row');
    const submit = button('保存修改', () => {
      if (submit.disabled) return;
      return save({ edits: [{ id: idea.id, title: title.value.trim(), description: description.value.trim() }] });
    }, true);
    /** 已有创意须保留标题和一句有效说明。 */
    function validate() {
      submit.disabled = !title.value.trim() || !description.value.trim();
    }
    validate();
    title.addEventListener('input', validate);
    description.addEventListener('input', validate);
    actions.append(submit, button('取消', cancel));
    box.append(actions);
    return box;
  }

  /** 检查每项明确声明的依赖；父子展示关系本身不会强制勾选。 */
  function conflict(selected, byId, choose, game) {
    for (const idea of selected) {
      const required = idea.requires.map(id => byId.get(id)).find(other => !other.selected);
      if (!idea.conflict && !required) continue;
      const box = node('div', '', 'expansion-warning');
      const actions = node('div', '', 'expansion-row');
      if (idea.conflict) {
        box.append(node('p', '「' + idea.title + '」与原需求冲突。' + idea.conflict),
          node('p', '请取消这一项，或回到阶段 2 ' + (game ? '重新试玩。' : '复核原型。')));
      } else {
        box.append(node('p', '「' + idea.title + '」需要先加入「' + required.title + '」。'));
        actions.append(button('加入前置', () => choose([required], true), true));
      }
      actions.append(button('取消当前项', () => choose([idea], false)));
      box.append(actions);
      return box;
    }
  }

  /** 每组独立保留未提交的文字，直接添加与请 AI 拓展均只操作当前组。 */
  function groupComposer(group, drafts, save, request) {
    const box = node('div', '', 'expansion-composer');
    const input = field('补充创意 · ' + group.title, 4000, 2, drafts.get(group.id));
    input.placeholder = '补充本组创意，每行一条，或描述想拓展的方向';
    const controls = node('div', '', 'expansion-row');
    const hint = node('span', '', 'workshop-muted');
    const add = action('添加并选中', group.title, () => {
      if (add.disabled) return;
      const additions = titles().map(title => ({ groupId: group.id, title }));
      return save({ edits: [], additions });
    });
    const expand = action('更多同类', group.title, () => {
      const text = input.value.trim();
      return request({ mode: 'group', targetId: group.id, ...(text && { text }) });
    });

    /** 直接添加沿用短标题限制，长段落仍可原样交给本组拓展。 */
    function titles() {
      return input.value.split(/[\r\n\u2028\u2029]+/u).map(line => line.trim()).filter(Boolean);
    }

    /** 空输入仍可自由联想，填写后明确区分直接采纳和请求生成。 */
    function sync() {
      const lines = titles();
      if (lines.length) drafts.set(group.id, input.value);
      else drafts.delete(group.id);
      const long = lines.some(title => [...title].length > 60);
      hint.textContent = long ? '直接添加时每行最多 60 字，可分行或按输入拓展。' : '';
      add.hidden = !lines.length;
      add.disabled = !lines.length || long;
      expand.textContent = lines.length ? '按输入拓展' : '更多同类';
      expand.setAttribute('aria-label', expand.textContent + ' · ' + group.title);
    }
    sync();
    input.addEventListener('input', sync);
    controls.append(hint, add, expand);
    box.append(input, controls);
    return box;
  }

  /** 清单只在结构变化时重建；勾选、筛选和收起分组保留原控件与焦点。 */
  function checklist(area, data, ui, operations) {
    const { choose, request, save, confirm, edit, remove } = operations;
    const confirmed = data.status === 'confirmed';
    const editable = !confirmed && !data.request && !ui.editing;
    const byId = new Map(data.ideas.map(idea => [idea.id, idea]));
    const groups = new Map(data.groups.map(group => [group.id, []]));
    for (const idea of data.ideas) groups.get(idea.groupId).push(idea);
    const updates = [];
    const summary = node('div', '', 'expansion-summary');
    const count = node('strong');
    const empty = node('p', '还没有勾选创意。', 'workshop-muted');
    const apply = button('确认选择', () => {
      if (!apply.disabled) return confirm(false);
    }, true);
    const warning = node('div');
    warning.setAttribute('role', 'status');

    /** 依赖按钮、单项选择和整组选择使用同一个增量保存入口。 */
    function select(items, checked) {
      choose(items, checked);
      sync();
    }

    /** 更新选择数与冲突提示，未解决的依赖不能提交。 */
    function sync() {
      const selected = data.ideas.filter(idea => idea.selected);
      const filtered = confirmed || ui.onlySelected;
      empty.hidden = !filtered || Boolean(selected.length) || confirmed;
      for (const update of updates) update(filtered);
      count.textContent = '已选择 ' + selected.length + ' 项';
      if (!editable) return;
      const issue = conflict(selected, byId, select, data.game);
      warning.replaceChildren(...(issue ? [issue] : []));
      apply.disabled = !selected.length || Boolean(issue);
    }

    /** 每个分组只渲染一次；全选覆盖该组全部层级，不跨组追选依赖。 */
    function appendGroup(group, items) {
      const box = node('section', '', 'expansion-group');
      const header = node('div', '', 'expansion-row');
      const list = node('div', '', 'expansion-list');
      const total = node('span', '', 'workshop-muted');
      const fold = button('', () => {
        if (ui.collapsed.has(group.id)) ui.collapsed.delete(group.id);
        else ui.collapsed.add(group.id);
        sync();
      });
      const all = button('', () => select(items, !items.every(idea => idea.selected)));
      header.append(node('h3', group.title), total);
      if (editable) header.append(all, fold);
      box.append(header, list);
      area.append(box);
      updates.push(filtered => {
        const selected = items.filter(idea => idea.selected).length;
        box.hidden = filtered && !selected;
        list.hidden = editable && ui.collapsed.has(group.id);
        total.textContent = filtered ? selected + ' 项' : selected + ' / ' + items.length;
        fold.textContent = list.hidden ? '展开' : '收起';
        fold.setAttribute('aria-expanded', String(!list.hidden));
        fold.setAttribute('aria-label', fold.textContent + ' · ' + group.title);
        // 只看已选时不提供全选，避免误选当前不可见的行。
        all.hidden = filtered;
        all.textContent = selected === items.length ? '取消全选' : '全选';
        all.setAttribute('aria-label', all.textContent + ' · ' + group.title);
      });
      for (const { idea, depth } of branches(items)) {
        const row = node('div', '', 'expansion-idea');
        if (depth) row.style.setProperty('--depth', String(Math.min(depth, 5)));
        const label = node('label', '', 'expansion-label');
        const mark = checkbox(idea.title, idea.selected, checked => select([idea], checked));
        mark.disabled = !editable;
        const text = node('span', '', 'expansion-text');
        text.append(node('strong', idea.title));
        if (idea.description !== idea.title) text.append(node('span', idea.description, 'workshop-muted'));
        label.append(mark, text);
        row.append(label);
        if (ui.editing?.id === idea.id) {
          row.replaceChildren(editor(idea, save, () => edit()));
        } else if (editable) {
          // 常用操作只需勾选，低频编辑按钮按需展开，避免窄屏每条创意都占一行工具栏。
          const options = node('details', '', 'expansion-options');
          const menu = node('summary', '⋯');
          menu.setAttribute('aria-label', '更多操作 · ' + idea.title);
          const actions = node('div', '', 'expansion-row');
          actions.append(action('继续拓展', idea.title, () => request({ mode: 'idea', targetId: idea.id })),
            action('修改', idea.title, () => edit(idea)), action('删除', idea.title, () => remove(idea)));
          options.append(menu, actions);
          row.append(options);
        }
        list.append(row);
        updates.push(filtered => {
          row.hidden = filtered && !idea.selected;
          mark.checked = idea.selected;
        });
      }
      if (editable) list.append(groupComposer(group, ui.groupDrafts, save, request));
    }

    if (editable) {
      const tools = node('div', '', 'expansion-row');
      const label = node('label', '', 'expansion-label');
      label.append(checkbox('仅看已选', ui.onlySelected, checked => { ui.onlySelected = checked; sync(); }), node('span', '仅看已选'));
      tools.append(label);
      area.append(tools);
    }
    area.append(empty);
    for (const group of data.groups) {
      const items = groups.get(group.id);
      if (items.length) appendGroup(group, items);
    }
    const bottom = node('div', '', 'expansion-row');
    bottom.append(count);
    if (editable) bottom.append(button(data.replacing ? '清空已选创意并继续' : '本次不增加', () => confirm(true)), apply);
    summary.append(warning, bottom);
    area.append(summary);
    sync();
  }

  /** 工具错误可能含路径和内部编号，只有本卡生成的提示可直接展示。 */
  class Notice extends Error {}

  /** 同一工作项保留输入、分组和选择状态，切换后不再接受旧请求的交接。 */
  function createPanel(context) {
    const { root, scope } = context;
    const panel = node('fieldset', '', 'workshop-expansion');
    panel.setAttribute('aria-label', '阶段 2 创意拓展');
    const header = node('div', '', 'expansion-row');
    const area = node('div', '', 'expansion-area');
    const prompt = field('输入关键词或一段描述', 4000, 3);
    const state = node('span', '', 'workshop-muted');
    const status = node('p', '', 'workshop-notice');
    status.setAttribute('role', 'status');
    const draftStatus = node('div', '', 'expansion-row');
    draftStatus.setAttribute('role', 'status');
    const client = window.workshopCardClient;
    const canSend = !client?.localHost && typeof client?.sendFeedback === 'function' && typeof context.rawRequest === 'function';
    // 独立交接字段避免带入其他审阅卡的附件和输入原文。
    const handoff = node('textarea');
    handoff.hidden = true;
    handoff.setAttribute('aria-label', '创意拓展交接');
    if (canSend) handoff.setAttribute('data-workshop-attachments', 'isolated');
    const retry = button(canSend ? '重试发送' : '复制指令', () => run(deliver), true);
    const refresh = button('刷新拓展', () => run(load));
    const ui = { collapsed: new Set(), groupDrafts: new Map(), onlySelected: false, editing: undefined };
    const dirty = new Map();
    let data, pending, timer;
    header.append(node('h2', '阶段 2 · 创意拓展'), state, refresh);
    panel.append(header, area, draftStatus, status, handoff);
    root.replaceChildren(panel);

    /** 旧请求不能替换新面板，也不能代表新项目交接。 */
    function current() { return panels.get(root) === context; }

    /** 同一时刻只允许一次显式操作；失败时保留尚未提交的输入。 */
    async function run(task, persistFirst = true) {
      if (!current() || panel.disabled) return;
      panel.disabled = true;
      status.textContent = '';
      try {
        const saving = persistFirst && flush();
        if (saving) await saving;
        if (current()) await task();
      } catch (error) {
        status.textContent = error instanceof Notice ? error.message : '操作失败，请刷新拓展后重试。';
      } finally {
        panel.disabled = false;
      }
    }

    /** 所有写入共用一把版本锁，写入值取上一轮实际回执。 */
    function write(name, values) {
      return context.callTool(name, { ...scope, version: data.version, ...values });
    }

    /** 只对勾选做乐观更新；回执到达时保留其间更新过的本地选择。 */
    async function persist() {
      while (dirty.size) {
        const edits = [...dirty.values()];
        dirty.clear();
        draftStatus.replaceChildren(node('span', '正在保存…', 'workshop-muted'));
        try {
          const next = await write('save_product_expansion_draft', { draft: { edits } });
          data = { ...next, ideas: data.ideas };
          draftStatus.replaceChildren(node('span', '草稿已保存。', 'workshop-muted'));
        } catch {
          for (const edit of edits) if (!dirty.has(edit.id)) dirty.set(edit.id, edit);
          clearTimeout(timer);
          draftStatus.replaceChildren(button('重试保存草稿', () => run(flush)),
            button('放弃本地编辑并重新读取', () => run(discard, false)));
          throw new Notice('草稿未保存，请重试或重新读取。');
        }
      }
    }

    /** 自动保存和显式操作共用同一条写入队列，确认或拓展前必须等待最后一版。 */
    function flush() {
      clearTimeout(timer);
      if (!pending && dirty.size) pending = persist().finally(() => { pending = undefined; });
      return pending;
    }
    // 切换项目时不丢弃旧工作项尚未发出的勾选，写入仍绑定原路径和版本。
    context.flush = () => flush()?.catch(() => {});

    /** 合并短时间内对同一项的选择，失败后保留最新意图供用户重试。 */
    function choose(items, selected) {
      for (const idea of items) {
        if (idea.selected === selected) continue;
        idea.selected = selected;
        dirty.set(idea.id, { id: idea.id, selected });
      }
      clearTimeout(timer);
      timer = setTimeout(() => flush()?.catch(error => { status.textContent = error.message; }), 100);
    }

    /** 版本变化或切换批准稿后，不得交接旧指令。 */
    function same(next) {
      return data && data.sourceId === next.sourceId && data.version === next.version
        && data.status === next.status && data.instruction === next.instruction;
    }

    /** 重复挂载同一版本时保留表单、筛选和未发送的输入。 */
    async function load() {
      const next = await context.callTool('read_product_expansion', scope);
      if (!current()) return;
      // 定位尚未签署或已经失效时，不让空白创意卡抢占定位审阅入口。
      root.hidden = next.status === 'inactive';
      if (root.hidden) {
        area.replaceChildren();
        data = undefined;
        prompt.value = '';
        ui.groupDrafts.clear();
        return;
      }
      if (current() && !same(next)) accept(next);
    }

    /** 仅在明确放弃并成功读回快照后，才清除冲突版本的本地修改。 */
    async function discard() {
      const next = await context.callTool('read_product_expansion', scope);
      if (current()) accept(next);
    }

    /** 消息失败只重试交接，不重写请求或确认；本机由用户主动复制短指令。 */
    async function deliver() {
      const next = await context.callTool('read_product_expansion', scope);
      if (!current()) return;
      if (!same(next) || !data.instruction) throw new Notice('拓展内容已更新，请先刷新拓展并核对最新内容。');
      if (!canSend) {
        try { await window.navigator.clipboard.writeText(data.instruction); }
        catch { throw new Notice('无法访问剪贴板，请允许复制后重试。'); }
        status.textContent = '已复制，请回到对话发送。';
        return;
      }
      try {
        const result = await client.sendFeedback(context.rawRequest, handoff, data.instruction);
        if (result?.isError || result?.error) throw new Error();
      } catch {
        throw new Notice('未确认发送成功，请核对对话后再重试。');
      }
      retry.hidden = !data.request;
      status.textContent = data.request ? '已发送，收到结果后请刷新拓展。' : '已发送。';
    }

    /** 先落盘再交接，等待结果时不允许新请求覆盖原目标。 */
    function request(value) {
      if (data.request && value) return;
      return run(async () => {
        const next = await write('request_product_expansion', { request: value });
        if (!current()) return;
        if (value?.mode === 'input') prompt.value = '';
        if (!value && data.request?.mode === 'input') prompt.value = data.request.text;
        // 取消时从已登记请求恢复原组输入，即使中途重新打开了工坊。
        if (value?.mode === 'group' && value.text) ui.groupDrafts.delete(value.targetId);
        if (!value && data.request?.mode === 'group' && data.request.text) {
          ui.groupDrafts.set(data.request.targetId, data.request.text);
        }
        accept(next);
        if (value && canSend) await deliver();
      });
    }

    /** 跳过显式签署空选择，普通确认只采用版本锁覆盖的已保存勾选。 */
    function confirm(skip) {
      return run(async () => {
        const next = await write('confirm_product_expansion', skip ? { skip: true } : {});
        if (!current()) return;
        accept(next);
        if (canSend) await deliver();
      });
    }

    /** 添加和删除会改变编号或父子关系，使用服务端返回的完整清单重绘。 */
    function save(draft) {
      return run(async () => {
        const next = await write('save_product_expansion_draft', { draft });
        if (!current()) return;
        for (const addition of draft.additions ?? []) ui.groupDrafts.delete(addition.groupId);
        accept(next);
      });
    }

    /** 删除只提交目标项，子项由服务端提升；仍有依赖时先提示具体创意。 */
    function remove(idea) {
      const other = data.ideas.find(entry => entry.requires.includes(idea.id));
      if (other) {
        status.textContent = '「' + other.title + '」仍依赖「' + idea.title + '」，暂时无法删除。';
        return;
      }
      return save({ edits: [{ id: idea.id, deleted: true }] });
    }

    /** 仅保留一个行内编辑器，避免切换操作时丢失尚未提交的文字。 */
    function edit(idea) {
      ui.editing = idea;
      render();
      area.querySelector?.('.expansion-editor input')?.focus();
    }

    /** 初次输入和追加入参共用同一文本框，未发送的描述不混入随机或定向请求。 */
    function compose() {
      const hasIdeas = Boolean(data.ideas.length);
      const controls = node('div', '', 'expansion-row');
      const start = button(hasIdeas ? '继续拓展' : '开始拓展', () => {
        const text = prompt.value.trim();
        if (text) return request({ mode: 'input', text });
      }, true);
      start.disabled = !prompt.value.trim();
      prompt.oninput = () => { start.disabled = !prompt.value.trim(); };
      prompt.placeholder = hasIdeas ? '再输入一些想法，继续拓展' : '例如：锁链锁住、倒计时、锁定方向';
      controls.append(start, button(hasIdeas ? '更多创意' : '帮我想创意', () => request({ mode: hasIdeas ? 'more' : 'free' })));
      if (!hasIdeas) controls.append(button(data.replacing ? '清空已选创意并继续' : '跳过', () => confirm(true)));
      area.append(node('p', '输入几个关键词或一段描述，勾选想加入的创意。', 'workshop-muted'), prompt, controls);
    }

    /** 等待期间只保留重试、取消和刷新，已确认的清单只能查看。 */
    function render() {
      area.replaceChildren();
      refresh.disabled = Boolean(ui.editing);
      state.textContent = '';
      if (data.request || data.status === 'confirmed') {
        state.textContent = data.request ? '等待拓展结果' : '已确认';
        const controls = node('div', '', 'expansion-row');
        retry.hidden = false;
        if (data.instruction) controls.append(retry);
        if (data.request) controls.append(button('取消请求', () => request(null)));
        else controls.append(button('补充创意', () => run(async () => {
          const next = await write('reopen_product_expansion', {});
          if (current()) accept(next);
        })));
        if (!canSend) controls.append(node('span', '复制指令后，请回到对话发送。', 'workshop-muted'));
        area.append(controls);
      } else if (!ui.editing) compose();
      if (data.ideas.length && !data.skipped) {
        checklist(area, data, ui, { choose, request, save, confirm, edit, remove });
      } else if (data.status === 'confirmed') {
        area.append(node('p', '本次不增加创意。', 'workshop-muted'));
      }
    }

    /** 不同批准稿之间不沿用旧描述、筛选或分组位置。 */
    function accept(next) {
      if (data?.sourceId !== next.sourceId) {
        prompt.value = '';
        ui.groupDrafts.clear();
        ui.collapsed.clear();
        ui.onlySelected = false;
      }
      // 分组随最后一条创意删除，旧草稿不能出现在后来复用编号的新分组里。
      const groups = new Set(next.groups.map(group => group.id));
      for (const id of ui.groupDrafts.keys()) if (!groups.has(id)) ui.groupDrafts.delete(id);
      if (data?.request && !next.request) {
        ui.onlySelected = false;
        ui.collapsed.clear();
      }
      dirty.clear();
      draftStatus.replaceChildren();
      ui.editing = undefined;
      data = next;
      render();
    }

    return () => !ui.editing && run(load);
  }

  /** 快照缺少类型时可由项目独有阶段识别，显式的其他工作项不得读取拓展。 */
  window.mountWorkshopExpansion = function mountWorkshopExpansion({ root, callTool, rawRequest, projectPath, snapshot }) {
    if (!root) return;
    const item = snapshot?.current;
    const type = item?.type || item?.workItemType;
    if (item?.stageId !== 'requirements-scope' || ['COMPLETE', 'BLOCKED'].includes(item.state) || (type && type !== 'PROJECT')) {
      panels.get(root)?.flush();
      panels.delete(root);
      root.replaceChildren();
      root.hidden = true;
      return;
    }
    const scope = { projectPath, projectId: item.projectId, workItemPath: item.path };
    let context = panels.get(root);
    if (!context || Object.keys(scope).some((key) => context.scope[key] !== scope[key])) {
      root.hidden = true;
      context?.flush();
      context = { root, scope, callTool, rawRequest };
      panels.set(root, context);
      context.refresh = createPanel(context);
    } else Object.assign(context, { callTool, rawRequest });
    return context.refresh();
  };
})();
