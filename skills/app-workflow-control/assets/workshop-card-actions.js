/** 保留可读提示，从常见工具诊断中过滤本地文件路径。 */
function workshopCardDetail(value) {
  return typeof value === 'string' && !/[\\/]/u.test(value)
    && !/[^\s]+\.(?:json|md|txt|png|jpe?g|webp|zip|apk|aab|ipa|p12|jks|keystore|glb)\b/iu.test(value) ? value : '';
}

/** 独立面板也可按需刷新，预览卡额外同步共享客户端的交接读取开关。 */
window.workshopCardActions = (() => {
  let disconnected = false;

  /** 只有宿主确认恢复后才接受下一次激活，不在这里重放任何请求。 */
  function setDisconnected(value) {
    disconnected = value;
    window.workshopCardClient?.setDisconnected(value);
  }

  /** 每次返回前台最多查一次。切换阶段时由面板释放监听，避免旧请求继续访问项目。 */
  function onResume(root, read) {
    let active = false;
    let reading = false;
    let disposed = false;

    /** 标签切回通常同时触发可见性和焦点事件，失焦前只消费一次。 */
    async function resume(event) {
      if (disposed || root.isConnected === false) return dispose();
      if (event.type === 'blur' || document.hidden) {
        active = false;
        return;
      }
      if (active || reading || disconnected || root.closest?.('[hidden]')) return;
      active = reading = true;
      try {
        await read();
      } catch (error) {
        // 读取失败保留现有内容，传输关闭时连后续激活读取也暂停。
        if (!disposed && /transport (?:is )?closed/iu.test(error?.message)) setDisconnected(true);
      } finally {
        reading = false;
      }
    }

    /** 同步注销两个事件源，迟到的事件不能触发新请求。 */
    function dispose() {
      disposed = true;
      window.removeEventListener?.('focus', resume);
      window.removeEventListener?.('blur', resume);
      document.removeEventListener?.('visibilitychange', resume);
    }

    window.addEventListener?.('focus', resume);
    window.addEventListener?.('blur', resume);
    document.addEventListener?.('visibilitychange', resume);
    return dispose;
  }

  return { setDisconnected, onResume };
})();

/** 通过剪贴板交接请求或定位产物，受限宿主使用屏幕外输入框。 */
async function copyWorkshopText(value) {
  if (window.navigator?.clipboard?.writeText) {
    try { await window.navigator.clipboard.writeText(value); return; } catch { /* 尝试页面复制能力。 */ }
  }
  if (typeof document.execCommand !== 'function') throw new Error('剪贴板不可用，请启用剪贴板权限后重试。');
  const input = document.createElement('textarea');
  input.value = value;
  input.readOnly = true;
  input.style.position = 'fixed';
  input.style.left = '-10000px';
  input.setAttribute('aria-hidden', 'true');
  document.body.append(input);
  try {
    input.select();
    if (!document.execCommand('copy')) throw new Error('剪贴板不可用，请启用剪贴板权限后重试。');
  } finally {
    input.remove();
  }
}

/** 遮罩独立于工坊主体，锁住鼠标、触屏和键盘时仍允许读屏软件播报读取状态。 */
function createWorkshopReviewMask(root) {
  const mask = document.getElementById('workshop-reading');
  const label = document.getElementById('workshop-reading-label');
  let current, previousFocus;
  mask.hidden = true;
  /** 阶段详情和自动开卡可相继发起，只有最新请求有权恢复操作。 */
  return function beginReading(message = '正在读取审阅结果…') {
    if (!current) {
      previousFocus = root.contains?.(document.activeElement) ? document.activeElement : null;
      root.inert = true;
      root.setAttribute('aria-busy', 'true');
      mask.hidden = false;
    }
    label.textContent = message;
    const owner = Symbol();
    current = owner;
    /** 失败、超时和提前返回同样释放遮罩，保留表单原有的禁用条件。 */
    return function finishReading() {
      if (owner !== current) return;
      current = undefined;
      mask.hidden = true;
      root.inert = false;
      root.setAttribute('aria-busy', 'false');
      if (previousFocus?.isConnected && document.activeElement === document.body) previousFocus.focus({ preventScroll: true });
      previousFocus = null;
    };
  };
}

