/** 阶段 2.5 在全局基线展示产品全景，用户明确应用方案后才改动草稿。 */
(() => {
  'use strict';

  const panels = new WeakMap();
  const scopes = { required: '纳入首版', optional: '首版可选', later: '后续版本', reserve: '仅预留', reject: '不采用' };
  const plans = { lean: '精简验证版', standard: '标准首发版', rich: '丰富内容版' };
  const titles = { missing: '待开始', exploring: '正在拓展', blind: '正在拓展', auditing: '正在整理方案',
    ready: '正在规划首版', review: '待确认', confirmed: '已确认', replay: '待复核核心流程' };

  /** 提案与设计原文只进入文本节点和表单值。 */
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

  /** 导航只展示可读名称，编号保留在事件闭包中。 */
  function picker(title, choices, label, select, current) {
    const menu = node('select');
    menu.setAttribute('aria-label', title);
    const hint = node('option', title);
    hint.value = '';
    hint.disabled = true;
    hint.selected = !choices.includes(current);
    menu.append(hint);
    for (const [i, entry] of choices.entries()) {
      const option = node('option', label(entry));
      option.value = String(i);
      option.selected = current === entry;
      menu.append(option);
    }
    menu.addEventListener('change', () => select(choices[Number(menu.value)]));
    return menu;
  }

  /** 只有点开单个设计才展示业务细节，改写后隐藏已失效的原规则和估算。 */
  function detailsFor(row, model, locate) {
    const { item, adjusted, value } = row;
    const box = node('div', '', 'expansion-content');
    box.append(node('p', value.trim() || '请补全设计。'));
    if (adjusted) box.append(node('p', '设计已改写，相关规则和联动待重新评估。', 'workshop-muted'));
    else {
      const more = node('details');
      more.append(node('summary', '查看规则与影响'));
      const list = node('dl');
      for (const [name, text] of [['价值', item.value], ['规则', item.rules], ['规模', item.scale], ['核心体验', item.impact]]) {
        if (text) list.append(node('dt', name), node('dd', text));
      }
      more.append(list);
      box.append(more);
    }
    if (item.requires.length) {
      const links = node('div', '', 'expansion-row');
      links.append(node('span', '必要依赖', 'workshop-muted'));
      for (const id of item.requires) {
        const other = model.byId.get(id);
        links.append(button(other.item.title, () => locate(other)));
      }
      box.append(links);
    }
    return box;
  }

  /** 图导航和首版决定分开管理，浏览、返回和查看差异不产生草稿。 */
  function review(area, data, save, target, changed) {
    const model = window.createExpansionSelection(data);
    const { rows, index, byId } = model;
    const readonly = Boolean(data.decision);
    const roots = data.graphs.filter(graph => graph.kind === 'direction' && !byId.get(graph.itemId)?.item.branch.parentId);
    const links = data.graphs.filter(graph => graph.kind === 'interaction');
    const visions = data.graphs.filter(graph => graph.kind === 'vision');
    const navigation = node('nav', '', 'expansion-nav');
    navigation.setAttribute('aria-label', '产品全景图导航');
    const heading = node('div', '', 'expansion-content');
    const stage = node('div', '', 'expansion-stage');
    const inspector = node('div', '', 'expansion-inspector');
    const controls = node('div', '', 'expansion-content');
    const errors = node('div', '', 'expansion-content');
    errors.setAttribute('role', 'status');
    const workspace = node('div', '', 'expansion-workspace');
    workspace.append(stage, inspector);
    area.append(navigation, heading, workspace, errors, controls);
    const trail = [];
    let active = 'overview', preview, selected, editing = false, batch = false;
    let issues = [], currentGraph;
    const confirm = button('确认首版范围', () => !issues.length && save(model.plan, model.choices), true);

    /** 顶部切图开启新路径，点入图内节点时保留来源和方案对比上下文。 */
    function open(id, drill = false, focus) {
      if (drill && active !== id) trail.push({ active, preview });
      if (!drill) {
        trail.length = 0;
        preview = index.get(id)?.kind === 'plan' ? id : undefined;
      }
      active = id;
      selected = focus;
      editing = batch = false;
      render();
      heading.scrollIntoView?.({ block: 'nearest' });
    }

    /** 从依赖、差异或冲突定位时，直接展开目标详情，无需手动查找深层分支。 */
    function locate(row) {
      open('direction:' + row.item.id, true, { itemId: row.item.id, label: row.item.title });
      inspector.scrollIntoView?.({ block: 'nearest' });
    }

    /** 只弹出一层，避免跨方向跳转后错误返回产品总览。 */
    function back() {
      ({ active, preview } = trail.pop());
      selected = undefined;
      editing = batch = false;
      render();
    }

    /** 所有修改复用同一草稿和冲突检查，文字输入期间保留原生选区。 */
    function update(typing = false) {
      changed(typing);
      if (!typing) editing = false;
      render(typing);
    }

    /** 设计和系统分支独立交接，内部引用只传给宿主。 */
    function requestActions(actions, type, entry) {
      for (const [label, action] of [['继续深入拓展', '继续拓展'], ['重新设计该方向', '重新设计']]) {
        actions.append(button(label, () => target({ targetType: type, targetId: entry.id, action }, entry.title)));
      }
    }

    /** 每个节点独立编辑，父项可显式扩展至全部后代。 */
    function actionsFor(row) {
      const box = node('div', '', 'expansion-content');
      const entries = model.branch(row);
      const actions = node('div', '', 'expansion-row');
      const scopesBar = node('div', '', 'expansion-row');
      if (entries.length > 1) {
        const label = node('label', '', 'expansion-batch');
        const include = node('input');
        include.type = 'checkbox';
        include.checked = batch;
        include.addEventListener('change', () => { batch = include.checked; });
        label.append(include, node('span', '同时调整全部下级的去向（' + (entries.length - 1) + ' 项）'));
        box.append(label);
      }
      for (const [scope, label] of Object.entries(scopes)) {
        const action = button(label, () => {
          model.change(batch ? entries : [row], scope);
          update();
        });
        action.setAttribute('aria-pressed', String(row.scope === scope));
        scopesBar.append(action);
      }
      if (row.explicit || entries.some(entry => entry.explicit)) {
        scopesBar.append(button('跟随基础版', () => { model.change(batch ? entries : [row]); update(); }));
      }
      actions.append(button('修改设计', () => { editing = true; inspect(); }));
      requestActions(actions, 'item', row.item);
      box.append(scopesBar, actions);
      return box;
    }

    /** 输入立即保存到草稿，一次连续编辑只占用一个撤销位置。 */
    function edit(row) {
      const field = feedbackField('设计全文 · ' + row.item.title, false);
      field.value = row.value;
      field.rows = 6;
      let start = true;
      field.addEventListener('input', () => {
        const refresh = start || row.adjusted !== (field.value.trim() !== row.item.design);
        model.write(row, field.value, start);
        start = false;
        // 连续输入只更新校验，避免反复重建大图打断用户的查看位置。
        if (refresh) update(true);
        else { changed(true); validate(); }
      });
      const actions = node('div', '', 'expansion-row');
      actions.append(button('完成修改', () => { editing = false; inspect(); }, true),
        button('还原原文', () => { model.write(row, row.item.design, true); update(); }));
      inspector.append(field, actions);
      field.focus?.();
    }

    /** 详情只挂载当前节点，图中有下级的节点还可继续下钻。 */
    function inspect() {
      inspector.replaceChildren();
      if (!selected) return;
      const row = byId.get(selected.itemId);
      const line = node('div', '', 'expansion-row');
      line.append(node('strong', row?.item.title || selected.label));
      if (row) line.append(node('span', '我的选择 · ' + scopes[row.scope], 'workshop-muted'));
      if (selected.open && selected.open !== active) line.append(button('展开子图', () => open(selected.open, true)));
      line.append(button('关闭详情', () => { selected = undefined; inspect(); }));
      inspector.append(line);
      if (row) {
        if (editing && !readonly) return edit(row);
        inspector.append(detailsFor(row, model, locate));
        if (!readonly) inspector.append(actionsFor(row));
      } else {
        const system = data.proposal.systems.find(entry => 'system:' + entry.id === selected.id);
        if (selected.detail) inspector.append(node('p', selected.detail));
        if (selected.invalid) inspector.append(node('p', '相关设计已改写，联动待重新评估。'));
        else if (system) inspector.append(node('p', system.flow.join(' → ')));
        else if (!selected.detail) {
          const neighbors = currentGraph.edges.filter(edge => edge.from === selected.id || edge.to === selected.id);
          const names = new Map(currentGraph.nodes.map(entry => [entry.id, entry.label]));
          for (const edge of neighbors.slice(0, 4)) {
            inspector.append(node('p', names.get(edge.from) + ' → ' + names.get(edge.to) + ' · ' + edge.label));
          }
        }
        if (system && !readonly) {
          const actions = node('div', '', 'expansion-row');
          requestActions(actions, 'system', system);
          inspector.append(actions);
        }
      }
    }

    /** 选中节点本身不重置缩放和视口。 */
    function select(entry) {
      selected = entry;
      editing = batch = false;
      inspect();
      inspector.scrollIntoView?.({ block: 'nearest' });
    }

    /** 方向和联动有多个入口，二级菜单只列同类图名。 */
    function navigate(graph) {
      navigation.replaceChildren();
      const tabs = [['总览', 'overview'], ['拓展方向', roots[0]?.id, 'direction'], ['系统联动', links[0]?.id, 'interaction'],
        ['产品愿景', visions[0]?.id, 'vision'], ...Object.entries(plans).map(([id, label]) => [label, id]), ['我的选择', 'mine']];
      for (const [label, id, kind] of tabs) {
        if (!id) continue;
        const tab = button(label, () => open(id));
        tab.setAttribute('aria-pressed', String(kind ? graph.kind === kind : id === active));
        navigation.append(tab);
      }
      const line = node('div', '', 'expansion-row');
      if (trail.length) {
        line.append(button('返回上一级', back));
        // 深层入口仅显示最近一级，避免长路径挤占窄屏画布。
        const previous = trail.at(-1).active;
        line.append(node('span', (previous === 'mine' ? '我的选择' : plans[previous] || index.get(previous).title) + ' /', 'workshop-muted'));
      }
      line.append(node('h3', active === 'mine' ? '我的选择' : plans[active] || graph.title));
      if (active === data.proposal.recommended) line.append(node('span', '推荐', 'workshop-muted'));
      const choices = { direction: roots, interaction: links, vision: visions }[graph.kind];
      if (choices?.length > 1) {
        line.append(picker('切换图', choices, entry => entry.title, entry => open(entry.id), index.get(active)));
      }
      if (graph.kind === 'direction') {
        line.append(button('方向详情', () => select({ label: graph.title, itemId: graph.itemId })));
      }
      heading.replaceChildren(line, node('p', graph.value, 'workshop-muted'));
    }

    /** 只显示当前最先要解决的冲突，处理后继续定位下一处。 */
    function validate() {
      errors.replaceChildren();
      if (readonly) return;
      issues = model.conflicts();
      confirm.disabled = Boolean(issues.length);
      if (!issues.length) return;
      const { row, other, message } = issues[0];
      const line = node('div', '', 'expansion-row');
      for (const entry of [row, other].filter(Boolean)) line.append(button('定位 · ' + entry.item.title, () => locate(entry)));
      errors.append(node('p', message, 'workshop-notice'), line);
    }

    /** 方案全程只读预览，用户明确应用后才切换基础版。 */
    function compare(deltas) {
      const line = node('div', '', 'expansion-row');
      const counts = { add: 0, remove: 0, change: 0 };
      for (const kind of deltas.values()) counts[kind]++;
      line.append(node('span', '相比我的选择，新增 ' + counts.add + ' 项，减少 ' + counts.remove + ' 项，调整 ' + counts.change + ' 项。'));
      if (deltas.size) {
        const labels = { add: '新增', remove: '减少', change: '调整' };
        line.append(picker('查看差异', [...deltas.keys()], id => labels[deltas.get(id)] + ' · ' + byId.get(id).item.title,
          id => locate(byId.get(id))));
      }
      if (!readonly) {
        const apply = button('应用为基础版', () => {
          model.apply(active);
          open('mine');
          changed();
        }, true);
        line.append(apply);
      }
      controls.append(line);
      if (!readonly) controls.append(node('p', '应用后保留已改写的设计和手动选择的去向。', 'workshop-muted'));
    }

    /** 最终确认始终以实际草稿为准，其他档位没有确认按钮。 */
    function summary() {
      const first = rows.filter(row => model.included(row.scope));
      const future = rows.filter(row => row.scope === 'later' || row.scope === 'reserve').length;
      const note = first.length || future ? '首版 ' + first.length + ' 项，后续或预留 ' + future + ' 项' : '保持原范围，不新增';
      const line = node('div', '', 'expansion-row');
      line.append(node('strong', plans[model.plan] + ' · ' + note));
      if (rows.length) line.append(picker('查看全部取舍', rows, row => scopes[row.scope] + ' · ' + row.item.title, locate));
      controls.append(line);
      if (readonly) return;
      if (first.some(row => row.item.core)) {
        controls.append(node('p', '首版涉及核心流程调整，确认后需回到阶段 2 ' + (data.game ? '重新试玩。' : '重新验证原型。'), 'workshop-notice'));
      }
      const actions = node('div', '', 'expansion-row');
      if (rows.some(row => row.scope !== 'reject')) {
        actions.append(button('保持原范围，不新增', () => { model.change(rows, 'reject'); update(); }));
      }
      actions.append(confirm);
      controls.append(actions);
    }

    /** 当前图及其单个详情共享选择模型，不常驻其他分支或规则正文。 */
    function render(typing = false) {
      const { graph, deltas } = model.project(active, preview);
      currentGraph = graph;
      navigate(graph);
      stage.replaceChildren(window.createExpansionCanvas({ graph, onSelect: select, onOpen: entry => open(entry.open, true) }));
      if (!typing) inspect();
      validate();
      controls.replaceChildren();
      if (active === 'mine') summary();
      else if (active === preview) compare(deltas);
      if (!readonly && model.canUndo) controls.append(button('撤销上一步', () => { model.undo(); update(); }));
    }

    render();
    return model.collectDraft;
  }

  /** 补充材料与已保存决定分别使用独立字段，避免混入整卡审阅附件。 */
  function feedbackField(label, isolated) {
    const field = node('textarea');
    field.setAttribute('aria-label', label);
    if (isolated) field.setAttribute('data-workshop-attachments', 'isolated');
    field.rows = 2;
    field.maxLength = 8000;
    return field;
  }

  /** 工具错误可能包含内部编号或源码，只有本卡生成的提示可直接展示。 */
  class Notice extends Error {}

  /** 同一工作项保留表单和独立附件，切换工作项后丢弃延迟返回的请求。 */
  function createPanel(context) {
    const { root, scope } = context;
    const panel = node('fieldset', '', 'workshop-expansion');
    panel.setAttribute('aria-label', '阶段 2.5 产品全景拓展与首版规划');
    const header = node('div', '', 'expansion-row');
    const state = node('span', '', 'workshop-muted');
    const area = node('div', '', 'expansion-area');
    const feedback = node('details');
    const caption = node('summary');
    const client = window.workshopCardClient;
    const canSend = !client?.localHost && typeof client?.sendFeedback === 'function' && typeof context.rawRequest === 'function';
    let extra = feedbackField('拓展补充说明', canSend);
    const empty = feedbackField('拓展决定交接', canSend);
    const handoff = node('div', '', 'expansion-handoff');
    const status = node('p', '', 'workshop-notice');
    status.setAttribute('role', 'status');
    const draftStatus = node('div', '', 'expansion-row');
    draftStatus.setAttribute('role', 'status');
    let data, collectDraft, pending, timer, branch;
    let delivered = false, dirty = false;
    empty.hidden = true;
    header.append(node('h2', '阶段 2.5 产品全景拓展与首版规划'), state, button('刷新拓展', () => run(load)));
    feedback.append(caption, extra);
    panel.append(header, area, draftStatus, feedback, handoff, empty, status);
    root.replaceChildren(panel);
    feedback.hidden = true;

    /** 旧请求不能替换新面板，也不能代表新项目交接。 */
    function current() { return panels.get(root) === context; }

    /** 同一时刻只允许一次读写或交接，失败不销毁编辑器。 */
    async function run(action, persistFirst = true) {
      if (!current() || panel.disabled) return;
      panel.disabled = true;
      status.textContent = '';
      try {
        const saving = persistFirst && flush();
        if (saving) await saving;
        if (current()) await action();
      } catch (error) { status.textContent = error instanceof Notice ? error.message : '操作失败，请刷新拓展后重试。'; }
      finally { panel.disabled = false; }
    }

    /** 每次只允许一次草稿写入，新编辑在上一版回执后以新的草稿版本继续。 */
    async function persist() {
      while (dirty) {
        const draft = collectDraft();
        if (data.draft?.request) draft.request = data.draft.request;
        dirty = false;
        draftStatus.replaceChildren(node('span', '正在保存未确认草稿…', 'workshop-muted'));
        try {
          const result = await context.callTool('save_product_expansion_draft', {
            ...scope, version: data.version, draftVersion: data.draftVersion, draft,
          });
          // 草稿与交接文案同时更新，避免复读时把自己的回执误判为外部冲突。
          data = { ...data, draft: result.draft, draftVersion: result.draftVersion, instruction: result.instruction };
          draftStatus.replaceChildren(node('span', '草稿已保存，尚未确认。', 'workshop-muted'));
        } catch (error) {
          dirty = true;
          draftStatus.replaceChildren(node('span', '草稿未保存，请重试或重新读取。', 'workshop-notice'),
            button('重试保存草稿', () => run(flush)), button('放弃本地编辑并重新读取', () => run(discard, false)));
          throw error;
        }
      }
    }

    /** 延迟合并连续输入；刷新、确认和发送必须等待最后一次写入。 */
    function flush() {
      clearTimeout(timer);
      if (!pending && dirty) pending = persist().finally(() => { pending = undefined; });
      return pending;
    }

    /** 自动保存失败时保留原控件，用户可重试或主动放弃冲突的本地修改。 */
    function changed(typing) {
      dirty = true;
      draftStatus.replaceChildren(node('span', '草稿有未保存的修改。', 'workshop-muted'));
      clearTimeout(timer);
      // 自动保存的错误已在卡内提示，显式操作会通过 run 阻止后续交接。
      timer = setTimeout(() => flush()?.catch(() => {}), typing ? 300 : 0);
    }
    // 切换工作项时立即结束防抖等待，写入仍绑定原项目和版本。
    context.flush = () => flush()?.catch(() => {});

    /** 仅在显式放弃且成功取得快照后替换未保存的编辑。 */
    async function discard() {
      clearTimeout(timer);
      const next = await context.callTool('read_product_expansion', scope);
      if (current()) render(next);
    }

    /** 比较状态与版本，避免指令已变时误发旧请求。 */
    function same(next) {
      return data?.sourceId === next.sourceId && data?.version === next.version && data?.status === next.status
        && data?.draftVersion === next.draftVersion && data?.instruction === next.instruction && data?.reworkReason === next.reworkReason;
    }

    /** 重复挂载同一版本只更新工具引用，保留原有控件、展开位置和草稿。 */
    async function load() {
      const next = await context.callTool('read_product_expansion', scope);
      if (current() && !same(next)) render(next);
    }

    /** 补充意见只交给分析请求，保存时不能无声清空附件或带入选择。 */
    function hasDraft() {
      return extra.value.trim() || (canSend && client.hasAttachments?.(extra));
    }

    /** 服务端版本校验决定是否允许保存。交接是单独动作，失败只需重发。 */
    function save(plan, choices) {
      return run(async () => {
        if (hasDraft() || branch || data.draft?.request) {
          feedback.open = true;
          throw new Notice('请先完成或取消分支请求，处理补充说明和附件后再确认。');
        }
        const next = await context.callTool('confirm_product_expansion', { ...scope, version: data.version, draftVersion: data.draftVersion, plan, choices: choices() });
        if (!current()) return;
        render(next);
        status.textContent = '已保存范围，请将决定交给 Codex 继续处理。';
      });
    }

    /** 分支操作先明确目标，允许用户附上设计想法，再显式发送。 */
    function target(selection, title) {
      branch = selection;
      delivered = false;
      actions(true);
      caption.textContent = selection.action + ' · ' + title + ' · 补充说明';
      feedback.open = true;
      extra.focus?.();
    }

    /** 目标和补充意见只保存到本版草稿，对话和剪贴板均不输出编号、版本摘要或 JSON。 */
    async function storeRequest(request) {
      const draft = collectDraft();
      if (request) draft.request = request;
      const result = await context.callTool('save_product_expansion_draft', {
        ...scope, version: data.version, draftVersion: data.draftVersion, draft,
      });
      if (current()) data = { ...data, ...result };
    }

    /** 交接与复制前重新核实版本。变化时停留在原稿，等待用户主动刷新。 */
    async function deliver(analyze) {
      const latest = await context.callTool('read_product_expansion', scope);
      if (!current()) return;
      if (!same(latest)) throw new Notice('拓展内容已更新，请先刷新拓展并核对最新内容。');
      const note = analyze && extra.value.trim();
      if (branch) {
        await storeRequest({ ...branch, ...(note && { note }) });
        if (!current()) return;
      }
      const text = data.instruction + (note && !branch ? '\n补充意见仅供分析。\n' + note : '');
      if (!canSend) {
        try { await window.navigator.clipboard.writeText(text); }
        catch { throw new Notice('无法访问剪贴板，请允许复制后重试。'); }
        status.textContent = '已复制，请回到对话发送。';
        return;
      }
      try {
        const result = await client.sendFeedback(context.rawRequest, analyze ? extra : empty, text);
        if (result?.isError || result?.error) throw new Error();
      } catch {
        throw new Notice('未确认发送成功，请核对对话后再重试。');
      }
      if (!current()) return;
      if (analyze) extra.value = '';
      branch = undefined;
      delivered = true;
      actions(analyze);
    }

    /** 正式分支请求支持补充说明，未就绪时只给一个继续入口。 */
    function actions(analyze) {
      handoff.replaceChildren();
      feedback.hidden = !analyze;
      caption.textContent = canSend ? '补充说明或附件' : '补充说明';
      if (!data.instruction) return;
      if (data.draft?.request && !branch) {
        handoff.append(button('取消已保存的分支请求', () => run(async () => {
          await storeRequest();
          delivered = false;
          actions(true);
        })));
      }
      if (delivered) {
        handoff.append(node('p', '已发送，处理完成后请刷新拓展。', 'workshop-muted'));
        feedback.hidden = true;
        if (analyze) handoff.append(button('再次补充', () => {
          delivered = false;
          actions(true);
          feedback.open = true;
        }));
        return;
      }
      if (branch) {
        handoff.append(button('取消分支请求', () => run(async () => {
          if (data.draft?.request) await storeRequest();
          branch = undefined;
          actions(true);
          feedback.open = Boolean(hasDraft());
        })));
      }
      const titles = { review: '请求重新评估', confirmed: '交给 Codex 继续', replay: '交给 Codex 复核阶段 2' };
      const label = branch ? '发送分支请求' : titles[data.status] || '继续拓展';
      const copy = branch ? '复制分支请求' : analyze ? '复制重评请求' : '复制交接指令';
      handoff.append(button(canSend ? label : copy, () => run(() => deliver(analyze)), !analyze));
    }

    /** 仅在版本变化时重建提案，同一份批准稿的独立附件保留原节点。 */
    function render(next) {
      // 阶段 2 批准稿换版时，同一项目路径也不能沿用旧候选、材料或附件。
      if (data && data.sourceId !== next.sourceId) {
        extra = feedbackField('拓展补充说明', canSend);
        feedback.replaceChildren(caption, extra);
      }
      collectDraft = branch = undefined;
      dirty = false;
      draftStatus.replaceChildren();
      data = next;
      if (next.draft?.request && next.status === 'review') {
        const { note, ...request } = next.draft.request;
        branch = request;
        extra.value = note ?? '';
      }
      delivered = false;
      state.textContent = titles[data.status] || '准备中';
      area.replaceChildren();
      const analyze = data.status === 'review' && !data.decision && data.audit?.verdict === 'pass';
      if (data.decision || analyze) {
        collectDraft = review(area, data, save, target, changed);
        if (analyze && (data.draft?.plan || data.draft?.edits.length)) {
          draftStatus.append(node('span', '已恢复未确认草稿。', 'workshop-muted'));
        }
      } else if (!['missing', 'exploring', 'blind', 'auditing', 'ready'].includes(data.status)) {
        // 结构校验或未知状态均不能单独开启范围编辑器。
        state.textContent = '方案未就绪，请刷新拓展。';
        handoff.replaceChildren();
        feedback.hidden = true;
        return;
      }
      feedback.open = Boolean(analyze && hasDraft());
      actions(analyze);
    }

    return () => run(load);
  }

  /** 快照缺少类型时可由项目独有阶段识别，显式的其他工作项不得读取拓展。 */
  window.mountWorkshopExpansion = function mountWorkshopExpansion({ root, callTool, rawRequest, projectPath, snapshot }) {
    if (!root) return;
    const item = snapshot?.current;
    const type = item?.type || item?.workItemType;
    if (item?.stageId !== 'global-baseline' || ['COMPLETE', 'BLOCKED'].includes(item.state) || (type && type !== 'PROJECT')) {
      panels.get(root)?.flush();
      panels.delete(root);
      root.replaceChildren();
      root.hidden = true;
      return;
    }
    root.hidden = false;
    const scope = { projectPath, projectId: item.projectId, workItemPath: item.path };
    let context = panels.get(root);
    if (!context || Object.keys(scope).some((key) => context.scope[key] !== scope[key])) {
      context?.flush();
      context = { root, scope, callTool, rawRequest };
      panels.set(root, context);
      context.refresh = createPanel(context);
    } else Object.assign(context, { callTool, rawRequest });
    return context.refresh();
  };
})();
