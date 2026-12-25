/** 卡片只传入待审图片和草稿回调。关闭编辑器时不触发任何审阅动作。 */
(() => {
  'use strict';
  const core = globalThis.WorkshopVisualTunerCore;
  let active, copied;
  /** 预设只替换调色和细节参数，选区和整体强度继续沿用。 */
  const presets = {
    自然通透: { brightness: 6, shadows: 12, contrast: 10, saturation: 8 },
    柔和暖调: { temperature: 22, highlights: -12, softness: 15, contrast: -6 },
    清冷明快: { temperature: -18, brightness: 7, saturation: 10, sharpness: 12 },
    浓郁鲜明: { contrast: 18, saturation: 26, shadows: 8, sharpness: 18 },
    更梦幻: { glow: 65, softness: 22, brightness: 6, contrast: -10, saturation: -8 },
    更复古: { temperature: 20, grain: 38, highlights: -15, shadows: 16, saturation: -24 },
    低饱和: { saturation: -36, contrast: -8, shadows: 10 },
    黑白: { saturation: -100, contrast: 15 },
  };

  /** 只接受完整的本地短语，避免误把否定、角色名或造型要求解释成调色指令。 */
  const phrases = [
    [/^(?:不要太艳|别太艳|降低饱和度|淡一点)$/, { saturation: -16 }],
    [/^(?:鲜艳|鲜明)$/, { saturation: 16 }],
    [/^(?:柔和|柔化)$/, { softness: 24, contrast: -6 }],
    [/^(?:清晰|锐利)$/, { sharpness: 20 }],
    [/^(?:明亮|亮)$/, { brightness: 10 }],
    [/^暗$/, { brightness: -10 }],
    [/^(?:暖|温暖)$/, { temperature: 16 }],
    [/^(?:冷|清冷)$/, { temperature: -16 }],
    [/^(?:泛光|加点泛光)$/, { glow: 40 }],
    [/^(?:颗粒|加点颗粒)$/, { grain: 24 }],
    [/^梦幻$/, presets.更梦幻],
    [/^复古$/, presets.更复古],
  ];

  /** 整句映射成功才可预览。当前配方只有一层选区，不能同时给主体和背景套用不同参数。 */
  function interpret(text) {
    const parts = text.trim().split(/[，,。；;、]+/).map(s => s.trim()).filter(Boolean);
    if (!parts.length) throw new Error('请先输入调节短语。');
    const params = {};
    let area;
    for (const part of parts) {
      const [, target, words] = part.match(/^(背景|主体|整图)?(.*)$/);
      const term = words.trim().replace(/^(更|再|稍微)/, '').replace(/(一点|一些|点)$/, '');
      const entry = phrases.find(([pattern]) => pattern.test(words.trim()) || pattern.test(term));
      if (!entry) throw new Error('未识别「' + part + '」，请换用支持的短语，或写入修改意见。');
      if (target && area && area !== target) throw new Error('一次只能调节一个区域，分区要求请写入修改意见。');
      if (target) area = target;
      Object.assign(params, entry[1]);
    }
    return { mode: { 背景: 'background', 主体: 'subject', 整图: 'all' }[area], params };
  }

  /** 只创建本地节点，标题、建议和错误消息均以纯文本显示。 */
  function add(parent, tag, className = '', text = '') {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    parent?.append(node);
    return node;
  }

  /** 明确按钮类型，避免误触发外部审阅表单。 */
  function button(parent, name, action, className) {
    const node = add(parent, 'button', className, name);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  /** 选择框和值始终由调用方提供的固定选项生成。 */
  function select(parent, name, items) {
    const node = add(parent, 'select');
    node.setAttribute('aria-label', name);
    for (const [value, label] of Object.entries(items)) add(node, 'option', '', label).value = value;
    return node;
  }

  /** 滑杆既可用键盘精细调整，又能独立读取当前数值。 */
  function range(parent, name, min, max, action) {
    const label = add(parent, 'label', 'vt-range');
    add(label, 'span', '', name);
    const input = add(label, 'input');
    input.type = 'range';
    input.min = min;
    input.max = max;
    input.setAttribute('aria-label', name);
    const output = add(label, 'output');
    /** 修改历史回退后同步数值，不触发新的输入事件。 */
    function sync(value) {
      input.value = value;
      output.textContent = value > 0 && min < 0 ? '+' + value : String(value);
    }
    input.addEventListener('input', () => {
      sync(Number(input.value));
      action(Number(input.value));
    });
    return { label, input, sync };
  }

  /** 避免向网络请求新图源，直接复用卡片已加载的图片或内嵌位图。 */
  async function resolveImage(source) {
    let image = source;
    if (typeof source === 'string') {
      if (!/^data:image\/(png|jpe?g|webp|avif|gif);base64,/i.test(source)) throw new Error('仅支持卡片中的图片或内嵌位图。');
      image = document.createElement('img');
      image.src = source;
    }
    if (image?.localName !== 'img') throw new Error('请在图片加载完成后重试。');
    if (!image.complete || !image.naturalWidth) await image.decode();
    core.validateSize(image.naturalWidth, image.naturalHeight);
    return image;
  }

  /** 只在画布上读取副本。跨域或浏览器内存限制不允许读取时关闭保存入口。 */
  function raster(image, scale) {
    const canvas = add(null, 'canvas');
    const width = canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('当前环境无法使用本地画布。');
    ctx.drawImage(image, 0, 0, width, height);
    const original = ctx.getImageData(0, 0, width, height);
    return { canvas, ctx, original, width, height };
  }

  /** 独立回放始终按源分辨率重新计算，不包含蒙版提示或对照分割线。 */
  async function render(source, recipe) {
    core.validate(recipe);
    const { canvas, ctx, original, width, height } = raster(await resolveImage(source), 1);
    try {
      original.data.set(core.render(original.data, width, height, recipe));
      ctx.putImageData(original, 0, 0);
      const png = canvas.toDataURL('image/png');
      if (!png.startsWith('data:image/png;base64,')) throw new Error('浏览器无法导出此分辨率的 PNG。');
      return png;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  /** 单次拖动只产生一个历史节点，撤销后重新修改会丢弃原重做分支。 */
  function history(initial) {
    const states = [initial];
    let index = 0, editing;
    return {
      /** 读取当前不可变快照。 */
      get current() { return states[index]; },
      /** 判断历史边界。 */
      can(step) { return index + step >= 0 && index + step < states.length; },
      /** 跳转时结束上一次连续拖动。 */
      move(step) {
        if (this.can(step)) index += step;
        editing = undefined;
      },
      /** 限制历史长度，未变动的手绘笔划在相邻记录间共享。 */
      commit(state, group) {
        core.validate(state.recipe);
        if (!group || editing !== group) {
          states.length = ++index;
          if (index >= 60) { states.shift(); index--; }
        }
        states[index] = state;
        editing = group;
      },
    };
  }

  /** 只使用卡片提供的有效 AI 建议，不把本地固定预设伪装成针对该图的判断。 */
  function suggestions(items) {
    if (!Array.isArray(items)) return [];
    return items.filter(item => {
      if (typeof item?.title !== 'string' || !item.title.trim() || typeof item.reason !== 'string' || !item.reason.trim()) return false;
      try { return Object.keys(core.validateParams(item.params)).length > 0; }
      catch { return false; }
    });
  }

  /** 用一份基线保存勾选之前的数值，撤掉一条建议时恢复其余层的结果。 */
  function snapshot(recipe) {
    return { recipe, base: recipe.params, enabled: [], manual: {} };
  }

  /** 点击下载仅导出本地副本，不走卡片写入或审阅回调。 */
  function download(dialog, url, filename) {
    const link = add(dialog, 'a');
    link.href = url;
    link.download = filename;
    link.hidden = true;
    link.click();
    link.remove();
  }

  /** 初始化弹窗内的交互控件和独立预览，调用方只接收用户主动保存的快照。 */
  function mount(dialog, image, options, note, close) {
    const { naturalWidth: fullWidth, naturalHeight: fullHeight } = image;
    const scale = Math.min(1, 1200 / Math.max(fullWidth, fullHeight), Math.sqrt(620000 / (fullWidth * fullHeight)));
    const { canvas, ctx, width, height, original } = raster(image, scale);
    const pixel = original.data;
    const background = core.backgroundKind(pixel, width, height);
    let transparent = false;
    for (let i = 3; i < pixel.length; i += 4) {
      if (pixel[i] < 255) { transparent = true; break; }
    }
    const items = suggestions(options.recommendations);
    const edits = history(snapshot(core.normalize(options.initial)));
    let frame, busy = false, pending, pointer, brushSize = 48, tool = 'pick', view = 'after', split = 50;
    let lastRecipe, adjusted, lastError = '';
    const controls = {}, checks = [];
    const layout = add(dialog, 'div', 'vt-layout');
    const stage = add(layout, 'div', 'vt-stage');
    const bar = add(stage, 'div', 'vt-bar');
    const modes = add(bar, 'div', 'vt-row');
    const modeButtons = {};
    for (const [id, label] of Object.entries({ after: '调整后', before: '原图', compare: '滑动对比' })) {
      modeButtons[id] = button(modes, label, () => { view = id; refresh(); });
    }
    const historyButtons = add(bar, 'div', 'vt-row');
    const undo = button(historyButtons, '撤销', () => move(-1));
    const redo = button(historyButtons, '重做', () => move(1));
    const reset = button(historyButtons, '重置', () => replace(core.normalize()));
    const viewport = add(stage, 'div', 'vt-viewport');
    const sheet = add(viewport, 'div', 'vt-sheet');
    sheet.style.setProperty('--vt-ratio', String(width / height));
    canvas.setAttribute('aria-label', '精调预览，左侧为原图，右侧为调整后');
    sheet.append(canvas);
    const divider = add(sheet, 'div', 'vt-divider');
    const compare = range(stage, '原图占比', 0, 100, v => { split = v; schedule(); });
    const caption = add(stage, 'div', 'vt-caption');
    const dimensions = fullWidth + ' × ' + fullHeight + ' px';
    add(caption, 'span', '', dimensions + (scale < 1 ? ' · 缩略预览' : ''));
    const hint = add(caption, 'span');
    const panel = add(layout, 'div', 'vt-panel');
    const look = add(panel, 'div', 'vt-section');
    add(look, 'strong', '', '风格预设');
    const looks = add(look, 'div', 'vt-row');
    const presetButtons = {};
    for (const [label, params] of Object.entries(presets)) {
      presetButtons[label] = button(looks, label, () => {
        const { intensity, outline, outlineColor } = edits.current.recipe.params;
        replace(core.normalize({ params: { ...params, intensity, outline, outlineColor }, selection: edits.current.recipe.selection }));
      });
    }
    parameter(look, 'intensity');
    const quick = add(look, 'div', 'vt-quick');
    const phrase = add(quick, 'input');
    phrase.type = 'text';
    phrase.placeholder = '背景更柔和一点，不要太艳';
    phrase.maxLength = 90;
    phrase.setAttribute('aria-label', '本地短语调节');
    button(quick, '预览短语', previewPhrase);
    phrase.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      previewPhrase();
    });
    const help = add(look, 'details', 'vt-note');
    add(help, 'summary', '', '本地词条与调节规则');
    add(help, 'div', '', '可选整图、主体或背景。支持更亮、更暗、更冷、更暖、柔和、清晰、鲜艳、不要太艳、加点泛光、加点颗粒、梦幻、复古。短语用逗号分隔，同一参数以后一句为准。仅使用本地固定值，不调用 AI。');

    if (items.length) {
      const group = add(panel, 'div', 'vt-section');
      add(group, 'strong', '', 'AI 调整建议');
      add(group, 'div', 'vt-note', '按勾选顺序套用，手动修改优先。');
      items.forEach(({ title, reason }, i) => {
        const label = add(group, 'label', 'vt-choice');
        const check = add(label, 'input');
        check.type = 'checkbox';
        const body = add(label, 'div');
        add(body, 'span', '', title);
        add(body, 'div', 'vt-note', reason);
        check.addEventListener('change', () => suggest(i, check.checked));
        checks.push(check);
      });
    }

    const area = add(panel, 'div', 'vt-section');
    add(area, 'strong', '', '调整区域');
    const areas = add(area, 'div', 'vt-row');
    const areaButtons = {};
    for (const [id, label] of Object.entries({
      all: '整张图', color: '指定颜色', connected: '连通区域', brush: '手绘蒙版', subject: '主体', background: '背景',
    })) {
      areaButtons[id] = button(areas, label, () => choose(id));
      if (['subject', 'background'].includes(id)) areaButtons[id].disabled = !background;
    }
    add(area, 'div', 'vt-note', background
      ? '主体和背景按画面边缘的' + (background === 'transparent' ? '透明度' : '相近底色') + '区分，可手绘修正。'
      : '只有透明或纯色边缘清晰时才能快速区分主体和背景。');
    const local = add(area, 'div', 'vt-local');
    const sampling = add(local, 'div', 'vt-row');
    const picker = button(sampling, '点图取样', () => setTool('pick'));
    const color = colorInput(sampling, '选取颜色', v => patchSelection({ color: v }, 'color'));
    const replaceBar = add(local, 'div', 'vt-row');
    const replaceLabel = add(replaceBar, 'label', 'vt-choice');
    const swap = add(replaceLabel, 'input');
    swap.type = 'checkbox';
    swap.setAttribute('aria-label', '替换选色');
    add(replaceLabel, 'span', '', '替换选色');
    const replacement = colorInput(replaceBar, '目标颜色', value => patchSelection({ replacement: value }, 'replacement'));
    replacement.value = '#e79042';
    swap.addEventListener('change', () => patchSelection({ replacement: swap.checked ? replacement.value : undefined }));
    const tolerance = range(local, '颜色容差', 0, 100, v => patchSelection({ tolerance: v }, 'tolerance'));
    const brush = add(local, 'div', 'vt-row');
    const draw = button(brush, '画笔添加', () => setTool('draw'));
    const erase = button(brush, '擦除选区', () => setTool('erase'));
    const clear = button(brush, '清空笔划', () => patchSelection({ strokes: [] }));
    const size = range(local, '笔刷大小', 1, 100, v => { brushSize = v; });
    size.sync(brushSize);
    const maskLabel = add(local, 'label', 'vt-choice');
    const overlay = add(maskLabel, 'input');
    overlay.type = 'checkbox';
    overlay.addEventListener('change', () => { view = 'after'; refresh(); });
    add(maskLabel, 'span', '', '显示选区 · 青色仅作提示');
    const detail = add(panel, 'div', 'vt-section');
    add(detail, 'strong', '', '色彩与明暗');
    for (const name of ['hue', 'saturation', 'brightness', 'contrast', 'temperature', 'highlights', 'shadows']) parameter(detail, name);
    const edges = add(panel, 'div', 'vt-section');
    add(edges, 'strong', '', '细节与轮廓');
    for (const name of ['sharpness', 'softness', 'glow', 'grain', 'outline']) parameter(edges, name);
    const outlineColor = colorInput(edges, '描边颜色', v => adjust('outlineColor', v));
    controls.outline.input.disabled = outlineColor.disabled = !transparent;
    add(edges, 'div', 'vt-note', transparent ? '描边宽度按原图像素计算，画布外的部分会裁切。' : '描边需要图片边缘留有透明区域。');

    const reuse = add(panel, 'div', 'vt-section');
    add(reuse, 'strong', '', '复用与导出');
    const actions = add(reuse, 'div', 'vt-row');
    button(actions, '复制参数', () => {
      copied = edits.current.recipe;
      paste.disabled = false;
      note('已复制到本页，可在其他图片中复用。');
    });
    const paste = button(actions, '复用上次参数', () => replace(copied));
    paste.disabled = !copied;
    button(actions, '导出 PNG', () => save(true));
    button(actions, '导出参数', () => {
      download(dialog, 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(edits.current.recipe)), '精调参数.json');
    });
    const file = add(actions, 'input');
    file.type = 'file';
    file.hidden = true;
    file.accept = '.json,application/json';
    file.addEventListener('change', async () => {
      const data = file.files?.[0];
      file.value = '';
      if (!data) return;
      try {
        if (data.size > core.maxBytes) throw new Error('参数文件不能超过 128 KiB。');
        const recipe = core.validate(JSON.parse(await data.text()));
        if (dialog.open && !busy) replace(recipe);
      } catch (error) { note(error instanceof SyntaxError ? '文件不是有效的 JSON。' : error.message, true); }
    });
    button(actions, '导入参数', () => file.click());
    add(reuse, 'div', 'vt-note', '参数含选区和笔划。复用后请核对位置与边缘。调整造型、结构或布局，请在审阅意见里申请重制。');

    const footer = add(dialog, 'div', 'vt-footer');
    const scope = select(footer, '应用范围', { object: '仅此对象', module: '申请复用到本模块', similar: '申请复用到同类对象', project: '申请复用到整个项目' });
    // 仅回读同卡历史时恢复范围，导入配方和跨图片复制不扩大当前授权。
    scope.value = ['module', 'similar', 'project'].includes(options.initialScope) ? options.initialScope : 'object';
    const warning = add(footer, 'div', 'vt-note');
    scope.addEventListener('change', scopeHint);
    scopeHint();
    const apply = button(footer, '保存调整稿', () => save(false), 'vt-primary');
    apply.hidden = typeof options.onApply !== 'function';

    /** 提醒用户当前编辑只保存草稿，跨范围操作需要单独审阅。 */
    function scopeHint() {
      warning.textContent = scope.value === 'object' ? '保存后仍需提交审阅，原图保持不变。'
        : '只提交复用申请，确认后仅影响后续制作，不会自动覆盖其他图片。回写工程后需复验。';
    }

    /** 分组内连续输入仅保留一条撤销记录。 */
    function parameter(parent, key) {
      const [label, min, max] = core.fields[key];
      controls[key] = range(parent, label, min, max, v => adjust(key, v));
    }

    /** 系统选色器提供精确输入，取样则始终依据原图。 */
    function colorInput(parent, title, action) {
      const label = add(parent, 'label', 'vt-color');
      add(label, 'span', '', title);
      const input = add(label, 'input');
      input.type = 'color';
      input.setAttribute('aria-label', title);
      input.addEventListener('input', () => action(input.value));
      return input;
    }

    /** 切换查看方式不进入参数历史。 */
    function move(step) {
      edits.move(step);
      pending = undefined;
      refresh();
    }

    /** 变更通过统一入口提交，非法导入或笔划超限时保留可用的上一版。 */
    function commit(state, group) {
      try {
        edits.commit(state, group);
        if (view === 'before') view = 'after';
        note('');
      } catch (error) { note(error.message, true); }
      refresh();
    }

    /** 导入、粘贴和重置作为单个可撤销操作。 */
    function replace(recipe) {
      overlay.checked = false;
      commit(snapshot(recipe));
    }

    /** 勾选后从原始基线重建参数，不对已经调整的像素二次着色。 */
    function suggest(index, enabled) {
      const state = edits.current;
      const ids = enabled ? [...state.enabled, index] : state.enabled.filter(i => i !== index);
      const manual = { ...state.manual };
      if (enabled) for (const key of Object.keys(items[index].params)) delete manual[key];
      const params = Object.assign({}, state.base, ...ids.map(i => items[i].params), manual);
      overlay.checked = false;
      commit({ ...state, manual, enabled: ids, recipe: { ...state.recipe, params } });
    }

    /** 明确指定的图内选区和数值一次入栈，跨对象复用范围保持用户原来的选择。 */
    function previewPhrase() {
      try {
        const { mode, params } = interpret(phrase.value);
        const state = edits.current;
        let selection = state.recipe.selection;
        if (mode && mode !== selection.mode) {
          if (mode !== 'all' && !background) throw new Error('无法区分主体和背景。请手绘选区，再输入不含区域名的短语。');
          if (mode === 'background' && background === 'transparent') throw new Error('透明背景没有可调颜色，请将背景要求写入修改意见。');
          selection = { mode, color: selection.color, tolerance: selection.tolerance, strokes: [] };
        }
        const recipe = { ...state.recipe, params: { ...state.recipe.params, ...params }, selection };
        core.validate(recipe);
        overlay.checked = false;
        commit({ ...state, recipe, manual: { ...state.manual, ...params } });
        note('本地短语预览 · ' + core.describe(recipe));
      } catch (error) { note(error.message, true); }
    }

    /** 单项手调覆盖同名建议，保留其他建议和选区。 */
    function adjust(key, value) {
      const state = edits.current;
      const params = { ...state.recipe.params, [key]: value };
      overlay.checked = false;
      commit({ ...state, manual: { ...state.manual, [key]: value }, recipe: { ...state.recipe, params } }, key);
    }

    /** 选区变化和色彩参数共享撤销栈。 */
    function patchSelection(change, group) {
      const state = edits.current;
      const selection = { ...state.recipe.selection, ...change };
      if (selection.mode !== 'connected') delete selection.seed;
      if (selection.mode !== 'color' || !selection.replacement) delete selection.replacement;
      view = 'after';
      overlay.checked = selection.mode !== 'all' && !selection.replacement && !Object.hasOwn(change, 'replacement');
      commit({ ...state, recipe: { ...state.recipe, selection } }, group);
    }

    /** 自动选区可以通过同一套画笔增删。切换基础选区时清空前一组笔划。 */
    function choose(mode) {
      const prior = edits.current.recipe.selection;
      tool = ['connected', 'color'].includes(mode) ? 'pick' : 'draw';
      const change = { mode, strokes: prior.mode === mode ? prior.strokes : [] };
      if (mode === 'connected') change.seed = prior.seed || [5000, 5000];
      patchSelection(change);
    }

    /** 手绘和取样仅在调整视图中生效，对比模式保留整张画布的拖动操作。 */
    function setTool(next) {
      tool = next;
      view = 'after';
      overlay.checked = true;
      refresh();
    }

    /** 同一帧的多次输入合并为一次重绘，滑动对比复用已计算的调整图。 */
    function schedule() {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        if (!dialog.open) return;
        try {
          paint();
          if (lastError) { lastError = ''; note(''); }
          apply.disabled = false;
        } catch (error) {
          lastError = error.message;
          apply.disabled = true;
          ctx.putImageData(original, 0, 0);
          note(lastError, true);
        }
      });
    }

    /** 绘制完整预览或两侧对比，选区提示永远不会进入保存的像素。 */
    function paint() {
      const recipe = edits.current.recipe;
      if (view === 'before') { ctx.putImageData(original, 0, 0); return; }
      if (recipe !== lastRecipe) {
        const data = core.render(pixel, width, height, recipe, scale);
        adjusted = new ImageData(data, width, height);
        lastRecipe = recipe;
      }
      ctx.putImageData(adjusted, 0, 0);
      if (view === 'compare') {
        compare.sync(split);
        divider.style.left = split + '%';
        if (split) ctx.putImageData(original, 0, 0, 0, 0, Math.round(width * split / 100), height);
      } else if (overlay.checked && recipe.selection.mode !== 'all') {
        const selection = { ...recipe.selection };
        if (pending) selection.strokes = [...selection.strokes, pending];
        const mask = core.selectionMask(pixel, width, height, selection);
        const data = new Uint8ClampedArray(adjusted.data);
        for (let i = 0; i < mask.length; i++) {
          if (!mask[i]) continue;
          const strength = mask[i] / 510, k = i * 4;
          data[k] *= 1 - strength;
          data[k + 1] += (230 - data[k + 1]) * strength;
          data[k + 2] += (255 - data[k + 2]) * strength;
          data[k + 3] += (255 - data[k + 3]) * strength;
        }
        ctx.putImageData(new ImageData(data, width, height), 0, 0);
      }
    }

    /** 所有控件从历史快照派生，以便撤销、导入和跨图复用后维持一致。 */
    function refresh() {
      const { recipe, enabled } = edits.current;
      const { params, selection } = recipe;
      const { mode } = selection;
      const canPick = mode === 'color' || mode === 'connected';
      if (!canPick && tool === 'pick') tool = 'draw';
      for (const [key, slider] of Object.entries(controls)) slider.sync(params[key]);
      for (const [key, node] of Object.entries(modeButtons)) node.setAttribute('aria-pressed', String(key === view));
      for (const [key, node] of Object.entries(areaButtons)) node.setAttribute('aria-pressed', String(key === mode));
      for (const [key, node] of Object.entries(presetButtons)) {
        const preset = core.normalize({ params: presets[key] }).params;
        node.setAttribute('aria-pressed', String(Object.keys(core.fields).every(k => ['intensity', 'outline'].includes(k) || params[k] === preset[k])));
      }
      checks.forEach((node, i) => { node.checked = enabled.includes(i); });
      color.value = selection.color;
      replaceBar.hidden = mode !== 'color';
      swap.checked = !!selection.replacement;
      replacement.disabled = !swap.checked;
      if (swap.checked) replacement.value = selection.replacement;
      outlineColor.value = params.outlineColor;
      picker.setAttribute('aria-pressed', String(tool === 'pick'));
      draw.setAttribute('aria-pressed', String(tool === 'draw'));
      erase.setAttribute('aria-pressed', String(tool === 'erase'));
      local.hidden = mode === 'all';
      sampling.hidden = !canPick;
      color.parentElement.hidden = mode !== 'color';
      tolerance.label.hidden = mode === 'brush';
      tolerance.sync(selection.tolerance);
      clear.disabled = !selection.strokes.length;
      undo.disabled = !edits.can(-1);
      redo.disabled = !edits.can(1);
      reset.disabled = JSON.stringify(recipe) === JSON.stringify(core.normalize());
      compare.label.hidden = divider.hidden = view !== 'compare';
      sheet.dataset.tool = view === 'compare' ? 'compare' : view === 'after' && mode !== 'all' ? tool : '';
      hint.textContent = view === 'compare' ? '左侧原图 · 右侧调整后' : view === 'before' ? '原图'
        : mode === 'all' ? '本地预览' : tool === 'pick' ? '点击原图对应位置取样' : tool === 'draw' ? '在图上涂抹添加选区' : '在图上涂抹擦除选区';
      schedule();
    }

    /** 指针相对画布归一化，拖出画布时坐标贴边，确保可在原图上回放。 */
    function point(event) {
      const rect = canvas.getBoundingClientRect();
      return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height]
        .map(v => Math.round(Math.min(1, Math.max(0, v)) * 10000));
    }

    /** 拖拽期间只预览当前笔划，抬手后一次提交，避免每个采样点占用一个撤销节点。 */
    function drag(event) {
      if (event.pointerId !== pointer) return;
      const sample = point(event);
      if (view === 'compare') split = Math.round(sample[0] / 100);
      else if (pending) {
        const last = pending.points.at(-1);
        if (last && Math.hypot(sample[0] - last[0], sample[1] - last[1]) < 12) return;
        if (pending.points.length >= 6000) return;
        pending.points.push(sample);
      }
      schedule();
    }

    canvas.addEventListener('pointerdown', event => {
      if (pointer !== undefined || !sheet.dataset.tool || event.button !== 0) return;
      const { selection } = edits.current.recipe;
      if (view === 'after' && tool === 'pick') {
        const seed = point(event);
        if (selection.mode === 'connected') patchSelection({ seed });
        else {
          const k = core.seedIndex(seed, width, height) * 4;
          if (!pixel[k + 3]) { note('透明区域请改用「连通区域」取样。'); return; }
          const hex = Array.from(pixel.slice(k, k + 3), n => n.toString(16).padStart(2, '0')).join('');
          patchSelection({ color: '#' + hex });
        }
        return;
      }
      pointer = event.pointerId;
      canvas.setPointerCapture(pointer);
      if (view === 'after') {
        pending = { size: brushSize, erase: tool === 'erase', points: [] };
        overlay.checked = true;
      }
      drag(event);
    });
    canvas.addEventListener('pointermove', drag);
    canvas.addEventListener('pointerup', event => {
      if (event.pointerId !== pointer) return;
      drag(event);
      pointer = undefined;
      if (pending) {
        const stroke = pending;
        pending = undefined;
        patchSelection({ strokes: [...edits.current.recipe.selection.strokes, stroke] });
      }
    });
    canvas.addEventListener('lostpointercapture', event => {
      if (event.pointerId !== pointer) return;
      pending = pointer = undefined;
      schedule();
    });
    dialog.addEventListener('change', () => edits.move(0));
    dialog.addEventListener('keydown', event => {
      if (busy || event.target === phrase || !(event.ctrlKey || event.metaKey) || !['z', 'y'].includes(event.key.toLowerCase())) return;
      event.preventDefault();
      move(event.shiftKey || event.key.toLowerCase() === 'y' ? 1 : -1);
    });

    /** 保存回调未完成时锁住控件，失败则保留历史、参数和当前选区供重试。 */
    async function save(exportOnly) {
      if (busy) return;
      const { recipe } = edits.current;
      busy = layout.inert = footer.inert = close.disabled = true;
      note(exportOnly ? '正在按原图尺寸导出…' : '正在保存调整稿…');
      try {
        if (recipe !== lastRecipe) core.render(pixel, width, height, recipe, scale);
        const png = exportOnly || options.includePng !== false ? await render(image, recipe) : undefined;
        if (!dialog.open) return;
        if (exportOnly) {
          download(dialog, png, '调整稿.png');
          note('已请求下载原尺寸 PNG。');
        } else {
          await options.onApply({ recipe, png, scope: scope.value, description: core.describe(recipe) });
          copied = recipe;
          dialog.close();
        }
      } catch (error) { note(error?.message || '保存失败，请重试。', true); }
      finally { busy = layout.inert = footer.inert = close.disabled = false; }
    }

    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      canvas.width = canvas.height = 0;
      adjusted = pending = undefined;
    });
    note('');
    refresh();
  }

  /** 使用原生模态框隔离焦点；子卡收起时释放画布和宿主全屏模式。 */
  async function open(options) {
    if (active) return;
    const origin = document.activeElement;
    const dialog = active = add(document.body, 'dialog', 'vt-dialog');
    const title = options.title || '视觉精调';
    dialog.setAttribute('aria-label', '视觉精调 · ' + title);
    const header = add(dialog, 'div', 'vt-header');
    add(header, 'strong', '', '视觉精调');
    add(header, 'span', '', title);
    const close = button(header, '关闭', () => dialog.close());
    const status = add(dialog, 'div', 'vt-status');
    status.setAttribute('role', 'status');
    /** 错误提示与预览提示分开，便于读屏获取异步进度。 */
    function note(text, error = false) {
      status.hidden = !text;
      status.textContent = text;
      status.dataset.error = String(error);
    }
    /** 宿主切走卡片时丢弃本地未保存编辑。 */
    function hidden(event) {
      if (event.source === window.parent && event.data?.method === 'ui/notifications/workshop-hidden') dialog.close();
    }
    dialog.addEventListener('close', () => {
      active = undefined;
      window.removeEventListener('message', hidden);
      void window.workshopViewer?.expandHost(false);
      dialog.remove();
      if (origin?.isConnected) origin.focus({ preventScroll: true });
    });
    window.addEventListener('message', hidden);
    note('正在读取图片…');
    dialog.showModal();
    void window.workshopViewer?.expandHost(true);
    try {
      const image = await resolveImage(options.source);
      if (dialog.open) mount(dialog, image, options, note, close);
    } catch (error) {
      note(error?.name === 'SecurityError' ? '浏览器不允许读取这张图，请改用卡片中的内嵌图片。' : error.message, true);
    }
  }

  window.WorkshopVisualTuner = { open, render };
})();