/** 同一窗口内按作用范围合并读请求。未完成请求不能跨刷新复用，缓存不得作为提交依据。 */
function createStageReader(callTool) {
  const pages = new Map();
  const pending = new Map();
  const locations = new Map();
  const scoreVersions = new Map();
  let size = 0, generation = 0, visible = '';
  /** 目录变动时不重载其他阶段。阶段内联稿件仍需匹配原审阅版本。 */
  function keyOf(data, args) {
    const project = data.current?.projectId;
    const items = (data.workItems || []).filter(item => item.projectId === project &&
      (args.ownerPath ? item.path === args.ownerPath : args.stageId === 'scene-production' && !args.moduleOverview ? item.path === args.workItemPath
        : item.stageId === args.stageId || (item.type === 'PROJECT' && ['commercial-initiation', 'requirements-scope', 'global-baseline'].includes(args.stageId))
          || (item.hasModuleChanges && !['cross-module-integration', 'global-integration-validation', 'release'].includes(args.stageId))));
    const revisions = items.map(row => [row.path, scoreVersions.get(row.path), row.changeStamp || row.updatedAt, row.reviewRound, row.state, row.visualStage]);
    const reviews = (data.reviewEntries || []).filter(row => row.stageId === args.stageId &&
      (!args.ownerPath || row.workItemPath === args.ownerPath) && (!args.visualStage || row.workItemPath === args.workItemPath)).map(row => [row.id, row.decision, row.reviewVersion]);
    return JSON.stringify([generation, project, args, revisions, reviews]);
  }
  /** 逐出最早的页面，给内嵌图片和长正文保留总量上限。 */
  function retain(key, value) {
    const bytes = JSON.stringify(value).length * 2;
    if (bytes > 12 * 1024 * 1024) return;
    while (pages.size >= 16 || size + bytes > 24 * 1024 * 1024) {
      const oldest = pages.keys().next().value;
      size -= pages.get(oldest).bytes;
      pages.delete(oldest);
    }
    pages.set(key, { value, bytes });
    size += bytes;
  }
  /** 每次展示返回独立对象，界面合并待审记录时不污染已缓存的服务端结果。 */
  async function read(data, args, force = false) {
    const key = keyOf(data, args);
    const stored = pages.get(key);
    const cacheable = data.stageStamp && args.stageId !== 'release' && args.view !== 'deletion';
    const cachedPage = stored?.value.modulePage ?? stored?.value.stagePage ?? stored?.value.workPage;
    // 工作项文件未改变时也可能移出三天范围，不能只按文件版本判断缓存。
    if (!force && stored && cacheable && Date.now() <= (cachedPage?.recentUntil ?? Infinity)) {
      return JSON.parse(JSON.stringify(stored.value));
    }
    const revision = generation;
    if (!pending.has(key)) {
      const request = callTool('read_app_workshop_stage', args).then(result => {
        if (cacheable && revision === generation && result?.stageId === args.stageId && !result.unavailableCount
          && (!args.attachmentId || result.attachmentId === args.attachmentId && result.output)) {
          const previous = pages.get(key);
          if (pages.delete(key)) size -= previous.bytes;
          retain(key, result);
        }
        return result;
      }).finally(() => { if (pending.get(key) === request) pending.delete(key); });
      pending.set(key, request);
    }
    return JSON.parse(JSON.stringify(await pending.get(key)));
  }
  /** 手动刷新、重置或提交后不得使用旧结果。普通目录更新由版本键隔离。 */
  function reset() { generation++; size = 0; pages.clear(); pending.clear(); scoreVersions.clear(); }
  /** 本页完成补评后即刻失效本项与其汇总；旧请求即使迟到也只会留在旧版本。 */
  function scored(path) { scoreVersions.set(path, (scoreVersions.get(path) || 0) + 1); }
  /** 保留每个已浏览范围的滚动位置，只在对应请求仍处于当前页面时恢复。 */
  function remember(data, args, root) {
    const key = JSON.stringify([data.current?.projectId, args]);
    if (visible && visible !== key) {
      locations.set(visible, [root.scrollTop || 0, window.scrollY || 0]);
      if (locations.size > 64) locations.delete(locations.keys().next().value);
    }
    visible = key;
    return () => {
      const position = locations.get(key);
      if (visible !== key || !position) return;
      root.scrollTop = position[0];
      window.scrollTo?.(0, position[1]);
    };
  }
  return { read, reset, remember, scored, list: createWorkshopStageList(read) };
}

