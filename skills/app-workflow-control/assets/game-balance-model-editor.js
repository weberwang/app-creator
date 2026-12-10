(() => {
  'use strict';

  /** 编辑器维护独立草稿，多处相互依赖的修改可一起校验和应用。 */
  window.createGameBalanceModelEditor = function createGameBalanceModelEditor({ container, onApply, onSuggest }) {
    let draft;
    let options = [];
    let disabled = false;
    let pending = false;
    let notice;
    let inferredDefaults = [];
    let descriptionInput;
    let inferredSection;
    let suggestion;
    let suggestionRevision = 0;
    let suggesting = false;
    let suggestionError = '';
    let description = '';
    let appliedDescription = '';
    let adoptedDescription;
    let pendingAdoption = false;
    const expanded = new Map();

    /** 创建安全文本节点，不把项目文档或用户输入解析为 HTML。 */
    function node(tag, text) {
      const item = document.createElement(tag);
      if (text !== undefined) item.textContent = text;
      return item;
    }

    /** 文本和数字统一在 change 时写入草稿，错误数字留给应用校验。 */
    function field(parent, title, value, set, { type = 'text', optional = false } = {}) {
      const label = node('label', title);
      const input = node('input');
      input.type = type;
      input.value = value ?? '';
      if (type === 'number') input.step = 'any';
      input.disabled = disabled || pending;
      input.addEventListener('change', () => {
        const raw = input.value.trim();
        const next = type === 'number' ? (raw === '' ? (optional ? undefined : NaN) : Number(raw)) : input.value;
        set(next);
      });
      label.append(input);
      parent.append(label);
      return input;
    }

    /** 枚举值保留明确的显示名称，修改结构时重新绘制。 */
    function select(parent, title, value, choices, set) {
      const label = node('label', title);
      const input = node('select');
      for (const [id, caption] of choices) {
        const option = node('option', caption);
        option.value = id;
        input.append(option);
      }
      input.value = value;
      input.disabled = disabled || pending;
      input.addEventListener('change', () => set(input.value));
      label.append(input);
      parent.append(label);
      return input;
    }

    /** 各操作不提交项目文件，只更新可撤回的表单草稿。 */
    function button(parent, title, action, inactive = false) {
      const item = node('button', title);
      item.type = 'button';
      item.disabled = disabled || pending || inactive;
      item.addEventListener('click', action);
      parent.append(item);
      return item;
    }

    /** 结构变化时保留各配置区的展开状态。 */
    function group(parent, key, title, opened = true) {
      const details = node('details');
      details.open = expanded.has(key) ? expanded.get(key) : opened;
      details.addEventListener('toggle', () => expanded.set(key, details.open));
      details.append(node('summary', title));
      details.className = 'panel';
      parent.append(details);
      return details;
    }

    /** 数值映射按行编辑，删除或改名同步处理每个目标对象。 */
    function mapFields(parent, title, targets) {
      const section = group(parent, `map-${title}`, title);
      const keys = [...new Set(targets.flatMap(({ values }) => Object.keys(values)))];
      for (const key of keys) {
        const row = node('div');
        const heading = node('strong', key);
        row.append(heading);
        field(row, '变量标识', key, (name) => {
          if (!name || ['__proto__', 'prototype', 'constructor'].includes(name)
            || name === key || targets.some(({ values }) => Object.hasOwn(values, name))) {
            if (name !== key) {
              notice.textContent = '变量标识不能为空或与已有标识重复。';
              render();
            }
            return;
          }
          for (const { values, commit } of targets) {
            values[name] = values[key];
            delete values[key];
            commit?.();
          }
          notice.textContent = '标识已修改，请同步调整引用该标识的公式。';
          render();
        });
        for (const { label, values, commit } of targets) {
          field(row, label, values[key], (value) => { values[key] = value; commit?.(); }, { type: 'number' });
        }
        button(row, `删除 ${key}`, () => {
          for (const { values, commit } of targets) { delete values[key]; commit?.(); }
          notice.textContent = '变量已移除，请同步调整引用它的公式。';
          render();
        });
        section.append(row);
      }
      button(section, '新增变量', () => {
        let index = 1;
        while (keys.includes(`variable${index}`)) index++;
        for (const { values, commit } of targets) {
          values[`variable${index}`] = 0;
          commit?.();
        }
        render();
      });
    }

    /** 切换策略生成可编辑初值，保留当前单点覆盖。 */
    function newStrategy(kind, previous, count, nested) {
      const overrides = !nested && previous?.overrides ? { overrides: previous.overrides } : {};
      if (kind === 'constant') return { kind, value: 0, ...overrides };
      if (kind === 'formula') return { kind, expression: '0', ...overrides };
      if (kind === 'points') return { kind, interpolation: 'linear', points: [{ stage: 1, value: 0 }], ...overrides };
      return { kind: 'segments', segments: [{ from: 1, to: count, strategy: { kind: 'constant', value: 0 } }], ...overrides };
    }

    /** 共享指标支持常量、公式、关键点和连续分段策略。 */
    function strategyFields(parent, strategy, replace, key, nested = false) {
      const kinds = [['constant', '常量'], ['formula', '公式'], ['points', '关键点']];
      if (!nested) kinds.push(['segments', '分段']);
      select(parent, '计算策略', strategy.kind, kinds, (kind) => {
        replace(newStrategy(kind, strategy, draft.axis.points.length, nested));
        render();
      });
      if (strategy.kind === 'constant') {
        field(parent, '常量值', strategy.value, (value) => { strategy.value = value; }, { type: 'number' });
      } else if (strategy.kind === 'formula') {
        field(parent, '计算公式', strategy.expression, (value) => { strategy.expression = value; });
      } else if (strategy.kind === 'points') {
        select(parent, '插值方式', strategy.interpolation, [['linear', '线性'], ['step', '阶梯']],
          (value) => { strategy.interpolation = value; });
        strategy.points.forEach((point, index) => {
          const row = group(parent, `${key}-point-${index}`, `关键点 ${index + 1}`);
          field(row, '节点序号（从 1 开始）', point.stage, (value) => { point.stage = value; }, { type: 'number' });
          field(row, '数值', point.value, (value) => { point.value = value; }, { type: 'number' });
          button(row, '删除关键点', () => { strategy.points.splice(index, 1); render(); }, strategy.points.length <= 1);
        });
        button(parent, '新增关键点', () => {
          const last = strategy.points.at(-1);
          strategy.points.push({ stage: last.stage + 1, value: last.value });
          render();
        });
      } else if (strategy.kind === 'segments') {
        strategy.segments.forEach((segment, index) => {
          const row = group(parent, `${key}-segment-${index}`, `分段 ${index + 1}`);
          field(row, '起始节点序号', segment.from, (value) => { segment.from = value; }, { type: 'number' });
          field(row, '结束节点序号', segment.to, (value) => { segment.to = value; }, { type: 'number' });
          strategyFields(row, segment.strategy, (next) => { segment.strategy = next; }, `${key}-segment-${index}`, true);
          button(row, '删除分段', () => { strategy.segments.splice(index, 1); render(); }, strategy.segments.length <= 1);
        });
        button(parent, '新增分段', () => {
          const last = strategy.segments.at(-1);
          strategy.segments.push({ from: last.to + 1, to: draft.axis.points.length, strategy: { kind: 'constant', value: 0 } });
          render();
        });
      }
    }

    /** 节点标识改名时迁移所有覆盖，并排除原型保留键。 */
    function renamePoint(point, value) {
      const old = point.id;
      if (!value || ['__proto__', 'prototype', 'constructor'].includes(value)
        || value === old || draft.axis.points.some((item) => item !== point && item.id === value)) {
        if (value !== old) {
          notice.textContent = '节点标识不能为空或重复。';
          render();
        }
        return;
      }
      for (const metric of draft.metrics) {
        const overrides = metric.strategy?.overrides;
        if (overrides && Object.hasOwn(overrides, old)) {
          overrides[value] = overrides[old];
          delete overrides[old];
        }
      }
      point.id = value;
    }

    /** 横轴支持逐节点配置与跨节点一致的输入变量。 */
    function axisFields(parent) {
      const axis = draft.axis;
      const section = group(parent, 'axis', '横轴和节点');
      field(section, '横轴变量标识', axis.id, (value) => {
        if (axis.id !== value) notice.textContent = '横轴标识已修改，请同步调整引用它的公式。';
        axis.id = value;
      });
      field(section, '横轴名称', axis.label, (value) => { axis.label = value; });
      field(section, '横轴单位', axis.unit ?? '', (value) => { axis.unit = value; });
      axis.points.forEach((point, index) => {
        const row = group(section, `axis-point-${index}`, `节点 ${index + 1} · ${point.label}`, false);
        field(row, '节点标识', point.id, (value) => renamePoint(point, value));
        field(row, '节点名称', point.label, (value) => { point.label = value; });
        field(row, '横轴坐标', point.value, (value) => { point.value = value; }, { type: 'number' });
        button(row, '删除节点', () => {
          for (const metric of draft.metrics) {
            if (metric.strategy?.overrides) {
              delete metric.strategy.overrides[point.id];
              if (!Object.keys(metric.strategy.overrides).length) delete metric.strategy.overrides;
            }
          }
          axis.points.splice(index, 1);
          notice.textContent = '已删除该节点的单点覆盖，请检查关键点与分段范围。';
          render();
        }, axis.points.length <= 1);
      });
      button(section, '新增节点', () => {
        const last = axis.points.at(-1);
        let index = axis.points.length + 1;
        while (axis.points.some(({ id }) => id === `point-${index}`)) index++;
        axis.points.push({ id: `point-${index}`, label: `节点 ${index}`, value: last.value + 1,
          inputs: Object.fromEntries(Object.keys(last.inputs ?? {}).map((name) => [name, 0])) });
        render();
      });
      const targets = axis.points.map((point) => {
        const values = point.inputs ?? {};
        return { label: point.label, values, commit: () => { point.inputs = values; } };
      });
      mapFields(section, '节点输入变量', targets);
    }

    /** 指标的声明顺序决定公式可引用的前置结果。 */
    function metricFields(parent) {
      const section = group(parent, 'metrics', '数值项');
      draft.metrics.forEach((metric, index) => {
        const row = group(section, `metric-${index}`, `${metric.label} · ${metric.id}`, false);
        field(row, '指标标识', metric.id, (value) => {
          if (metric.id !== value) notice.textContent = '指标标识已修改，请同步调整相关公式和情景初始状态。';
          metric.id = value;
        });
        field(row, '指标名称', metric.label, (value) => { metric.label = value; });
        field(row, '单位', metric.unit, (value) => { metric.unit = value; });
        for (const [key, title] of [['min', '下限（可留空）'], ['max', '上限（可留空）'], ['precision', '小数精度（0–6）']]) {
          field(row, title, metric[key], (value) => {
            if (value === undefined) delete metric[key]; else metric[key] = value;
          }, { type: 'number', optional: true });
        }
        select(row, '指标类型', metric.strategy ? 'shared' : 'scenario',
          [['shared', '共享曲线'], ['scenario', '情景公式']], (kind) => {
            if (kind === 'shared' && !metric.strategy) {
              metric.strategy = { kind: 'formula', expression: metric.expression || '0' };
              delete metric.expression;
              delete metric.visibleWhen;
            } else if (kind === 'scenario' && metric.strategy) {
              metric.expression = metric.strategy.kind === 'formula' ? metric.strategy.expression : '0';
              delete metric.strategy;
            }
            render();
          });
        if (metric.strategy) {
          strategyFields(row, metric.strategy, (value) => { metric.strategy = value; }, `metric-${index}`);
          const count = Object.keys(metric.strategy.overrides ?? {}).length;
          if (count) row.append(node('p', `已保留 ${count} 个单点覆盖。切换指标类型将移除这些覆盖。`));
        } else {
          field(row, '情景计算公式', metric.expression, (value) => { metric.expression = value; });
          field(row, '显示条件公式（可留空）', metric.visibleWhen ?? '', (value) => {
            if (value.trim()) metric.visibleWhen = value; else delete metric.visibleWhen;
          });
        }
        button(row, '上移指标', () => {
          [draft.metrics[index - 1], draft.metrics[index]] = [draft.metrics[index], draft.metrics[index - 1]];
          render();
        }, index === 0);
        button(row, '下移指标', () => {
          [draft.metrics[index + 1], draft.metrics[index]] = [draft.metrics[index], draft.metrics[index + 1]];
          render();
        }, index === draft.metrics.length - 1);
        button(row, '删除指标', () => {
          draft.metrics.splice(index, 1);
          notice.textContent = '指标已移除，请同步调整公式及情景初始值。';
          render();
        }, draft.metrics.length <= 1);
      });
      button(section, '新增共享指标', () => {
        let index = draft.metrics.length + 1;
        while (draft.metrics.some(({ id }) => id === `metric${index}`)) index++;
        draft.metrics.push({ id: `metric${index}`, label: `数值项 ${index}`, unit: '', strategy: { kind: 'constant', value: 0 } });
        render();
      });
      button(section, '新增情景指标', () => {
        let index = draft.metrics.length + 1;
        while (draft.metrics.some(({ id }) => id === `metric${index}`)) index++;
        draft.metrics.push({ id: `metric${index}`, label: `情景指标 ${index}`, unit: '', expression: '0' });
        render();
      });
      section.append(node('p', '公式引用其他指标时，须确保被引用的指标排在前面。更改标识后需同步更新公式。'));
    }

    /** 统一编辑各情景相同字段，确保新情景复制字段结构。 */
    function scenarioFields(parent) {
      const section = group(parent, 'scenarios', '玩家情景');
      draft.scenarios.forEach((scenario, index) => {
        const row = group(section, `scenario-${index}`, `${scenario.label} · ${scenario.id}`, false);
        field(row, '情景标识', scenario.id, (value) => { scenario.id = value; });
        field(row, '情景名称', scenario.label, (value) => { scenario.label = value; });
        button(row, '删除情景', () => { draft.scenarios.splice(index, 1); render(); }, draft.scenarios.length <= 1);
      });
      button(section, '新增情景', () => {
        let index = draft.scenarios.length + 1;
        while (draft.scenarios.some(({ id }) => id === `scenario${index}`)) index++;
        const first = draft.scenarios[0];
        draft.scenarios.push({ id: `scenario${index}`, label: `情景 ${index}`,
          parameters: { ...first.parameters }, initial: { ...first.initial } });
        render();
      });
      mapFields(section, '情景参数', draft.scenarios.map((item) => ({ label: item.label, values: item.parameters })));
      mapFields(section, '情景初始状态（标识需为情景指标 ID）',
        draft.scenarios.map((item) => ({ label: item.label, values: item.initial })));
    }

    /** 描述与已应用模型不同、建议尚未采纳时，主卡应先引导推断。 */
    function hasPendingDescription() {
      return description !== appliedDescription || pendingAdoption || suggesting || Boolean(suggestion?.natural);
    }

    /** 收集中文描述并只在用户主动触发后生成独立建议草稿。 */
    async function prepareNaturalSuggestion() {
      if (!draft || suggesting || disabled || pending || typeof onSuggest !== 'function') return;
      if (suggestion?.natural && suggestion.section === draft.gdd.section && suggestion.description === description) return;
      const selectedSection = draft.gdd.section;
      const requestedDescription = description;
      const revision = ++suggestionRevision;
      suggesting = true;
      suggestion = undefined;
      suggestionError = '';
      render();
      try {
        const result = await onSuggest(selectedSection, { description: requestedDescription, model: structuredClone(draft) });
        // 文本或章节已变化时，旧建议不能作为当前输入的推断结果。
        if (revision !== suggestionRevision || draft.gdd.section !== selectedSection
          || description !== requestedDescription) return;
        if (!result?.model || result.model.gdd?.section !== selectedSection || !Array.isArray(result.defaults)) {
          throw new Error('自然语言建议数据无效');
        }
        suggestion = { model: structuredClone(result.model), defaults: structuredClone(result.defaults),
          section: selectedSection, natural: true, description: requestedDescription };
      } catch (error) {
        if (revision === suggestionRevision) suggestionError = error.message || '无法生成数值建议';
      } finally {
        if (revision === suggestionRevision) {
          suggesting = false;
          render();
        }
      }
    }

    /** 以自然语言为主入口，输入时保留原文并使过时推断失效。 */
    function naturalFields(parent) {
      const section = group(parent, 'natural', '用自然语言配置数值');
      const label = node('label', '用自然语言描述数值设计');
      const input = node('textarea');
      descriptionInput = input;
      input.value = description;
      input.rows = 5;
      input.placeholder = '例如：通关奖励从 40 金币开始，每关增加 3 金币，最多 100 金币。';
      input.disabled = disabled || pending;
      input.addEventListener('input', () => {
        const refresh = suggesting || suggestion || suggestionError;
        const selection = [input.selectionStart, input.selectionEnd];
        description = input.value;
        suggestionRevision++;
        suggesting = false;
        suggestion = undefined;
        suggestionError = '';
        adoptedDescription = undefined;
        if (refresh) {
          // 立即移除旧建议并恢复输入焦点，让在途推断期间仍可连续编辑。
          render();
          descriptionInput.focus?.();
          if (Number.isInteger(selection[0])) descriptionInput.setSelectionRange?.(...selection);
        }
      });
      label.append(input);
      section.append(label);
      section.append(node('p', '可以描述数值、成长方式和玩家情景，推断结果会先供你核对。'));
      button(section, suggesting ? '正在推断…' : '保存前推断', prepareNaturalSuggestion, suggesting);
    }

    /** 展示 GDD 原文供策划对照，章节内容始终是纯文本。 */
    function gddFields(parent) {
      const section = group(parent, 'gdd', '关联 GDD');
      const choices = options.map((item) => [item.section, item.section]);
      if (!choices.some(([id]) => id === draft.gdd.section)) choices.unshift([draft.gdd.section, draft.gdd.section]);
      const text = node('pre');
      text.style.whiteSpace = 'pre-wrap';
      text.style.overflowWrap = 'anywhere';
      /** 查找当前章节原文。 */
      function show() {
        text.textContent = options.find((item) => item.section === draft.gdd.section)?.text ?? '当前章节内容未提供。';
      }
      select(section, 'GDD 章节', draft.gdd.section, choices, (value) => {
        draft.gdd.section = value;
        suggestionRevision++;
        suggesting = false;
        suggestion = undefined;
        suggestionError = '';
        inferredDefaults = [];
        inferredSection = undefined;
        adoptedDescription = undefined;
        render();
      });
      show();
      section.append(text);
      if (typeof onSuggest !== 'function') return;
      button(section, suggesting ? '正在生成默认值…' : '从该章节填充默认值', async () => {
        if (suggesting || disabled || pending) return;
        const selectedSection = draft.gdd.section;
        const revision = ++suggestionRevision;
        suggesting = true;
        suggestion = undefined;
        suggestionError = '';
        render();
        try {
          const result = await onSuggest(selectedSection);
          // 用户切换章节或重新载入草稿后，不允许旧请求覆盖当前内容。
          if (revision !== suggestionRevision || draft.gdd.section !== selectedSection) return;
          if (!result?.model || result.model.gdd?.section !== selectedSection || !Array.isArray(result.defaults)) {
            throw new Error('章节建议数据无效');
          }
          suggestion = { model: structuredClone(result.model), defaults: structuredClone(result.defaults),
            section: selectedSection };
        } catch (error) {
          if (revision === suggestionRevision) suggestionError = error.message || '无法生成默认值';
        } finally {
          if (revision === suggestionRevision) {
            suggesting = false;
            render();
          }
        }
      }, suggesting);
      if (suggestionError) section.append(node('p', `默认值生成失败：${suggestionError}`));
      if (suggestion?.section === draft.gdd.section) {
        section.append(node('p', '以下是章节建议。采用后会替换当前表单草稿，请先查看来源与待确认项。'));
        showDefaults(section, suggestion.defaults);
        const offered = suggestion;
        button(section, '采用建议填充草稿', () => {
          if (suggestion !== offered || offered.section !== draft.gdd.section
            || (offered.natural && offered.description !== description)) return;
          draft = structuredClone(offered.model);
          if (offered.natural) {
            adoptedDescription = offered.description;
            pendingAdoption = true;
            draft.authoring = { ...draft.authoring, description: offered.description };
          } else adoptedDescription = undefined;
          inferredDefaults = structuredClone(offered.defaults);
          inferredSection = offered.section;
          suggestion = undefined;
          suggestionError = '';
          notice.textContent = '已将建议填入草稿。请检查待确认项，再应用模型配置。';
          render();
        });
      } else if (inferredDefaults.length && inferredSection === draft.gdd.section) {
        section.append(node('p', '以下记录初始建议的来源，表单修改后的数值请以当前输入为准。'));
        showDefaults(section, inferredDefaults);
      }
    }

    /** 原文、推断和占位各自标记，避免将缺少依据的数值视为设计结论。 */
    function showDefaults(parent, entries) {
      const list = node('ul');
      const labels = { explicit: '原文依据', inferred: '推断', placeholder: '待确认' };
      for (const entry of entries) {
        const item = node('li', `[${labels[entry.status] ?? '待确认'}] ${entry.field}：${entry.detail}${entry.source ? `（原文：${entry.source}）` : ''}`);
        list.append(item);
      }
      parent.append(list);
    }

    /** 构造控件时沿用未应用草稿，所有项目内容只写入 textContent。 */
    function render() {
      if (!draft) return;
      const oldNotice = notice?.textContent ?? '';
      container.replaceChildren();
      gddFields(container);
      naturalFields(container);
      const advanced = group(container, 'advanced', '高级配置', false);
      axisFields(advanced);
      mapFields(advanced, '全局公式参数', [{ label: '数值', values: draft.parameters }]);
      metricFields(advanced);
      scenarioFields(advanced);
      notice = node('p', oldNotice);
      notice.setAttribute('role', 'status');
      container.append(notice);
      button(container, pending ? '正在应用…' : '应用模型配置', async () => {
        if (pending || disabled || suggesting) return;
        if (((description !== appliedDescription || pendingAdoption) && description !== adoptedDescription) || suggestion?.natural) {
          notice.textContent = '请先推断并采用当前自然语言描述，再应用模型。';
          return;
        }
        pending = true;
        render();
        try {
          const evidence = inferredSection === draft.gdd.section ? inferredDefaults : [];
          await onApply(structuredClone(draft), { inferredDefaults: structuredClone(evidence) });
          appliedDescription = description;
          adoptedDescription = undefined;
          pendingAdoption = false;
          notice.textContent = '模型配置已应用到当前草稿。';
        } catch (error) {
          notice.textContent = `模型未应用：${error.message || '请检查输入。'}`;
        } finally {
          pending = false;
          render();
        }
      });
    }

    return {
      /** 主卡完成其他编辑后传入最新模型，GDD 章节由后端提供。 */
      setModel(model, { gddOptions = [], inferredDefaults: initialDefaults = [], preserveDescription = false } = {}) {
        const previousDescription = description;
        const preserve = preserveDescription && hasPendingDescription();
        suggestionRevision++;
        suggesting = false;
        suggestion = undefined;
        suggestionError = '';
        draft = structuredClone(model);
        appliedDescription = model.authoring?.description ?? '';
        description = preserve ? previousDescription : appliedDescription;
        adoptedDescription = undefined;
        pendingAdoption = preserve;
        options = gddOptions;
        inferredDefaults = structuredClone(initialDefaults);
        inferredSection = inferredDefaults.length ? model.gdd.section : undefined;
        render();
      },
      /** 拖动、导出或应用时禁止并发修改。 */
      setDisabled(value) {
        if (disabled === Boolean(value)) return;
        disabled = Boolean(value);
        render();
      },
      hasPendingDescription,
      prepareNaturalSuggestion,
    };
  };
})();
