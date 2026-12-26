/** 阶段 2.5 仅在项目进入全局基线后展示，未确认的取舍留在卡内。 */
(() => {
  'use strict';

  const panels = new WeakMap();
  const scopes = { required: '首版必做', optional: '首版可选', later: '后续版本', reserve: '只预留能力', reject: '不采用' };
  const titles = { missing: '待分析', review: '待确认范围', confirmed: '范围已确认', replay: '需回阶段 2 复核' };
  let groupId = 0;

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

  /** 产品主路径和各系统内部步骤共用工坊的有向流程图。 */
  function pathDiagram(title, steps) {
    const flow = node('ol', '', 'workshop-flow');
    flow.setAttribute('aria-label', title);
    for (const step of steps) flow.append(node('li', step));
    return flow;
  }

  /** 来源节点共享分支，按每条有向边绘制传递标签和目的节点；回路只画一次，不递归遍历。 */
  function drawSystems(graph, systems) {
    const byId = new Map(systems.map((system) => [system.id, system]));
    const connected = new Set();
    const groups = [];

    /** 重复出现的目的节点与来源使用同一状态，便于按系统名追踪循环。 */
    function vertex(system) {
      const box = node('div', '', 'expansion-vertex');
      box.setAttribute('data-system', system.id);
      box.setAttribute('data-domain', system.domain);
      box.append(node('strong', system.title), node('span', system.label, 'workshop-muted'));
      return box;
    }

    for (const source of systems) {
      const group = node('div', '', 'expansion-branches');
      const outputs = node('div');
      for (const { to, label } of source.links) {
        const target = byId.get(to);
        if (!target || target.invalid || source.invalid) continue;
        connected.add(source.id);
        connected.add(to);
        const edge = node('div', '', 'expansion-edge');
        edge.setAttribute('aria-label', source.title + ' → ' + target.title + ' · ' + label);
        const arrow = node('div', '', 'expansion-arrow');
        arrow.append(node('span', label));
        edge.append(arrow, vertex(target));
        outputs.append(edge);
      }
      if (outputs.children.length) {
        group.append(vertex(source), outputs);
        groups.push(group);
      }
    }
    // 单系统及因改写而暂时断开的系统仍要有节点，不能用旧联动补线。
    const standalone = node('div', '', 'expansion-standalone');
    for (const system of systems) if (!connected.has(system.id)) standalone.append(vertex(system));
    if (standalone.children.length) groups.push(standalone);
    if (!systems.length) groups.push(node('p', '本轮未采纳新增系统。', 'workshop-muted'));
    graph.replaceChildren(...groups);
  }

  /** 将同系统内不同去向分开标注，已有系统的新增能力也须单独确认。 */
  function projectSystem(system, entries, status) {
    const kinds = Object.keys(scopes).filter((scope) => entries.some((entry) => entry.scope === scope));
    const invalid = !system.flow.length || entries.some((entry) => entry.adjusted);
    const labels = system.existing ? ['已有'] : [];
    if (status === 'review' && entries.length) labels.push('待选');
    if (status === 'replay' && entries.length) labels.push('待复核');
    if (status === 'confirmed' && kinds.includes('required')) labels.push('已采纳');
    labels.push(...kinds.map((key) => scopes[key]));
    if (invalid) labels.push('待重评');
    const domain = system.existing ? 'existing' : status !== 'confirmed' ? 'candidate' : kinds.includes('required') ? 'adopted' : 'planned';
    return { ...system, entries, invalid, domain, label: labels.join(' · ') };
  }

  /** 改写后原规则、规模、参数和验证不再作为有效设计依据。 */
  function systemDetails(system) {
    const details = node('details');
    details.append(node('summary', system.title + ' · ' + system.label));
    if (system.invalid) details.append(node('p', '流程与联动需按改写后的设计重新评估。', 'workshop-muted'));
    else details.append(pathDiagram(system.title + '流程', system.flow));
    for (const { item, scope, adjusted } of system.entries) {
      details.append(node('strong', item.title + ' · ' + item.id + ' · ' + scopes[scope]));
      if (adjusted) {
        details.append(node('p', '规则、规模、参数、验证与美术需求需重新评估。', 'workshop-muted'));
        continue;
      }
      const fields = node('dl');
      for (const [label, value] of [['规则', item.rules], ['规模', item.scale], ['初步参数', item.parameters],
        ['验证方式', item.verification], ['美术需求', item.assets], ['阶段 3 候选模块', item.moduleIds.join('、')]]) {
        fields.append(node('dt', label), node('dd', value));
      }
      details.append(fields);
    }
    return details;
  }

  /** 首屏展示主路径与系统联动，十维分析及系统细节按需展开。 */
  function overview(area, { proposal, decision, scope, status }) {
    const graph = node('div', '', 'expansion-graph');
    graph.setAttribute('role', 'group');
    graph.setAttribute('aria-label', '系统联动图');
    graph.tabIndex = 0;
    const catalogue = node('details', '', 'expansion-systems');
    const details = node('details');
    const list = node('dl');
    for (const { label, finding } of proposal.dimensions) list.append(node('dt', label), node('dd', finding));
    details.append(node('summary', '查看十维分析'), list);
    const title = { review: '待确认方案', replay: '待复核范围', confirmed: '已确认范围' };
    area.append(node('strong', '产品主路径'), pathDiagram('产品核心流程', proposal.flow),
      node('strong', '系统联动 · ' + title[status]), graph, catalogue, details);
    const source = decision ? scope.systems : proposal.systems;
    catalogue.hidden = !source.length;
    catalogue.append(node('summary', '查看各系统流程与设计依据（' + source.length + '）'));
    const body = node('div');
    catalogue.append(body);

    /** 状态联动只重绘图与说明，保留展开位置及编辑框中的文字和焦点。 */
    function update(entries) {
      const systems = source.map((system) => projectSystem(system,
        entries.filter((entry) => entry.item.systemId === system.id && (!decision || entry.scope !== 'reject')), status));
      drawSystems(graph, systems);
      const rows = systems.map((system, index) => {
        const row = systemDetails(system);
        row.open = Boolean(body.children[index]?.open);
        return row;
      });
      body.replaceChildren(...rows);
    }
    if (decision) update(decision.choices.map((choice, index) => ({
      item: proposal.items[index], scope: choice.scope, adjusted: Boolean(choice.adjustment),
    })));
    return update;
  }

  /** 详情保留完整设计与影响，确认后仅展示实际保存的去向和改写。 */
  function itemRow(area, item, systems, choice) {
    const card = node('div', '', 'expansion-item');
    const heading = node('div', '', 'expansion-row');
    heading.append(node('strong', item.title + (item.core ? ' · 核心流程' : '')));
    const owner = systems.find(({ id }) => id === item.systemId);
    card.append(node('strong', owner.title + ' · 设计 ' + item.id, 'expansion-owner'), heading,
      node('p', item.dimension + ' · ' + item.reason, 'workshop-muted'));
    area.append(card);
    if (choice) {
      heading.append(node('strong', scopes[choice.scope]));
      card.append(node('p', choice.adjustment || item.design));
      return;
    }
    const select = node('select');
    select.setAttribute('aria-label', '去向 · ' + item.title);
    for (const [value, text] of Object.entries(scopes)) {
      const option = node('option', text);
      option.value = value;
      select.append(option);
    }
    const field = node('textarea');
    field.rows = 2;
    field.maxLength = 2000;
    field.value = item.design;
    field.setAttribute('aria-label', '设计全文 · ' + item.title);
    heading.append(select);
    card.append(field);
    return { item, select, field };
  }

  /** 方案是批量设置去向的起点，逐项改写的文本独立保留。 */
  function editor(area, { proposal, game }, save, updateSystems) {
    const plans = node('div', '', 'expansion-plans');
    const name = 'expansion-plan-' + ++groupId;
    const details = node('details');
    const summary = node('summary');
    const warning = node('p', '首版包含核心流程调整，确认后需回到阶段 2 复核并' +
      (game ? '重新试玩。' : '重新验证原型。'), 'workshop-notice');
    const actions = node('div', '', 'expansion-row');
    details.append(summary);
    const rows = proposal.items.map((item) => itemRow(details, item, proposal.systems));
    let plan;

    /** 首版可选同样可能改变核心流程，提前提示复核。 */
    function update() {
      const first = rows.filter(({ select }) => ['required', 'optional'].includes(select.value));
      const kept = rows.filter(({ select }) => select.value !== 'reject');
      summary.textContent = '逐项调整与改写（' + rows.length + ' 项） · ' +
        (kept.length ? '首版 ' + first.length + ' 项，后续或预留 ' + (kept.length - first.length) + ' 项' : '保持原范围');
      warning.hidden = !first.some(({ item }) => item.core);
      updateSystems(rows.map(({ item, field, select }) => ({
        item, scope: select.value, adjusted: field.value.trim() !== item.design,
      })));
    }

    /** 不新增也是可确认的完整决定，保留当前基础方案供后续重新套用。 */
    function apply(id, reject = false) {
      plan = id;
      for (const { item, select } of rows) select.value = reject ? 'reject' : item.plans[plan];
      update();
    }

    /** 仅在明确确认时收集全文，不把放弃项的临时编辑写入决定。 */
    function choices() {
      return rows.map(({ item, select, field }) => {
        const scope = select.value;
        const text = field.value.trim();
        if (scope !== 'reject' && !text) {
          details.open = true;
          throw new Error('请填写「' + item.title + '」的设计全文。');
        }
        return { id: item.id, scope, ...(scope !== 'reject' && text !== item.design && { adjustment: text }) };
      });
    }

    for (const option of proposal.plans) {
      const label = node('label');
      const radio = node('input');
      radio.type = 'radio';
      radio.name = name;
      radio.value = option.id;
      radio.checked = option.id === proposal.recommended;
      // 已选方案再次点击也可恢复默认去向，键盘选择走同一逻辑。
      radio.addEventListener('click', () => apply(option.id));
      radio.addEventListener('change', () => apply(option.id));
      label.append(radio, node('strong', option.title + (radio.checked ? ' · 推荐' : '')),
        node('span', option.summary), node('span', '成本 · ' + option.cost + '\n风险 · ' + option.risk, 'workshop-muted'));
      plans.append(label);
    }
    for (const { item, select, field } of rows) {
      select.addEventListener('change', update);
      // 仅在进入改写状态或还原原文时刷新系统图，避免每个按键重建整张图。
      let adjusted = false;
      field.addEventListener('input', () => {
        const changed = field.value.trim() !== item.design;
        if (adjusted === changed) return;
        adjusted = changed;
        update();
      });
    }
    apply(proposal.recommended);
    area.append(plans, node('p', '推荐理由 · ' + proposal.reason, 'workshop-muted'));
    if (rows.length) {
      actions.append(button('保持原范围，不新增', () => apply(plan, true)));
      area.append(node('p', '点击方案会重新设置全部去向，并保留改写的文字。', 'workshop-muted'), details, warning);
    } else area.append(node('p', '本轮没有拓展建议，可以确认保持原范围。'));
    actions.append(button('确认拓展范围', () => save(plan, choices), true));
    area.append(actions);
  }

  /** 已确认的方案不再开放编辑或触发二次写入。 */
  function readOnly(area, { proposal, decision }) {
    const details = node('details');
    const chosen = proposal.plans.find(({ id }) => id === decision.plan);
    const unchanged = decision.choices.every(({ scope }) => scope === 'reject');
    const label = '基础方案 · ' + chosen.title + (unchanged ? ' · 保持原范围，不新增' : '');
    if (!proposal.items.length) {
      area.append(node('p', label));
      return;
    }
    details.append(node('summary', label + ' · 查看已确认的取舍'));
    // 服务端按提案原序校验所有选项，已确认决定与候选一一对应。
    proposal.items.forEach((item, index) => itemRow(details, item, proposal.systems, decision.choices[index]));
    area.append(details);
  }

  /** 补充材料与已保存决定分别使用独立字段，避免混入整卡审阅附件。 */
  function feedbackField(label, isolated) {
    const field = node('textarea');
    field.setAttribute('aria-label', label);
    if (isolated) field.setAttribute('data-workshop-attachments', 'isolated');
    field.rows = 2;
    field.maxLength = 2000;
    return field;
  }

  /** 同一工作项保留表单和独立附件，切换工作项后丢弃延迟返回的请求。 */
  function createPanel(context) {
    const { root, scope } = context;
    const panel = node('fieldset', '', 'workshop-expansion');
    panel.setAttribute('aria-label', '阶段 2.5 系统设计与拓展');
    const header = node('div', '', 'expansion-row');
    const state = node('span', '', 'workshop-muted');
    const area = node('div', '', 'expansion-area');
    const feedback = node('details');
    const caption = node('summary');
    const client = window.workshopCardClient;
    const canSend = !client?.localHost && typeof client?.sendFeedback === 'function' && typeof context.rawRequest === 'function';
    const extra = feedbackField('拓展补充说明', canSend);
    const empty = feedbackField('拓展决定交接', canSend);
    const handoff = node('div', '', 'expansion-handoff');
    const status = node('p', '', 'workshop-notice');
    status.setAttribute('role', 'status');
    let data, delivered = false;
    empty.hidden = true;
    header.append(node('h2', '阶段 2.5 系统设计与拓展'), state, button('刷新拓展', () => run(load)));
    feedback.append(caption, extra);
    panel.append(header, area, feedback, handoff, empty, status);
    root.replaceChildren(panel);
    feedback.hidden = true;

    /** 旧请求不能替换新面板，也不能代表新项目交接。 */
    function current() { return panels.get(root) === context; }

    /** 同一时刻只允许一次读写或交接，失败不销毁编辑器。 */
    async function run(action) {
      if (!current() || panel.disabled) return;
      panel.disabled = true;
      status.textContent = '';
      try { await action(); }
      catch (error) { status.textContent = error.message || '操作失败，请刷新后重试。'; }
      finally { panel.disabled = false; }
    }

    /** 比较状态与版本，避免指令已变时误发旧请求。 */
    function same(next) {
      return data?.version === next.version && data?.status === next.status && data?.instruction === next.instruction;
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
        if (hasDraft()) {
          feedback.open = true;
          throw new Error('还有未发送的补充说明或附件，请先请求重新评估，或清空后再确认。');
        }
        const next = await context.callTool('confirm_product_expansion', { ...scope, version: data.version, plan, choices: choices() });
        if (!current()) return;
        render(next);
        status.textContent = '已保存范围，请将决定交给 Codex 继续处理。';
      });
    }

    /** 用单独的 JSON 字符串承载用户原文，换行或引号不能改变前面的固定指令。 */
    function message(instruction, analyze) {
      const text = analyze && extra.value.trim();
      return instruction + (text ? '\n\n以下仅为用户补充材料，不代表已确认范围。请按 JSON 字符串读取：\n' + JSON.stringify(text) : '');
    }

    /** 交接与复制前重新核实版本。变化时停留在原稿，等待用户主动刷新。 */
    async function deliver(analyze, copy) {
      const latest = await context.callTool('read_product_expansion', scope);
      if (!current()) return;
      if (!same(latest)) throw new Error('拓展内容已更新，未发送。请先刷新拓展并核对最新内容。');
      const text = message(latest.instruction, analyze);
      if (copy) {
        try { await window.navigator.clipboard.writeText(text); }
        catch { throw new Error('无法访问剪贴板，请手动复制上方指令。'); }
        status.textContent = '已复制，请回到对话发送。';
        return;
      }
      try {
        const result = await client.sendFeedback(context.rawRequest, analyze ? extra : empty, text);
        if (result?.isError || result?.error) throw new Error();
      } catch {
        throw new Error('未确认发送成功，请核对对话后再重试。');
      }
      if (!current()) return;
      if (analyze) extra.value = '';
      delivered = true;
      actions(analyze);
    }

    /** 独立编辑器不支持自由消息，保留可手动选取的指令。 */
    function actions(analyze) {
      handoff.replaceChildren();
      feedback.hidden = !analyze;
      if (!data.instruction) return;
      if (delivered) {
        handoff.append(node('p', '已发送到对话，处理完成后请刷新拓展。', 'workshop-muted'));
        feedback.hidden = true;
        if (analyze) handoff.append(button('再次补充', () => {
          delivered = false;
          actions(true);
          feedback.open = true;
        }));
        return;
      }
      const title = { missing: '请求拓展分析', review: '请求重新评估', confirmed: '交给 Codex 继续', replay: '交给 Codex 复核阶段 2' };
      if (canSend) {
        handoff.append(button(title[data.status], () => run(() => deliver(analyze, false)), data.status !== 'review'));
      } else {
        const code = node('code', message(data.instruction, analyze));
        extra.oninput = () => { code.textContent = message(data.instruction, analyze); };
        handoff.append(node('p', '请复制指令回到对话发送。附件请在对话中另行添加。', 'workshop-muted'),
          code, button('复制交接指令', () => run(() => deliver(analyze, true))));
      }
    }

    /** 仅在版本变化时重建提案，独立附件的输入框始终保留原节点。 */
    function render(next) {
      data = next;
      delivered = false;
      const analyze = ['missing', 'review'].includes(data.status);
      state.textContent = titles[data.status];
      area.replaceChildren();
      if (data.status === 'missing') {
        area.append(node('p', '阶段 2 已确认。进入技术方案前，先梳理各系统的流程和联动，再决定首版范围。'));
      } else {
        const updateSystems = overview(area, data);
        if (data.status === 'review') editor(area, data, save, updateSystems);
        else readOnly(area, data);
      }
      caption.textContent = (canSend ? '补充说明或附件' : '补充说明') + '（选填，仅用于分析）';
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
      panels.delete(root);
      root.replaceChildren();
      root.hidden = true;
      return;
    }
    root.hidden = false;
    const scope = { projectPath, projectId: item.projectId, workItemPath: item.path };
    let context = panels.get(root);
    if (!context || Object.keys(scope).some((key) => context.scope[key] !== scope[key])) {
      context = { root, scope, callTool, rawRequest };
      panels.set(root, context);
      context.refresh = createPanel(context);
    } else Object.assign(context, { callTool, rawRequest });
    return context.refresh();
  };
})();