/** 切换项目或阶段恢复最近三天，同阶段返回目录时保留展开状态。 */
function createWorkshopStageList(read) {
  let expanded;
  /** 首次只补齐近期记录，点击加载后复用已显示的全部工作项。 */
  return async function list(snapshot, args, force, current, first) {
    const scope = JSON.stringify([args.projectPath, snapshot.current?.projectId, args.stageId]);
    if (scope !== expanded) expanded = undefined;
    const initial = first ?? await read(snapshot, args, force);
    const page = initial?.modulePage ?? initial?.stagePage ?? initial?.workPage;
    const count = initial?.moduleOverview?.length ?? page?.items?.length;
    if (!current() || !page || count === undefined || count >= page.total) return { data: initial };
    const remaining = page.total - count;
    const all = Boolean(first) || expanded === scope;
    const target = all ? page.total : page.recentCount ?? count;
    if (target <= count) return { data: initial, remaining };
    try {
      const data = await readRemainingWork(snapshot, args, initial, page, read, current, target);
      if (current() && all) expanded = scope;
      return { data, remaining: page.total - target };
    } catch (error) {
      // 任一批失败保留已显示的记录和重试入口，不把部分结果当作完整列表。
      if (current()) expanded = undefined;
      return { data: initial, remaining, error };
    }
  };
}

/** 显式送审可能先打开中间项，按全局位置分别补齐两侧，保留服务端单次读取上限。 */
async function readRemainingWork(snapshot, args, first, page, read, current, target) {
  const key = first.modulePage ? 'modulePage' : first.stagePage ? 'stagePage' : 'workPage';
  const pages = [], rows = [];
  const paths = new Set();
  const base = { ...args };
  delete base.focusPath;
  const changed = '工作项列表已变化，请刷新工坊后重试。';
  const loaded = first.moduleOverview ?? page.items;
  while (rows.length < target) {
    const offset = rows.length;
    const until = offset < page.offset ? page.offset : target;
    const limit = key === 'workPage' ? 1 : Math.min(30, until - offset);
    const part = loaded.length && offset === page.offset ? first : await read(snapshot, { ...base, offset, limit }, true);
    if (!current()) return first;
    const info = part?.[key];
    const items = part?.moduleOverview ?? info?.items;
    if (part?.stageId !== args.stageId || info?.total !== page.total || info.offset !== offset
      || !items?.length || offset + items.length > until) throw new Error(changed);
    for (const item of items) {
      const path = item.workItemPath ?? item.path;
      if (!path || paths.has(path)) throw new Error(changed);
      paths.add(path);
      rows.push(item);
    }
    pages.push(part);
  }
  if (pages.length === 1) return pages[0];
  const info = { ...page, offset: 0, limit: rows.length };
  if (first.modulePage) return { ...first, modulePage: info, moduleOverview: rows };
  info.items = rows;
  if (first.stagePage) return { ...first, stagePage: info };
  // 早期阶段的附件和审阅需保留来源，不能把首项分数当作全阶段均分。
  const data = { ...pages[0], workPage: info, quality: undefined, outputQuality: undefined };
  for (const field of ['outputs', 'summaries', 'reviews', 'outputQualities']) {
    data[field] = pages.flatMap(part => {
      const owner = part.workPage.items[0];
      // 审阅标题也参与原卡匹配，不得用展示名称替换。
      if (part.workPage.items.length > 1 || field === 'outputQualities' || field === 'reviews') return part[field] || [];
      return (part[field] || []).map(item => ({ ...item, title: (owner.title || owner.id) + ' · ' + item.title,
        ...(field === 'outputs' && { sourcePath: owner.path }) }));
    });
  }
  data.unavailableCount = pages.reduce((sum, part) => sum + (part.unavailableCount || 0), 0);
  data.outputQualityTruncated = pages.some(part => part.outputQualityTruncated);
  data.imageScope = pages.find(part => part.imageScope)?.imageScope;
  return data;
}

