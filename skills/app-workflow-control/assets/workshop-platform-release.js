const workshopPlatformSelections = new WeakMap();

/** 项目工坊的阶段 8 共用渲染器，写入与导出均交给已绑定项目的工坊工具。 */
function mountPlatformRelease({ container, selectionKey = container, data, callTool, projectPath, sendMessage, reload, initialPlatformId, selectedRequestId }) {
  const statuses = { ready: '已准备', missing: '待准备', stale: '待重新核对', mismatch: '与当前选择不一致' };
  const requestLabels = { 'generate-icon': '生成图标', 'generate-startup': '生成并替换启动页', 'generate-image': '生成图片',
    'check-sdk': '检查 SDK', 'check-app-store-preflight': '运行提审预检',
    'export-materials': '导出物料', export: '导出候选' };
  const packagingLabels = { cleanup: '清理', compression: '压缩' };
  const packagingReasons = { cleanup: '项目清理缺少成功记录', compression: '资源压缩缺少成功记录' };
  const imageActions = { 'app-icon': 'generate-icon', 'startup-image': 'generate-startup' };
  // 新的详情节点仍复用同一工作项下的草稿，切换项目或工作项时不能带出未提交内容。
  const previous = workshopPlatformSelections.get(selectionKey);
  const selection = previous && previous.workItemPath === data.workItemPath && previous.projectPath === projectPath ? previous.selection : { platformId: initialPlatformId || '', mode: 'release', note: '', drafts: new Map(), handoffs: new Map() };
  if (data.selectedPlatformId) selection.platformId = data.selectedPlatformId;
  if (data.selectedMode) selection.mode = data.selectedMode;
  workshopPlatformSelections.set(selectionKey, { projectPath, workItemPath: data.workItemPath, selection });
  let busy = false;

  /** 所有来自工作区的名称和路径用文本节点展示，避免文档内容进入 HTML。 */
  function node(tag, className = '', text = '') {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  /** 复制后只反馈结果，文件引用由剪贴板交付。 */
  function copyButton(label, value, confirmation) {
    const button = node('button', '', label);
    button.type = 'button';
    button.disabled = busy;
    button.addEventListener('click', async () => {
      try {
        await copyWorkshopText(value);
        selection.note = confirmation;
      } catch (error) { selection.note = workshopCardDetail(error.message) || '复制失败，请重试。'; }
      if (root.isConnected) render();
    });
    return button;
  }

  const root = node('div', 'workshop-platform-release');
  root.id = 'workshop-platform-release';
  container.replaceChildren(root);

  /** 首次发送和手动重发共用工具提供的原文，仅在宿主确认接收后收起操作。 */
  async function deliver(requestId, message) {
    // 首次工具返回的正文可能已含续作回执，失败时仍优先复制这份正文。
    if (!selection.handoffs.has(requestId)) selection.handoffs.set(requestId, { message });
    if (!sendMessage) {
      selection.note = '';
      return;
    }
    try {
      await sendMessage(message);
      selection.handoffs.set(requestId, { delivered: true });
      selection.note = '已通知当前聊天。';
    } catch {
      selection.note = '未能确认发送结果，请先核对当前聊天。';
    }
  }

  /** 重发不再登记平台任务。与其他操作共用忙碌状态，挡住同一按钮的连续点击。 */
  async function resend(id, message) {
    if (busy || !root.isConnected || selection.handoffs.get(id)?.delivered) return;
    busy = true;
    selection.note = '正在发送…';
    render();
    try {
      await deliver(id, message);
    } finally {
      busy = false;
      if (root.isConnected) render();
    }
  }

  /** 保存平台资料或登记新任务，交接失败时仍保留已登记的待办。 */
  async function execute(platform, toolName, args, draftKey) {
    if (busy || !root.isConnected) return;
    busy = true;
    selection.note = '正在处理…';
    render();
    try {
      const result = await callTool(toolName, { projectPath, platformId: platform.id, revision: platform.revision,
        ...(data.workItemPath && { workItemPath: data.workItemPath }), ...(data.selectedMode && { selectedMode: data.selectedMode }), ...args });
      if (result?.platformRelease) data = data.selectedPlatformId ? { ...result.platformRelease,
        selectedPlatformId: data.selectedPlatformId, platforms: result.platformRelease.platforms.filter(row => row.id === data.selectedPlatformId) }
        : result.platformRelease;
      if (draftKey) selection.drafts.delete(draftKey);
      selection.note = '已保存。';
      if (typeof result?.message === 'string') await deliver(result.requestId, result.message);
    } catch (error) {
      selection.note = workshopCardDetail(error.message) || '请求未完成，请重试。';
    } finally {
      busy = false;
      if (root.isConnected) render();
    }
  }

  /** 标签支持方向键、首尾导航和清晰的选中状态。 */
  function tabList(label, entries, selected, select, controls) {
    const list = node('nav', 'workshop-preview-tabs platform-release-tabs');
    list.setAttribute('role', 'tablist');
    list.setAttribute('aria-label', label);
    const buttons = entries.map(([id, title]) => {
      const button = node('button', '', title);
      button.type = 'button';
      button.id = `${controls}-${id}`;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(id === selected));
      button.setAttribute('aria-controls', controls);
      button.tabIndex = id === selected ? 0 : -1;
      button.disabled = busy;
      button.addEventListener('click', () => {
        select(id);
        document.getElementById(`${controls}-${id}`)?.focus();
      });
      list.append(button);
      return button;
    });
    list.addEventListener('keydown', (event) => {
      const index = buttons.indexOf(event.target);
      if (index < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      let next = event.key === 'Home' ? 0 : entries.length - 1;
      if (event.key.startsWith('Arrow')) next = (index + entries.length + (event.key === 'ArrowLeft' ? -1 : 1)) % entries.length;
      select(entries[next][0]);
      document.getElementById(`${controls}-${entries[next][0]}`)?.focus();
    });
    return list;
  }

  /** 每次只保存当前材料或字段，失败时保持所在平台和模式。 */
  function fieldRow(platform, definition, stored, section, mode) {
    const row = node('div', 'platform-release-item');
    const evidence = section === 'wechat-evidence';
    const title = definition.label + (definition.required ? '（必填）' : '');
    const usesPath = ['image', 'file'].includes(definition.kind) || ['output-directory', 'web-entry'].includes(definition.id);
    const label = node('label', 'platform-release-field', usesPath ? '项目内路径' : title);
    const input = node(Array.isArray(definition.options) ? 'select' : 'input');
    // 签名凭据及环境变量只通过现有本地配置通道处理。
    if (definition.kind === 'secret' || ['keystore', 'key-alias', 'certificate', 'provisioning-profile'].includes(definition.id)) {
      input.setAttribute('data-workshop-private', '');
    }
    if (definition.options) {
      for (const value of ['', ...definition.options]) {
        const opt = node('option', '', value || '请选择');
        opt.value = value;
        input.append(opt);
      }
    } else {
      input.type = 'text';
      input.maxLength = 4096;
      input.placeholder = definition.kind === 'secret' ? '本机环境变量名' : definition.kind === 'text' ? '' : '项目内相对路径';
    }
    const draftKey = JSON.stringify([platform.id, section, mode, definition.id]);
    input.value = selection.drafts.get(draftKey) ?? stored?.value ?? '';
    input.addEventListener('input', () => { selection.drafts.set(draftKey, input.value); });
    input.disabled = busy || !data.workItemPath || (evidence && !platform.supported);
    if (evidence) {
      input.required = true;
      input.placeholder = '项目内 JSON 文件相对路径';
    }
    input.autocomplete = 'off';
    label.append(input);
    const form = node('form', 'platform-release-form');
    const submit = node('button', '', evidence ? '保存证据' : '回填');
    submit.type = 'submit';
    submit.disabled = input.disabled;
    form.append(label, submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = input.value.trim();
      if (input.disabled || (evidence && !value)) return;
      void execute(platform, 'save_platform_release', { section, itemId: definition.id,
        ...(value && { value }), ...(mode && { mode }) }, draftKey);
    });
    // 路径只在主动编辑时可见，平时显示材料名称、预览和状态。
    if (usesPath) {
      const edit = node('details');
      const verb = stored?.value ? '更换' : '设置';
      edit.append(node('summary', '', `${verb}${definition.label}`), form);
      row.append(node('p', '', title), edit);
    } else row.append(form);
    const status = evidence && stored?.status === 'ready' ? '已登记本地核对记录' : statuses[stored?.status];
    row.append(node('p', 'workshop-muted', status || '待准备'));
    if (definition.kind === 'secret') row.append(node('p', 'workshop-muted', '密码原值在本机构建环境中配置。'));
    if (typeof stored?.preview === 'string' && /^data:image\/(?:png|jpeg|webp);base64,/u.test(stored.preview)) {
      const image = node('img', 'platform-release-image');
      image.src = stored.preview;
      image.alt = `${definition.label}预览`;
      row.append(image);
    }
    const action = section === 'material' && definition.generate && (imageActions[definition.id] || 'generate-image');
    if (action) {
      const latest = platform.requests?.findLast((request) => request.action === action
        && (action !== 'generate-image' || request.itemId === definition.id));
      const pending = latest?.status === 'pending';
      const retry = Boolean(stored?.value) || ['failed', 'stale'].includes(latest?.status);
      const name = definition.id === 'app-icon' ? '图标' : definition.id === 'startup-image' ? '启动页' : definition.label;
      const caption = pending ? `${name}${stored?.value ? '重新' : ''}生成中…`
        : retry ? `重新生成${name}` : action === 'generate-image' ? `生成${name}` : requestLabels[action];
      row.append(actionButton(platform, action, pending || !platform.supported || !data.workItemPath,
        action === 'generate-image' ? { itemId: definition.id } : {}, caption));
      if (latest?.status === 'failed') row.append(node('p', 'workshop-muted', workshopCardDetail(latest.detail) || '生成失败，可重新生成。'));
    }
    return row;
  }

  /** 读取前后都保护正在编辑的表单，避免打断输入或收起展开的路径编辑器。 */
  function editing() {
    const active = root.getRootNode().activeElement;
    return active?.matches('input:not([type=checkbox]), select, textarea:not([readonly])') && root.contains(active);
  }

  /** 返回前台时只刷新当前已展开的平台和构建模式，不切换到其他待办。 */
  async function refreshPending() {
    if (!root.isConnected || busy || editing() || !data.platforms.some((platform) =>
      platform.requests?.some(({ status }) => status === 'pending'))) return;
    const before = data;
    const response = await callTool('read_app_workshop_stage', { projectPath, stageId: 'release', workItemPath: before.workItemPath,
      ...(before.selectedPlatformId && { view: 'detail', platformId: before.selectedPlatformId }), ...(before.selectedMode && { selectedMode: before.selectedMode }) });
    if (!root.isConnected || busy || data !== before || editing()) return;
    const updated = response?.platformRelease;
    if (response?.stageId !== 'release' || !updated || updated.workItemPath !== before.workItemPath) return;
    if (updated.platforms.some((platform, index) => platform.revision !== before.platforms[index]?.revision)) {
      data = updated;
      render();
    }
  }

  /** 展示 SDK 的目录默认值、当前选择、工程实际结果及证据。 */
  function sdkRow(platform, sdk) {
    const state = platform.values?.sdks?.[sdk.id];
    const row = node('div', 'platform-release-item');
    const label = node('label', 'platform-release-sdk');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = state?.configured ?? sdk.defaultEnabled;
    box.disabled = busy || sdk.required || !data.workItemPath;
    box.addEventListener('change', () => { void execute(platform, 'save_platform_release', {
      section: 'sdk', itemId: sdk.id, enabled: box.checked,
    }); });
    label.append(box, node('span', '', sdk.label));
    const enabled = typeof state?.enabled === 'boolean' ? (state.enabled ? '开启' : '关闭') : '待检查';
    row.append(label, node('p', 'workshop-muted', `目录默认${sdk.defaultEnabled ? '开启' : '关闭'} · 工程实际${enabled} · ${statuses[state?.status] || '待核对'}`));
    return row;
  }

  /** 只按已确认的方案展示埋点、素材和核对项，勾选草稿不改变证据归属。 */
  function wechatPlan(platform) {
    const { plan, checks, projectId, source, genres } = platform.wechatOperations;
    const saved = node('div', 'platform-release-item');
    const origin = source === 'gdd' ? '阶段 2 已确认' : '平台已保存';
    const genre = genres.find(({ id }) => id === plan.genre)?.label;
    saved.append(node('h4', '', `${origin} · ${genre} · ${plan.steps.map(step => step.label).join('、') || '暂不接入'}`));
    if (!plan.selected.length) return saved;
    if (plan.events.length || plan.drafts.length) {
      const materials = node('details');
      const title = [plan.events.length && '运营埋点', plan.drafts.length && '素材草稿'].filter(Boolean).join('与');
      materials.append(node('summary', '', title));
      if (plan.events.length) materials.append(node('p', '', plan.events.join('、')));
      for (const draft of plan.drafts) materials.append(node('p', '', draft));
      saved.append(materials);
    }
    const evidence = node('details');
    evidence.open = Boolean(selection.wechatEvidenceOpen);
    evidence.addEventListener('toggle', () => { if (evidence.isConnected) selection.wechatEvidenceOpen = evidence.open; });
    evidence.append(node('summary', '', '核对证据'),
      node('p', 'workshop-muted', `填写项目内已有的 JSON 文件路径。文件须含 projectId（${projectId}）、operation（下列能力 ID）、observation（实际核对结果）和 verified（true）。请勿填写密钥或凭据。`));
    const grid = node('div', 'platform-release-grid');
    for (const check of checks) {
      if (!plan.selected.includes(check.id)) continue;
      grid.append(fieldRow(platform, { id: check.id, label: `${check.label}（${check.id}）`, kind: 'file' }, check, 'wechat-evidence'));
    }
    evidence.append(grid);
    saved.append(evidence);
    return saved;
  }

  /** 推荐只标记可选项。沿用当前项目和工作项的草稿，明确保存后才写入平台。 */
  function wechatOperations(platform, actionsDisabled) {
    const { genres, catalog, recommendations, plan, source } = platform.wechatOperations;
    const key = JSON.stringify([platform.id, 'wechat-operations', 'plan']);
    // 阶段 2 确认后以签署范围为准，清除先前未提交的平台草稿，核对记录仍可单独回填。
    const locked = source === 'gdd';
    if (locked) selection.drafts.delete(key);
    const draft = selection.drafts.get(key) ?? plan;
    const disabled = busy || actionsDisabled || locked;
    const section = node('details', 'platform-release-section wechat-operations');
    section.open = Boolean(selection.wechatOpen);
    section.addEventListener('toggle', () => { if (section.isConnected) selection.wechatOpen = section.open; });
    if (platform.wechatOperations.blocked) {
      section.append(node('summary', '', '微信小游戏运营'), node('p', 'workshop-notice', '阶段 2 产品依据待核对，请检查当前游戏项目和版本范围后重试。'));
      return section;
    }
    section.append(node('summary', '', '微信小游戏运营'), node('p', 'workshop-muted', locked
      ? '运营范围已在阶段 2 确认。如需修改，请回到阶段 2 的「版本范围、成长与验收」复审。'
      : '选择游戏类型后，可采用推荐或自定义多选。保存仅记录方案，不会自动开通能力。'));
    const toolbar = node('div', 'platform-release-form');
    const field = node('label', 'platform-release-field', '游戏类型');
    const genre = node('select');
    for (const { id, label } of [{ id: '', label: '请选择' }, ...genres]) {
      const option = node('option', '', label);
      option.value = id;
      genre.append(option);
    }
    genre.value = draft?.genre ?? '';
    genre.disabled = disabled;
    field.append(genre);
    const recommend = node('button', '', '采用推荐');
    const skip = node('button', '', '暂不接入');
    const save = node('button', '', '保存运营方案');
    recommend.type = skip.type = save.type = 'button';
    skip.disabled = disabled;
    toolbar.append(field, recommend, skip);
    section.append(toolbar);

    const groups = new Map();
    const choices = [];
    for (const entry of catalog) {
      if (!groups.has(entry.group)) {
        const group = node('fieldset');
        const grid = node('div', 'platform-release-grid');
        group.append(node('legend', '', entry.group), grid);
        groups.set(entry.group, grid);
        section.append(group);
      }
      const row = node('div', 'wechat-choice');
      const label = node('label', 'platform-release-sdk');
      const box = node('input');
      box.type = 'checkbox';
      box.value = entry.id;
      box.disabled = disabled;
      box.checked = draft?.selected.includes(entry.id) ?? false;
      box.addEventListener('change', () => update(true));
      const badge = node('small', '', '推荐');
      choices.push({ box, badge });
      label.append(box, node('span', '', entry.label), badge);
      const details = node('details');
      const summary = node('summary', 'workshop-muted', '说明');
      summary.setAttribute('aria-label', `${entry.label}接入说明`);
      details.append(summary, node('p', '', entry.reason), node('p', '', `流程：${entry.flow}`),
        node('p', '', `前提：${entry.requires}`), node('p', '', `核对：${entry.check}`), node('p', '', `降级：${entry.fallback}`));
      if (entry.apis.length) details.append(node('p', '', `接口：${entry.apis.join('、')}`));
      row.append(label, details);
      groups.get(entry.group).append(row);
    }
    const footer = node('div', 'platform-release-form');
    const count = node('p', 'workshop-muted');
    count.setAttribute('role', 'status');
    footer.append(save, count);
    section.append(footer);
    if (plan) section.append(wechatPlan(platform));

    /** 就地更新勾选与提示，避免编辑时重建焦点或折叠说明。 */
    function update(changed, replace) {
      const suggested = recommendations[genre.value] ?? [];
      const selected = [];
      for (const { box, badge } of choices) {
        badge.hidden = !suggested.includes(box.value);
        if (replace) box.checked = replace.includes(box.value);
        if (box.checked) selected.push(box.value);
      }
      if (changed) selection.drafts.set(key, { genre: genre.value, selected });
      recommend.disabled = disabled || !suggested.length;
      save.disabled = disabled || !genre.value || !selection.drafts.has(key);
      count.textContent = selection.drafts.has(key)
        ? `未保存 · ${selected.length ? `已选 ${selected.length} 项` : '保存后暂不接入'}` : '';
    }
    genre.addEventListener('change', () => update(true));
    recommend.addEventListener('click', () => update(true, recommendations[genre.value]));
    skip.addEventListener('click', () => update(true, []));
    save.addEventListener('click', () => {
      void execute(platform, 'save_platform_release', { section: 'wechat-operations', itemId: 'plan',
        value: JSON.stringify(selection.drafts.get(key)) }, key);
    });
    update(false);
    return section;
  }

  /** 历史和重发使用原请求范围，避免部分完成后把旧任务误标成当前缺项。 */
  function requestLabel({ action, packagingTasks }) {
    return action === 'run-packaging' ? `执行${packagingTasks.map((key) => packagingLabels[key]).join('和')}` : requestLabels[action];
  }

  /** 仅提交按钮渲染时显示的操作范围，服务器会再次核验导出条件和项目缺项。 */
  function actionButton(platform, action, disabled, args = {}, label = requestLabels[action]) {
    const button = node('button', '', label);
    button.type = 'button';
    button.disabled = busy || disabled;
    button.addEventListener('click', () => { void execute(platform, 'request_platform_release_action', { action, ...args }); });
    return button;
  }

  /** 清理和压缩的成功记录由项目共享，待办仍在发起平台上重发或复制。 */
  function packagingRow(platform, actionsDisabled) {
    const row = node('div', 'platform-release-item');
    const { cleanup, compression, ready } = data.packaging;
    if (ready) {
      row.append(node('p', '', `项目清理成功 ${cleanup} 次 · 资源压缩成功 ${compression} 次`));
      return row;
    }
    // 按清理、压缩的顺序提交缺项。部分成功后重试只执行仍缺记录的任务。
    const packagingTasks = Object.keys(packagingReasons).filter((key) => data.packaging[key] === 0);
    const reasons = packagingTasks.map((key) => packagingReasons[key]).join('，');
    const label = requestLabel({ action: 'run-packaging', packagingTasks });
    const pending = data.platforms.find((entry) => entry.requests?.some(
      ({ action, status }) => action === 'run-packaging' && status === 'pending'));
    row.append(node('p', 'workshop-notice', `${reasons}，暂不能导出候选。`),
      node('p', 'workshop-muted', '只执行缺少成功记录的任务，保留原件。'),
      actionButton(platform, 'run-packaging', actionsDisabled || Boolean(pending), { packagingTasks }, `一键${label}`));
    if (pending) {
      row.append(node('p', 'workshop-muted', `${pending.label} 正在${label}。`));
    } else {
      const latest = platform.requests?.findLast(({ action }) => action === 'run-packaging');
      if (latest?.status === 'failed') row.append(node('p', 'workshop-muted', workshopCardDetail(latest.detail) || '执行失败，请重试。'));
    }
    return row;
  }

  /** 下载时按当前工作项和已完成的请求重新读取 ZIP，超额时可复制位置。 */
  async function downloadMaterials(platform, request) {
    if (busy || !root.isConnected) return;
    busy = true;
    selection.note = '正在准备下载…';
    render();
    try {
      const archive = await callTool('read_platform_materials_archive', { projectPath,
        workItemPath: data.workItemPath, platformId: platform.id, requestId: request.id });
      if (!archive || archive.mimeType !== 'application/zip' || typeof archive.data !== 'string'
        || archive.data.length > 4 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(archive.data)) {
        throw new Error('物料包无法下载，请使用复制位置按钮。');
      }
      const bytes = Uint8Array.from(window.atob(archive.data), (character) => character.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: archive.mimeType }));
      const link = node('a');
      link.href = url;
      link.download = typeof archive.name === 'string' ? archive.name.split(/[\\/]/u).at(-1) : 'materials.zip';
      document.body.append(link);
      try { link.click(); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
      selection.note = '已准备下载物料包。';
    } catch (error) {
      selection.note = workshopCardDetail(error.message) || '物料包下载失败，请使用复制位置按钮。';
    } finally {
      busy = false;
      if (root.isConnected) render();
    }
  }

  /** 根据回填数据更新卡片，保留已选的平台和模式。 */
  function render() {
    const platforms = data.platforms || [];
    const platform = platforms.find(({ id }) => id === selection.platformId) || platforms[0];
    root.replaceChildren();
    if (!platform) return;
    selection.platformId = platform.id;
    const mode = platform.modes?.[selection.mode] ? selection.mode : 'debug';
    selection.mode = mode;
    const modes = Object.entries(platform.modes || {}).filter(([, config]) => config);
    const panel = node('section', 'platform-release-content');
    panel.id = 'platform-release-tab';
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `platform-release-tab-${platform.id}`);
    const title = node('h3', '', platform.label);
    const description = node('div', 'workshop-muted', platform.description);
    panel.append(title);
    if (window.workshopReviewVisual) {
      // 只展示真实平台清单和所选构建模式。图中列出栏目不代表 SDK 已接入或发布已授权。
      const diagram = node('div', 'workshop-review-evidence');
      const items = [];
      if (platform.materials.length) items.push({ title: '文件与材料', children: platform.materials.map((row) => row.label) });
      if (platform.sdks.length) items.push({ title: 'SDK 接入', children: platform.sdks.map((row) => row.label) });
      const selected = platform.modes?.[mode];
      if (selected) items.push({ title: selected.label, children: selected.fields?.map((row) => row.label) });
      window.workshopReviewVisual.render(diagram, { title: platform.label, kind: '提审范围', text: platform.description, items });
      panel.append(diagram);
      window.workshopReviewVisual.compact(description, '查看平台说明');
    }
    panel.append(description);
    const actionsDisabled = !platform.supported || !data.workItemPath;
    if (actionsDisabled) panel.append(node('p', 'workshop-notice', data.stack ? '当前技术栈未确认支持此平台。' : '请选择已登记的项目工作项。'));
    const media = node('section', 'platform-release-section');
    media.append(node('h4', '', '文件与材料'));
    const materialGrid = node('div', 'platform-release-grid');
    for (const entry of platform.materials) materialGrid.append(fieldRow(platform, entry, platform.values?.materials?.[entry.id], 'material'));
    media.append(materialGrid);
    const archives = (platform.requests || []).filter(({ action }) => action === 'export-materials');
    const latestArchive = archives.at(-1);
    const availableArchive = archives.findLast(({ status, output }) => status === 'completed' && output);
    const pendingArchive = latestArchive?.status === 'pending';
    media.append(actionButton(platform, 'export-materials', !data.workItemPath || pendingArchive, undefined,
      pendingArchive ? '物料导出中…' : availableArchive ? '重新导出物料' : '导出物料'));
    if (workshopCardDetail(latestArchive?.detail)) media.append(node('p', 'workshop-muted', latestArchive.detail));
    if (availableArchive) {
      const path = typeof availableArchive.output === 'string' ? availableArchive.output : availableArchive.output.path;
      media.append(node('p', 'platform-release-record', '物料包已生成'));
      if (availableArchive.downloadable) {
        const download = node('button', '', '下载物料包');
        download.type = 'button';
        download.disabled = busy;
        download.addEventListener('click', () => { void downloadMaterials(platform, availableArchive); });
        media.append(download);
      }
      media.append(copyButton('复制物料包位置', path, '物料包位置已复制。'));
    }
    panel.append(media);
    if (platform.id === 'app-store') {
      const section = node('section', 'platform-release-section');
      const latestPreflight = (platform.requests || []).findLast(({ action }) => action === 'check-app-store-preflight');
      const pending = latestPreflight?.status === 'pending';
      section.append(node('h4', '', '提审预检'), actionButton(platform, 'check-app-store-preflight', actionsDisabled || pending,
        undefined, pending ? '预检进行中…' : '运行提审预检'));
      if (latestPreflight?.status === 'completed' && latestPreflight.evidence) {
        section.append(node('p', 'workshop-muted', workshopCardDetail(latestPreflight.detail)));
        section.append(copyButton('复制预检报告位置', latestPreflight.evidence, '预检报告位置已复制。'));
      } else if (latestPreflight?.status === 'failed') {
        section.append(node('p', 'workshop-muted', workshopCardDetail(latestPreflight.detail) || '预检失败，请重试。'));
      } else if (latestPreflight?.status === 'stale') section.append(node('p', 'workshop-muted', '预检报告已失效，请重新运行。'));
      panel.append(section);
    }
    if (platform.sdks.length || platform.signedRelease) {
      const section = node('section', 'platform-release-section');
      section.append(node('h4', '', 'SDK 接入'), actionButton(platform, 'check-sdk', actionsDisabled));
      if (platform.signedRelease) section.append(node('p', 'workshop-muted', '正式签名包需核对隐私选择前后的 SDK 初始化、实际调用与自动启动。'));
      const grid = node('div', 'platform-release-grid');
      for (const sdk of platform.sdks) grid.append(sdkRow(platform, sdk));
      section.append(grid);
      panel.append(section);
    }
    if (platform.id === 'wechat-minigame' && platform.wechatOperations) panel.append(wechatOperations(platform, actionsDisabled));
    const build = node('section', 'platform-release-section');
    build.append(node('h4', '', '构建与导出'), packagingRow(platform, actionsDisabled));
    build.append(tabList('构建模式', modes.map(([id, spec]) => [id, spec.label]), mode,
      (id) => { if (data.selectedMode) return reload(id); selection.mode = id; render(); }, 'platform-release-build'));
    const buildPanel = node('div', 'platform-release-grid');
    buildPanel.id = 'platform-release-build';
    buildPanel.setAttribute('role', 'tabpanel');
    buildPanel.setAttribute('aria-labelledby', `platform-release-build-${mode}`);
    for (const field of platform.modes?.[mode]?.fields || []) {
      buildPanel.append(fieldRow(platform, field, platform.values?.modes?.[mode]?.[field.id], 'field', mode));
    }
    const readiness = platform.readiness?.[mode];
    build.append(buildPanel);
    if (mode === 'release' && platform.engineSplash) {
      build.append(node('p', 'workshop-muted', platform.values?.materials?.['startup-image']?.value
        ? '正式导出将使用所选启动图并检查默认引擎标识已移除。'
        : '正式导出默认关闭引擎启动页，已有自定义启动图时保留。系统启动屏不变。'));
    }
    // 项目级缺项已在执行按钮旁提示，构建模式下只列其余条件。
    const missing = readiness?.missing?.filter((reason) => !Object.values(packagingReasons).includes(reason));
    if (missing?.length) build.append(node('p', 'workshop-muted', `待准备：${missing.join('、')}`));
    build.append(actionButton(platform, 'export', actionsDisabled || !readiness?.ready, { mode }));
    const requests = platform.requests || [];
    const built = requests.findLast((entry) => entry.action === 'export' && entry.mode === mode && entry.status === 'completed' && entry.output);
    if (built) build.append(copyButton('复制候选位置', built.output, '候选位置已复制。'));
    panel.append(build);
    // 本地候选与外部发布分开授权，检查清单不签发发布凭据。
    const checklist = node('details', 'platform-release-section');
    checklist.append(node('summary', '', '发布前核对与授权'));
    const checks = [
      readiness?.ready ? '构建配置已就绪，请核对版本号和目标平台。' : '构建配置尚未就绪。',
      built ? '已导出本地候选，请核对验收版本与候选位置。' : '本模式还没有已导出的本地候选。',
      '核对隐私声明、权限、SDK 和商店物料授权，复查遗留问题与未验证事项。',
      '本地验收不授权签名、上传或正式发布。在原对话明确授权平台、版本和操作后才能执行。',
    ];
    for (const text of checks) checklist.append(node('p', 'workshop-muted', text));
    panel.append(checklist);
    if (requests.length) {
      const history = node('section', 'platform-release-section');
      history.append(node('h4', '', '执行记录'));
      const selected = requests.find(({ id }) => id === selectedRequestId);
      const latest = [...(selected ? [selected] : []), ...[...requests].reverse().filter(({ id }) => id !== selectedRequestId)].slice(0, 8);
      for (const entry of latest) {
        const status = { completed: '已完成', failed: '失败', pending: '处理中', stale: '需重新发起' }[entry.status] || entry.status;
        const modeLabel = entry.mode ? ` ${platform.modes?.[entry.mode]?.label || entry.mode}` : '';
        history.append(node('p', 'platform-release-record', [requestLabel(entry) + modeLabel, status, workshopCardDetail(entry.detail)].filter(Boolean).join(' · ')));
      }
      panel.append(history);
    }
    const feedback = node('div', 'platform-release-feedback');
    const notice = node('p', 'workshop-muted', selection.note);
    notice.setAttribute('role', 'status');
    feedback.append(notice);
    const pendingIds = new Set(platforms.flatMap((entry) => (entry.requests || [])
      .filter(({ status }) => status === 'pending').map(({ id }) => id)));
    for (const id of selection.handoffs.keys()) {
      if (!data.selectedPlatformId && !pendingIds.has(id)) selection.handoffs.delete(id);
    }
    // 重开后无法从待办判断聊天是否收件，只恢复操作，不自动重发。
    const pending = requests.filter(({ id, status, message }) => {
      const local = selection.handoffs.get(id);
      return status === 'pending' && !local?.delivered && (message || local?.message);
    });
    if (pending.length) {
      feedback.append(node('p', 'workshop-muted', sendMessage
        ? '若当前聊天未收到请求，可重发或复制请求。' : '请复制请求到当前项目聊天继续。'));
    }
    for (const entry of pending) {
      const { id, action, message, itemId, mode } = entry;
      // 同平台可能同时有多张图片或不同模式的候选待办。
      const material = action === 'generate-image' && platform.materials.find((entry) => entry.id === itemId);
      const label = material ? `生成${material.label}` : requestLabel(entry) + (mode ? ` ${platform.modes?.[mode]?.label || mode}` : '');
      // 只用当前待办的原始交接指令重建续作身份，不能重发上一次投递的回执。
      if (sendMessage && message) {
        const retry = node('button', '', `重发${label}请求`);
        retry.type = 'button';
        retry.disabled = busy;
        retry.addEventListener('click', () => { void resend(id, message); });
        feedback.append(retry);
      }
      feedback.append(copyButton(`复制${label}请求`, selection.handoffs.get(id)?.message || message, '请求已复制。'));
    }
    const refresh = node('button', '', '刷新状态');
    refresh.type = 'button';
    refresh.disabled = busy;
    refresh.addEventListener('click', () => reload());
    feedback.append(refresh);
    root.append(tabList('接入平台', platforms.map(({ id, label }) => [id, label]), platform.id,
      (id) => { selection.platformId = id; selection.note = ''; render(); }, 'platform-release-tab'), feedback, panel);
  }

  render();
  return window.workshopCardActions.onResume(root, refreshPending);
}
