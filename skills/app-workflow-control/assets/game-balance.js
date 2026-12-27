(() => {
  'use strict';

  /** 卡片的固定控件和数据视图。 */
  const elements = Object.fromEntries(['title', 'source', 'status', 'content', 'charts', 'stage', 'stage-detail',
    'axis-label', 'axis-description', 'metric-editors', 'parameters', 'stage-scenarios', 'columns',
    'export-path', 'baseline-mode', 'undo', 'save-model', 'export', 'rows', 'rows-previous', 'rows-next', 'rows-range',
    'model-details', 'model-editor', 'stage-comparison', 'scenario-comparison', 'experience', 'experience-metric',
    'experience-scenario', 'experience-reference', 'experience-rule', 'experience-head', 'experience-rows']
    .map((id) => [id, document.getElementById(id)]));
  const pending = new Map();
  const charts = [];
  /** 拖动的数值边界与制作模型保持一致，精确输入仍由求值器校验。 */
  const maximumOverride = 1_000_000_000;
  const dragPreviewDelay = 32;
  let sequence = 0;
  let generation = 0;
  let snapshot;
  let model;
  let candidate;
  let selected = 0;
  let history = [];
  let valid = false;
  let busy = false;
  let drag = null;
  let metricControls = new Map();
  let modelEditor;
  let modelEditorKey;
  let statusError = false;

  /** 模型中策略指标由项目共享，表达式指标按情景分别求值。 */
  function sharedMetrics() { return model.metrics.filter((metric) => metric.strategy); }

  /** 项目定义的情景指标只读取计算结果，不直接接受单点覆盖。 */
  function scenarioMetrics() { return model.metrics.filter((metric) => !metric.strategy); }

  /** 单纯折叠表单时保留草稿，已应用模型变化后才重新同步。 */
  function syncModelEditor(force = false) {
    const key = JSON.stringify(model);
    if (!force && key === modelEditorKey) return;
    modelEditorKey = key;
    modelEditor?.setModel(model, { gddOptions: snapshot.gddOptions ?? [],
      inferredDefaults: snapshot.inferredDefaults ?? [], preserveDescription: !force });
  }

  /** 数值工具可等待一分钟，宿主初始化仍使用原回执时限。 */
  function request(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timeout = window.setTimeout(() => {
        pending.delete(id);
        reject(new Error('请求超时，请重试。'));
      }, method === 'tools/call' ? 60000 : 30000);
      pending.set(id, { resolve, reject, timeout });
      window.workshopCardClient?.trackAction?.(id, method, params);
      window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
    });
  }

  /** 提取工具返回的结构化数据并保留服务端错误说明。 */
  async function callTool(name, args) {
    const result = await request('tools/call', { name, arguments: args });
    if (result?.isError) throw new Error(result.content?.find((item) => item.type === 'text')?.text || '操作失败。');
    if (!result?.structuredContent) throw new Error('服务返回的数据无法读取。');
    return result.structuredContent;
  }

  /** 统一反馈当前数据是否可导出。 */
  function status(message, error = false) {
    statusError = error;
    elements.status.textContent = message;
    elements.status.classList.toggle('error', error);
    const editing = elements['model-details'].open;
    elements.export.disabled = !valid || busy || Boolean(drag) || editing || snapshot?.modelRevision === 'missing';
    elements['save-model'].disabled = !valid || busy || Boolean(drag) || editing;
    elements.undo.disabled = history.length === 0 || busy || Boolean(drag) || editing;
    if (model) updateDetailNavigation();
  }

  /** 对一个草稿操作保存撤销点，并使旧计算结果立即失效。 */
  function edit(change, calculated = null) {
    if (!model || busy || drag || elements['model-details'].open) return;
    const before = structuredClone(model);
    change();
    if (JSON.stringify(before) === JSON.stringify(model)) {
      if (!valid) void preview();
      return;
    }
    // 图表点按和取消拖动都不改变模型，只在产生撤销点时保护草稿。
    window.workshopCardClient?.markEditing?.();
    history.push({ model: before, structural: false });
    if (history.length > 100) history.shift();
    if (calculated) {
      candidate = calculated;
      valid = true;
      render();
      status('已保存当前节点的单点覆盖，可撤销或导出。');
    } else void preview();
  }

  /** 每次操作拥有独立序号，旧请求返回时不得覆盖新草稿。 */
  async function preview() {
    const revision = ++generation;
    valid = false;
    renderExperience();
    status('正在计算候选，图表暂时显示上一次有效结果。');
    try {
      const result = await callTool('preview_game_balance', { token: snapshot.token, model: structuredClone(model) });
      if (revision !== generation) return;
      candidate = result.candidate;
      valid = true;
      render();
      status('候选已计算，可继续调整或导出。');
    } catch (error) {
      if (revision !== generation) return;
      status(`计算失败，图表显示上一次有效结果。${error.message}`, true);
    }
  }

  /** 只在载入新模型时创建控件，异步预览不能覆盖其他正在编辑的输入。 */
  function setupControls() {
    elements.stage.replaceChildren();
    model.axis.points.forEach((stage, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = `${stage.label} · ${stage.value}${model.axis.unit ? ` ${model.axis.unit}` : ''}`;
      elements.stage.append(option);
    });
    elements['axis-label'].textContent = model.axis.label;
    elements['axis-description'].textContent = `横轴 ${model.axis.label}${model.axis.unit ? `（${model.axis.unit}）` : ''}，按数值间距显示。`;
    elements['metric-editors'].replaceChildren();
    metricControls = new Map();
    for (const metric of sharedMetrics()) {
      const section = document.createElement('div');
      const editor = document.createElement('div');
      editor.className = 'editor';
      const label = document.createElement('label');
      label.textContent = `${metric.label}${metric.unit ? `（${metric.unit}）` : ''}单点值`;
      const input = document.createElement('input');
      input.id = `metric-${metric.id}`;
      input.type = 'number';
      input.step = 'any';
      if (metric.min !== undefined) input.min = String(metric.min);
      if (metric.max !== undefined) input.max = String(metric.max);
      const button = document.createElement('button');
      button.type = 'button';
      button.id = `restore-${metric.id}`;
      button.textContent = '恢复计算值';
      const description = document.createElement('p');
      description.className = 'muted rule';
      input.addEventListener('change', () => changeOverride(metric.id));
      button.addEventListener('click', () => { input.value = ''; changeOverride(metric.id); });
      label.append(input);
      editor.append(label, button);
      section.append(editor, description);
      elements['metric-editors'].append(section);
      metricControls.set(metric.id, { input, button, description });
    }
    elements.parameters.replaceChildren();
    for (const [name, value] of Object.entries(model.parameters)) {
      const label = document.createElement('label');
      label.textContent = model.authoring?.parameterLabels?.[name] || name;
      const input = document.createElement('input');
      input.type = 'number';
      input.step = 'any';
      input.value = String(value);
      input.addEventListener('change', () => {
        const value = input.value.trim() === '' ? NaN : input.valueAsNumber;
        if (!Number.isFinite(value)) {
          input.value = String(model.parameters[name]);
          status(`变量 ${label.textContent} 需要有效数字，已恢复上次输入。`, true);
          return;
        }
        edit(() => { model.parameters[name] = value; });
      });
      label.append(input);
      elements.parameters.append(label);
    }
    if (!Object.keys(model.parameters).length) elements.parameters.textContent = '当前模型没有公式变量。';
  }

  /** 切换节点或撤销后，从当前草稿恢复精确的覆盖输入。 */
  function syncSelectedStage() {
    elements.stage.value = String(selected);
    const stageId = model.axis.points[selected].id;
    for (const metric of sharedMetrics()) {
      const overrides = metric.strategy.overrides;
      metricControls.get(metric.id).input.value = overrides && Object.hasOwn(overrides, stageId) ? String(overrides[stageId]) : '';
    }
  }

  /** 追溯点选节点实际匹配到的公式、常量或关键点策略。 */
  function ruleText(curve, stage) {
    const rule = curve.kind === 'segments'
      ? curve.segments.find(({ from, to }) => from <= stage && stage <= to).strategy
      : curve;
    if (rule.kind === 'formula') return `公式 ${rule.expression}`;
    if (rule.kind === 'constant') return `常量 ${rule.value}`;
    return rule.interpolation === 'linear' ? '关键点线性插值' : '关键点阶梯插值';
  }

  /** 所有点选入口共享一个横轴节点游标。 */
  function selectStage(index) {
    if (busy || drag || elements['model-details'].open) return;
    selected = index;
    syncSelectedStage();
    render();
  }

  /** 对浮点显示进行限制，计算始终使用原始数值。 */
  function format(value) {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return value.toLocaleString('zh-CN', { maximumFractionDigits: 10 });
  }

  /** 按情景标识取得与节点顺序一致的结果。 */
  function scenario(result, id) {
    return result.scenarios.find((entry) => entry.id === id)?.rows || [];
  }

  /** 临时预览与已提交草稿分开保存，取消手势可以立即恢复整组图表。 */
  function displayedCandidate() {
    return drag?.candidate ?? candidate;
  }

  /** 观察对象仅属于视图。重建结构时按稳定标识保留选择，已删除的项回到首项。 */
  function setupExperienceSelect(control, entries) {
    const selection = control.value;
    control.replaceChildren();
    for (const entry of entries) {
      const option = document.createElement('option');
      option.value = entry.id;
      option.textContent = `${entry.label}${entry.unit ? `（${entry.unit}）` : ''} · ${entry.id}`;
      control.append(option);
    }
    control.value = entries.some(({ id }) => id === selection) ? selection : entries[0].id;
  }

  /** 按求值器的精度把结果转换为整数再相减，避免小数尾差被误读为变化。 */
  function experienceDelta(value, reference, metric) {
    if (!Number.isFinite(value) || !Number.isFinite(reference)) return '—';
    const factor = 10 ** (metric.precision ?? 0);
    const delta = (Math.round(value * factor) - Math.round(reference * factor)) / factor;
    if (!delta) return '不变';
    return `${delta > 0 ? '+' : ''}${format(delta)}${metric.unit ? ` ${metric.unit}` : ''}`;
  }

  /** 只比较同一已配置指标，复用预览快照的可见值，不推测游戏公式或把隐藏值当作零。 */
  function renderExperience() {
    if (!model || !elements.experience.open) return;
    const head = elements['experience-head'];
    const rows = elements['experience-rows'];
    head.replaceChildren();
    rows.replaceChildren();
    if (!valid) {
      elements['experience-rule'].textContent = '当前草稿尚无有效计算结果，请等待预览或修正输入。';
      return;
    }
    const metric = model.metrics.find(({ id }) => id === elements['experience-metric'].value);
    const display = displayedCandidate();
    const compare = !metric.strategy && model.scenarios.length > 1;
    const reference = elements['experience-scenario'].value;
    elements['experience-reference'].hidden = !compare;
    const rule = metric.strategy ? ruleText(metric.strategy, selected + 1)
      : `公式 ${metric.expression}${metric.visibleWhen ? ` · 显示条件 ${metric.visibleWhen}` : ''}`;
    const point = display.points[selected];
    const override = point.metrics[metric.id]?.override;
    elements['experience-rule'].textContent = `${point.label} · ${metric.label} · ${rule}`
      + (Number.isFinite(override) ? ` · 单点覆盖 ${format(override)}` : '')
      + ` · 小数位 ${metric.precision ?? 0}`;
    const baseline = snapshot.baselineMode === 'structure' ? '无覆盖参考'
      : snapshot.baselineMode === 'candidate' ? '候选参考' : '已保存基线';
    const titles = ['情景', '候选', baseline, '较基线', display.points[selected - 1]?.label ?? '无上一节点', '较上一节点'];
    if (compare) titles.push('较参照情景');
    for (const title of titles) {
      const cell = document.createElement('th');
      cell.textContent = title;
      head.append(cell);
    }
    /** 共享指标在所有情景下相同，只展示一次。情景结果按标识匹配基线。 */
    function read(result, id, index) {
      return metric.strategy ? result.points[index]?.metrics[metric.id]?.value
        : scenario(result, id)[index]?.values[metric.id];
    }
    /** 零是有效结果，未满足显示条件的空值不能与零混用。 */
    function quantity(value) {
      if (value === null) return '未显示';
      return Number.isFinite(value) ? `${format(value)}${metric.unit ? ` ${metric.unit}` : ''}` : '—';
    }
    const referenceValue = compare ? read(display, reference, selected) : undefined;
    for (const entry of metric.strategy ? [{ label: '共享' }] : model.scenarios) {
      const value = read(display, entry.id, selected);
      const base = read(snapshot.baseline, entry.id, selected);
      const previous = read(display, entry.id, selected - 1);
      const values = [entry.label, quantity(value), quantity(base), experienceDelta(value, base, metric),
        quantity(previous), experienceDelta(value, previous, metric)];
      if (compare) values.push(entry.id === reference ? '参照' : experienceDelta(value, referenceValue, metric));
      const row = document.createElement('tr');
      for (const text of values) {
        const cell = document.createElement('td');
        cell.textContent = text;
        row.append(cell);
      }
      rows.append(row);
    }
  }

  /** 绘制全范围曲线并保留每个节点的可选位置。 */
  function drawChart(item) {
    const canvas = item.canvas;
    const width = Math.max(canvas.clientWidth, 100);
    const height = 190;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const context = canvas.getContext('2d');
    context.scale(ratio, ratio);
    const left = 48;
    const right = width - 14;
    const top = 12;
    const bottom = height - 28;
    const series = item.series();
    const numbers = series.flatMap((entry) => entry.values.filter(Number.isFinite));
    const ceiling = Math.max(0, ...numbers);
    const floor = Math.min(0, ...numbers);
    const draggingThisChart = drag?.item === item;
    const padding = Math.max((ceiling - floor) * 0.2, 0.001);
    const min = draggingThisChart ? drag.scale.min : Math.max(-maximumOverride, floor - padding);
    const max = draggingThisChart ? drag.scale.max : Math.min(maximumOverride, ceiling + padding);
    const points = model.axis.points;
    const first = points[0].value;
    const span = points.at(-1).value - first;
    const x = (index) => left + (right - left) * (span ? (points[index].value - first) / span : 0.5);
    const y = (value) => bottom - (bottom - top) * (value - min) / (max - min);
    item.plot = { width, height, top, bottom, min, max, x, y };
    context.strokeStyle = '#858c96';
    context.lineWidth = 1;
    context.setLineDash([]);
    context.beginPath(); context.moveTo(left, top); context.lineTo(left, bottom); context.lineTo(right, bottom); context.stroke();
    context.fillStyle = '#858c96';
    context.font = '11px sans-serif';
    context.textAlign = 'right'; context.fillText(format(max), left - 5, top + 5); context.fillText(format(min), left - 5, bottom);
    context.textAlign = 'left'; context.fillText(points[0].label, left, height - 7);
    if (points.length > 1) {
      context.textAlign = 'right'; context.fillText(points.at(-1).label, right, height - 7);
    }
    context.beginPath(); context.moveTo(x(selected), top); context.lineTo(x(selected), bottom); context.stroke();
    for (const entry of series) {
      const values = entry.values;
      // 当前点跟随指针立即绘制，其余曲线使用最近一次完整计算结果。
      if (draggingThisChart && !entry.baseline) values[drag.index] = drag.value;
      context.strokeStyle = entry.color;
      context.fillStyle = entry.color;
      context.lineWidth = entry.baseline ? 1.5 : 2;
      context.setLineDash(entry.baseline ? [5, 4] : []);
      context.beginPath();
      let drawing = false;
      values.forEach((value, index) => {
        if (!Number.isFinite(value)) { drawing = false; return; }
        if (!drawing) context.moveTo(x(index), y(value));
        else context.lineTo(x(index), y(value));
        drawing = true;
      });
      context.stroke();
      // 首领时间通常只有少数离散点，必须绘制圆点才能看到单独的结果。
      values.forEach((value, index) => {
        if (!Number.isFinite(value)) return;
        const radius = draggingThisChart && !entry.baseline && index === drag.index ? 6 : (index === selected ? 3.5 : 2.3);
        context.beginPath(); context.arc(x(index), y(value), radius, 0, Math.PI * 2); context.fill();
      });
    }
  }

  /** 将宿主屏幕坐标换算为画布坐标，同时支持高像素密度与缩放。 */
  function chartPosition(item, event) {
    const rect = item.canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * item.plot.width / rect.width,
      y: (event.clientY - rect.top) * item.plot.height / rect.height };
  }

  /** 点击图表空白仍可按横轴选关，只有命中候选点才开始拖动。 */
  function chartStage(item, x) {
    let nearest = 0;
    let distance = Infinity;
    model.axis.points.forEach((point, index) => {
      const gap = Math.abs(item.plot.x(index) - x);
      if (gap < distance) { distance = gap; nearest = index; }
    });
    return nearest;
  }

  /** 候选点密集时按二维距离选最近点，横轴之后固定为该关。 */
  function hitStage(item, position, pointerType) {
    const radius = pointerType === 'touch' ? 18 : 12;
    let nearest = null;
    let distance = radius;
    candidate.points.forEach((point, index) => {
      const gap = Math.hypot(item.plot.x(index) - position.x, item.plot.y(point.metrics[item.key].value) - position.y);
      if (gap < distance) { distance = gap; nearest = index; }
    });
    return nearest;
  }

  /** 一个手势只保留一个在途请求，未发送的坐标由最新位置替代。 */
  function scheduleDragPreview(gesture) {
    if (gesture.inFlight || gesture.timer !== null || gesture.requested === gesture.value) return;
    gesture.timer = window.setTimeout(() => {
      gesture.timer = null;
      void previewDrag(gesture);
    }, dragPreviewDelay);
  }

  /** 所有情景共用现有求值器，释放或取消后丢弃在途临时结果。 */
  async function previewDrag(gesture) {
    if (drag !== gesture) return;
    const value = gesture.value;
    gesture.requested = value;
    gesture.inFlight = true;
    try {
      const draft = structuredClone(model);
      if (value !== gesture.startValue) setOverride(draft, gesture.item.key, gesture.stageId, value);
      const result = value === gesture.startValue ? { candidate }
        : await callTool('preview_game_balance', { token: snapshot.token, model: draft });
      if (drag !== gesture) return;
      gesture.candidate = result.candidate;
      gesture.previewValue = value;
      render();
      status(value === gesture.value ? '情景已更新，松手保留当前节点。' : '正在更新玩家情景。');
    } catch (error) {
      if (drag === gesture && value === gesture.value) status(`拖动预览失败。${error.message}`, true);
    } finally {
      gesture.inFlight = false;
      if (drag === gesture) scheduleDragPreview(gesture);
    }
  }

  /** 按下时冻结纵轴，避免缩放随结果变化而让同一手势跳值。 */
  function startDrag(item, event) {
    if (busy || drag || elements['model-details'].open || event.button !== 0) return;
    const active = item.canvas.getRootNode().activeElement;
    if (active?.tagName === 'INPUT') active.blur();
    const position = chartPosition(item, event);
    const index = valid ? hitStage(item, position, event.pointerType) : null;
    selectStage(index ?? chartStage(item, position.x));
    if (index === null) return;
    event.preventDefault();
    item.canvas.setPointerCapture(event.pointerId);
    const value = candidate.points[index].metrics[item.key].value;
    drag = { item, index, stageId: model.axis.points[index].id, pointerId: event.pointerId,
      startY: position.y, startValue: value, scale: item.plot, value, requested: value,
      moved: false, timer: null, inFlight: false, candidate: null, previewValue: null };
    item.canvas.dataset.dragging = 'true';
    setDragControls(true);
    status('上下拖动调整当前节点，按 Esc 取消。');
  }

  /** 拖动使用项目指标指定的精度和取值范围。 */
  function moveDrag(item, event) {
    if (drag?.item !== item || drag.pointerId !== event.pointerId) return;
    const { y } = chartPosition(item, event);
    const dy = drag.startY - y;
    if (!drag.moved && Math.abs(dy) < 4) return;
    drag.moved = true;
    const { min, max, top, bottom } = drag.scale;
    const metric = model.metrics.find((entry) => entry.id === item.key);
    const precision = metric.precision ?? 0;
    const raw = drag.startValue + dy * (max - min) / (bottom - top);
    const factor = 10 ** precision;
    // 向可表示值内部取边界，并采用求值器相同的舍入规则。
    const lower = Math.ceil((metric.min ?? -maximumOverride) * factor);
    const upper = Math.floor((metric.max ?? maximumOverride) * factor);
    const value = Math.min(upper, Math.max(lower, Math.round(raw * factor))) / factor || 0;
    if (drag.value === value) return;
    drag.value = value;
    metricControls.get(item.key).input.value = String(value);
    drawChart(item);
    status('正在更新玩家情景。');
    scheduleDragPreview(drag);
  }

  /** 拖动期间锁住其他编辑入口，避免精确输入与指针同时写草稿。 */
  function setDragControls(disabled) {
    for (const control of elements.content.querySelectorAll('.layout input, .layout select, .layout button')) {
      control.disabled = disabled;
    }
  }

  /** 松手至多提交一个节点和一个撤销点。取消、点按或回到起点均不改草稿。 */
  function finishDrag(gesture, commit) {
    if (drag !== gesture) return;
    drag = null;
    if (gesture.timer !== null) window.clearTimeout(gesture.timer);
    const { item, pointerId, stageId, startValue, value } = gesture;
    delete item.canvas.dataset.dragging;
    if (item.canvas.hasPointerCapture(pointerId)) item.canvas.releasePointerCapture(pointerId);
    setDragControls(false);
    if (commit && gesture.moved && startValue !== value) {
      edit(() => setOverride(model, item.key, stageId, value), gesture.previewValue === value ? gesture.candidate : null);
      syncSelectedStage();
      return;
    }
    syncSelectedStage();
    render();
    status(commit ? '未改动当前节点的数值。' : '已取消单点拖动。');
  }

  /** 可编辑图接管指针手势，其余图仍通过点击定位节点。 */
  function bindChart(item) {
    const { canvas } = item;
    if (!item.key) {
      canvas.addEventListener('click', (event) => selectStage(chartStage(item, chartPosition(item, event).x)));
      return;
    }
    canvas.dataset.editable = 'true';
    canvas.addEventListener('pointerdown', (event) => startDrag(item, event));
    canvas.addEventListener('pointermove', (event) => {
      if (drag) moveDrag(item, event);
      else canvas.dataset.draggable = String(valid && !busy && hitStage(item, chartPosition(item, event), event.pointerType) !== null);
    });
    canvas.addEventListener('pointerleave', () => { delete canvas.dataset.draggable; });
    canvas.addEventListener('pointerup', (event) => {
      if (drag?.item !== item || drag.pointerId !== event.pointerId) return;
      moveDrag(item, event);
      finishDrag(drag, true);
    });
    /** 捕获意外丢失时回滚临时值，正常松手先清除手势再释放捕获。 */
    function cancelPointer(event) {
      if (drag?.item === item && drag.pointerId === event.pointerId) finishDrag(drag, false);
    }
    canvas.addEventListener('pointercancel', cancelPointer);
    canvas.addEventListener('lostpointercapture', cancelPointer);
  }

  /** 为共享横轴的数值图创建画布和文字图例。 */
  function addChart(title, legend, series, key, formula) {
    const wrapper = document.createElement('div');
    const label = document.createElement('div');
    label.className = 'chart-label';
    const name = document.createElement('span');
    name.textContent = title;
    const description = document.createElement('span');
    description.className = 'legend';
    if (Array.isArray(legend)) {
      for (const entry of legend) {
        const item = document.createElement('span');
        item.textContent = `● ${entry.label}　`;
        item.style.color = entry.color;
        description.append(item);
      }
    } else description.textContent = legend;
    label.append(name, description);
    const canvas = document.createElement('canvas');
    canvas.className = 'chart';
    canvas.setAttribute('aria-label', key ? `${title}曲线，可拖动候选点或使用节点选择与数值输入`
      : `${title}曲线，使用节点选择框精确选择`);
    const item = { canvas, series, key };
    bindChart(item);
    wrapper.append(label, canvas);
    if (formula) {
      const rule = document.createElement('p');
      rule.className = 'muted rule';
      rule.textContent = formula;
      wrapper.append(rule);
    }
    elements.charts.append(wrapper);
    charts.push(item);
  }

  /** 依照配置顺序生成共享曲线和各玩家情景曲线。 */
  function setupCharts() {
    const colors = model.scenarios.map((_, index) => `hsl(${Math.round(index * 360 / model.scenarios.length)} 68% 45%)`);
    for (const metric of sharedMetrics()) {
      const series = () => [
        { values: snapshot.baseline.points.map((row) => row.metrics[metric.id].value), color: '#6a8fc5', baseline: true },
        { values: displayedCandidate().points.map((row) => row.metrics[metric.id].value), color: '#2775d1' },
      ];
      addChart(`${metric.label}${metric.unit ? `（${metric.unit}）` : ''}`, '蓝色 · 基线 / 候选', series, metric.id);
    }
    for (const metric of scenarioMetrics()) {
      const series = () => model.scenarios.flatMap((entry, index) => [
        { values: scenario(snapshot.baseline, entry.id).map((row) => row.values[metric.id]), color: colors[index], baseline: true },
        { values: scenario(displayedCandidate(), entry.id).map((row) => row.values[metric.id]), color: colors[index] },
      ]);
      const legend = model.scenarios.map((entry, index) => ({ label: entry.label, color: colors[index] }));
      const formula = `公式 ${metric.expression}${metric.visibleWhen ? ` · 显示条件 ${metric.visibleWhen}` : ''}`;
      addChart(`${metric.label}${metric.unit ? `（${metric.unit}）` : ''}`, legend, series, null, formula);
    }
  }

  /** 展示每个节点与所有情景的原值、覆盖和计算结果。 */
  function renderRows() {
    const fragment = document.createDocumentFragment();
    const display = displayedCandidate();
    const shared = sharedMetrics();
    const metrics = scenarioMetrics();
    const { start, end } = detailPage();
    for (let index = start; index < end; index++) {
      const point = display.points[index];
      display.scenarios.forEach((entry) => {
        const row = entry.rows[index];
        const tr = document.createElement('tr');
        tr.classList.toggle('selected', index === selected);
        const values = [`${point.label} / ${entry.label}`,
          ...shared.map(({ id }) => {
            const metric = point.metrics[id];
            return `${format(metric.base)} / ${format(metric.override)} / ${format(metric.value)}`;
          }),
          ...metrics.map(({ id }) => format(row.values[id]))];
        values.forEach((value) => { const cell = document.createElement('td'); cell.textContent = value; tr.append(cell); });
        tr.addEventListener('click', () => selectStage(index));
        fragment.append(tr);
      });
    }
    elements.rows.replaceChildren(fragment);
    elements['rows-range'].textContent = `节点 ${start + 1}–${end} / ${display.points.length}`;
    updateDetailNavigation();
  }

  /** 大模型只挂载选中节点所在页，图表仍使用完整横轴。 */
  function detailPage() {
    const total = model.axis.points.length;
    const columns = model.metrics.length + 1;
    const size = Math.max(1, Math.min(30, Math.floor(2000 / (columns * model.scenarios.length))));
    const start = Math.floor(selected / size) * size;
    return { start, size, end: Math.min(total, start + size) };
  }

  /** 翻页按钮同时受页边界、拖动和导出状态约束。 */
  function updateDetailNavigation() {
    const { start, end } = detailPage();
    elements['rows-previous'].disabled = start === 0 || busy || Boolean(drag);
    elements['rows-next'].disabled = end === model.axis.points.length || busy || Boolean(drag);
  }

  /** 使用同一计算快照刷新所有视图，保持节点同步。 */
  function render() {
    if (!snapshot || !candidate) return;
    const display = displayedCandidate();
    const point = display.points[selected];
    const base = snapshot.baseline.points[selected];
    elements['stage-detail'].textContent = sharedMetrics().map((metric) =>
      `${metric.label} ${format(base.metrics[metric.id].value)} → ${format(point.metrics[metric.id].value)}`).join('，');
    for (const metric of sharedMetrics()) {
      const text = ruleText(metric.strategy, selected + 1);
      metricControls.get(metric.id).description.textContent = `${text} · 原值 ${format(point.metrics[metric.id].base)}`;
    }
    // 同一节点并排展示所有已定义情景，便于拖动时观察连锁变化。
    const summaries = display.scenarios.map((entry) => {
      const row = entry.rows[selected];
      return `${entry.label} · ${scenarioMetrics().map((metric) =>
        `${metric.label} ${format(row.values[metric.id])}${metric.unit ? ` ${metric.unit}` : ''}`).join(' · ')}`;
    });
    elements['stage-scenarios'].textContent = summaries.join('\n');
    elements['export-path'].textContent = `导出位置 ${snapshot.exportPath}`;
    renderExperience();
    renderRows();
    charts.forEach(drawChart);
    elements['baseline-mode'].textContent = snapshot.baselineMode === 'structure'
      ? '虚线为当前结构的无覆盖参考。' : snapshot.baselineMode === 'candidate'
        ? '当前参考使用候选值。' : '虚线为已保存模型的基线。';
    elements.undo.disabled = history.length === 0 || busy || Boolean(drag) || elements['model-details'].open;
    elements.export.disabled = !valid || busy || Boolean(drag) || elements['model-details'].open || snapshot.modelRevision === 'missing';
  }

  /** 结构修改成功后重建所有依赖横轴与指标定义的控件。 */
  function rebuildModelViews(previousId) {
    const found = model.axis.points.findIndex((point) => point.id === previousId);
    selected = found < 0 ? Math.min(selected, model.axis.points.length - 1) : found;
    charts.length = 0;
    elements.charts.replaceChildren();
    setupCharts();
    setupControls();
    setupExperienceSelect(elements['experience-metric'], [...scenarioMetrics(), ...sharedMetrics()]);
    setupExperienceSelect(elements['experience-scenario'], model.scenarios);
    elements.columns.replaceChildren();
    for (const title of [model.axis.label + ' / 情景', ...sharedMetrics().map((metric) =>
      `${metric.label}${metric.unit ? `（${metric.unit}）` : ''} 基础 / 覆盖 / 最终`),
    ...scenarioMetrics().map((metric) => `${metric.label}${metric.unit ? `（${metric.unit}）` : ''}`)]) {
      const column = document.createElement('th');
      column.textContent = title;
      elements.columns.append(column);
    }
    syncSelectedStage();
    render();
    // 只在重建模型时决定初始展开状态。拖动和实时重算只更新数值，保留用户的阅读选择。
    elements['stage-comparison'].open = elements['stage-detail'].textContent.length <= 100;
    elements['scenario-comparison'].open = elements['stage-scenarios'].textContent.length <= 100;
  }

  /** 显示当前草稿实际采用的设计章节。 */
  function updateSourceLabel() {
    const gdd = snapshot.gdd || model.gdd;
    elements.source.textContent = [snapshot.sourceLabel, gdd && `GDD ${gdd.path} · ${gdd.section}`].filter(Boolean).join(' · ');
    window.workshopReviewVisual?.compact(elements.source, '设计依据');
  }

  /** 展示宿主送入的基线、当前模型与关联章节。 */
  function openResult(result) {
    const data = result?.structuredContent;
    if (result?.isError || !data?.token || !data.model || !data.baseline || !data.candidate) {
      // 保留已打开的编辑状态；首次回放不完整时给出可执行的恢复提示。
      if (!snapshot) status('无法读取完整数值记录，请从工坊重新打开数值工作台。', true);
      return;
    }
    if (data.model.version !== 2) {
      status('此卡片使用旧数值模型，请从新版工坊重新打开。', true);
      return;
    }
    if (drag) finishDrag(drag, false);
    ++generation;
    snapshot = data;
    model = structuredClone(data.model);
    candidate = data.candidate;
    selected = 0;
    history = [];
    valid = true;
    busy = false;
    elements.title.textContent = data.title || '游戏数值工作台';
    updateSourceLabel();
    elements.content.hidden = false;
    elements['model-details'].open = data.modelRevision === 'missing';
    syncModelEditor(true);
    rebuildModelViews();
    setDragControls(elements['model-details'].open);
    if (elements['model-details'].open) status('已按当前 GDD 章节填充默认建议，请核对待确认项后应用到预览。');
    else status(data.staleExport ? '制作源已更新，当前曲线按新基线计算。重新导出会更新旧候选。' : '已加载数值模型。');
  }

  /** 应用完整草稿前由服务端验证并构造同结构参考，失败时保留表单输入。 */
  async function applyModel(nextModel, { inferredDefaults = [] } = {}) {
    if (busy || drag) throw new Error('当前操作尚未完成');
    busy = true;
    const revision = ++generation;
    const previousId = model.axis.points[selected].id;
    setDragControls(true);
    modelEditor?.setDisabled(true);
    status('正在验证模型配置…');
    try {
      const result = await callTool('preview_game_balance', { token: snapshot.token, model: nextModel, includeBaseline: true });
      if (revision !== generation) throw new Error('模型已变化，请重新应用');
      if (JSON.stringify(model) !== JSON.stringify(nextModel)) {
        window.workshopCardClient?.markEditing?.();
        history.push({ model: structuredClone(model), structural: true, inferredDefaults: snapshot.inferredDefaults });
        if (history.length > 100) history.shift();
      }
      model = structuredClone(nextModel);
      snapshot.baseline = result.baseline;
      snapshot.baselineMode = result.baselineMode;
      snapshot.gdd = result.gdd;
      snapshot.inferredDefaults = inferredDefaults;
      candidate = result.candidate;
      valid = true;
      updateSourceLabel();
      elements['model-details'].open = false;
      setDragControls(false);
      rebuildModelViews(previousId);
      status('模型已应用到预览，请保存模型。');
    } catch (error) {
      status(`模型验证失败。${error.message}`, true);
      throw error;
    } finally {
      busy = false;
      setDragControls(elements['model-details'].open);
      modelEditor?.setDisabled(false);
      status(elements.status.textContent, statusError);
    }
  }

  /** 所有输入方式共用项目节点 ID，空值删除该节点的覆盖。 */
  function setOverride(draft, key, id, value) {
    const curve = draft.metrics.find((metric) => metric.id === key).strategy;
    if (value !== null) curve.overrides = { ...curve.overrides, [id]: value };
    else if (curve.overrides && Object.hasOwn(curve.overrides, id)) {
      delete curve.overrides[id];
      if (!Object.keys(curve.overrides).length) delete curve.overrides;
    }
  }

  /** 精确输入单点覆盖，空值恢复原有计算策略。 */
  function changeOverride(key) {
    const input = metricControls.get(key).input;
    const empty = input.value.trim() === '';
    const value = input.valueAsNumber;
    if (input.validity.badInput || (!empty && !Number.isFinite(value))) {
      syncSelectedStage();
      status('单点值需要有效数字，已恢复上次输入。', true);
      return;
    }
    edit(() => setOverride(model, key, model.axis.points[selected].id, empty ? null : value));
  }

  elements.experience.addEventListener('toggle', renderExperience);
  elements['experience-metric'].addEventListener('change', renderExperience);
  elements['experience-scenario'].addEventListener('change', renderExperience);
  elements.stage.addEventListener('change', () => selectStage(Number(elements.stage.value)));
  elements['rows-previous'].addEventListener('click', () => {
    const { start, size } = detailPage();
    if (start > 0) selectStage(start - size);
  });
  elements['rows-next'].addEventListener('click', () => {
    const { end } = detailPage();
    if (end < model.axis.points.length) selectStage(end);
  });
  elements.undo.addEventListener('click', async () => {
    if (!history.length || busy || drag || elements['model-details'].open) return;
    const entry = history.at(-1);
    if (!entry.structural) {
      model = history.pop().model;
      setupControls();
      syncSelectedStage();
      void preview();
      return;
    }
    busy = true;
    const revision = ++generation;
    const previousId = model.axis.points[selected].id;
    setDragControls(true);
    status('正在恢复模型结构…');
    try {
      const result = await callTool('preview_game_balance', { token: snapshot.token, model: entry.model, includeBaseline: true });
      if (revision !== generation) return;
      history.pop();
      model = entry.model;
      candidate = result.candidate;
      snapshot.baseline = result.baseline;
      snapshot.baselineMode = result.baselineMode;
      snapshot.gdd = result.gdd;
      snapshot.inferredDefaults = entry.inferredDefaults ?? [];
      valid = true;
      updateSourceLabel();
      syncModelEditor();
      rebuildModelViews(previousId);
      status('已恢复上一次模型配置。');
    } catch (error) {
      status(`撤销模型失败。${error.message}`, true);
    } finally {
      busy = false;
      setDragControls(false);
      status(elements.status.textContent, statusError);
    }
  });
  elements['model-details'].addEventListener('toggle', () => {
    if (!model) return;
    if (elements['model-details'].open && drag) finishDrag(drag, false);
    if (elements['model-details'].open) syncModelEditor();
    setDragControls(elements['model-details'].open);
    status(elements['model-details'].open ? '配置完成后应用到预览。' : '可继续调整曲线。');
  });
  /** 即使表单已折叠，也先呈现未推断的自然语言草稿，避免保存旧字段。 */
  async function preparePendingDescription() {
    elements['model-details'].open = true;
    syncModelEditor();
    setDragControls(true);
    status('先核对自然语言推断出的字段和曲线，再保存模型。');
    await modelEditor.prepareNaturalSuggestion?.();
  }

  elements['save-model'].addEventListener('click', async () => {
    if (!valid || busy || drag || elements['model-details'].open) return;
    if (modelEditor?.hasPendingDescription?.()) { await preparePendingDescription(); return; }
    busy = true;
    status('正在保存模型…');
    for (const control of elements.content.querySelectorAll('input, select, button')) control.disabled = true;
    modelEditor?.setDisabled(true);
    try {
      const result = await callTool('save_game_balance_model', {
        token: snapshot.token, model: structuredClone(model), modelRevision: snapshot.modelRevision,
      });
      Object.assign(snapshot, result);
      candidate = result.candidate;
      updateSourceLabel();
      syncModelEditor();
      render();
      status('模型已保存。');
    } catch (error) { status(`模型保存失败。${error.message}`, true); }
    finally {
      busy = false;
      for (const control of elements.content.querySelectorAll('input, select, button')) control.disabled = false;
      modelEditor?.setDisabled(false);
      status(elements.status.textContent, statusError);
    }
  });
  elements.export.addEventListener('click', async () => {
    if (!valid || busy || drag || elements['model-details'].open || snapshot.modelRevision === 'missing') return;
    if (modelEditor?.hasPendingDescription?.()) { await preparePendingDescription(); return; }
    busy = true;
    status('正在导出候选…');
    for (const control of elements.content.querySelectorAll('input, select, button')) control.disabled = true;
    try {
      const result = await callTool('export_game_balance', { token: snapshot.token, model: structuredClone(model), exportRevision: snapshot.exportRevision });
      Object.assign(snapshot, result);
      candidate = result.candidate;
      render();
      status('候选配置已导出。');
    } catch (error) { status(`导出失败。${error.message}`, true); }
    finally {
      busy = false;
      for (const control of elements.content.querySelectorAll('input, select, button')) control.disabled = false;
      status(elements.status.textContent, statusError);
    }
  });
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !drag) return;
    event.preventDefault();
    finishDrag(drag, false);
  });
  window.addEventListener('resize', () => { if (candidate) charts.forEach(drawChart); });
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.data?.jsonrpc !== '2.0') return;
    const message = event.data;
    if (message.id !== undefined && !message.method) {
      const call = pending.get(message.id);
      if (!call) return;
      pending.delete(message.id);
      window.clearTimeout(call.timeout);
      if (message.error) call.reject(new Error(message.error.message || '操作失败。'));
      else call.resolve(message.result);
    } else if (message.method === 'ui/notifications/tool-result') openResult(message.params);
  });

  /** 初始化后等待宿主推送工具结果。 */
  async function initialize() {
    try {
      // 通过共用握手识别内嵌工坊，让拖动曲线等本地编辑也能触发返回保留和重置草稿。
      const params = { protocolVersion: '2026-01-26', appInfo: { name: '游戏数值工作台', version: '1.0.0' }, appCapabilities: {} };
      if (window.workshopCardClient) await window.workshopCardClient.request(request, 'ui/initialize', params);
      else await request('ui/initialize', params);
      window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} }, '*');
      if (!snapshot && !statusError) status('正在等待数值模型…');
    } catch (error) { status(`无法连接工坊。${error.message}`, true); }
  }

  /** 请求的建议只返回给当前表单，采纳和应用都由用户触发。 */
  function suggestModel(section, { description, model } = {}) {
    if (!snapshot || busy || drag) throw new Error('当前操作尚未完成');
    return callTool('suggest_game_balance_model', { token: snapshot.token, section,
      ...(description !== undefined && { description }), ...(model !== undefined && { model }) });
  }

  modelEditor = window.createGameBalanceModelEditor?.({ container: elements['model-editor'],
    onApply: applyModel, onSuggest: suggestModel });
  void initialize();
})();
