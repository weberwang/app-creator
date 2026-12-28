/** 按当前卡片的实际材料挂载可选工具，不为无图模块、已完成卡或历史记录增加确认。 */
(() => {
  'use strict';
  const kinds = new Set(['global-style-sketches', 'global-art-boards', 'global-ui-standards', 'global-visual-baseline',
    'global-character-design', 'loading-design', 'formal-design', 'asset-review', 'runtime-acceptance', 'module-art-design']);
  /** 跨对象复用必须在每个试调面板单独选择，避免沿用上一个对象的授权范围。 */
  const scopes = { object: '当前对象', module: '当前模块', similar: '同类对象', project: '整个项目' };

  /** 所有涉及生产范围的动作只追加到本轮修改说明，提交决定始终由用户主动触发。 */
  function action(make, parent, label, handler) {
    const button = make('button', '', label);
    button.type = 'button';
    button.addEventListener('click', handler);
    parent.append(button);
    return button;
  }

  /** 参数面板同时保留显示单位和原值，一键恢复不写文件。 */
  function controls(host, kind, title, specs, change, save, make) {
    const details = make('details', 'finish-controls');
    details.append(make('summary', '', title));
    host.append(details);
    const values = {};
    const inputs = [];
    for (const [key, label, min, max, initial, unit] of specs) {
      const line = make('label', 'finish-line');
      const input = make('input');
      const value = make('output');
      input.type = 'range';
      input.min = min;
      input.max = max;
      /** 微调模型和动画只影响当前查看器，重置时复用同一显示逻辑。 */
      function update() {
        values[key] = Number(input.value);
        value.textContent = values[key] + unit;
      }
      input.value = initial;
      update();
      input.addEventListener('input', () => { update(); change(values); });
      line.append(make('span', '', label), input, value);
      details.append(line);
      inputs.push({ input, initial, update });
    }
    const line = make('label', 'image-actions');
    const scope = make('select');
    for (const [key, label] of Object.entries(scopes)) {
      const option = make('option', '', label);
      option.value = key;
      scope.append(option);
    }
    line.append(make('span', '', '作用范围'), scope);
    const hint = make('p', 'meta');
    details.append(line, hint);
    /** 试调只生成返修意见，不能代替工程落地后的验收。 */
    function scopeHint() {
      hint.textContent = scope.value === 'object' ? '仅试调当前对象。回写工程后需复验。'
        : '确认后仅影响后续制作，不会自动修改已有对象。回写工程后需复验。';
    }
    scope.value = 'object';
    scope.addEventListener('change', scopeHint);
    scopeHint();
    action(make, details, '恢复默认', () => {
      for (const { input, initial, update } of inputs) { input.value = initial; update(); }
      scope.value = 'object';
      scopeHint();
      change(values);
    });
    action(make, details, '加入修改意见', () => {
      const summary = specs.map(([key, name, , , , unit]) => name + ' ' + values[key] + unit).join('，');
      // 单独一行保留可直接复制的数组，避免外层意见标记的方括号混入参数。
      const settings = JSON.stringify([{ kind, scope: scope.value, values }]);
      save(scopes[scope.value] + ' · ' + summary + '\nitems[].visualSettings\n' + settings + '\n');
    });
    return { details, values };
  }

  /** 圆角和粗细用实际可编辑控件做样例，不用像素锐化冒充形状变化。 */
  function shapePreview(host, make, save) {
    const example = make('span', '', '主要操作');
    const pad = make('div', 'finish-effect');
    pad.append(example);
    /** 高度和内边距固定，便于用户只比较角、边和厚度。 */
    function preview({ corners, line, depth, size }) {
      Object.assign(example.style, {
        display: 'inline-block', padding: '10px 20px', borderRadius: corners + 'px', fontSize: size + 'px',
        border: line + 'px solid currentColor', background: 'Canvas', boxShadow: '0 ' + depth + 'px currentColor',
      });
    }
    const { details, values } = controls(host, 'controls', '控件造型试调 · 独立示例', [
      ['corners', '圆角大小', 0, 32, 10, 'px'], ['line', '边框粗细', 0, 6, 2, 'px'],
      ['depth', '按钮厚度', 0, 12, 3, 'px'], ['size', '字号', 12, 26, 16, 'px'],
    ], preview, message => save('控件造型参考 · ' + message), make);
    details.append(pad);
    preview(values);
  }

  /** 手绘和按位置选色只能用于原图。整图参数可显式批量复用，但独立输出且不改变签署状态。 */
  function batchTargets(host, snapshot, item, make) {
    if (!['asset-review', 'module-art-design', 'formal-design'].includes(snapshot.kind)) return [];
    const candidates = snapshot.items.filter(candidate => candidate.hasImage && candidate.id !== item.id);
    if (!candidates.length) return [];
    const details = make('details', 'finish-controls');
    details.append(make('summary', '', '将整图调整同时用于其他图页'),
      make('p', 'meta', '只为勾选项另存调整稿。局部选区请逐图调整。'));
    host.append(details);
    return candidates.map(candidate => {
      const label = make('label', 'image-actions');
      const box = make('input');
      box.type = 'checkbox';
      label.append(box, make('span', '', candidate.title));
      details.append(label);
      return { candidate, box };
    });
  }

  /** 混搭属于新设计请求，不能把未展示过的组合签成已确认稿。跨图切换保留当前卡的选择。 */
  const mixes = new WeakMap();
  /** 按布局、按钮、面板和图标记录来源，用户明确加入意见后才进入返修流程。 */
  function uiMix(host, snapshot, make, requestChange) {
    const candidates = ['ui-a', 'ui-b', 'ui-c'].map(id => snapshot.items.find(row => row.id === id));
    if (candidates.some(row => !row)) return;
    if (!mixes.has(snapshot)) mixes.set(snapshot, new Map());
    const selected = mixes.get(snapshot);
    const details = make('details', 'finish-controls');
    details.append(make('summary', '', '组合不同方案的优点'), make('p', 'meta', '混搭只作为修改意见提交。请在更新后的三张 UI 稿中重新选择，未经确认的组合不会用于公共规范。'));
    for (const part of ['布局', '按钮', '面板与弹窗', '图标']) {
      const line = make('label', 'image-actions');
      const select = make('select');
      const empty = make('option', '', '不指定');
      empty.value = '';
      select.append(empty);
      for (const row of candidates) {
        const option = make('option', '', row.title);
        option.value = row.id;
        select.append(option);
      }
      select.value = selected.get(part)?.id || '';
      select.addEventListener('change', () => {
        const source = candidates.find(row => row.id === select.value);
        if (source) selected.set(part, source);
        else selected.delete(part);
      });
      line.append(make('span', '', part), select);
      details.append(line);
    }
    action(make, details, '加入混搭意见', () => {
      if (selected.size) requestChange('请组合 UI 后重新送审 · ' + Array.from(selected, ([part, row]) => part + '采用' + row.title + '（' + row.id + '）').join('，'));
    });
    host.append(details);
  }

  /** 播放一次局部反馈样例。所有动画只作用于面板内部，关闭或切换时不启动后台循环。 */
  function effectPreview(host, make, save) {
    const { details, values } = controls(host, 'effect', '动态反馈试调', [
      ['time', '动作时长', 120, 1200, 400, 'ms'], ['spring', '回弹幅度', 0, 40, 12, '%'],
      ['particles', '粒子数量', 0, 30, 8, ''], ['glow', '发光强度', 0, 32, 10, 'px'],
    ], () => {}, message => save('动态反馈参考 · ' + message), make);
    const area = make('div', 'finish-effect');
    const sample = make('strong', '', '奖励到账');
    area.append(sample);
    details.append(area);
    action(make, details, '播放一次', () => {
      area.replaceChildren(sample);
      sample.getAnimations?.().forEach(animation => animation.cancel());
      sample.animate([{ transform: 'scale(.88)' }, { transform: 'scale(' + (1 + values.spring / 100) + ')',
        textShadow: '0 0 ' + values.glow + 'px currentColor' }, { transform: 'scale(1)' }], { duration: values.time, easing: 'ease-out' });
      for (let i = 0; i < values.particles; i++) {
        const dot = make('i');
        const angle = 2 * Math.PI * i / values.particles;
        area.append(dot);
        const flight = dot.animate([{ opacity: 1 }, { transform: 'translate(' + 90 * Math.cos(angle) + 'px,' + 42 * Math.sin(angle) + 'px)', opacity: 0 }],
          { duration: values.time, easing: 'ease-out' });
        flight.onfinish = () => dot.remove();
      }
    });
  }

  /** 使用同一审阅令牌读取原稿；运行效果的调整结果始终明确标为模拟。 */
  window.mountVisualFinish = function mountVisualFinish(context) {
    const { make, snapshot, item, editable, appendReviewMark, viewer, callTool, images, readImage, elements } = context;
    const host = document.getElementById('visual-finish');
    host.replaceChildren();
    // 规范属于审阅正文。即使无图、只读或已审，也要在工具可用性判断之前展示。
    host.hidden = !item.visualNotes?.length;
    if (!host.hidden) {
      host.append(make('h2', 'description', '本页视觉规范'));
      if (snapshot.mode === 'select-one' || (snapshot.kind === 'global-art-boards' && item.id.startsWith('ui-'))) {
        host.append(make('strong', '', '确认后仅选中稿的规范生效。'));
      }
      for (const text of item.visualNotes) host.append(make('p', 'description', text));
    }
    if (snapshot.decision !== 'PENDING' || !kinds.has(snapshot.kind) || snapshot.delivery) return;
    const comparison = snapshot.kind === 'runtime-acceptance' && !!snapshot.comparison?.views?.some(row => row.id === 'runtime');
    if (!comparison && !item.hasImage && !item.hasModel) return;
    host.hidden = false;
    const note = make('p', 'meta');
    const toolbar = make('div', 'image-actions');
    host.append(toolbar, note);
    /** 只针对当前可编辑页定位修改，显示名称和对象编号同时写入，避免同名素材混淆。 */
    function requestChange(message) {
      if (!editable()) return;
      appendReviewMark(item.title + ' · ' + item.id + ' · ' + message);
    }
    if (snapshot.kind === 'global-art-boards' && item.id === 'effects') effectPreview(host, make, requestChange);
    if (snapshot.kind === 'global-art-boards' && item.id.startsWith('ui-')) uiMix(host, snapshot, make, requestChange);
    if (['global-ui-standards', 'formal-design'].includes(snapshot.kind)) {
      shapePreview(host, make, requestChange);
    }
    if (item.hasModel) {
      controls(host, 'model', '模型光照与材质试调', [
        ['fill', '环境亮度', 0, 200, 100, '%'], ['key', '主光亮度', 0, 200, 100, '%'], ['angle', '主光偏转', -180, 180, 0, '°'],
        ['roughness', '粗糙度偏移', -100, 100, 0, '%'], ['metalness', '金属感偏移', -100, 100, 0, '%'],
        ['fov', '视野', 20, 90, 40, '°'], ['speed', '动画速度', 0, 200, 100, '%'],
      ], values => {
        if (!editable()) return;
        note.textContent = viewer()?.tune?.(values) ? '仅试调预览。粗糙度和金属感适用于标准材质。' : '请等待模型加载后再调整。';
      }, message => requestChange('模型光照与材质参考 · ' + message), make);
    }
    if (!comparison && !item.hasImage) return;
    const itemId = comparison ? 'runtime' : item.id;
    const batch = batchTargets(host, snapshot, item, make);
    const target = { itemId, comparison };
    const history = make('select');
    history.setAttribute('aria-label', '精调历史版本');
    const runtime = snapshot.kind === 'runtime-acceptance';
    /** 只回放相同审阅代次和原件的参数，每次都从原图重新计算。 */
    function versions(selected) {
      const rows = (snapshot.tuningDrafts ?? []).filter(d => d.itemId === itemId && d.comparison === comparison);
      const original = make('option', '', '从原图开始');
      original.value = '';
      history.replaceChildren(original);
      for (const [i, row] of rows.entries()) {
        const option = make('option', '', '版本 ' + (i + 1) + ' · ' + row.summary);
        option.value = row.id;
        history.append(option);
      }
      history.hidden = !rows.length;
      history.value = selected || '';
    }
    versions();
    const edit = action(make, toolbar, runtime ? '试调运行画面' : '视觉精调', async () => {
      if (!editable() || edit.disabled) return;
      edit.disabled = true;
      try {
        const revision = history.value ? await callTool('save_stage5_visual_tuning', { token: snapshot.token, ...target, revision: history.value }) : undefined;
        const source = (comparison ? undefined : images.get(itemId)) ?? await readImage({ id: itemId }, undefined, comparison ? 'comparison' : undefined);
        if (!editable()) return;
        await window.WorkshopVisualTuner.open({
          source, title: runtime ? '运行画面 · 仅作修改预览' : item.title, initial: revision?.recipe, initialScope: revision?.scope, includePng: false,
          recommendations: item.tuningRecommendations,
          /** 保存后把不可变记录交给返修流程，不把精调图用于直接批准旧稿或代替运行截图。 */
          async onApply({ recipe, scope }) {
            if (!editable()) throw new Error('当前审阅已变化，请重新打开。');
            const extra = batch.filter(row => row.box.checked);
            if (extra.length && (recipe.selection.mode !== 'all' || recipe.selection.strokes.length)) {
              throw new Error('局部调整不适用批量保存，请先取消其他图页或改为整图。');
            }
            const rows = [{ candidate: { id: itemId, title: comparison ? '运行画面' : item.title } }, ...extra];
            const saved = [];
            const pending = [];
            for (const { candidate, box } of rows) {
              if (!editable()) break;
              try {
                const result = await callTool('save_stage5_visual_tuning', {
                  token: snapshot.token, itemId: candidate.id, comparison, recipe, scope,
                });
                (snapshot.tuningDrafts ??= []).push(result);
                saved.push({ title: candidate.title, ref: result.ref, summary: result.summary });
                if (box) box.checked = false;
                else versions(result.id);
              } catch (error) {
                pending.push(candidate.title + ' · ' + error.message);
                break;
              }
            }
            if (!saved.length) throw new Error(pending[0] || '当前审阅已变化。');
            const mark = (runtime ? '仅预览，请回写工程后复验' : '精调稿，请更新设计后重审') + ' · ' + saved[0].summary
              + '\n' + saved.map(row => row.title + ' · ' + row.ref.path).join('\n');
            const before = elements.feedback.value;
            requestChange(mark);
            note.textContent = before === elements.feedback.value ? '已保存但修改说明过长，请缩短并补充以下引用。' + mark
              : '已将 ' + saved.length + ' 张精调稿加入修改意见。请提交修改，再确认更新后的稿件。';
            if (pending.length) note.textContent += '后续保存已停止，未完成项仍勾选。' + pending[0];
          },
        });
      } catch (error) { note.textContent = error.message; }
      finally { edit.disabled = false; }
    });
    toolbar.append(history);
    if (runtime) note.textContent = '只调整预览。验收仍以工程实际运行结果为准。';
    else if (item.tuned) note.textContent = '本稿已应用本地精调，请勿重复叠加原配方。';
  };
})();
