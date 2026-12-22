'use strict';

/** 阶段 2 的视角单选与参数草稿只在当前卡片内生效，确认和退回由共用页提交。 */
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

  /** 只允许自包含的位图，避免历史快照发出外部请求或嵌入活动文档。 */
  function valid({ camera, options, decision, selectedId, selectionDetails }) {
    if (!camera || !Object.hasOwn(dimensions, camera.dimension) || !hasText(camera.scene) || !hasText(camera.reason)
      || !Array.isArray(camera.candidates) || camera.candidates.length !== options.length
      || !options.some(({ id }) => id === camera.recommendedId)) return false;
    if (!camera.candidates.every((item, index) => item?.id === options[index].id && item.label === options[index].label
      && [item.view, item.benefit, item.risk, item.controls, item.cost].every(hasText) && validSettings(item.settings)
      && Array.isArray(item.images) && (item.images.length || hasText(camera.specified))
      && item.images.every(image => hasText(image?.label) && typeof image.src === 'string'
        && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/u.test(image.src)))) return false;
    if (decision !== 'APPROVED') return selectedId === undefined && selectionDetails === undefined;
    const selected = camera.candidates.find(item => item.id === selectedId);
    return Boolean(selected && validSettings(selectionDetails?.settings, selected.settings));
  }

  /** 核对送审材料和实际提交值，图片直接比较原字符串，避免序列化多份大图。 */
  function matches(next, choice) {
    const { camera } = current;
    const other = next.camera;
    if (!other || !['dimension', 'scene', 'specified', 'reason', 'recommendedId'].every(key => camera[key] === other[key])
      || other.candidates?.length !== camera.candidates.length) return false;
    if (choice && (next.selectedId !== choice.selectedId || !Object.entries(choice.selectionDetails.settings)
      .every(([key, text]) => next.selectionDetails?.settings?.[key] === text))) return false;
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

  /** 放大按钮与单选控件相互独立，看图不会改变选择。 */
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
    const radio = element('input');
    radio.type = 'radio';
    radio.name = 'game-camera';
    radio.value = item.id;
    radio.addEventListener('change', () => {
      if (radio.disabled) return;
      selectedId = item.id;
      sync(false);
      onChange();
    });
    label.append(radio, element('strong', '', item.label));
    if (item.id === current.camera.recommendedId) label.append(element('span', 'camera-recommended', '推荐'));
    const score = current.quality?.items?.find(record => record.id === item.id)?.score;
    if (Number.isFinite(score)) label.append(element('span', 'camera-score', score.toFixed(1) + ' 分'));
    card.append(label);
    if (item.view !== item.label) card.append(element('div', 'camera-view', item.view));
    if (item.images.length) {
      const images = element('div', 'camera-images');
      images.append(...item.images.map(image => thumbnail(item, image, zoom)));
      card.append(images);
    }
    const facts = element('dl');
    for (const [name, text] of [['优势', item.benefit], ['操作', item.controls], ['风险', item.risk], ['成本', item.cost]]) {
      facts.append(element('dt', '', name), element('dd', '', text));
    }
    const details = element('details');
    details.append(element('summary', '', '高级参数'));
    const approved = current.decision === 'APPROVED' && current.selectedId === item.id;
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
      input.value = approved ? current.selectionDetails.settings[key] : text;
      input.addEventListener('input', () => {
        updateHint();
        onChange();
      });
      field.append(input);
      details.append(field);
      return [key, input];
    });
    card.append(facts, details);
    return { id: item.id, label: item.label, card, radio, details, fields };
  }

  /** 仅从已选候选的原始参数名组装提交值，推荐项和唯一候选也必须手动选中。 */
  function selection() {
    const row = rows.find(item => item.id === selectedId);
    if (!row) return;
    const settings = Object.fromEntries(row.fields.map(([key, input]) => [key, input.value.trim()]));
    if (validSettings(settings)) return { selectedId, selectionDetails: { settings } };
  }

  /** 折叠参数后仍提示缺项，避免用户无法判断不能确认的原因。 */
  function updateHint() {
    const selected = rows.find(item => item.id === selectedId);
    hint.hidden = current.decision !== 'PENDING';
    hint.textContent = !selected ? '请选择一个视角，选中后可展开高级参数。'
      : selection() ? '已选择「' + selected.label + '」。' : '请展开高级参数，确保每项填写 1 至 500 字。';
  }

  /** 只锁定能改变结果的控件，历史卡仍可放大图片和查看参数。 */
  function sync(disabled) {
    refresh.disabled = disabled;
    for (const { id, radio, details, fields } of rows) {
      radio.checked = id === selectedId;
      radio.disabled = disabled;
      details.hidden = !radio.checked;
      for (const [, input] of fields) input.disabled = disabled || !radio.checked;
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
      const recommended = camera.candidates.find(item => item.id === camera.recommendedId);
      intro.append(element('p', '', '推荐「' + recommended.label + '」的理由：' + camera.reason));
      const grid = element('div', 'camera-grid');
      grid.setAttribute('role', 'radiogroup');
      grid.setAttribute('aria-label', '游戏视角候选');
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
  return { valid, matches, selection, render };
}
