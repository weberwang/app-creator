/** 三个视图共用设计坐标，只移动浏览器视口，不取样、分析或判定运行截图。 */
window.createStage5Comparison = function createStage5Comparison(data, { make, load, appendReviewMark, renderStatus }) {
  const { stateId, viewport: { width, height }, views, components } = data;
  /** 控件与其他卡片导航隔离，切换条目时不重载三张图片。 */
  const get = (id) => document.getElementById('comparison-' + id);
  const root = document.getElementById('comparison');
  const selector = get('component');
  const retry = get('retry');
  const ratio = width / height;
  const maxScale = 32;
  let mode = 'all';
  let scale = 1;
  let component;
  let center = { x: .5, y: .5 };
  root.hidden = false;
  get('title').textContent = '画面对照 · ' + stateId + ' · ' + width + ' × ' + height;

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
  const panes = views.map(({ id, label }) => {
    const figure = make('figure');
    const frame = make('div', 'comparison-window');
    frame.tabIndex = 0;
    frame.setAttribute('role', 'group');
    frame.setAttribute('aria-label', label + '，放大后可用方向键滚动');
    frame.style.aspectRatio = String(ratio);
    frame.style.maxWidth = (ratio * 58) + 'vh';
    const sheet = make('div', 'comparison-sheet');
    sheet.style.aspectRatio = String(ratio);
    const image = make('img');
    image.alt = label;
    const marker = make('span');
    marker.setAttribute('aria-hidden', 'true');
    sheet.append(image, marker);
    frame.append(sheet);
    figure.append(make('figcaption', '', label), frame);
    get('panes').append(figure);
    frame.addEventListener('scroll', () => synchronize(frame));
    const pane = { id, label, figure, frame, sheet, marker, image, status: 'loading' };
    image.addEventListener('load', () => update(pane, 'ready'));
    image.addEventListener('error', () => update(pane, 'failed'));
    return pane;
  });

  /** 各列实际宽度可能相差一像素，按归一化中心定位，避免往返滚动累积误差。 */
  function position(frame) {
    frame.scrollLeft = center.x * frame.scrollWidth - frame.clientWidth / 2;
    frame.scrollTop = center.y * frame.scrollHeight - frame.clientHeight / 2;
  }

  /** 用户拖动、滚轮或键盘平移任一列时，其他可见列跟随。 */
  function synchronize(frame) {
    if (scale === 1 || !frame.clientWidth || !frame.clientHeight) return;
    const x = (frame.scrollLeft + frame.clientWidth / 2) / frame.scrollWidth;
    const y = (frame.scrollTop + frame.clientHeight / 2) / frame.scrollHeight;
    if (Math.abs(x - center.x) * frame.scrollWidth < 1 && Math.abs(y - center.y) * frame.scrollHeight < 1) return;
    center = { x, y };
    for (const pane of panes) if (pane.frame !== frame && !pane.figure.hidden) position(pane.frame);
  }

  /** 组件框随原画等比缩放。先更新所有列的可见性，再计算滚动位置。 */
  function render() {
    for (const { id, node } of modes) node.setAttribute('aria-pressed', String(mode === id));
    get('scale').textContent = Math.round(scale * 100) + '%';
    get('minus').disabled = scale === 1;
    get('plus').disabled = scale === maxScale;
    for (const { id, figure, sheet, marker } of panes) {
      figure.hidden = mode !== 'all' && mode !== id;
      sheet.style.width = (scale * 100) + '%';
      marker.hidden = !component;
      if (!component) continue;
      const box = component.bounds;
      Object.assign(marker.style, {
        left: (box.x / width * 100) + '%', top: (box.y / height * 100) + '%',
        width: (box.width / width * 100) + '%', height: (box.height / height * 100) + '%',
      });
    }
    for (const pane of panes) if (!pane.figure.hidden) position(pane.frame);
  }

  /** 自动定位时给选区留出相邻内容，以便检查边缘和遮挡。 */
  function focusComponent() {
    component = components.find(({ id }) => id === selector.value);
    const box = component?.bounds;
    center = box ? { x: (box.x + box.width / 2) / width, y: (box.y + box.height / 2) / height } : { x: .5, y: .5 };
    scale = box ? Math.max(1, Math.min(maxScale, .8 * width / box.width, .8 * height / box.height)) : 1;
    render();
  }

  for (const { id, name, groupId } of components) {
    const option = make('option', '', name + ' · ' + groupId);
    option.value = id;
    selector.append(option);
  }
  selector.addEventListener('change', focusComponent);
  get('minus').addEventListener('click', () => { scale = Math.max(1, scale / 2); render(); });
  get('plus').addEventListener('click', () => { scale = Math.min(maxScale, scale * 2); render(); });
  get('reset').addEventListener('click', () => { mode = 'all'; selector.value = ''; focusComponent(); });

  // 仅在用户主动标记后写入草稿。建议的返修节点随现有反馈提交，不自动改动工程或回退阶段。
  const repairs = ['设计稿 · V2.1', '布局与素材 · V2.2–V2.4', '工程还原 · V3'].map((label) =>
    button(get('repairs'), label, () => appendReviewMark([label, stateId,
      component ? component.name + ' · ' + component.id : '完整画面'].join(' · '))));

  /** 只有三张图片均能显示才允许无意见确认，失败时不将宿主异常或路径回显到卡片。 */
  function ready() {
    return panes.length === 3 && panes.every((pane) => pane.status === 'ready');
  }

  /** 失败视图可用同代新令牌重试，保留已加载图片、当前组件和草稿。 */
  function update(pane, status) {
    pane.status = status;
    pane.image.hidden = status !== 'ready';
    const failed = panes.filter((entry) => entry.status === 'failed');
    retry.hidden = !failed.length;
    get('status').textContent = failed.length
      ? failed.map(({ label }) => label).join('、') + '无法显示。请重试，材料已变更时请重新打开审阅。'
      : ready() ? '请核对布局、素材和运行效果。可选择组件放大对照。' : '正在读取对照图…';
    renderStatus();
  }

  /** 图像只能来自卡片的只读工具；在图片解码成功前保持等待状态。 */
  async function read(pane) {
    update(pane, 'loading');
    try { pane.image.src = await load(pane.id); }
    catch { update(pane, 'failed'); }
  }

  retry.addEventListener('click', () => {
    for (const pane of panes) if (pane.status === 'failed') void read(pane);
  });
  render();
  for (const pane of panes) void read(pane);
  return {
    ready,
    /** 已提交或正在提交时保留查看能力，禁止修改原反馈。 */
    setReadOnly(value) { for (const node of repairs) node.disabled = value; },
  };
};