/** 直接打开待办、回到原审阅时优先定位来源，普通导航由服务端按更新时间筛选。 */
function workshopListFocus(args, focus, upstream, reviewed) {
  const path = focus?.workItemPath || upstream?.workItemPath || reviewed?.workItemPath;
  if (path && path !== '@project') args.focusPath = path;
}

/** 只展示已加载工作项的会话，项目级入口不依赖具体工作项。 */
function visibleWorkshopEntries(entries, data) {
  const items = data.workPage?.items ?? data.stagePage?.items;
  if (!items) return entries;
  const paths = new Set(items.map(item => item.path));
  return entries.filter(row => !row.workItemPath || row.workItemPath === '@project' || paths.has(row.workItemPath));
}

/** 进度和错误均随当前目录销毁，失效的按钮不能向新阶段发请求。 */
function renderRemainingWork(container, result, make, expand) {
  if (!result.remaining) return;
  const nav = make('div', 'workshop-module-actions workshop-load-more');
  const page = result.data.modulePage ?? result.data.stagePage ?? result.data.workPage;
  const period = page.recentCount === undefined ? '' : page.recentCount ? '已显示最近三天的更新，' : '最近三天无更新，';
  const note = make('span', 'workshop-muted', result.error?.message || period + '还有 ' + result.remaining + ' 个工作项');
  note.setAttribute('role', 'status');
  const first = { ...result.data };
  nav.append(note, makeWorkshopModuleAction(make, '加载剩余全部', '加载剩余全部工作项，共 ' + result.remaining + ' 项', () => expand(first)));
  container.append(nav);
}

/** 集成批次、验收工作项和平台均从目录选择，不在列表中装载正文或触发构建。 */
function renderStageDirectory(elements, page, make, change) {
  const { items, platforms } = page;
  const list = elements.previewContent;
  elements.previewStatus.textContent = platforms ? platforms.length + ' 个平台' : items.length ? items.length + ' 项记录' : page.total ? '最近三天无更新' : '本阶段暂无记录';
  /** 使用固定字段发起下一层请求，避免客户端自行指定任意材料路径。 */
  function row(title, note, selection, modes) {
    const card = make('article', 'workshop-output workshop-module-card');
    card.append(make('h4', 'workshop-preview-title', title), make('span', 'workshop-muted', note));
    if (modes?.length) {
      for (const mode of modes) card.append(makeWorkshopModuleAction(make, mode.label, '查看' + title + mode.label,
        () => change({ ...selection, selectedMode: mode.id })));
    } else card.append(makeWorkshopModuleAction(make, '查看详情', '查看' + title + '详情', () => change(selection)));
    list.append(card);
  }
  for (const item of items) row(item.title, [item.id, item.stateLabel].filter(Boolean).join(' · '), { ownerPath: item.path });
  for (const platform of platforms || []) row(platform.label,
    [platform.supported ? '支持当前技术栈' : '当前技术栈暂不支持', platform.pending && '处理中', '配置版本 ' + platform.revision]
      .filter(Boolean).join(' · '), { platformId: platform.id }, platform.modes);
}

/** 用户选择后才获取具体附件，旧页面只能更新自己仍挂载的节点。 */
function deferredWorkshopOutput(output, make, load, render) {
  const card = make('article', 'workshop-output');
  const title = output.title || '输出';
  const note = make('span', 'workshop-muted');
  const button = makeWorkshopModuleAction(make, output.kind === 'image' ? '查看图片' : output.kind === 'media' ? '查看音视频' : '查看正文', '查看' + title, async () => {
    if (button.disabled) return;
    button.disabled = true;
    note.textContent = '正在读取…';
    try {
      const result = await load(output.attachmentId);
      if (card.isConnected === false) return;
      const next = result?.attachmentId === output.attachmentId && result.output && render(result.output);
      if (!next) throw new Error('附件已变化，请刷新重试');
      card.replaceChildren(next);
    } catch (error) {
      note.textContent = error.message;
      button.textContent = '重试';
      button.disabled = false;
    }
  });
  card.append(make('h3', '', title), button, note);
  return card;
}

