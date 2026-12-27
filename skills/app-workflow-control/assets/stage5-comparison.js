/** 主项与附项共用整批材料约束，缺图、编号重复或对象说明缺失时都只能退修。 */
window.validStage5Design = function validStage5Design(panel) {
  if (panel.mode !== 'all' || !panel.items.length) return false;
  if (panel.reviewId === 'content-design') return new Set(panel.items.map(item => item.id)).size === panel.items.length
    && panel.items.every(item => item.hasImage && item.description?.trim());
  return panel.items.every((item, index) => item.hasImage && item.id === (index ? 'variant-' + index : 'master'));
};

/** 已展示记录独立于图片缓存。淘汰大图不会丢失进度，预览字节也不代表条目已经显示。 */
window.createStage5Design = function createStage5Design(panel) {
  const { items } = panel;
  const valid = window.validStage5Design(panel);
  const seen = new Set();
  const failed = new Set();

  /** 优先按当前顺序继续，末尾回绕到跳过或读取失败的稿件。 */
  function next(id) {
    if (!valid || seen.size === items.length) return;
    const start = items.findIndex(item => item.id === id);
    for (let step = 1; step < items.length; step++) {
      const item = items[(start + step) % items.length];
      if (!seen.has(item.id)) return item;
    }
  }

  /** 失败和未打开的稿件都必须经过当前页展示，不能靠等待自动解除限制。 */
  function status() {
    if (!valid) return '设计稿不完整，请提交修改意见。';
    if (failed.size) return failed.size + ' 张设计稿加载失败，请切到失败页重试或提交修改意见。';
    if (seen.size !== items.length) return '已显示设计稿 ' + seen.size + '/' + items.length + '，请逐张核对。';
    if (panel.reviewId === 'content-design') return '共 ' + items.length + ' 张内容设计稿，请核对新增或调整的对象。';
    return items.length === 1 ? '请确认主稿，确认后开始拆解。' : '主稿和差异稿共 ' + items.length + ' 张，一次确认后开始拆解。';
  }
  return { valid, seen, failed, next, status };
};

/** 只展示后端按原文件计算的尺寸，缩略图的解码尺寸不参与比例或清晰度判断。 */
function stage5DesignControls(root, mapping, make, onChange) {
  const { sourceSize, viewport, aspectError, status, lowResolution } = mapping;
  const percent = (aspectError * 100).toFixed(2);
  const summary = make('p', 'meta', `原稿 ${sourceSize.width} × ${sourceSize.height} px · 目标视口 ${viewport.width} × ${viewport.height} px · 宽高比偏差 ${percent}%`);
  const modes = make('div', 'design-modes');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', '主稿预览');
  const source = make('button', '', '原始稿');
  const target = make('button', '', '目标视口');
  source.type = target.type = 'button';
  modes.append(source, target);
  root.replaceChildren(summary, modes);
  // 提示只供人工核对，原有整卡审批条件不变。
  if (status === 'warn') root.append(make('p', 'design-warning', '宽高比偏差超过 0.5%，请核对画面边缘。'));
  if (lowResolution) root.append(make('p', 'design-warning', '原稿分辨率偏低，放大后可能不够清晰。'));
  const hint = make('span', 'meta', '等比居中显示，斜纹为视口留白，无需补画。');
  modes.append(hint);
  root.hidden = false;

  /** 切换只更新显示区域，不重新取图，也不写入反馈。 */
  function show(inViewport) {
    source.setAttribute('aria-pressed', String(!inViewport));
    target.setAttribute('aria-pressed', String(inViewport));
    hint.hidden = !inViewport;
    onChange(inViewport);
  }
  source.addEventListener('click', () => show(false));
  target.addEventListener('click', () => show(true));
  show(true);
  return show;
}

