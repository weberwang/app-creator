(() => {
  'use strict';

  const PAGE_SIZE = 10;
  const MEDIA_BUDGET = 16 * 1024 * 1024;
  // 工坊局部刷新会重新挂载历史面板。只跨挂载保留已授权且有内容摘要的附件。
  const mediaByRoot = new WeakMap();
  const stateLabels = {
    PENDING: '待审阅', ROUTES_SELECTED: '已选路线，待同步', APPROVED: '已确认', REJECTED: '已退回', NOT_REQUIRED: '无需审阅',
    STALE: '已失效', RESET: '已重置', SUPERSEDED: '已有新版',
  };
  const mediaTypes = /^(?:image\/(?:png|jpeg|webp|gif)|audio\/(?:wav|mpeg)|video\/(?:webm|mp4)|model\/gltf-binary)$/;

  /** 历史中包含自由输入的原文、反馈和 HTML 原型，统一作为纯文本展示。 */
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  /** 历史操作只涉及浏览和重新读取，不挂载原审阅的编辑器或提交按钮。 */
  function action(text, run) {
    const button = element('button', text);
    button.type = 'button';
    button.addEventListener('click', run);
    return button;
  }

  /** 筛选项存储稳定标识，切换项目后重新生成可见的阶段范围。 */
  function selector(label, all, choices) {
    const select = element('select');
    select.setAttribute('aria-label', label);
    for (const [value, text] of [['', all], ...choices]) {
      const option = element('option', text);
      option.value = value;
      select.append(option);
    }
    select.value = '';
    return select;
  }

  /** 不从当前阶段或事件顺序猜测缺失的时间。 */
  function timestamp(value) {
    if (!value) return '时间未登记';
    const time = new Date(value);
    return Number.isFinite(time.getTime()) ? time.toLocaleString('zh-CN', { hour12: false }) : '时间未登记';
  }

  /** 仅展示已核验的来源，缺失时不从当前打开的界面猜测。 */
  function decisionOrigin(record) {
    if (record.approvalSource === 'inherited') return ' · 沿用原确认';
    if (record.decisionSource === 'agent') return ' · 代理确认';
    return record.decisionSource === 'chat' ? ' · 聊天确认表单' : record.decisionSource === 'panel' ? ' · 工坊卡片' : '';
  }

  /** 当前状态和原决定独立呈现，重置或被替代不会抹去当时的审批结论。 */
  function badge(record) {
    const status = stateLabels[record.status] || '状态未登记';
    const node = element('span', status, 'history-badge');
    node.setAttribute('data-status', record.status);
    if (record.decision && record.decision !== record.status && record.decision !== 'PENDING') {
      node.append(element('span', ' · 原决定 ' + (stateLabels[record.decision] || record.decision)));
    }
    const origin = decisionOrigin(record);
    if (origin) node.append(element('span', origin));
    return node;
  }

  /** 归档正文和决定事件共用同一份说明，未登记的开关状态不推断为关闭。 */
  function languageSummary({ languages, defaultLanguage, allowLanguageSwitch, orientation }, options = [], screens = []) {
    const names = new Map(options.map(({ id, label }) => [id, label]));
    const manual = typeof allowLanguageSwitch === 'boolean' ? '，手动切换语言' + (allowLanguageSwitch ? '已开启' : '已关闭') : '';
    return '支持语言 ' + languages.map(id => names.get(id) || id).join('、')
      + '，默认语言 ' + (names.get(defaultLanguage) || defaultLanguage) + manual
      + (orientation ? '，屏幕设置 ' + (screens.find(item => item.id === orientation)?.label || orientation) : '');
  }

  /** 选择和文字意见既可来自整条记录，也可来自某一步事件。 */
  function appendDecision(node, record, camera) {
    // 镜头正文单独列出全组选择，事件中的 selectedId 只代表主视角。
    if (record.selectedId && !record.content?.camera) node.append(element('p', (camera ? '主视角 ' : '已选 ') + record.selectedId));
    if (record.feedback) {
      const text = element('div', record.feedback, 'history-text');
      window.workshopReviewVisual?.compact(text, '查看审阅意见');
      node.append(text);
    }
    if (Array.isArray(record.changes?.languages)) {
      node.append(element('p', languageSummary(record.changes, [], record.content?.displayOptions)));
    } else if (record.changes) {
      const title = record.changes.technicalRoutes ? '查看技术路线选择' : record.changes[0]?.optionIds ? '查看选择记录' : '查看修改项';
      node.append(disclosure(title, record.changes));
    }
  }

  /** 推荐项只解释送审依据，主次和参数均以该轮实际确认的内容为准。 */
  function appendCamera(container, record) {
    const { camera, selectionDetails } = record.content;
    const candidates = new Map(camera.candidates.map(item => [item.id, item]));
    const recommended = (camera.recommendedIds ?? []).map(id => candidates.get(id)?.label || id);
    if (recommended.length) container.append(element('p', '推荐视角 · ' + recommended.join('、'), 'history-text'));
    if (record.decision !== 'APPROVED' || !record.selectedId || !selectionDetails) return;
    const views = [{ id: record.selectedId, settings: selectionDetails.settings }, ...(selectionDetails.additionalViews ?? [])];
    for (const { id, settings } of views) {
      const candidate = candidates.get(id);
      if (!candidate) continue;
      const title = id === record.selectedId ? '已选主视角' : '已选附加视角';
      container.append(element('h4', [title, candidate.label || id, candidate.view].filter(Boolean).join(' · ')));
      for (const { name, value } of settings) {
        container.append(element('p', name + ' · ' + value, 'history-text'));
      }
    }
  }

  /** 按归档的题目和选项顺序展示，推荐标记不能替代用户实际提交的答案。 */
  function appendChoices(container, record) {
    const { choiceGroups, choiceAnswers } = record.content;
    if (!choiceGroups?.length) return;
    const answers = new Map((record.decision === 'APPROVED' ? choiceAnswers ?? [] : [])
      .map(({ groupId, optionIds }) => [groupId, new Set(optionIds)]));
    for (const group of choiceGroups) {
      container.append(element('h4', group.title + (group.multiple ? ' · 多选' : ' · 单选')));
      const selected = answers.get(group.id);
      for (const option of group.options) {
        const prefix = selected?.has(option.id) ? '已选 ' : '候选 ';
        container.append(element('p', prefix + (option.label || option.id) + (option.recommended ? '（推荐）' : ''), 'history-text'));
      }
    }
  }

  /** 仅用本轮归档的选项解读决定，不能用新稿解释旧版本的同名目标。 */
  function appendTechnicalRoutes(container, record) {
    const { technicalRoutes, selectionDetails } = record.content || {};
    if (!technicalRoutes?.length || !selectionDetails?.technicalRoutes?.length) return;
    const selected = new Map(selectionDetails.technicalRoutes.map((choice) => [choice.targetId, choice]));
    const title = record.decision === 'PENDING' ? '送审时的技术路线预选' : '技术路线选择';
    container.append(element('h4', title));
    for (const goal of technicalRoutes) {
      const choice = selected.get(goal.id);
      if (!choice) continue;
      const option = goal.options.find((item) => item.id === choice.optionId);
      const recommended = option && option.id === goal.recommendedId;
      const label = option?.title || (choice.optionId === 'custom' ? '自定义方案' : choice.optionId);
      const lines = [`${goal.title} · ${label}${recommended ? '（推荐）' : ''}`, choice.customText || option?.description,
        recommended && '推荐理由：' + goal.recommendationReason, choice.note && '补充说明：' + choice.note];
      container.append(element('p', lines.filter(Boolean).join('\n'), 'history-text'));
    }
  }

  /** 大型布局与动画数据仅在展开时序列化，原型也只作文本展示。 */
  function disclosure(title, value) {
    const fields = element('details');
    fields.append(element('summary', title));
    fields.addEventListener('toggle', () => {
      if (fields.open && fields.childElementCount === 1) {
        const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
        fields.append(element('pre', text, 'history-text'));
      }
    });
    return fields;
  }

  /** 从本次归档正文读取业务事实，绝不借用新稿或项目当前的实体与图片。 */
  function historyEvidence(record) {
    const content = record.content || {};
    const visual = element('div', undefined, 'workshop-review-evidence');
    const text = typeof content === 'string' ? content : content.conceptText || content.reviewText
      || content.designSummary || content.reviewOverview || content.noDataReason || content.description || content.summary;
    const source = [content.items, content.entities, content.globalEntities, content.entity?.fields, content.options,
      content.v3?.elements, content.sketches, content.animation?.frames, content.presets, content.checkedFlows]
      .find((rows) => Array.isArray(rows) && rows.length);
    const items = source?.map((item) => typeof item === 'string' ? item : {
      title: item?.title || item?.label || item?.name, description: item?.description || item?.meaning || item?.role,
      children: (Array.isArray(item?.fields) ? item.fields : Array.isArray(item?.children) ? item.children : [])
        .map((entry) => entry?.title || entry?.name || entry?.label),
    });
    window.workshopReviewVisual?.render(visual, { title: record.title, kind: '归档', text, items });
    if (visual.hidden) {
      // 材料不完整时仅关联可核验的附件、真实决定和状态，不补造原设计。
      const facts = (Array.isArray(record.assets) ? record.assets : []).map((row) => row.title).filter(Boolean);
      if (record.selectedId) facts.push({ title: '已选方案', description: record.selectedId });
      facts.push({ title: stateLabels[record.status] || '归档记录', description: record.workItemTitle || timestamp(record.createdAt) });
      window.workshopReviewVisual?.render(visual, { title: record.title, kind: '记录范围', items: facts });
    }
    return { visual, text };
  }

  /** 长文字段保持可查，折叠原文不影响原型源码和媒体的独立查看。 */
  function renderContent(container, record, text) {
    const content = record.content;
    if (record.notice || record.incomplete || !content) {
      container.append(element('p', record.notice || '原始材料未完整归档，仅展示可核实的记录。', 'workshop-muted'));
    }
    if (!content) return;
    appendChoices(container, record);
    appendTechnicalRoutes(container, record);
    if (content.reviewKind === 'game-camera' && content.camera) appendCamera(container, record);
    if (content.reviewKind === 'monetization' && content.selectionDetails?.languages) {
      // 用当时的候选名称解释已确认的语言，不能拿新版本的预选代替历史决定。
      container.append(element('p', languageSummary(content.selectionDetails, content.languageOptions, content.displayOptions)));
    }
    const full = element('div');
    if (typeof text === 'string') full.append(element('h4', '送审内容'), element('p', text, 'history-text'));
    for (const item of Array.isArray(content.items) ? content.items : []) {
      if (item?.title) full.append(element('h4', item.title));
      if (item?.description) full.append(element('p', item.description, 'history-text'));
    }
    if (full.childElementCount) {
      window.workshopReviewVisual?.compact(full, '查看送审原文', { force: true });
      container.append(full);
    }
    if (typeof content !== 'object') return;
    if (content.prototypeHtml) container.append(disclosure('查看原型源码', content.prototypeHtml));
    for (const note of Array.isArray(content.unavailable) ? content.unavailable : []) {
      container.append(element('p', note, 'workshop-muted'));
    }
    container.append(disclosure('查看完整归档内容', content));
  }

  /** 只允许显示归档接口返回且与当前附件声明完全匹配的本地媒体。 */
  function mediaNode(asset, dataUrl) {
    const prefix = 'data:' + asset.mimeType + ';base64,';
    if (!mediaTypes.test(asset.mimeType) || typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)
      || dataUrl.length === prefix.length || /[^A-Za-z0-9+/=]/.test(dataUrl.slice(prefix.length))) {
      throw new Error('归档媒体无效，无法预览。');
    }
    if (asset.mimeType === 'model/gltf-binary') {
      const canvas = element('canvas');
      canvas.setAttribute('aria-label', asset.title);
      return canvas;
    }
    const image = asset.mimeType.startsWith('image/');
    const node = element(image ? 'img' : asset.mimeType.split('/')[0]);
    if (image) node.alt = asset.title;
    else {
      node.setAttribute('aria-label', asset.title);
      node.controls = true;
      node.preload = 'metadata';
    }
    node.src = dataUrl;
    return node;
  }

  /** 全局历史与活动阶段互相独立，只有用户展开或点名某次审阅时才加载归档。 */
  window.mountWorkshopHistory = function mountWorkshopHistory({ root, callTool, projectPath, snapshot, saved }) {
    const projectItem = snapshot.current?.path;
    const scope = projectItem && projectItem !== '@project'
      ? selector('按审阅范围筛选', '当前范围', [['project', '整个项目'], ['@project', '独立实体']]) : null;
    const stages = (snapshot.stages || []).map(({ id, number, label }) => [id, [number, label].filter(Boolean).join(' · ')]);
    const stageNames = new Map(stages);
    const panel = element('details', undefined, 'review-history');
    const summary = element('summary', '审阅历史');
    const filters = element('div', undefined, 'history-toolbar');
    const stage = selector('按阶段筛选', '全部阶段', stages);
    const status = selector('按记录状态筛选', '全部状态', Object.entries(stateLabels));
    const modules = (snapshot.workItems || []).filter(item => item.id && item.stageId === 'scene-production'
      && item.projectId === snapshot.current?.projectId).map(item => [item.id, [item.id, item.title].filter(Boolean).join(' · ')]);
    const module = selector('按模块 ID 筛选', '全部模块', modules);
    const visualStage = selector('按 V 阶段筛选', '全部 V 阶段',
      (snapshot.visualStages || []).map(({ id, label }) => [id, [id, label].filter(Boolean).join(' · ')]));
    const notice = element('p', '', 'workshop-muted');
    notice.setAttribute('role', 'status');
    const body = element('div', undefined, 'history-body');
    let offset = 0;
    let selected = snapshot.current;
    const scoreViews = new Map();
    let version = 0;
    let active = false;
    let player;
    let viewer;
    const pending = new Map();
    const pages = new Map();
    const media = mediaByRoot.get(root) ?? { entries: new Map(), bytes: 0 };
    mediaByRoot.set(root, media);
    let generation = 0;
    /** 当前范围跟随真实工作项，切到项目或独立实体时不沿用上一范围的模块约束。 */
    function resetFilters() {
      const current = scope && !scope.value && selected;
      stage.value = current?.stageId || '';
      status.value = '';
      module.value = stage.value === 'scene-production' ? current?.id || '' : '';
      visualStage.value = stage.value === 'scene-production' ? current?.visualStage || '' : '';
      syncFilters();
    }
    /** 仅阶段 5 的记录可按模块筛选，独立实体没有工作项身份。 */
    function syncFilters() {
      const otherStage = stage.value && stage.value !== 'scene-production';
      module.disabled = Boolean(otherStage || !scope || scope.value === '@project' || !modules.length);
      visualStage.disabled = Boolean(otherStage);
      if (module.disabled) module.value = '';
      if (visualStage.disabled) visualStage.value = '';
    }
    /** 切换记录、筛选和关闭时释放 WebGL 上下文及播放资源。 */
    function stopPreview() {
      player?.pause?.();
      player = null;
      viewer?.dispose();
      viewer = null;
    }
    if (scope) filters.append(scope);
    resetFilters();
    filters.append(stage, status, module, visualStage, action('刷新记录', () => {
      generation += 1;
      pages.clear();
      void list(offset);
    }));
    panel.append(summary, filters, notice, body);
    root.replaceChildren(panel);

    /** 合并相同范围的在途请求。列表手动刷新后旧响应不能回填新页，正文仅在途复用。 */
    async function read(args) {
      const workItemPath = scope?.value === '@project' || !projectItem ? '@project' : projectItem;
      const epoch = generation;
      const key = JSON.stringify([projectPath, workItemPath, snapshot.stageStamp, args.assetId ? 0 : epoch, args]);
      if (pages.has(key)) return pages.get(key);
      if (pending.has(key)) return pending.get(key);
      const request = callTool('read_workshop_history', { projectPath, workItemPath, ...args });
      pending.set(key, request);
      try {
        const result = await request;
        if (!args.recordId && epoch === generation && Array.isArray(result?.records) && Number.isSafeInteger(result.total)) {
          pages.set(key, result);
          if (pages.size > 12) pages.delete(pages.keys().next().value);
        }
        return result;
      } finally { pending.delete(key); }
    }

    /** 按字符串占用上界限制缓存，超大原件仅用于本次播放。解码失败时允许重新读取。 */
    function cacheMedia(key, dataUrl) {
      if (media.entries.has(key)) {
        media.bytes -= media.entries.get(key).length * 2;
        media.entries.delete(key);
      }
      if (!dataUrl || dataUrl.length * 2 > MEDIA_BUDGET) return;
      media.entries.set(key, dataUrl);
      media.bytes += dataUrl.length * 2;
      while (media.bytes > MEDIA_BUDGET || media.entries.size > 24) {
        const oldest = media.entries.keys().next().value;
        media.bytes -= media.entries.get(oldest).length * 2;
        media.entries.delete(oldest);
      }
    }

    /** 切换记录或收起面板时主动停止播放，并令旧请求失效。 */
    function clear() {
      scoreViews.clear();
      stopPreview();
      body.replaceChildren();
      notice.textContent = '';
      return ++version;
    }

    /** 同名的稿件使用送审时间、工作项和记录编号区分。 */
    function heading(record) {
      const container = element('div', undefined, 'history-heading');
      const title = element('div', undefined, 'history-title');
      title.append(element('h4', record.title || '未命名审阅'), badge(record));
      if (record.stageId === 'scene-production') window.workshopReviewVisual?.moduleId?.(title, record.workItemId);
      const scope = [stageNames.get(record.stageId) || record.stageId, record.visualStage, record.workItemTitle].filter(Boolean);
      container.append(title, element('p', scope.join(' · '), 'workshop-muted'),
        element('p', '送审 ' + timestamp(record.createdAt) + ' · #' + record.id.slice(0, 8), 'workshop-muted'));
      return container;
    }

    /** 过滤与翻页均由服务端完成，避免一并传输所有历史正文及其媒体。 */
    async function list(start) {
      active = true;
      const seq = clear();
      offset = start;
      filters.hidden = false;
      notice.textContent = '正在读取审阅历史…';
      try {
        const { records, total } = await read({ offset, limit: PAGE_SIZE,
          ...(stage.value && { stageId: stage.value }), ...(status.value && { status: status.value }),
          ...(module.value && { workItemId: module.value }), ...(visualStage.value && { visualStage: visualStage.value }) });
        if (seq !== version) return;
        if (!Array.isArray(records) || !Number.isSafeInteger(total)) throw new Error('审阅历史列表无效。');
        if (!records.length && offset && total <= offset) return list(0);
        if (!records.length) {
          notice.textContent = stage.value || status.value || module.value || visualStage.value ? '没有符合筛选条件的记录。' : '暂无审阅历史。';
          return;
        }
        notice.textContent = '第 ' + (offset + 1) + '–' + (offset + records.length) + ' 条，共 ' + total + ' 条';
        for (const record of records) {
          const row = element('article', undefined, 'history-row');
          const view = action('回看', () => open(record.id));
          view.setAttribute('aria-label', '回看' + record.title + '，' + timestamp(record.createdAt));
          const title = heading(record);
          const label = element('p', '', 'workshop-muted');
          title.append(label);
          /** 列表只用本条轻量摘要，不因复评读取整页历史正文。 */
          const showScore = quality => {
            const score = globalThis.WorkshopQuality?.compact(quality);
            label.hidden = !score;
            label.textContent = score ? '质量评分 · ' + score : '';
          };
          showScore(record.quality);
          if (record.current) scoreViews.set(record.id, showScore);
          row.append(title, view);
          body.append(row);
        }
        if (offset || total > records.length) {
          const nav = element('nav', undefined, 'history-toolbar');
          nav.setAttribute('aria-label', '审阅历史分页');
          const previous = action('上一页', () => list(Math.max(0, offset - PAGE_SIZE)));
          const next = action('下一页', () => list(offset + records.length));
          previous.disabled = offset === 0;
          next.disabled = offset + records.length >= total;
          nav.append(previous, next);
          body.append(nav);
        }
      } catch (error) {
        if (seq === version) notice.textContent = error.message || '读取失败，请刷新记录。';
      }
    }

    /** 记录只列出归档附件，图片、模型和音视频全部由用户点选，切换后拒绝旧响应。 */
    function renderAssets(container, record, seq, visual) {
      const choices = element('div', undefined, 'history-toolbar');
      const preview = element('div', undefined, 'history-media');
      let request = 0;

      /** 图片解码失败或媒体格式不符时，保留同一份归档的结构图和重试入口。 */
      async function select(asset) {
        const pending = ++request;
        const key = JSON.stringify([projectPath, snapshot.current?.projectId, scope?.value === '@project',
          record.id, asset.id, asset.mimeType]);
        stopPreview();
        visual.hidden = false;
        preview.replaceChildren(element('p', '正在读取附件…', 'workshop-muted'));
        try {
          const dataUrl = media.entries.get(key) ?? (await read({ recordId: record.id, assetId: asset.id })).dataUrl;
          if (seq !== version || pending !== request) return;
          player = mediaNode(asset, dataUrl);
          cacheMedia(key, dataUrl);
          player.addEventListener('error', () => {
            if (seq !== version || pending !== request) return;
            cacheMedia(key);
            visual.hidden = false;
            preview.replaceChildren(element('p', '附件无法解码。'));
          });
          preview.replaceChildren(player);
          if (asset.mimeType.startsWith('image/')) visual.hidden = true;
          if (asset.mimeType === 'model/gltf-binary') {
            if (!window.createV4ModelViewer) throw new Error('模型预览组件不可用。');
            viewer = window.createV4ModelViewer(player);
            await viewer.load(dataUrl.split(',')[1]);
          }
        } catch (error) {
          if (seq === version && pending === request) {
            cacheMedia(key);
            stopPreview();
            visual.hidden = false;
            preview.replaceChildren(element('p', error.message || '读取附件失败。'));
          }
        }
      }
      for (const asset of record.assets) {
        if (!mediaTypes.test(asset.mimeType)) {
          choices.append(element('span', asset.title + '（暂不支持预览）', 'workshop-muted'));
          continue;
        }
        choices.append(action(asset.title || '查看附件', () => select(asset)));
      }
      container.append(preview, element('h4', '归档附件'), choices);
    }

    /** 可从当前稿件直达该版本，关闭及返回列表都不改变送审状态。 */
    async function open(recordId, owner, origin) {
      // 从当前卡直接打开另一范围的记录时，返回列表也应看到该范围的记录。
      if (scope && owner && (owner === '@project') !== (scope.value === '@project')) {
        scope.value = owner === '@project' ? '@project' : 'project';
        resetFilters();
        offset = 0;
      }
      active = true;
      const seq = clear();
      panel.open = true;
      filters.hidden = true;
      notice.textContent = '正在读取审阅记录…';
      const bar = element('nav', undefined, 'workshop-review-bar');
      bar.setAttribute('aria-label', '归档导航');
      const records = action('返回记录列表', () => list(offset));
      const back = origin ? action(origin.label, () => {
        // 关闭只读回看，返回进入前的选中项，不刷新送审数据或改写任何决定。
        panel.open = false;
        dispose();
        origin.button.focus?.({ preventScroll: true });
        origin.button.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }) : records;
      back.className = 'workshop-review-back';
      bar.append(back);
      if (origin) bar.append(records);
      body.append(bar);
      panel.scrollIntoView?.({ block: 'nearest' });
      back.focus?.({ preventScroll: true });
      try {
        const { record } = await read({ recordId });
        if (seq !== version) return;
        if (!record || record.id !== recordId) throw new Error('返回的审阅版本不匹配。');
        notice.textContent = '只读回看';
        const detail = element('article', undefined, 'history-detail workshop-review-surface');
        const { visual, text } = historyEvidence(record);
        detail.append(heading(record));
        // 只读归档保留当时的评分，重置、换稿和失效都不改变原记录。
        if (record.quality && globalThis.WorkshopQuality) {
          const rating = element('div');
          globalThis.WorkshopQuality.render(rating, record.quality, { readOnly: true });
          detail.append(rating);
          // 已经在回看时仅重读这一条的评分，不重新装载播放中的附件。
          if (record.current) scoreViews.set(recordId, async () => {
            const epoch = generation;
            const { record: latest } = await read({ recordId });
            if (seq === version && epoch === generation && latest?.current && latest.id === recordId && latest.quality) {
              globalThis.WorkshopQuality.render(rating, latest.quality, { readOnly: true });
            }
          });
        }
        detail.append(visual);
        if (Array.isArray(record.assets) && record.assets.length) renderAssets(detail, record, seq, visual);
        appendDecision(detail, record);
        renderContent(detail, record, text);
        if (Array.isArray(record.events) && record.events.length) {
          const events = element('ol');
          for (const event of record.events) {
            const item = element('li');
            item.append(element('span', timestamp(event.at) + ' · ' + (stateLabels[event.status] || '状态未登记') + decisionOrigin(event)));
            appendDecision(item, event, record.content?.camera);
            events.append(item);
          }
          const timeline = element('div');
          timeline.append(element('h4', '状态变更'), events);
          window.workshopReviewVisual?.compact(timeline, '查看状态变更');
          detail.append(timeline);
        }
        body.append(detail);
      } catch (error) {
        if (seq !== version) return;
        notice.textContent = error.message || '读取记录失败。';
        body.append(action('重试', () => open(recordId, owner, origin)));
      }
    }

    /** 项目刷新前释放播放资源和未完成的请求。 */
    function dispose() {
      const state = { project: snapshot.current?.projectId, path: projectItem, open: panel.open, offset,
        scope: scope?.value, stage: stage.value, module: module.value, visual: visualStage.value, status: status.value };
      active = false;
      clear();
      return state;
    }
    scope?.addEventListener('change', () => {
      resetFilters();
      void list(0);
    });
    for (const filter of [stage, status, module, visualStage]) filter.addEventListener('change', () => {
      if (scope && !scope.value && filter !== status) scope.value = 'project';
      syncFilters();
      void list(0);
    });
    panel.addEventListener('toggle', () => {
      if (!panel.open) dispose();
      else if (!active) void list(offset);
    });
    // 被动刷新保留同一工作项的历史筛选和页码。收起时不发起任何额外查询。
    if (saved && saved.project === snapshot.current?.projectId && saved.path === projectItem) {
      if (scope) scope.value = saved.scope || '';
      stage.value = saved.stage;
      status.value = saved.status;
      module.value = saved.module;
      visualStage.value = saved.visual;
      syncFilters();
      offset = saved.offset;
      if (saved.open) { panel.open = true; void list(offset); }
    }
    /** 跟随用户实际浏览的阶段和模块。用户已指定全项目筛选或正查看记录时保留原位置。 */
    function selectScope(args) {
      if (!scope) return;
      const path = args.ownerPath || args.workItemPath;
      const owner = snapshot.workItems?.find(row => row.path === path && row.stageId === args.stageId);
      const next = { stageId: args.stageId, id: owner?.id, visualStage: args.visualStage ?? owner?.visualStage };
      if (next.stageId === selected?.stageId && next.id === selected?.id && next.visualStage === selected?.visualStage) return;
      selected = next;
      if (scope.value || active) return;
      resetFilters();
      offset = 0;
    }
    /** 已打开的档案保留阅读位置，下次查询不得命中补分前的列表。 */
    async function invalidateScores(change) {
      generation += 1;
      pages.clear();
      try { await scoreViews.get(change?.historyId)?.(change); }
      catch { notice.textContent = '评分读取失败，请刷新记录。'; }
    }
    return { open, dispose, selectScope, invalidateScores };
  };
})();