/** 输出预览不依赖导航状态，所有查看位置复用相同的内容检查。 */
function workshopOutputRenderers(makeElement) {
  /** 只渲染服务端净化的 Markdown 或经验证的项目图片。 */
  function outputCard(output) {
    const image = output?.kind === 'image' && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(output.imageData || '');
    const markdown = output?.kind === 'markdown' && typeof output.html === 'string';
    const media = output?.kind === 'media' && /^data:(?:audio\/(?:wav|mpeg)|video\/(?:mp4|webm));base64,[a-z0-9+/=]+$/i.test(output.dataUrl);
    if (!image && !markdown && !media) return null;
    const card = makeElement('article', 'workshop-output');
    const title = output.title || (image ? '设计稿' : '输出预览');
    card.append(makeElement('h3', '', title));
    if (media) {
      const player = makeElement(output.dataUrl.startsWith('data:video/') ? 'video' : 'audio');
      player.controls = true;
      player.style.maxWidth = '100%';
      player.src = output.dataUrl;
      card.append(player);
    } else if (image) {
      const preview = makeElement('img');
      preview.alt = title || '设计稿';
      preview.loading = 'lazy';
      preview.src = output.imageData;
      card.append(preview);
    } else {
      const body = makeElement('div', 'workshop-output-body');
      body.innerHTML = output.html;
      if (window.workshopReviewVisual) {
        const visual = makeElement('div', 'workshop-review-evidence');
        window.workshopReviewVisual.render(visual, { title, text: window.workshopReviewVisual.sourceText(body) });
        card.append(visual);
        window.workshopReviewVisual.compact(body, '查看输出原文');
      }
      card.append(body);
      if (output.truncated) card.append(makeElement('p', 'workshop-muted', '仅预览文件开头。'));
    }
    return card;
  }

  /** 把经核验的百分比位置转换为只读草图，所有文案都按纯文本显示。 */
  function sketchCard(sketch) {
    const regions = Array.isArray(sketch?.regions) ? sketch.regions.slice(0, 80) : [];
    const validRegions = regions.filter((region) => {
      const values = [region?.x, region?.y, region?.width, region?.height];
      return values.every((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100)
        && region.width > 0 && region.height > 0 && region.x + region.width <= 100 && region.y + region.height <= 100;
    });
    if (!validRegions.length) return null;
    const card = makeElement('section', 'workshop-sketch');
    card.append(makeElement('h3', '', typeof sketch.title === 'string' ? sketch.title : '草图'));
    if (typeof sketch.state === 'string' && sketch.state) card.append(makeElement('p', 'workshop-muted', sketch.state));
    const canvas = makeElement('div', 'workshop-sketch-canvas');
    const { width, height } = sketch.viewport || {};
    if (Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0) {
      // 容器最大高度为 480px，且极端比例不能放大布局或注入 CSS。
      canvas.style.aspectRatio = `${width} / ${height}`;
      canvas.style.maxWidth = `${Math.min(1200, 480 * width / height)}px`;
    } else {
      canvas.style.aspectRatio = '4 / 3';
    }
    for (const region of validRegions) {
      const box = makeElement('div', 'workshop-sketch-region', typeof region.label === 'string' ? region.label : '');
      box.style.left = `${region.x}%`;
      box.style.top = `${region.y}%`;
      box.style.width = `${region.width}%`;
      box.style.height = `${region.height}%`;
      canvas.append(box);
    }
    card.append(canvas);
    if (window.workshopViewer) card.append(window.workshopViewer.trigger(canvas, sketch.title || '布局草图'));
    return card;
  }
  return { outputCard, sketchCard };
}

/** 清理分析需要核对全项目的依赖关系，只有用户主动展开时才发起。 */
function workshopCleanupAction(make, args, callTool, show) {
  const button = makeWorkshopModuleAction(make, '查看清理建议', '查看工作项清理建议', async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const result = await callTool('read_app_workshop_stage', { ...args, view: 'deletion' });
      if (result.deletionReview) show(result.deletionReview);
      button.hidden = true;
    } catch (error) {
      button.textContent = '重试读取清理建议';
      button.title = error.message;
      button.disabled = false;
    }
  });
  return button;
}

/** 独立挂载审阅或平台区，切换审阅标签不能清空同级目录或返回按钮。 */
function workshopDetailPane(elements, make) {
  const pane = make('section', 'workshop-preview-group');
  elements.previewContent.append(pane);
  return pane;
}

