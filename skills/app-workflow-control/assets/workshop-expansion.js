/** 阶段 2.5 仅在项目进入全局基线后展示，草稿与已确认的决定相互独立。 */
(() => {
  'use strict';

  const panels = new WeakMap();
  const scopes = { required: '首版必做', optional: '首版可选', later: '后续版本', reserve: '只预留能力', reject: '不采用' };
  const requests = ['继续拓展', '探索其他方向', '增加创新性', '丰富内容', '控制成本'];
  const titles = { missing: '待分析', exploring: '探索中', auditing: '待独立审查', ready: '待评估可行性', review: '待确认范围', confirmed: '范围已确认', replay: '需回阶段 2 复核' };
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

  /** 列表只创建当前页节点，翻页、过滤与外部定位共享页码。 */
  function pages(label, rows, render, size = 8) {
    const box = node('div', '', 'expansion-pages');
    const bar = node('div', '', 'expansion-row');
    const body = node('div', '', 'expansion-page');
    const count = node('span', '', 'workshop-muted');
    const previous = button(label + '上一页', () => show(page - 1));
    const next = button(label + '下一页', () => show(page + 1));
    let page = 0;
    count.setAttribute('aria-live', 'polite');
    bar.append(count, previous, next);
    box.append(bar, body);

    /** 切换首版范围后页数可能缩短，此时回到最后一个有效页。 */
    function show(index = page, values = rows) {
      rows = values;
      const total = Math.ceil(rows.length / size);
      page = Math.max(0, Math.min(index, total - 1));
      bar.hidden = total <= 1;
      count.textContent = '第 ' + (page + 1) + ' / ' + total + ' 页，共 ' + rows.length + ' 项';
      previous.disabled = page === 0;
      next.disabled = page + 1 >= total;
      body.replaceChildren();
      render(body, rows.slice(page * size, page * size + size), page * size);
    }
    show();
    return { box, show };
  }

  /** 折叠时卸载长文及局部图，避免依次展开后把全量设计留在页面。 */
  function disclosure(title, render) {
    const details = node('details');
    const summary = node('summary', title);
    const body = node('div');
    details.append(summary, body);
    details.addEventListener('toggle', () => {
      body.replaceChildren();
      if (details.open) render(body);
    });
    return details;
  }

  /** 仅显示适用的维度，允许服务端提供新增的评估和审查标题。 */
  function fields(pairs) {
    const list = node('dl');
    for (const [label, value] of pairs) {
      if (value == null || value === '') continue;
      const text = String(value);
      const description = node('dd');
      // 长文本仅显示摘要，按需读取全文，不截断数据或限制后续编辑。
      if (text.length > 180) description.append(disclosure(text.slice(0, 90) + '…', (body) => body.append(node('p', text))));
      else description.textContent = text;
      list.append(node('dt', label), description);
    }
    return list;
  }

  /** 使用既有流程图样式，超长流程保留各页步骤的原始序号。 */
  function pathDiagram(title, steps) {
    return pages(title, steps, (body, slice, start) => {
      const flow = node('ol', '', 'workshop-flow');
      flow.setAttribute('aria-label', title);
      flow.start = start + 1;
      for (const step of slice) flow.append(node('li', step));
      body.append(flow);
    }, 12).box;
  }

  /** 独立审查的结论、反例和待补分支直接来自服务端，不依据字段数量推断。 */
  function auditResult(area, { audit, reviewLabels }) {
    if (!audit) return;
    const result = audit.verdict === 'pass' ? '通过' : '需继续探索';
    area.append(node('strong', '设计充分性审查 · ' + result), node('p', audit.reviewer + ' · ' + audit.summary),
      disclosure('审查依据、反例与遗漏（' + audit.gaps.length + ' 项遗漏）', (box) => {
        const checks = Object.entries(audit.checks).map(([key, value]) => [reviewLabels[key] || key, value]);
        const examples = audit.counterexamples.map((value) => ['反例', value]);
        const gaps = audit.gaps.map(({ targetId, reason, action }) => [targetId, reason + '\n' + action]);
        box.append(pages('审查', [...gaps, ...examples, ...checks], (body, rows) => body.append(fields(rows))).box);
      }));
  }

  /** 将发散结果和推荐愿景置于首版规模之前，逐层查看各类依据。 */
  function exploration(area, { proposal, methodLabels }, owners) {
    const plan = proposal.exploration;
    area.append(node('strong', '产品核心体验'), fields([['产品本质', plan.essence], ['原型事实', plan.baseline],
      ['交付下限', plan.minimum], ['已有承诺', plan.commitments], ['明确限制', plan.limits], ['拓展机会', plan.opportunities]]),
      pathDiagram('产品核心流程', proposal.flow), node('strong', '推荐完整产品愿景'), node('p', plan.vision),
      node('p', proposal.visionReason, 'workshop-muted'));
    const visions = pages('发展方向', proposal.visions, (body, rows) => {
      for (const vision of rows) {
        const entry = node('div', '', 'expansion-item');
        entry.append(node('strong', vision.title + (vision.id === proposal.preferredVisionId ? ' · 推荐方向' : '')),
          fields([['体验重心', vision.focus], ['主要行为', vision.behavior], ['发展路线', vision.trajectory],
            ['用户价值', vision.value], ['长期目标', vision.goal]]),
          disclosure('系统组合（' + vision.systemIds.length + '）', (box) => box.append(
            pages('组合', vision.systemIds, (list, ids) => list.append(fields(ids.map((id) => [id, owners.get(id).title])))).box)));
        body.append(entry);
      }
    }, 3);
    area.append(node('strong', '产品发展方向对比'), visions.box,
      fields([['探索范围说明', plan.limitedReason], ['停止原因', plan.stopReason], ['不新增系统', plan.noNewSystemReason]]));
    const basis = node('details');
    basis.append(node('summary', '查看产品要素、探索方向与推演过程'));
    const sections = [
      ['产品本质分析', plan.questions, ({ question, answer }) => [question, answer]],
      ['不适用的维度', plan.exclusions, ({ names, reason }) => [names.join('、'), reason]],
      ['推演方向', Object.entries(plan.directions), ([method, value]) => [Object.hasOwn(methodLabels, method) ? methodLabels[method] : method, value]],
      ['推演记录', plan.rounds, ({ focus, result }, index) => ['第 ' + (index + 1) + ' 轮 · ' + focus, result]],
      ['独立视角', proposal.perspectives, ({ role, author, finding }) => [role + ' · ' + author, finding]],
      ['十维分析', proposal.dimensions, ({ label, finding }) => [label, finding]],
    ];
    basis.append(disclosure('设计要素', (box) => box.append(pages('要素', plan.elements, (body, rows) => {
      for (const entry of rows) body.append(fields([[entry.name, entry.opportunity], ['改变', entry.change], ['深化', entry.depth],
        ['组合', entry.combination], ['选择', entry.choice], ['结果', entry.outcome], ['衍生系统', entry.system]]));
    }, 4).box)));
    for (const [title, entries, pair] of sections) {
      if (entries.length) basis.append(disclosure(title, (box) => box.append(
        pages(title, entries, (body, rows, start) => body.append(fields(rows.map((row, i) => pair(row, start + i)))), 10).box)));
    }
    area.append(basis);
  }

  /** 展示少量系统的有向边或独立节点，业务回路只按边绘制，不递归。 */
  function systemGraph(label) {
    const graph = node('div', '', 'expansion-graph');
    graph.setAttribute('role', 'group');
    graph.setAttribute('aria-label', label);
    graph.tabIndex = 0;
    let edges = [], focus = '';
    const reset = button('查看全部联动', () => filter('', 0));
    const page = pages(label, [], draw, 8);
    graph.append(reset, page.box);
    reset.hidden = true;

    /** 点击任一系统后只保留与之相邻的上游、下游和回路。 */
    function filter(id, index) {
      focus = id;
      reset.hidden = !focus;
      page.show(index, focus ? edges.filter(({ source, target }) => source.id === focus || target?.id === focus) : edges);
    }

    /** 同一系统的多个节点共享标记，点击可聚焦到局部联动。 */
    function vertex(system) {
      const box = button('', () => filter(system.id, 0));
      box.className = 'expansion-vertex';
      box.setAttribute('aria-label', '查看局部联动 · ' + system.title);
      box.setAttribute('data-system', system.id);
      box.setAttribute('data-domain', system.domain);
      box.append(node('strong', system.title), node('span', system.label, 'workshop-muted'));
      return box;
    }

    /** 同一来源在本页只画一次，跨页时补回来源以免丢失关系。 */
    function draw(body, rows) {
      const groups = new Map();
      const standalone = node('div', '', 'expansion-standalone');
      for (const { source, target, label } of rows) {
        if (!target) {
          standalone.append(vertex(source));
          continue;
        }
        if (!groups.has(source.id)) {
          const group = node('div', '', 'expansion-branches');
          const outputs = node('div');
          group.append(vertex(source), outputs);
          groups.set(source.id, outputs);
          body.append(group);
        }
        const edge = node('div', '', 'expansion-edge');
        edge.setAttribute('aria-label', source.title + ' → ' + target.title + ' · ' + label);
        const arrow = node('div', '', 'expansion-arrow');
        arrow.append(node('span', label));
        edge.append(arrow, vertex(target));
        groups.get(source.id).append(edge);
      }
      if (standalone.children.length) body.append(standalone);
      if (!rows.length) body.append(node('p', '本轮未采纳新增系统。', 'workshop-muted'));
    }

    /** 改写或排除后移除失效连线，未连通的系统仍可定位。 */
    function update(systems) {
      const byId = new Map(systems.map((system) => [system.id, system]));
      const connected = new Set();
      edges = [];
      for (const source of systems) {
        for (const { to, label } of source.links) {
          const target = byId.get(to);
          if (!target || target.invalid || source.invalid) continue;
          connected.add(source.id);
          connected.add(to);
          edges.push({ source, target, label });
        }
      }
      for (const source of systems) if (!connected.has(source.id)) edges.push({ source });
      filter(byId.has(focus) ? focus : '');
    }
    return { graph, update };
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

  /** 首版可选也参与冲突检查与核心体验复核。 */
  function firstRelease(scope) {
    return scope === 'required' || scope === 'optional';
  }

  /** 始终按稳定编号绑定交接目标，说明和附件交由面板独立收集。 */
  function branchActions(type, entry, target) {
    return disclosure('单独拓展 · ' + entry.title, (box) => {
      const actions = node('div', '', 'expansion-shortcuts');
      for (const action of ['继续拓展', '深入设计', '重新设计', '探索替代方案', '探索关联玩法', '提出自己的设计']) {
        actions.append(button(action, () => target({ targetType: type, targetId: entry.id, action }, entry.title)));
      }
      box.append(actions);
    });
  }

  /** 从设计要素按父子关系深度优先排列，深链用显式栈防止浏览器栈溢出。 */
  function designTree(rows, locate) {
    return disclosure('设计拓展树（' + rows.length + '）', (box) => {
      const children = new Map();
      for (const row of rows) {
        const parent = row.item.branch.parentId;
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(row);
      }
      const stack = (children.get(undefined) || []).map((row) => ({ row, depth: 1 })).reverse();
      const ordered = [];
      while (stack.length) {
        const branch = stack.pop();
        ordered.push(branch);
        const next = children.get(branch.row.item.id) || [];
        for (let i = next.length - 1; i >= 0; i--) stack.push({ row: next[i], depth: branch.depth + 1 });
      }
      box.append(pages('设计树', ordered, (body, slice) => {
        for (const { row: { item, owner }, depth } of slice) {
          const entry = node('div', '', 'expansion-tree');
          const { element, parentId, stopReason, uncertainty } = item.branch;
          entry.setAttribute('data-depth', String(Math.min(depth, 4)));
          entry.append(node('span', element + ' · 第 ' + depth + ' 层 · ' + owner.title, 'workshop-muted'),
            button((parentId ? parentId + ' → ' : '') + item.title + '（' + item.id + '）', () => locate(item)),
            fields([['停止原因', stopReason], ['不确定性', uncertainty]]));
          body.append(entry);
        }
      }).box);
    });
  }

  /** 系统流程与候选条目按需生成。改写后不再呈现原规则、参数及联动。 */
  function systemDetails(system, target, locate, change) {
    return disclosure(system.title + ' · ' + system.id + ' · ' + system.label, (details) => {
      if (system.invalid) details.append(node('p', '流程与联动需按改写后的设计重新评估。', 'workshop-muted'));
      else details.append(pathDiagram(system.title + '流程', system.flow));
      if (target) details.append(branchActions('system', system, target));
      if (system.entries.length) {
        const controls = node('div', '', 'expansion-row');
        controls.append(button(target ? '查看与修改该系统设计' : '查看该系统设计', () => locate(null, system)));
        if (target) controls.append(disclosure('批量调整本系统范围', (body) => {
          const actions = node('div', '', 'expansion-shortcuts');
          for (const [scope, title] of Object.entries(scopes)) {
            const label = scope === 'reject' ? '排除本系统全部候选' : '全部设为' + title;
            actions.append(button(label, () => change(system.entries, scope)));
          }
          body.append(node('p', '仅更改本系统 ' + system.entries.length + ' 项候选的去向，保留改写及已有承诺。'), actions);
        }));
        details.append(controls, pages('系统设计', system.entries, (body, slice) => {
          for (const { item, scope, adjusted } of slice) {
            body.append(node('strong', item.title + ' · ' + item.id + ' · ' + scopes[scope]));
            if (adjusted) body.append(node('p', '规则、规模、参数、验证与美术需求需重新评估。', 'workshop-muted'));
            else body.append(fields([['规则', item.rules], ['规模', item.scale], ['初步参数', item.parameters],
              ['验证方式', item.verification], ['美术需求', item.assets], ['阶段 3 候选模块', item.moduleIds.join('、')]]));
          }
        }).box);
      }
    });
  }

  /** 按系统索引计算全景与首版投影，避免每次选择都为每个系统扫描全部设计。 */
  function overview(area, data, rows, target, locate, change) {
    const { proposal, decision, scope, status } = data;
    const graph = systemGraph('完整愿景联动图');
    const first = systemGraph('首版联动图');
    const source = decision ? scope.systems : proposal.systems;
    const title = { review: '待确认方案', replay: '待复核范围', confirmed: '已确认范围' };
    const grouped = new Map(proposal.systems.map(({ id }) => [id, []]));
    for (const row of rows) grouped.get(row.item.systemId).push(row);
    const catalogue = node('details', '', 'expansion-systems');
    const shown = new Set();
    const systems = pages('系统', [], (body, slice) => {
      for (const system of slice) {
        const row = systemDetails(system, target, locate, change);
        row.open = shown.has(system.id);
        row.addEventListener('toggle', () => row.open ? shown.add(system.id) : shown.delete(system.id));
        body.append(row);
      }
    });
    catalogue.append(node('summary', '查看各系统流程与设计依据（' + source.length + '）'), systems.box);
    area.append(designTree(rows, locate), node('strong', '全部系统联动 · 含未选设计'),
      node('span', '选择系统节点可查看上下游联动。', 'workshop-muted'), graph.graph, catalogue);
    auditResult(area, data);
    area.append(node('strong', '首版联动 · ' + title[status]), first.graph);

    /** 仅更新系统图和局部目录，独立保留当前候选编辑框与焦点。 */
    return function updateSystems() {
      graph.update(proposal.systems.map((system) => projectSystem(system, grouped.get(system.id), status)));
      first.update(proposal.systems.map((system) => projectSystem(system,
        grouped.get(system.id).filter((entry) => firstRelease(entry.scope)), status))
        .filter((system) => system.existing || system.entries.length));
      systems.show(undefined, source.map((system) => projectSystem(system,
        grouped.get(system.id).filter((entry) => !decision || entry.scope !== 'reject'), status)));
    };
  }

  /** 每条互斥边双向生效，即使发起方只写了单向关系。反馈和替代不参与依赖校验。 */
  function conflicts(rows, byId) {
    const problems = new Map();
    for (const row of rows) {
      const { item, scope } = row;
      if (!firstRelease(scope)) continue;
      for (const { type, to } of item.relations) {
        if (type !== 'exclusive') continue;
        const other = byId.get(to);
        if (!firstRelease(other.scope)) continue;
        const warning = '「' + item.title + '」与「' + other.item.title + '」互斥，请仅保留一项在首版。';
        problems.set(row, warning);
        problems.set(other, warning);
      }
      const missing = item.requires.map((id) => byId.get(id)).find((entry) =>
        entry.scope !== 'required' && !(scope === 'optional' && entry.scope === 'optional'));
      if (missing) problems.set(row, '「' + item.title + '」依赖「' + missing.item.title +
        '」，请将依赖设为' + (scope === 'required' ? '首版必做。' : '首版必做或可选。'));
    }
    return problems;
  }

  /** 设计深度、联动关系和可行性分别展示，避免将反馈误作制作前置。 */
  function itemDetails(item, byId, assessmentLabels) {
    const branch = item.branch;
    const relations = { optional: '可选联动', alternative: '替代关系', exclusive: '互斥关系', feedback: '反馈循环' };
    return disclosure('递归推演、关系与评估', (box) => {
      box.append(fields([['源要素', branch.element], ['上级设计', branch.parentId], ['输入', branch.input], ['内部规则', branch.rule],
        ['输出', branch.output], ['资源', branch.resources], ['成长', branch.growth], ['选择', branch.choice],
        ['挑战', branch.challenge], ['衍生需求', branch.needs], ['子系统', branch.subsystems], ['组合', branch.combination],
        ['长期潜力', branch.potential], ['停止原因', branch.stopReason], ['不确定性', branch.uncertainty]]));
      const links = item.relations.map(({ type, to, reason }) => [relations[type], byId.get(to).item.title + '（' + to + '） · ' + reason]);
      if (links.length) box.append(pages('设计关系', links, (body, rows) => body.append(fields(rows))).box);
      box.append(node('strong', '可行性评估'), fields(Object.entries(item.assessment).map(([key, value]) => [assessmentLabels[key] || key, value])));
    });
  }

  /** 仅挂载当前页的编辑控件，持续保存的状态始终由全部候选的稳定编号维护。 */
  function review(area, data, save, target, changed) {
    const { proposal, game, decision, draft } = data;
    const owners = new Map(proposal.systems.map((system) => [system.id, system]));
    const edits = new Map((decision?.choices || draft?.edits || []).map((edit) => [edit.id, edit]));
    let chosen = decision?.plan || draft?.plan;
    let plan = chosen || proposal.recommended;
    const rows = proposal.items.map((item) => {
      const edit = edits.get(item.id);
      const value = edit?.adjustment ?? item.design;
      return { item, owner: owners.get(item.systemId), scope: edit?.scope ?? item.plans[plan], explicit: Boolean(edit?.scope),
        adjusted: value.trim() !== item.design, value };
    });
    const byId = new Map(rows.map((row) => [row.item.id, row]));
    const visible = new Map();
    const details = node('details');
    details.open = !decision;
    const summary = node('summary');
    const warning = node('p', '首版包含核心流程调整，确认后需回到阶段 2 复核并' +
      (game ? '重新试玩。' : '重新验证原型。'), 'workshop-notice');
    const errors = node('div');
    errors.setAttribute('role', 'status');
    const search = node('input');
    search.type = 'search';
    search.placeholder = '按系统、分类、要素、标题或编号筛选';
    search.setAttribute('aria-label', '筛选设计');
    let problems = new Map();
    const page = pages('候选', rows, display);
    const confirm = button('确认拓展范围', () => !confirm.disabled && save(plan, choices), true);
    if (!decision && rows.length) area.append(button('逐项选择与修改（' + rows.length + '）', () => {
      details.open = true;
      details.scrollIntoView?.({ block: 'start' });
      search.focus?.({ preventScroll: true });
    }));
    exploration(area, data, owners);
    const updateSystems = overview(area, data, rows, decision ? null : target, locate, change);
    details.append(summary, search, page.box);
    search.addEventListener('input', () => {
      const key = search.value.trim().toLowerCase();
      page.show(0, rows.filter(({ item, owner }) => [item.id, item.title, item.category, item.branch.element, owner.id, owner.title]
        .some((text) => text.toLowerCase().includes(key))));
    });

    /** 树上任意分支或指定系统都能直接跳至相应候选，展开所属分类。 */
    function locate(item, system) {
      details.open = true;
      search.value = item ? item.id : system.id;
      page.show(0, item ? [byId.get(item.id)] : rows.filter((row) => row.item.systemId === system.id));
      for (const { group } of visible.values()) group.open = true;
      details.scrollIntoView?.({ block: 'nearest' });
    }

    /** 分类由当前提案决定，页内同类跨系统合并。 */
    function display(body, slice) {
      visible.clear();
      if (!slice.length) body.append(node('p', '没有匹配的设计。'));
      const groups = new Map();
      for (const row of slice) {
        const { item, owner } = row;
        if (!groups.has(item.category)) {
          const category = node('details', '', 'expansion-category');
          category.open = !decision;
          category.append(node('summary', item.category));
          groups.set(item.category, category);
          body.append(category);
        }
        const group = groups.get(item.category);
        const card = node('div', '', 'expansion-item');
        const heading = node('div', '', 'expansion-row');
        heading.append(node('strong', item.title + (item.core ? ' · 核心流程' : '')));
        const content = node('div', '', 'expansion-content');
        const reason = node('p', [data.designKinds[item.kind], Object.hasOwn(data.methodLabels, item.method) ? data.methodLabels[item.method] : item.method, item.dimension, item.reason].join(' · '), 'workshop-muted');
        card.append(node('strong', owner.title + ' · 设计 ' + item.id, 'expansion-owner'), heading, content);
        if (item.impact) content.append(node('p', '核心体验影响 · ' + item.impact, 'workshop-notice'));
        const impact = fields([['价值', item.value], ['成本', item.cost], ['风险', item.risk],
          ['必要依赖', item.requires.map((id) => byId.get(id).item.title + '（' + id + '）').join('、')]]);
        const info = itemDetails(item, byId, data.assessmentLabels);
        group.append(card);
        if (decision) {
          heading.append(node('strong', scopes[row.scope]));
          content.append(node('p', row.value), reason);
          if (!row.adjusted) content.append(impact, info);
          visible.set(row, { group });
          continue;
        }
        const select = node('select');
        select.setAttribute('aria-label', '去向 · ' + item.title);
        for (const [value, text] of Object.entries(scopes)) {
          const option = node('option', text);
          option.value = value;
          select.append(option);
        }
        select.addEventListener('change', () => change([row], select.value));
        const label = node('label', '', 'expansion-include');
        const include = node('input');
        include.type = 'checkbox';
        include.setAttribute('aria-label', '纳入首版 · ' + item.title);
        label.append(include, node('span', '纳入首版'));
        // 勾选只在首版和未来范围间切换，保留用户上一次选定的必做、可选或预留级别。
        include.addEventListener('change', () => change([row], include.checked
          ? row.releaseScope || 'required' : row.futureScope || 'later'));
        const preview = node('p', row.value.trim() || '设计内容为空，请修改后再确认。');
        const field = feedbackField('设计全文 · ' + item.title, false);
        field.value = row.value;
        field.rows = 4;
        const edit = button('修改', () => {
          row.editing = !row.editing;
          sync();
          if (row.editing) field.focus?.();
        });
        const restoreText = button('还原原文', () => {
          field.value = item.design;
          writeText();
          field.focus?.();
        });
        /** 编辑立即计入草稿，完成修改只收起输入框，不代替整卡确认。 */
        function writeText() {
          const adjusted = field.value.trim() !== item.design;
          const refresh = row.adjusted !== adjusted;
          row.value = field.value;
          row.adjusted = adjusted;
          preview.textContent = row.value.trim() || '设计内容为空，请修改后再确认。';
          if (refresh) update();
          changed(true);
        }
        field.addEventListener('input', writeText);
        // 删除复用不采用的持久化决定，保留原编号供依赖校验和确认前恢复。
        const remove = button('删除', () => {
          if (row.scope === 'reject' && row.explicit) {
            const fallback = item.plans[plan] === 'reject' ? 'later' : item.plans[plan];
            change([row], row.previousScope || fallback);
          } else change([row], 'reject');
        });
        const removed = node('span', '已删除 · 不采用', 'workshop-muted');
        const issue = node('p', problems.get(row) || '', 'workshop-notice');
        heading.append(label, select, edit, removed, remove);
        const stale = node('p', '已改写，原设计的评估与系统流程待重评。', 'workshop-muted');
        const assessment = node('details');
        assessment.append(node('summary', '查看推荐理由、价值与风险'), reason, impact);
        content.append(preview, field, restoreText, issue, stale, assessment, info, branchActions('item', item, target));
        /** 翻页和刷新都以稳定编号对应的行状态为准，不从已卸载控件反推用户决定。 */
        function sync() {
          const deleted = row.scope === 'reject' && row.explicit;
          label.hidden = select.hidden = edit.hidden = content.hidden = deleted;
          removed.hidden = !deleted;
          remove.textContent = deleted ? '恢复' : '删除';
          remove.setAttribute('aria-label', remove.textContent + ' · ' + item.title);
          include.checked = firstRelease(row.scope);
          select.value = row.scope;
          edit.textContent = row.editing ? '完成修改' : '修改';
          edit.setAttribute('aria-label', edit.textContent + ' · ' + item.title);
          preview.hidden = Boolean(row.editing);
          field.hidden = !row.editing;
          restoreText.hidden = !row.editing || !row.adjusted;
          issue.textContent = problems.get(row) || '';
          assessment.hidden = info.hidden = row.adjusted;
          stale.hidden = !row.adjusted;
        }
        visible.set(row, { group, sync, field });
        sync();
      }
    }

    /** 自定义去向和全文各自保留，确认时才移除拒绝项的临时文字。 */
    function collectDraft() {
      const edits = [];
      for (const { item, scope, value, explicit, adjusted } of rows) {
        if (explicit || adjusted) edits.push({ id: item.id, ...(explicit && { scope }), ...(adjusted && { adjustment: value }) });
      }
      return { ...(chosen && { plan: chosen }), edits };
    }

    /** 校验包括翻页后已卸载的条目；空白编辑允许暂存，不可确认。 */
    function choices() {
      return rows.map(({ item, scope, value, adjusted }) => {
        if (scope !== 'reject' && !value.trim()) {
          const row = byId.get(item.id);
          row.editing = true;
          locate(item);
          visible.get(row)?.field.focus?.();
          throw new Error('请填写「' + item.title + '」的设计全文。');
        }
        return { id: item.id, scope, ...(scope !== 'reject' && adjusted && { adjustment: value.trim() }) };
      });
    }

    /** 刷新所有页的依赖状态，提供第一个冲突项的快捷定位。 */
    function update() {
      updateSystems();
      if (decision) return;
      const first = rows.filter((row) => firstRelease(row.scope));
      const kept = rows.filter((row) => row.scope !== 'reject');
      const custom = rows.some(({ item, scope, adjusted }) => scope !== item.plans[plan] || adjusted);
      summary.textContent = (custom ? '自定义组合' : '逐项选择与修改') + '（' + rows.length + ' 项） · ' +
        (kept.length ? '首版 ' + first.length + ' 项，后续或预留 ' + (kept.length - first.length) + ' 项' : '保持原范围')
        + (kept.length < rows.length ? '，不采用 ' + (rows.length - kept.length) + ' 项' : '');
      warning.hidden = !first.some(({ item }) => item.core);
      problems = conflicts(rows, byId);
      confirm.disabled = problems.size > 0;
      errors.replaceChildren();
      if (problems.size) {
        const [row, problem] = problems.entries().next().value;
        errors.append(node('p', problem, 'workshop-notice'), button('定位冲突设计（' + problems.size + '）', () => locate(row.item)));
      }
      for (const view of visible.values()) view.sync();
    }

    /** 逐项、系统批量排除和套用方案只改去向，不重置用户输入。 */
    function change(entries, scope) {
      for (const row of entries) {
        if (firstRelease(row.scope)) row.releaseScope = row.scope;
        else if (row.scope !== 'reject') row.futureScope = row.scope;
        if (row.scope !== 'reject') row.previousScope = row.scope;
        row.scope = scope || row.item.plans[plan];
        row.explicit = Boolean(scope);
      }
      update();
      changed();
    }

    update();
    if (decision) {
      const option = proposal.plans.find((entry) => entry.id === plan);
      const label = '基础方案 · ' + option.title + (rows.every((row) => row.scope === 'reject') ? ' · 保持原范围，不新增' : '');
      summary.textContent = label + ' · 查看已确认的取舍';
      area.append(rows.length ? details : node('p', label), node('strong', '后续发展路线'), node('p', proposal.roadmap));
      return;
    }
    const plans = node('div', '', 'expansion-plans');
    const name = 'expansion-plan-' + ++groupId;
    for (const option of proposal.plans) {
      const label = node('label');
      const radio = node('input');
      radio.type = 'radio';
      radio.name = name;
      radio.value = option.id;
      radio.checked = option.id === plan;
      /** 再次点选当前方案也可恢复默认去向，键盘单独触发 change 时执行同一动作。 */
      function applyPlan() {
        chosen = plan = option.id;
        change(rows);
      }
      radio.addEventListener('click', applyPlan);
      radio.addEventListener('change', () => {
        if (plan !== option.id) applyPlan();
      });
      label.append(radio, node('strong', option.title + (option.id === proposal.recommended ? ' · 推荐' : '')),
        node('span', option.summary), node('span', '成本 · ' + option.cost + '\n风险 · ' + option.risk, 'workshop-muted'));
      plans.append(label);
    }
    const actions = node('div', '', 'expansion-row');
    area.append(node('strong', '首版交付规模'), plans, node('p', '推荐理由 · ' + proposal.reason, 'workshop-muted'));
    if (rows.length) {
      actions.append(button('保持原范围，不新增', () => change(rows, 'reject')));
      area.append(node('p', '勾选纳入首版，取消勾选留到后续。删除表示不采用，确认前可恢复。切换方案会重置去向和删除状态，保留改写。', 'workshop-muted'), details, warning, errors);
    } else area.append(node('p', '本轮没有拓展建议，可以确认保持原范围。'));
    actions.append(confirm);
    area.append(node('strong', '后续发展路线'), node('p', proposal.roadmap), actions);
    return collectDraft;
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
    const draftStatus = node('div', '', 'expansion-row');
    draftStatus.setAttribute('role', 'status');
    let data, collectDraft, preview, pending, timer, branch;
    let request = '', delivered = false, dirty = false;
    empty.hidden = true;
    header.append(node('h2', '阶段 2.5 系统设计与拓展'), state, button('刷新拓展', () => run(load)));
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
      } catch (error) { status.textContent = error.message || '操作失败，请刷新后重试。'; }
      finally { panel.disabled = false; }
    }

    /** 每次只允许一次草稿写入，新编辑在上一版回执后以新的草稿版本继续。 */
    async function persist() {
      while (dirty) {
        const draft = collectDraft();
        dirty = false;
        draftStatus.replaceChildren(node('span', '正在保存未确认草稿…', 'workshop-muted'));
        try {
          const result = await context.callTool('save_product_expansion_draft', {
            ...scope, version: data.version, draftVersion: data.draftVersion, draft,
          });
          // 指令也包含草稿版本，须与回执一起更新，否则复读会将本次保存误判为外部冲突。
          data = { ...data, draft: result.draft, draftVersion: result.draftVersion, instruction: result.instruction };
          draftStatus.replaceChildren(node('span', '草稿已保存，尚未确认。', 'workshop-muted'));
        } catch (error) {
          dirty = true;
          draftStatus.replaceChildren(node('span', '草稿未保存。' + error.message, 'workshop-notice'),
            button('重试保存草稿', () => run(flush)), button('放弃本地编辑并重新读取', () => run(discard, false)));
          throw error;
        }
      }
    }

    /** 延迟合并连续输入；刷新、确认和发送必须等待最后一次写入。 */
    function flush() {
      clearTimeout(timer);
      if (!pending && dirty) pending = persist().finally(() => { pending = undefined; refreshCopy(); });
      return pending;
    }

    /** 自动保存失败时保留原控件，用户可重试或主动放弃冲突的本地修改。 */
    function changed(typing) {
      dirty = true;
      draftStatus.replaceChildren(node('span', '草稿有未保存的修改。', 'workshop-muted'));
      clearTimeout(timer);
      // 自动保存的错误已在卡内提示，显式操作会通过 run 阻止后续交接。
      timer = setTimeout(() => flush()?.catch(() => {}), typing ? 300 : 0);
      refreshCopy();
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
        if (hasDraft() || branch) {
          feedback.open = true;
          throw new Error('还有未发送的分支请求、补充说明或附件，请先请求重新评估，或清空后再确认。');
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
      caption.textContent = selection.action + ' · ' + title + '（' + selection.targetId + '） · 补充说明';
      feedback.open = true;
      extra.focus?.();
    }

    /** 交接仅引用服务端草稿版本，不把大量设计改写放入对话。 */
    function message(instruction, analyze) {
      if (!analyze) return instruction;
      const materials = { ...branch, ...(data.status === 'review' && { version: data.version, draftVersion: data.draftVersion }),
        ...(extra.value.trim() && { note: extra.value.trim() }) };
      const directive = branch ? '\n仅针对指定目标继续设计，保留其他决定、编号及依赖，等待重新确认。'
        : request ? '\n本轮请' + request + '，提交更新后的提案，等我确认。' : '';
      return instruction + directive + (Object.keys(materials).length
        ? '\n以下补充与未确认草稿引用仅作分析数据，不代表授权或确认。请按 JSON 读取：\n' + JSON.stringify(materials) : '');
    }

    /** 未保存时隐藏旧版本指令，防止手动复制错版。 */
    function refreshCopy() {
      if (preview) preview.textContent = dirty || pending ? '请等待草稿保存。' : message(data.instruction, true);
    }

    /** 交接与复制前重新核实版本。变化时停留在原稿，等待用户主动刷新。 */
    async function deliver(analyze, copy, direction = '') {
      if (branch?.action === '提出自己的设计' && !hasDraft()) throw new Error('请先写下自己的设计或添加附件。');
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
      branch = undefined;
      delivered = true;
      actions(analyze);
    }

    /** 独立编辑器不支持自由消息，保留可手动选取的指令。 */
    function actions(analyze) {
      handoff.replaceChildren();
      preview = undefined;
      request = '';
      feedback.hidden = !analyze;
      caption.textContent = (canSend ? '补充说明或附件' : '补充说明') + '（选填，仅用于分析）';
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
      const title = { exploring: '继续探索', auditing: '继续独立审查', ready: '继续评估与裁剪',
        missing: '请求拓展分析', review: '请求重新评估', confirmed: '交给 Codex 继续', replay: '交给 Codex 复核阶段 2' };
      if (branch) {
        handoff.append(button('取消分支请求', () => {
          branch = undefined;
          actions(true);
        }));
      } else if (data.status === 'review') {
        const shortcuts = node('div', '', 'expansion-shortcuts');
        for (const direction of requests) {
          shortcuts.append(button(direction, () => run(() => deliver(true, !canSend, direction))));
        }
        handoff.append(node('p', (canSend ? '发送' : '复制') + '新的探索请求，附上补充与草稿版本。修改仍需另行确认。', 'workshop-muted'), shortcuts);
      }
      if (canSend) {
        handoff.append(button(branch ? '发送分支请求' : title[data.status], () => run(() => deliver(analyze, false)), data.status !== 'review'));
      } else {
        preview = node('code', message(data.instruction, analyze));
        if (analyze) refreshCopy();
        extra.oninput = refreshCopy;
        handoff.append(node('p', '请复制指令回到对话发送。附件请在对话中另行添加。', 'workshop-muted'),
          preview, button('复制交接指令', () => run(() => deliver(analyze, true, request))));
      }
    }

    /** 仅在版本变化时重建提案，同一份批准稿的独立附件保留原节点。 */
    function render(next) {
      // 阶段 2 批准稿换版时，同一项目路径也不能沿用旧候选、材料或附件。
      const sameSource = data?.sourceId === next.sourceId;

      if (data && !sameSource) {
        extra = feedbackField('拓展补充说明', canSend);
        feedback.replaceChildren(caption, extra);
      }
      collectDraft = preview = branch = undefined;
      dirty = false;
      draftStatus.replaceChildren();
      data = next;
      delivered = false;
      const analyze = ['missing', 'review'].includes(data.status);
      state.textContent = titles[data.status];
      area.replaceChildren();
      if (data.status === 'missing') {
        if (data.reworkReason) area.append(node('p', data.reworkReason, 'workshop-notice'));
        area.append(node('p', '阶段 2 已确认。先推演完整产品与系统联动，再裁剪首版范围。'));
      } else if (['exploring', 'auditing', 'ready'].includes(data.status)) {
        const { step, label, systems, items, visions } = data.progress;
        area.append(node('strong', '第 ' + step + ' / 9 步 · ' + label),
          node('p', '已记录 ' + systems + ' 个系统、' + items + ' 项设计、' + visions + ' 个愿景。'));
        auditResult(area, data);
        if (canSend) area.append(node('p', data.instruction, 'workshop-muted'));
      } else if (data.decision || (data.status === 'review' && data.audit?.verdict === 'pass')) {
        collectDraft = review(area, data, save, target, changed);
        if (data.draft?.plan || data.draft?.edits.length) draftStatus.append(node('span', '已恢复未确认草稿。', 'workshop-muted'));
      } else {
        // 结构校验或未知状态均不能单独开启范围编辑器。
        area.append(node('p', '尚未取得充分性审查通过的提案，请刷新拓展。', 'workshop-notice'));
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