/** 跳转稿只提供整图裁切参考，比例和模拟边界都留在当前标签内。 */
function stage5LoadingControls(root, make, resize) {
  const modes = make('div', 'design-modes');
  const ratio = make('select');
  ratio.setAttribute('aria-label', '跳转画面预览比例');
  for (const [title, value] of [
    ['原稿', ''], ['竖屏 9:16', 9 / 16], ['长竖屏 9:20', 9 / 20], ['横屏 16:9', 16 / 9],
    ['宽横屏 20:9', 20 / 9], ['平板竖屏 3:4', 3 / 4], ['平板横屏 4:3', 4 / 3],
  ]) {
    const option = make('option', '', title);
    option.value = String(value);
    ratio.append(option);
  }
  const safe = make('input');
  safe.type = 'checkbox';
  const label = make('label', 'selection');
  label.append(safe, make('span', '', '模拟安全区'));
  modes.append(ratio, label);
  root.replaceChildren(modes, make('p', 'meta', '切换比例仅示意整张平面稿等比居中裁切的风险。虚线为模拟边界，预览不能代替实际分层重排或设备验收。'));
  root.hidden = false;

  /** 原稿可滚动查看原始像素，安全区只相对于所选目标视口绘制。 */
  function show() {
    safe.disabled = !ratio.value;
    if (safe.disabled) safe.checked = false;
    resize(Number(ratio.value), safe.checked);
  }
  ratio.addEventListener('change', show);
  safe.addEventListener('change', show);
  show();
}

/** 单图审阅与同批附项共用预览，原始尺寸缩放只在原稿模式下开放。 */
window.stage5DesignImage = function stage5DesignImage(root, mapping, make, frame, zoom, navigation = false) {
  /** 切到其他稿件时同步清理视口与模拟边界，保留原始图像和缩放状态。 */
  function resize(ratio, safe = false) {
    frame.classList.toggle('design-viewport', !navigation && Boolean(ratio));
    frame.classList.toggle('loading-viewport', navigation && Boolean(ratio));
    frame.classList.toggle('loading-safe', safe);
    frame.style.aspectRatio = ratio ? String(ratio) : '';
    frame.style.maxWidth = ratio ? (ratio * 65) + 'vh' : '';
    zoom.hidden = Boolean(ratio);
  }
  if (navigation) stage5LoadingControls(root, make, resize);
  else if (mapping) stage5DesignControls(root, mapping, make, target => resize(target ? mapping.viewport.width / mapping.viewport.height : 0));
  else {
    root.hidden = true;
    if (!root.children.length) return;
    root.replaceChildren();
    resize(0);
  }
};

/** 只展示已记录的测量值，空值不推算为零，待人工核对的项目不参与视觉判断。 */
function stage5Fidelity(root, { stateId, components, fidelity }, make, locate) {
  const { checks = [], repairs = [] } = fidelity ?? {};
  root.replaceChildren();
  root.hidden = !checks.length && !repairs.length;
  if (root.hidden) return;
  const labels = new Map([['block', '阻断'], ['warn', '告警'], ['pending', '待人工核对'], ['pass', '指标通过']]);
  const names = new Map(components.map(({ id, name }) => [id, name]));
  const results = make('div');
  root.append(results);
  if (repairs.length) {
    const causes = new Map([
      ['measurement', '测量'], ['layout', '布局'], ['assets', '素材'], ['preview', '组合预览'],
      ['implementation', '工程还原'], ['capture', '运行取证'], ['design', '设计稿'],
    ]);
    const history = make('details');
    const list = make('ol');
    for (const { cause, reason, revision } of repairs) {
      list.append(make('li', '', '修订 ' + revision + ' · ' + (causes.get(cause) ?? cause) + ' · ' + reason));
    }
    history.append(make('summary', '', '返修记录 · ' + repairs.length), list);
    root.append(history);
  }

  /** 完整画面展示全部状态；切换组件后限定当前状态，避免同名节点跨状态错位。 */
  function show(component) {
    const rows = component ? checks.filter(row => row.stateId === stateId && row.id === component.id) : checks;
    if (!rows.length) {
      if (checks.length) results.replaceChildren(make('p', 'meta', '当前组件暂无核对记录。'));
      return;
    }
    const details = make('details');
    const summary = [component ? component.name : '还原核对'];
    const list = make('ul');
    // 优先展示需要关注的项目。只有当前三图对应的状态才有可靠的组件坐标。
    for (const [status, label] of labels) {
      const entries = rows.filter(row => row.status === status);
      if (!entries.length) continue;
      summary.push(label + ' ' + entries.length);
      if (status !== 'pass' || component) details.open = true;
      for (const row of entries) {
        const item = make('li');
        const local = row.stateId === stateId && names.has(row.id);
        if (!component && local) {
          const button = make('button', '', '定位 ' + names.get(row.id));
          button.type = 'button';
          button.addEventListener('click', () => locate(row.id));
          item.append(button);
        }
        const { expected, actual, delta } = row;
        const fields = [label, row.stage, row.stateId + ' / ' + row.id, row.metric];
        if ([expected, actual, delta].some(Number.isFinite)) {
          fields.push('目标 ' + (expected ?? '—'), '实测 ' + (actual ?? '—'), '偏差 ' + (delta ?? '—'));
        }
        if (row.reason) fields.push(row.reason);
        item.append(make('span', status === 'pass' ? '' : 'design-warning', fields.join(' · ')));
        list.append(item);
      }
    }
    details.append(make('summary', '', summary.join(' · ')), list);
    results.replaceChildren(details);
  }
  show();
  return show;
}