/** 用户展开出图任务后才读取候选稿和启动待办监听。离开阶段时令在途结果失效。 */
function workshopImageAction(container, scope, make, callTool, projectPath, sendMessage) {
  let closed = false, dispose;
  container.hidden = false;
  const note = make('span', 'workshop-muted');
  const button = makeWorkshopModuleAction(make, '查看出图任务', '查看当前范围的出图任务', async () => {
    if (button.disabled || closed) return;
    button.disabled = true;
    note.textContent = '正在读取…';
    try {
      const { imageGeneration } = await callTool('read_workshop_images', { projectPath, ...scope });
      if (closed) return;
      if (!imageGeneration?.targets?.length) { note.textContent = '当前没有出图任务。'; return; }
      dispose = mountWorkshopImageGeneration({ container, data: imageGeneration, callTool, projectPath, sendMessage });
    } catch (error) {
      note.textContent = error.message || '读取失败，请重试。';
    } finally { button.disabled = false; }
  });
  container.replaceChildren(button, note);
  return () => { closed = true; dispose?.(); };
}

/** 编辑器恢复时仍只允许打开当前已核实的重置对象。 */
function restoreWorkshopReset(selection, stageResetTarget, reviews, openReset, notice) {
  const { resetMode, resetWorkItemPath, reviewId } = selection || {};
  if (!resetMode) return;
  const target = resetMode === 'stage' ? stageResetTarget()
    : reviews.find(review => review.id === reviewId && review.resettable === true);
  if (target && target.workItemPath === resetWorkItemPath) openReset(target);
  else notice.textContent = '所选重置目标已变化，请核对当前阶段后重新选择。';
}

/** 补分结果只更新目标阶段的进度提示。子卡与外层各有自己的输入，不重建整个页面。 */
function workshopScoreSync({ callTool, projectPath, stageReader, stageButtons, makeElement, current, selected, history }) {
  const versions = new Map();
  /** 单项不能充当多模块均分。需要重新汇总时以服务端最新记录为准。 */
  async function update(path, field, data, saved) {
    stageReader.scored(path);
    const snapshot = current();
    const stageId = selected();
    const stage = snapshot?.stages?.find(row => row.id === stageId);
    const button = stageButtons.get(stageId);
    if (!stage || !button || (data && data.stageId !== stageId)) return;
    const version = (versions.get(field) || 0) + 1;
    versions.set(field, version);
    const args = { projectPath, ...(snapshot.current?.path && { workItemPath: snapshot.current.path }) };
    let summary;
    try {
      if (field === 'quality') {
        if (saved?.historyId) void history()?.invalidateScores?.({ ...saved.quality, historyId: saved.historyId });
        const next = await callTool('read_app_workshop', args);
        summary = next.stages?.find(row => row.id === stageId)?.quality;
      } else {
        const items = snapshot.workItems?.filter(row => row.stageId === stageId && row.projectId === snapshot.current?.projectId);
        // 概览未汇总全部工作项时，不把当前详情的分数当成阶段平均值。
        if (items?.length > 1 && (stageId === 'scene-production' || data.outputQualities?.length === 1)) {
          summary = undefined;
        } else if (data.outputQualities?.length === 1 && !data.outputQualityTruncated) {
          const { score, minimum, scored, total, target, met, previousScore } = saved;
          summary = { score, minimum, scored, total, target, met, previousScore };
        } else {
          summary = (await callTool('read_app_workshop_stage', { ...args, stageId, view: 'summary' })).outputQuality;
        }
      }
    } catch { return; } // 记录已落盘。读取提示失败不能让用户重复提交。
    if (current() !== snapshot || selected() !== stageId || stageButtons.get(stageId) !== button || versions.get(field) !== version) return;
    stage[field] = summary;
    workshopStageQuality(button, undefined, stage, makeElement);
  }
  return {
    /** 同稿子卡成功更新时由子卡通知进度，其余情况交给原有刷新队列。 */
    async receiveScore(change, inlineReview) {
      if (await inlineReview?.syncScore?.(change)) return true;
      stageReader.scored(change.workItemPath);
      if (change.historyId) void history()?.invalidateScores?.(change);
      return false;
    },
    reviewScored: card => update(card.workItemPath, 'quality', undefined, card),
    outputScored: (path, saved, data) => update(path, 'outputQuality', data, saved),
  };
}
