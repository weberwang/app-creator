'use strict';

/** 阶段 2 的主视角、多选状态与参数草稿只在当前卡片内生效，确认和退回由共用页提交。 */
function createGameCameraReview({ onChange, regenerate }) {
  const root = document.getElementById('game-camera');
  const actions = document.getElementById('camera-actions');
  const refresh = document.getElementById('camera-regenerate');
  const dimensions = { '2d': '2D', '3d': '3D', hybrid: '2D 与 3D 混合' };
  const maxLength = 500;
  let current, selectedId, rows, hint;

  /** 视角说明、设置及图片标题均按纯文本展示，不解析用户提供的标签。 */
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /** 禁止空白参数，即使传入的候选或历史记录不完整也不猜测缺省值。 */
  function hasText(value) {
    return typeof value === 'string' && Boolean(value.trim());
  }

  /** 参数名和数量必须保持原样，不能混入其他候选独有的参数。 */
  function validSettings(value, original = value) {
    return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0
      && Object.keys(value).length === Object.keys(original).length
      && Object.entries(value).every(([key, text]) => hasText(key) && Object.hasOwn(original, key)
        && hasText(text) && text.length <= maxLength);
  }

  /** 历史记录须按候选原序保存其他视角，不能重复主视角或借用别项的参数。 */
  function validSelection(candidates, id, details) {
    const primary = candidates.find(item => item.id === id);
    if (!primary || !validSettings(details?.settings, primary.settings)
      || !Object.keys(details).every(key => ['settings', 'additionalViews'].includes(key))) return false;
    const extra = details.additionalViews;
    if (extra === undefined) return true;
    if (!Array.isArray(extra) || !extra.length || extra.length >= candidates.length) return false;
    let previous = -1;
    return extra.every(view => {
      const index = candidates.findIndex(item => item.id === view?.id);
      if (index <= previous || view.id === id || Object.keys(view).length !== 2
        || !validSettings(view.settings, candidates[index].settings)) return false;
      previous = index;
      return true;
    });
  }

  /** 指定依据仅供说明。每项都须有主图，且只允许自包含的位图。 */
  function valid({ camera, options, decision, selectedId, selectionDetails }) {
    if (!camera || !Object.hasOwn(dimensions, camera.dimension) || !hasText(camera.scene) || !hasText(camera.reason)
      || !Array.isArray(camera.candidates) || camera.candidates.length !== options.length
      || options.length < 2 || options.length > 4
      || !Array.isArray(camera.recommendedIds) || camera.recommendedIds.length < 2
      || new Set(camera.recommendedIds).size !== camera.recommendedIds.length
      || !camera.recommendedIds.every(id => options.some(option => option.id === id))) return false;
    if (!camera.candidates.every((item, index) => item?.id === options[index].id && item.label === options[index].label
      && [item.view, item.benefit, item.risk, item.controls, item.cost].every(hasText) && validSettings(item.settings)
      && Array.isArray(item.images) && item.images.some(image => image?.label === '主图')
      && item.images.every(image => hasText(image?.label) && typeof image.src === 'string'
        && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/u.test(image.src)))) return false;
    if (decision !== 'APPROVED') return selectedId === undefined && selectionDetails === undefined;
    return validSelection(camera.candidates, selectedId, selectionDetails);
  }

  /** 服务端可以调整参数的键顺序，但不能改变用户填写的内容。 */
  function sameSettings(submitted, returned) {
    return Object.entries(submitted).every(([key, text]) => returned?.[key] === text);
  }

  /** 主次身份、候选顺序和每个输入值都必须与提交一致。 */
  function matchesChoice(next, choice) {
    const submitted = choice.selectionDetails;
    const returned = next.selectionDetails;
    if (next.selectedId !== choice.selectedId || !sameSettings(submitted.settings, returned?.settings)) return false;
    const extra = submitted.additionalViews ?? [];
    const received = returned.additionalViews ?? [];
    return extra.length === received.length && extra.every((view, index) =>
      view.id === received[index]?.id && sameSettings(view.settings, received[index].settings));
  }

  /** 核对送审材料和实际提交值，图片直接比较原字符串，避免序列化多份大图。 */
  function matches(next, choice) {
    const { camera } = current;
    const other = next.camera;
    if (!other || !['dimension', 'scene', 'specified', 'reason'].every(key => camera[key] === other[key])
      || JSON.stringify(camera.recommendedIds) !== JSON.stringify(other.recommendedIds)
      || other.candidates?.length !== camera.candidates.length) return false;
    if (choice && !matchesChoice(next, choice)) return false;
    return camera.candidates.every((item, index) => {
      const result = other.candidates[index];
      return result && ['id', 'label', 'view', 'benefit', 'controls', 'risk', 'cost'].every(key => item[key] === result[key])
        && JSON.stringify(item.settings) === JSON.stringify(result.settings)
        && item.images.length === result.images?.length && item.images.every((image, i) =>
          image.label === result.images[i]?.label && image.src === result.images[i]?.src);
    });
  }

  /** 共用一张原图预览，原生对话框支持键盘退出并把焦点还给触发缩略图。 */
  function createZoom() {
    const dialog = element('dialog', 'camera-zoom');
    const close = element('button');
    close.type = 'button';
    const image = element('img');
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => image.removeAttribute('src'));
    close.append(element('span', '', '收起原图'), image);
    dialog.append(close);
    return { dialog,
      /** 用户主动打开后才加载原图，避免切换候选时重新解码所有图片。 */
      show(src, label) {
        image.alt = label;
        image.src = src;
        dialog.setAttribute('aria-label', label);
        dialog.showModal();
        close.scrollTop = close.scrollLeft = 0;
      },
    };
  }

  /** 放大按钮与勾选控件相互独立，看图不会改变选择。 */
  function thumbnail(item, { label, src }, zoom) {
    const button = element('button', 'camera-thumbnail');
    const title = item.label + ' · ' + label;
    button.type = 'button';
    button.setAttribute('aria-label', '放大查看' + title);
    const image = element('img');
    image.alt = title;
    const caption = element('span', '', label + ' · 放大');
    image.addEventListener('error', () => {
      image.hidden = true;
      button.disabled = true;
      caption.textContent = label + '无法显示，请在修改说明中要求补图。';
    });
    image.src = src;
    button.append(image, caption);
    button.addEventListener('click', () => zoom.show(src, title));
    return button;
  }

  /** 每项保留自己的输入框，比较不同视角时不丢失已编辑的参数。 */
  function createRow(item, zoom) {
    const card = element('article', 'camera-option');
    const label = element('label', 'camera-choice');
    const approved = current.selectedId === item.id ? current.selectionDetails
      : current.selectionDetails?.additionalViews?.find(view => view.id === item.id);
    const checkbox = element('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'game-camera';
    checkbox.value = item.id;
    checkbox.checked = Boolean(approved);
    checkbox.addEventListener('change', () => {
      if (checkbox.disabled) return;
      // 首次勾选确定主视角。仅在取消主视角时按候选原序递补，允许全部取消。
      if (!selectedId || selectedId === item.id) selectedId = rows.find(row => row.checkbox.checked)?.id;
      sync(false);
      onChange();
    });
    label.append(checkbox, element('strong', '', item.label));
    if (current.camera.recommendedIds.includes(item.id)) label.append(element('span', 'camera-recommended', '推荐'));
    const score = current.quality?.items?.find(record => record.id === item.id)?.score;
    if (Number.isFinite(score)) label.append(element('span', 'camera-score', score.toFixed(1) + ' 分'));
    const role = element('strong', 'camera-role');
    const promote = element('button', 'camera-promote', '设为主视角');
    promote.type = 'button';
    promote.setAttribute('aria-label', '将「' + item.label + '」设为主视角');
    promote.addEventListener('click', () => {
      if (promote.disabled || !checkbox.checked) return;
      selectedId = item.id;
      sync(false);
      onChange();
    });
    const controls = element('div', 'camera-controls');
    controls.append(role, promote);
    card.append(label, controls);
    if (item.view !== item.label) card.append(element('div', 'camera-view', item.view));
    const images = element('div', 'camera-images');
    images.append(...item.images.map(image => thumbnail(item, image, zoom)));
    card.append(images);
    const facts = element('dl');
    for (const [name, text] of [['优势', item.benefit], ['操作', item.controls], ['风险', item.risk], ['成本', item.cost]]) {
      facts.append(element('dt', '', name), element('dd', '', text));
    }
    const details = element('details');
    details.append(element('summary', '', '高级参数'));
    if (approved) details.open = true;
    if (current.decision === 'PENDING') {
      details.append(element('p', '', '每项必填，最多 500 字。新增遮挡、缩放或切换时，请先提交修改意见补充对应示意图。'));
    }
    const fields = Object.entries(item.settings).map(([key, text]) => {
      const field = element('label', '', key);
      const input = element('textarea');
      input.maxLength = maxLength;
      input.required = true;
      input.rows = 2;
      input.value = approved ? approved.settings[key] : text;
      input.addEventListener('input', () => {
        updateHint();
        onChange();
      });
      field.append(input);
      details.append(field);
      return [key, input];
    });
    card.append(facts, details);
    return { id: item.id, label: item.label, card, checkbox, controls, role, promote, details, fields };
  }

  /** 只读取勾选项，按候选原序收集其他视角。任一已选项缺少参数都不能批准。 */
  function selection() {
    let settings;
    const additionalViews = [];
    for (const row of rows) {
      if (!row.checkbox.checked) continue;
      const values = Object.fromEntries(row.fields.map(([key, input]) => [key, input.value.trim()]));
      if (!validSettings(values)) return;
      if (row.id === selectedId) settings = values;
      else additionalViews.push({ id: row.id, settings: values });
    }
    if (settings) return { selectedId, selectionDetails: { settings, ...(additionalViews.length && { additionalViews }) } };
  }

  /** 整卡和视角区共用实际选择校验，区分尚未勾选与已选参数缺失。 */
  function blocker() {
    if (!selectedId) return '请至少选择一个视角。';
    return selection() ? '' : '请展开已选视角的高级参数，确保每项填写 1 至 500 字。';
  }

  /** 折叠参数后仍提示缺项，避免用户无法判断不能确认的原因。 */
  function updateHint() {
    const selected = rows.filter(row => row.checkbox.checked);
    const primary = selected.find(row => row.id === selectedId);
    hint.hidden = current.decision !== 'PENDING';
    hint.textContent = (primary ? '已选 ' + selected.length + ' 个视角，主视角为「' + primary.label + '」。' : '') + blocker();
  }

  /** 只锁定能改变结果的控件，历史卡仍可放大图片和查看参数。 */
  function sync(disabled) {
    refresh.disabled = disabled;
    for (const { id, checkbox, controls, role, promote, details, fields } of rows) {
      checkbox.disabled = disabled;
      controls.hidden = details.hidden = !checkbox.checked;
      role.textContent = id === selectedId ? '主视角' : '辅助视角';
      promote.hidden = !checkbox.checked || id === selectedId || current.decision !== 'PENDING';
      promote.disabled = disabled || promote.hidden;
      for (const [, input] of fields) input.disabled = disabled || !checkbox.checked;
    }
    updateHint();
  }

  /** 回执或重开时按服务端实际选择重建，提交失败时继续复用未改动的输入框。 */
  function render(snapshot, disabled) {
    root.hidden = snapshot.reviewKind !== 'game-camera';
    actions.hidden = root.hidden || snapshot.decision !== 'PENDING';
    if (root.hidden) return;
    if (current !== snapshot) {
      current = snapshot;
      selectedId = snapshot.selectedId;
      const { camera } = snapshot;
      const intro = element('div', 'camera-intro');
      intro.append(element('strong', '', dimensions[camera.dimension] + ' · ' + camera.scene));
      if (camera.specified) intro.append(element('p', '', '用户指定依据：' + camera.specified));
      const recommended = camera.recommendedIds.map(id => camera.candidates.find(item => item.id === id).label);
      intro.append(element('p', '', '推荐「' + recommended.join('」、「') + '」的理由：' + camera.reason));
      if (current.decision === 'PENDING') {
        intro.append(element('p', '', '可多选。第一个勾选的视角为主视角，之后可将其他已选视角设为主视角。'));
      }
      const grid = element('div', 'camera-grid');
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', '游戏视角候选（可多选）');
      const zoom = createZoom();
      hint = element('p', 'camera-hint');
      hint.setAttribute('role', 'status');
      rows = camera.candidates.map(item => createRow(item, zoom));
      grid.append(...rows.map(row => row.card));
      root.replaceChildren(intro, grid, hint, zoom.dialog);
    }
    sync(disabled);
  }

  refresh.addEventListener('click', () => { if (!refresh.disabled) regenerate(); });
  return { valid, matches, selection, render, blocker };
}