/** 切换状态时只读取当前三张图，避免预加载所有差异稿。主稿的运行证据不能由局部对照替代。 */
window.createStage5Comparison = function createStage5Comparison(data, controls) {
  const selector = document.getElementById('comparison-state');
  const component = document.getElementById('comparison-component');
  const rows = [data, ...(data.localPreviews ?? [])];
  let index = 0, mainReady = false, readOnly = false;
  let active = stage5ComparisonViews(data, controls);
  selector.hidden = rows.length === 1;
  for (const [i, row] of rows.entries()) {
    const option = controls.make('option', '', (i ? '局部对照 · ' : '运行对照 · ') + row.stateId);
    option.value = String(i);
    selector.append(option);
  }
  selector.value = '0';
  /** 同一组件跨状态可见时保留定位。差异稿只展示该状态的偏差记录。 */
  function changeState() {
    const next = Number(selector.value);
    if (!rows[next] || next === index) return;
    const id = component.value;
    if (!index) mainReady = active.ready();
    active.clear();
    index = next;
    const row = rows[index];
    const fidelity = index && data.fidelity ? { ...data.fidelity,
      checks: data.fidelity.checks.filter(check => check.stateId === row.stateId) } : data.fidelity;
    active = stage5ComparisonViews({ ...row, fidelity, local: Boolean(index) }, controls);
    active.setReadOnly(readOnly);
    if (id) active.locate(id);
    controls.renderStatus();
  }
  selector.addEventListener('change', changeState);
  return {
    /** 首次主稿未加载成功时，切换到其他状态不能绕过原有阻断。 */
    ready() { return active.ready() && (!index || mainReady); },
    /** 换稿清理固定选择器及上轮联动事件。 */
    clear() {
      active.clear();
      selector.removeEventListener('change', changeState);
      selector.replaceChildren();
      selector.hidden = true;
    },
    /** 只读模式允许切换查看，但禁止追加反馈。 */
    setReadOnly(value) { readOnly = value; active.setReadOnly(value); },
  };
};

