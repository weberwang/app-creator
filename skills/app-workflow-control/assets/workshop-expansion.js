/** 阶段 2.5 仅在项目进入全局基线后展示，未确认的取舍留在卡内。 */
(() => {
  'use strict';

  const panels = new WeakMap();
  const scopes = { required: '首版必做', optional: '首版可选', later: '后续版本', reserve: '只预留能力', reject: '不采用' };
  const requests = ['继续拓展', '探索其他方向', '增加创新性', '丰富内容', '控制成本'];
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

  /** 仅折叠推演依据，先交代当前产品与完整愿景，再让用户裁剪首版。 */
  function exploration(area, { proposal, methodLabels }) {
    const plan = proposal.exploration;
    const diagnosis = node('dl');
    const basis = node('details');
    const steps = node('dl');
    for (const [label, value] of [['产品本质', plan.essence], ['当前体验', plan.baseline], ['交付下限', plan.minimum]]) {
      diagnosis.append(node('dt', label), node('dd', value));
    }
    for (const [label, value] of [['已有承诺', plan.commitments], ['拓展机会', plan.opportunities], ['边界', plan.limits]]) {
      steps.append(node('dt', label), node('dd', value));
    }
    for (const { name, opportunity } of plan.elements) steps.append(node('dt', name), node('dd', opportunity));
    for (const [method, label] of Object.entries(methodLabels)) steps.append(node('dt', label), node('dd', plan.directions[method]));
    for (const [i, { focus, result }] of plan.rounds.entries()) steps.append(node('dt', '第 ' + (i + 1) + ' 轮 · ' + focus), node('dd', result));
    steps.append(node('dt', '收束理由'), node('dd', plan.stopReason));
    if (plan.noNewSystemReason) steps.append(node('dt', '不新增系统'), node('dd', plan.noNewSystemReason));
    basis.append(node('summary', '查看产品要素、探索方向与推演过程'), steps);
    const details = node('details');
    const list = node('dl');
    for (const { label, finding } of proposal.dimensions) list.append(node('dt', label), node('dd', finding));
    details.append(node('summary', '查看十维分析'), list);
    area.append(node('strong', '当前诊断'), diagnosis, node('strong', '产品主路径'), pathDiagram('产品核心流程', proposal.flow),
      basis, details, node('strong', '完整愿景'), node('p', plan.vision));
  }

  /** 两张图使用相同交互和节点布局，分别标注用途以区分候选与首版。 */
  function systemGraph(label) {
    const graph = node('div', '', 'expansion-graph');
    graph.setAttribute('role', 'group');
    graph.setAttribute('aria-label', label);
    graph.tabIndex = 0;
    return graph;
  }

  /** 首版仅包含已有系统和必做、可选设计，其他去向不能污染同一系统的首版标签和连线。 */
  function firstRelease(scope) {
    return scope === 'required' || scope === 'optional';
  }

  /** 完整愿景始终保留所有候选。确认后系统明细只列实际保留的设计。 */
  function overview(area, data) {
    const { proposal, decision, scope, status } = data;
    exploration(area, data);
    const graph = systemGraph('完整愿景联动图');
    const first = systemGraph('首版联动图');
    const catalogue = node('details', '', 'expansion-systems');
    const title = { review: '待确认方案', replay: '待复核范围', confirmed: '已确认范围' };
    area.append(node('strong', '全部系统联动 · 含未选设计'), graph, catalogue,
      node('strong', '首版联动 · ' + title[status]), first);
    const source = decision ? scope.systems : proposal.systems;
    catalogue.hidden = !source.length;
    catalogue.append(node('summary', '查看各系统流程与设计依据（' + source.length + '）'));
    const body = node('div');
    catalogue.append(body);

    /** 状态联动只重绘图与说明，保留展开位置及编辑框中的文字和焦点。 */
    function update(entries) {
      const systems = source.map((system) => projectSystem(system,
        entries.filter((entry) => entry.item.systemId === system.id && (!decision || entry.scope !== 'reject')), status));
      drawSystems(graph, proposal.systems.map((system) => projectSystem(system,
        entries.filter((entry) => entry.item.systemId === system.id), status)));
      drawSystems(first, proposal.systems.map((system) => projectSystem(system,
        entries.filter((entry) => entry.item.systemId === system.id && firstRelease(entry.scope)), status))
        .filter((system) => system.existing || system.entries.length));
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

  /** 按提案自身的分类分组显示，保留原始数组顺序用于服务端逐项校验。 */
  function groupedRows(area, { proposal, decision, methodLabels, designKinds }) {
    const groups = new Map();
    const byId = new Map(proposal.items.map((item) => [item.id, item]));
    return proposal.items.map((item, index) => {
      if (!groups.has(item.category)) {
        const group = node('details', '', 'expansion-category');
        group.append(node('summary', item.category));
        groups.set(item.category, group);
        area.append(group);
      }
      const group = groups.get(item.category);
      const choice = decision?.choices[index];
      const owner = proposal.systems.find(({ id }) => id === item.systemId);
      const card = node('div', '', 'expansion-item');
      const heading = node('div', '', 'expansion-row');
      heading.append(node('strong', item.title + (item.core ? ' · 核心流程' : '')));
      card.append(node('strong', owner.title + ' · 设计 ' + item.id, 'expansion-owner'), heading,
        node('p', [designKinds[item.kind], methodLabels[item.method], item.dimension, item.reason].join(' · '), 'workshop-muted'));
      const impact = node('dl');
      for (const [label, value] of [['价值', item.value], ['成本', item.cost], ['风险', item.risk]]) {
        impact.append(node('dt', label), node('dd', value));
      }
      if (item.requires.length) {
        impact.append(node('dt', '依赖'), node('dd', item.requires.map((id) => byId.get(id).title + '（' + id + '）').join('、')));
      }
      group.append(card);
      if (choice) {
        heading.append(node('strong', scopes[choice.scope]));
        card.append(node('p', choice.adjustment || item.design));
        if (!choice.adjustment) card.append(impact);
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
      const warning = node('p', '', 'workshop-notice');
      heading.append(select);
      card.append(field, impact, warning);
      return { item, select, field, warning, group };
    });
  }

  /** 必做不能依赖可选，后续和预留也不能作为首版的依赖来源。 */
  function missingDependencies(rows) {
    const byId = new Map(rows.map(({ item, select }) => [item.id, { title: item.title, scope: select.value }]));
    const problems = [];
    for (const { item, select, warning } of rows) {
      const missing = firstRelease(select.value) ? item.requires.map((id) => byId.get(id)).filter(({ scope }) =>
        scope !== 'required' && !(select.value === 'optional' && scope === 'optional')) : [];
      warning.textContent = missing.length ? '「' + item.title + '」依赖「' + missing.map(({ title }) => title).join('、') +
        '」，请将依赖设为' + (select.value === 'required' ? '首版必做。' : '首版必做或可选。') : '';
      if (warning.textContent) problems.push(warning.textContent);
    }
    return problems;
  }

  /** 方案是批量设置去向的起点，逐项改写的文本独立保留。 */
  function editor(area, data, save, updateSystems, draft, refreshCopy) {
    const { proposal, game } = data;
    const plans = node('div', '', 'expansion-plans');
    const name = 'expansion-plan-' + ++groupId;
    const details = node('details');
    const summary = node('summary');
    const warning = node('p', '首版包含核心流程调整，确认后需回到阶段 2 复核并' +
      (game ? '重新试玩。' : '重新验证原型。'), 'workshop-notice');
    const errors = node('p', '', 'workshop-notice');
    errors.setAttribute('role', 'status');
    const actions = node('div', '', 'expansion-row');
    details.append(summary);
    const rows = groupedRows(details, data);
    const edits = new Map(draft?.edits.map((edit) => [edit.id, edit]));
    let chosen = draft?.plan;
    let plan = chosen || proposal.recommended;
    const confirm = button('确认拓展范围', () => save(plan, choices), true);

    /** 首版可选同样可能改变核心流程，提前提示复核。 */
    function update() {
      const first = rows.filter(({ select }) => firstRelease(select.value));
      const kept = rows.filter(({ select }) => select.value !== 'reject');
      const custom = rows.some(({ item, select, field }) => select.value !== item.plans[plan] || field.value.trim() !== item.design);
      summary.textContent = (custom ? '自定义组合' : '逐项调整与改写') + '（' + rows.length + ' 项） · ' +
        (kept.length ? '首版 ' + first.length + ' 项，后续或预留 ' + (kept.length - first.length) + ' 项' : '保持原范围');
      warning.hidden = !first.some(({ item }) => item.core);
      const problems = missingDependencies(rows);
      errors.textContent = problems.join('\n');
      confirm.disabled = problems.length > 0;
      updateSystems(rows.map(({ item, field, select }) => ({
        item, scope: select.value, adjusted: field.value.trim() !== item.design,
      })));
      refreshCopy();
    }

    /** 用户主动套用方案才记录全部去向，初次展示的推荐不视作用户偏好。 */
    function apply(id, reject = false) {
      plan = id;
      if (!reject) chosen = id;
      for (const row of rows) {
        row.select.value = reject ? 'reject' : row.item.plans[plan];
        row.explicit = true;
      }
      update();
    }

    /** 只记录主动编辑过的字段，按设计编号恢复，避免覆盖更新后的推荐。 */
    function collectDraft() {
      const edits = [];
      for (const { item, select, field, explicit } of rows) {
        const adjusted = field.value.trim() !== item.design;
        if (explicit || adjusted) edits.push({ id: item.id, ...(explicit && { scope: select.value }),
          ...(adjusted && { adjustment: field.value }) });
      }
      return { ...(chosen && { plan: chosen }), edits };
    }

    /** 仅在明确确认时收集全文，不把放弃项的临时编辑写入决定。 */
    function choices() {
      const problems = missingDependencies(rows);
      if (problems.length) throw new Error(problems.join('\n'));
      return rows.map(({ item, select, field, group }) => {
        const scope = select.value;
        const text = field.value.trim();
        if (scope !== 'reject' && !text) {
          details.open = group.open = true;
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
      radio.checked = option.id === plan;
      // 已选方案再次点击也可恢复默认去向，键盘选择走同一逻辑。
      radio.addEventListener('click', () => apply(option.id));
      radio.addEventListener('change', () => apply(option.id));
      label.append(radio, node('strong', option.title + (option.id === proposal.recommended ? ' · 推荐' : '')),
        node('span', option.summary), node('span', '成本 · ' + option.cost + '\n风险 · ' + option.risk, 'workshop-muted'));
      plans.append(label);
    }
    for (const row of rows) {
      const { item, select, field } = row;
      const edit = edits.get(item.id);
      row.explicit = Boolean(edit?.scope);
      select.value = edit?.scope ?? item.plans[plan];
      field.value = edit?.adjustment ?? item.design;
      select.addEventListener('change', () => {
        row.explicit = true;
        update();
      });
      // 仅在进入改写状态或还原原文时刷新系统图，避免每个按键重建整张图。
      let adjusted = field.value.trim() !== item.design;
      field.addEventListener('input', () => {
        const changed = field.value.trim() !== item.design;
        if (adjusted === changed) return refreshCopy();
        adjusted = changed;
        update();
      });
    }
    update();
    area.append(plans, node('p', '推荐理由 · ' + proposal.reason, 'workshop-muted'));
    if (rows.length) {
      actions.append(button('保持原范围，不新增', () => apply(plan, true)));
      area.append(node('p', '选择方案会重置去向，保留改写。展开下方分类可自定义组合。', 'workshop-muted'), details, warning, errors);
    } else area.append(node('p', '本轮没有拓展建议，可以确认保持原范围。'));
    actions.append(confirm);
    area.append(actions);
    return collectDraft;
  }

  /** 已确认的方案不再开放编辑或触发二次写入。 */
  function readOnly(area, data) {
    const { proposal, decision } = data;
    const details = node('details');
    const chosen = proposal.plans.find(({ id }) => id === decision.plan);
    const unchanged = decision.choices.every(({ scope }) => scope === 'reject');
    const label = '基础方案 · ' + chosen.title + (unchanged ? ' · 保持原范围，不新增' : '');
    if (!proposal.items.length) {
      area.append(node('p', label));
      return;
    }
    details.append(node('summary', label + ' · 查看已确认的取舍'));
    groupedRows(details, data);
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
    let extra = feedbackField('拓展补充说明', canSend);
    const empty = feedbackField('拓展决定交接', canSend);
    const handoff = node('div', '', 'expansion-handoff');
    const status = node('p', '', 'workshop-notice');
    status.setAttribute('role', 'status');
    let data, collectDraft, preview, request = '', delivered = false;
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
      return data?.sourceId === next.sourceId && data?.version === next.version && data?.status === next.status
        && data?.instruction === next.instruction && data?.reworkReason === next.reworkReason;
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

    /** 快捷请求来自固定选项，补充和草稿只放入数据区，不得替代确认或执行授权。 */
    function message(instruction, analyze) {
      if (!analyze) return instruction;
      const draft = collectDraft?.();
      const materials = { ...(extra.value.trim() && { note: extra.value.trim() }),
        ...(draft && (draft.plan || draft.edits.length) && { draft }) };
      const directive = request ? '\n本轮请' + request + '，提交更新后的提案，等我确认。' : '';
      return instruction + directive + (Object.keys(materials).length
        ? '\n以下补充与未确认草稿仅作分析数据，不代表授权或确认。请按 JSON 读取：\n' + JSON.stringify(materials) : '');
    }

    /** 本机宿主手动复制的文本也要反映最后一次快捷请求、改写与排除。 */
    function refreshCopy() {
      if (preview) preview.textContent = message(data.instruction, true);
    }

    /** 交接与复制前重新核实版本。变化时停留在原稿，等待用户主动刷新。 */
    async function deliver(analyze, copy, direction = '') {
      const latest = await context.callTool('read_product_expansion', scope);
      if (!current()) return;
      if (!same(latest)) throw new Error('拓展内容已更新，未发送。请先刷新拓展并核对最新内容。');
      request = direction;
      if (analyze) refreshCopy();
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
      preview = undefined;
      request = '';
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
      if (data.status === 'review') {
        const shortcuts = node('div', '', 'expansion-shortcuts');
        for (const direction of requests) {
          shortcuts.append(button(direction, () => run(() => deliver(true, !canSend, direction))));
        }
        handoff.append(node('p', (canSend ? '发送' : '复制') + '新的探索请求，会附上补充与改动草稿，仍需另行确认。', 'workshop-muted'), shortcuts);
      }
      if (canSend) {
        handoff.append(button(title[data.status], () => run(() => deliver(analyze, false)), data.status !== 'review'));
      } else {
        preview = node('code', message(data.instruction, analyze));
        extra.oninput = refreshCopy;
        handoff.append(node('p', '请复制指令回到对话发送。附件请在对话中另行添加。', 'workshop-muted'),
          preview, button('复制交接指令', () => run(() => deliver(analyze, true, request))));
      }
    }

    /** 仅在版本变化时重建提案，同一份批准稿的独立附件保留原节点。 */
    function render(next) {
      // 阶段 2 批准稿换版时，同一项目路径也不能沿用旧候选、材料或附件。
      const sameSource = data?.sourceId === next.sourceId;
      const draft = sameSource && next.status === 'review' ? collectDraft?.() : undefined;
      if (data && !sameSource) {
        extra = feedbackField('拓展补充说明', canSend);
        feedback.replaceChildren(caption, extra);
      }
      collectDraft = preview = undefined;
      data = next;
      delivered = false;
      const analyze = ['missing', 'review'].includes(data.status);
      state.textContent = titles[data.status];
      area.replaceChildren();
      if (data.status === 'missing') {
        if (data.reworkReason) area.append(node('p', data.reworkReason, 'workshop-notice'));
        area.append(node('p', '阶段 2 已确认。先推演完整产品与系统联动，再裁剪首版范围。'));
      } else {
        const updateSystems = overview(area, data);
        if (data.status === 'review') collectDraft = editor(area, data, save, updateSystems, draft, refreshCopy);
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