/** 三个视图共用设计坐标，只移动浏览器视口，不取样、分析或判定运行截图。 */
function stage5ComparisonViews(data, { make, images, appendReviewMark, renderStatus }) {
  const { stateId, viewport: { width, height }, views, components, designMapping } = data;
  /** 控件与其他卡片导航隔离，切换条目时不重载三张图片。 */
  const get = (id) => document.getElementById('comparison-' + id);
  const root = document.getElementById('comparison');
  const selector = get('component');
  const retry = get('retry');
  const design = get('design');
  const defaults = [...selector.children], captions = [...get('repairs').children];
  const listeners = [];
  let disposed = false;
  /** 固定节点跨稿件复用，卸载时须同时移除旧一轮的缩放、选择与重试监听。 */
  function listen(node, event, action) {
    node.addEventListener(event, action);
    listeners.push(() => node.removeEventListener(event, action));
  }
  // 各列的可见范围都用目标视口坐标表示，原稿模式仅去掉主稿的留白。
  const viewport = { x: 0, y: 0, width, height };
  const maxScale = 32;
  let mode = 'all';
  let scale = 1;
  let component;
  let center = { x: width / 2, y: height / 2 };
  root.hidden = false;
  get('title').textContent = (data.local ? '局部对照 · ' : '画面对照 · ') + stateId + ' · ' + width + ' × ' + height;

  /** 使用原生按钮保留键盘焦点和 Enter、空格操作。 */
  function button(parent, title, action) {
    const node = make('button', '', title);
    node.type = 'button';
    node.addEventListener('click', action);
    parent.append(node);
    return node;
  }

  const modes = [{ id: 'all', label: '并排' }, ...views].map(({ id, label }) => ({
    id, node: button(get('modes'), label, () => { mode = id; render(); }),
  }));
  const panes = views.map(({ id, itemId = id, label }) => {
    const figure = make('figure');
    const frame = make('div', 'comparison-window');
    frame.tabIndex = 0;
    frame.setAttribute('role', 'group');
    frame.setAttribute('aria-label', label + '，放大后可用方向键滚动');
    const sheet = make('div', 'comparison-sheet');
    const image = make('img');
    image.alt = label;
    const marker = make('span');
    marker.setAttribute('aria-hidden', 'true');
    sheet.append(image, marker);
    frame.append(sheet);
    figure.append(make('figcaption', '', label), frame);
    get('panes').append(figure);
    const pane = { id, itemId, label, figure, frame, sheet, marker, image, area: viewport, status: 'loading' };
    frame.addEventListener('scroll', () => synchronize(pane));
    image.addEventListener('load', () => update(pane, 'ready'));
    image.addEventListener('error', () => update(pane, 'failed'));
    return pane;
  });

  /** 原稿遇到边界会比其他列更早停止滚动，记录实际位置，避免程序滚动回写对照中心。 */
  function position(pane) {
    const { frame, area } = pane;
    frame.scrollLeft = (center.x - area.x) / area.width * frame.scrollWidth - frame.clientWidth / 2;
    frame.scrollTop = (center.y - area.y) / area.height * frame.scrollHeight - frame.clientHeight / 2;
    pane.left = frame.scrollLeft;
    pane.top = frame.scrollTop;
  }

  /** 用户拖动、滚轮或键盘平移任一列时，其他可见列跟随。 */
  function synchronize(source) {
    const { frame, area } = source;
    if (scale === 1 || !frame.clientWidth || !frame.clientHeight) return;
    if (frame.scrollLeft === source.left && frame.scrollTop === source.top) return;
    source.left = frame.scrollLeft;
    source.top = frame.scrollTop;
    center = {
      x: area.x + (source.left + frame.clientWidth / 2) / frame.scrollWidth * area.width,
      y: area.y + (source.top + frame.clientHeight / 2) / frame.scrollHeight * area.height,
    };
    for (const pane of panes) if (pane !== source && !pane.figure.hidden) position(pane);
  }

  /** 组件框随原画等比缩放。先更新所有列的可见性，再计算滚动位置。 */
  function render() {
    for (const { id, node } of modes) node.setAttribute('aria-pressed', String(mode === id));
    get('scale').textContent = Math.round(scale * 100) + '%';
    get('minus').disabled = scale === 1;
    get('plus').disabled = scale === maxScale;
    design.hidden = !designMapping || (mode !== 'all' && mode !== 'master');
    for (const { id, figure, frame, sheet, marker, area } of panes) {
      figure.hidden = mode !== 'all' && mode !== id;
      const ratio = area.width / area.height;
      frame.style.aspectRatio = sheet.style.aspectRatio = String(ratio);
      frame.style.maxWidth = (ratio * 58) + 'vh';
      sheet.style.width = (scale * 100) + '%';
      marker.hidden = !component;
      if (!component) continue;
      const box = component.bounds;
      Object.assign(marker.style, {
        left: ((box.x - area.x) / area.width * 100) + '%', top: ((box.y - area.y) / area.height * 100) + '%',
        width: (box.width / area.width * 100) + '%', height: (box.height / area.height * 100) + '%',
      });
    }
    for (const pane of panes) if (!pane.figure.hidden) position(pane);
  }

  /** 自动定位时给选区留出相邻内容，以便检查边缘和遮挡。 */
  function focusComponent() {
    component = components.find(({ id }) => id === selector.value);
    showFidelity?.(component);
    const box = component?.bounds;
    center = box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : { x: width / 2, y: height / 2 };
    scale = box ? Math.max(1, Math.min(maxScale, .8 * width / box.width, .8 * height / box.height)) : 1;
    render();
  }

  for (const { id, name, groupId } of components) {
    const option = make('option', '', name + ' · ' + groupId);
    option.value = id;
    selector.append(option);
  }
  const showFidelity = stage5Fidelity(get('fidelity'), data, make, id => {
    if (disposed) return;
    selector.value = id;
    focusComponent();
    // 定位后列表会重建，把焦点交还给同一选区的固定控件。
    selector.focus?.();
  });
  listen(selector, 'change', focusComponent);
  listen(get('minus'), 'click', () => { scale = Math.max(1, scale / 2); render(); });
  listen(get('plus'), 'click', () => { scale = Math.min(maxScale, scale * 2); render(); });
  const master = panes.find(pane => pane.id === 'master');
  /** 原稿模式下把组件框和滚动中心从目标视口换算到去掉留白后的区域。 */
  function changeMaster(inViewport) {
    const { offsetX, offsetY, scale, sourceSize } = designMapping;
    master.area = inViewport ? viewport : {
      x: offsetX, y: offsetY, width: sourceSize.width * scale, height: sourceSize.height * scale,
    };
    master.sheet.classList.toggle('design-viewport', inViewport);
    render();
  }
  const showDesign = designMapping && stage5DesignControls(design, designMapping, make, changeMaster);
  listen(get('reset'), 'click', () => {
    mode = 'all';
    selector.value = '';
    showDesign?.(true);
    focusComponent();
  });

  // 仅在用户主动标记后写入草稿。建议的返修节点随现有反馈提交，不自动改动工程或回退阶段。
  const repairs = ['设计稿 · V2.1', '原稿测量 · V2.1', '布局拆解 · V2.2',
    '素材与字体 · V2.3', '组合预览 · V2.4', '工程还原 · V3', '运行采集 · V3'].map((label) =>
    button(get('repairs'), label, () => appendReviewMark([label, stateId,
      component ? component.name + ' · ' + component.id : '完整画面'].join(' · '))));

  /** 只有三张图片均能显示才允许无意见确认，失败时不将宿主异常或路径回显到卡片。 */
  function ready() {
    return panes.length === 3 && panes.every((pane) => pane.status === 'ready');
  }

  /** 失败视图可用同代新令牌重试，保留已加载图片、当前组件和草稿。 */
  function update(pane, status) {
    if (disposed) return;
    pane.status = status;
    if (status === 'failed') images.discard({ id: pane.itemId }, undefined, 'comparison');
    pane.image.hidden = status !== 'ready';
    const failed = panes.filter((entry) => entry.status === 'failed');
    retry.hidden = !failed.length;
    get('status').textContent = failed.length
      ? failed.map(({ label }) => label).join('、') + '无法显示。请重试，材料已变更时请重新打开审阅。'
      : !ready() ? '正在读取对照图…' : data.local ? '请选择组件，同尺度核对原稿、无字素材和组合。此处不含运行截图。'
        : '请核对布局、素材和运行效果。可选择组件放大对照。';
    renderStatus();
  }

  /** 图像只能来自卡片的只读工具；在图片解码成功前保持等待状态。 */
  async function read(pane) {
    update(pane, 'loading');
    try {
      const data = await images.read({ id: pane.itemId }, undefined, 'comparison', () => !disposed);
      if (!disposed) pane.image.src = data;
    }
    catch { update(pane, 'failed'); }
  }

  listen(retry, 'click', () => {
    for (const pane of panes) if (pane.status === 'failed') void read(pane);
  });
  if (!showDesign) render();
  for (const pane of panes) void read(pane);
  return {
    ready,
    /** 原稿局部可能不含其他状态的组件，找不到时保持完整画面。 */
    locate(id) {
      if (!components.some(row => row.id === id)) return;
      selector.value = id;
      focusComponent();
    },
    /** 编辑器换稿时清空旧对照节点，迟到事件不能改动新一轮的提示和缓存。 */
    clear() {
      disposed = true;
      root.hidden = true;
      for (const remove of listeners) remove();
      for (const node of [get('panes'), get('modes'), get('fidelity'), design]) node.replaceChildren();
      selector.replaceChildren(...defaults);
      selector.value = '';
      get('repairs').replaceChildren(...captions);
    },
    /** 已提交或正在提交时保留查看能力，禁止修改原反馈。 */
    setReadOnly(value) { for (const node of repairs) node.disabled = value; },
  };
}
