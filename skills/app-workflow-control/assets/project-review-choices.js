'use strict';

/** 各类候选由服务端定义，重复身份无法可靠回显。 */
function validOptions(options) {
  return Array.isArray(options) && options.length > 0
    && options.every((item) => typeof item?.id === 'string' && item.id && typeof item.label === 'string' && item.label)
    && new Set(options.map((item) => item.id)).size === options.length;
}

/** 整行标签与原生控件绑定，候选文字一律按纯文本展示。 */
function createReviewOption(item, name, type) {
  const label = document.createElement('label');
  label.className = 'option-card';
  const input = document.createElement('input');
  input.type = type;
  input.name = name;
  input.value = item.id;
  const text = document.createElement('span');
  text.textContent = item.label;
  label.append(input, text);
  return label;
}

/** 选择题属于整稿，切换章节保留输入，只有打开稿件或回读决定时重建。 */
window.createProjectReviewChoices = function createProjectReviewChoices(onChange, { stage5 = false, onRevision, container, feedback } = {}) {
  const root = container ?? document.getElementById('choice-groups');
  const jump = container ? null : document.getElementById('choice-jump');
  let fields = [];
  let current;

  /** 确认记录必须逐组包含真实选择，不能用推荐项补齐或替换缺失的答案。 */
  function valid({ choiceGroups: groups, choiceAnswers: answers, decision, reviewKind, technicalRoutes, stage, mode, kind, delivery, graybox }) {
    // 声明必须与当前成员的实际验证范围相符，局部结果不能借用完整试玩的勾选项。
    if (graybox !== undefined && (!stage5 || !graybox?.mode || !Array.isArray(groups)
      || groups.at(-1)?.graybox !== graybox.mode || !window.validStage5Graybox?.(graybox))) return false;
    if (groups === undefined) return answers === undefined;
    // 专项设定在整批图页下单选 UI，不能把整张卡改为只批准一个图页。
    const boards = stage === '4' && kind === 'global-art-boards';
    if (stage5 && (mode !== 'all' || (!boards && (stage !== 'V1' || !['module-plan', 'display-requirements'].includes(kind))))) return false;
    // 集中审阅只处理逐批灰盒确认，带普通选择题的方案仍须单独审阅。
    if (delivery && (groups?.length !== 1 || !groups[0]?.graybox)) return false;
    if (['monetization', 'game-camera'].includes(reviewKind) || technicalRoutes?.length
      || !Array.isArray(groups) || !groups.length || !groups.every((group, index) =>
        typeof group?.id === 'string' && group.id.trim() && typeof group.title === 'string' && group.title.trim()
        && typeof group.multiple === 'boolean' && validOptions(group.options)
        // 只有模块方案末尾的灰盒声明可以是单项勾选，普通题仍需给出至少两个候选。
        && (group.graybox === undefined
          ? group.options.length >= 2 && group.options.every(({ recommended }) => recommended === undefined || recommended === true)
          : stage5 && stage === 'V1' && kind === 'module-plan' && index === groups.length - 1
            && (['play', 'skip'].includes(group.graybox) || (group.graybox === 'partial' && graybox?.mode === 'partial'))
            && group.multiple && group.options.length === 1
            && group.options[0].id === 'o1' && group.options[0].recommended === undefined))
      || new Set(groups.map(({ id }) => id)).size !== groups.length) return false;
    if (decision !== 'APPROVED') return answers === undefined;
    return Array.isArray(answers) && answers.length === groups.length && groups.every((group, index) => {
      const answer = answers[index];
      const ids = answer?.optionIds;
      if (answer?.groupId !== group.id || !Array.isArray(ids) || !ids.length || (!group.multiple && ids.length !== 1)) return false;
      // 还原原稿顺序，拒绝未知候选、重复选项或乱序答案。
      const canonical = group.options.map(({ id }) => id).filter((id) => ids.includes(id));
      return canonical.length === ids.length && canonical.every((id, i) => id === ids[i]);
    });
  }

  /** 校验候选含义和用户实际提交的答案，避免同一编号指向不同内容。 */
  function matches(before, next, submitted) {
    if (stage5 && !valid(next)) return false;
    if (stage5 && (before.graybox?.mode !== next.graybox?.mode || before.graybox?.version !== next.graybox?.version)) return false;
    // 宿主转发 JSON 时字段顺序可以变化，题目与候选的数组顺序仍须一致。
    const keys = ['id', 'title', 'graybox', 'multiple', 'options', 'label', 'recommended', 'wechat', 'operation'];
    if (JSON.stringify(before.choiceGroups, keys) !== JSON.stringify(next.choiceGroups, keys)) return false;
    if (submitted === undefined) return next.choiceAnswers === undefined;
    return submitted.length === next.choiceAnswers?.length
      && submitted.every(({ groupId, optionIds }, index) => groupId === next.choiceAnswers[index].groupId
        && JSON.stringify(optionIds) === JSON.stringify(next.choiceAnswers[index].optionIds));
  }

  /** 用问题作原生分组标题，单选按钮通过组名互斥，推荐只作提示。 */
  function open(snapshot) {
    const { choiceGroups = [], choiceAnswers } = snapshot;
    fields = choiceGroups.map((group, index) => {
      const field = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = group.title + (group.graybox === 'partial' ? '（仅确认局部范围）'
        : group.graybox ? '（批准前须勾选）' : group.multiple ? '（多选，至少选一项）' : '（单选，必选）');
      field.append(legend);
      // 产品定位候选按名称、玩法和取舍分行，回执仍核对原文与原序。
      const gameplay = snapshot.reviewKind === 'gdd-positioning' && /^核心玩法(?:\s*·\s*\S.*)?$/u.test(group.title) && !group.multiple;
      const inputs = group.options.map((option) => {
        const label = createReviewOption(option, (container ? feedback.id + '-' : 'choice-') + group.id, group.multiple ? 'checkbox' : 'radio');
        if (gameplay) {
          const lines = option.label.split('｜').map(line => line.trim()).filter(Boolean);
          const text = label.children[1];
          text.className = 'gameplay-option';
          text.replaceChildren(...lines.map((line, i) => {
            const part = document.createElement(i === 0 ? 'strong' : 'span');
            part.textContent = line;
            return part;
          }));
        }
        const input = label.children[0];
        // 避免浏览器把上批勾选自动填入新稿，只有已批准的快照能回显答案。
        if (group.graybox || gameplay || group.wechat || snapshot.kind === 'global-art-boards') input.autocomplete = 'off';
        input.checked = choiceAnswers?.[index].optionIds.includes(option.id) ?? false;
        // 暂不接入与具体能力互斥，切换时保留其他分组的答案。
        input.addEventListener('change', group.wechat ? (event) => {
          if (input.checked) {
            inputs.forEach((other, i) => {
              if (other !== input && (option.operation === 'none' || group.options[i].operation === 'none')) other.checked = false;
            });
          }
          onChange(event);
        } : onChange);
        if (option.recommended) {
          const badge = document.createElement('small');
          badge.textContent = '推荐';
          label.append(badge);
        }
        field.append(label);
        return input;
      });
      let request;
      if (group.graybox === 'skip' && snapshot.decision === 'PENDING') {
        request = document.createElement('button');
        request.type = 'button';
        request.textContent = '先制作灰盒';
        // 单稿直接退回。集中审阅只填本项意见，避免误提交整组或覆盖其他草稿。
        request.addEventListener('click', () => {
          if (current !== snapshot || request.disabled) return;
          const text = '请先制作可玩灰盒，供我试玩确认。';
          if (!container && !snapshot.delivery?.peers?.length) return onRevision(text);
          if (feedback.value.trim()) return;
          feedback.value = text;
          window.workshopCardClient?.markEditing();
          onChange();
        });
        field.append(request);
      }
      return { field, groupId: group.id, inputs, request };
    });
    root.hidden = !fields.length;
    root.replaceChildren(...fields.map(({ field }) => field));
  }

  /** 使用候选的展示顺序提交，避免多选点击顺序影响决定记录。 */
  function answers() {
    if (!fields.length) return;
    return fields.map(({ groupId, inputs }) => ({
      groupId, optionIds: inputs.filter((input) => input.checked).map((input) => input.value),
    }));
  }

  /** 让长文稿的固定提交栏能直接定位尚未作答的问题。 */
  function unanswered() {
    return fields.filter(({ inputs }) => !inputs.some((input) => input.checked));
  }

  jump?.addEventListener('click', () => {
    const first = unanswered()[0];
    first?.field.scrollIntoView?.({ block: 'center' });
    first?.inputs[0].focus?.({ preventScroll: true });
  });

  /** 切换标签或输入修改意见时只同步状态，保留焦点及尚未提交的勾选。 */
  function sync(snapshot, disabled, rejecting, editing = false) {
    if (current !== snapshot) {
      open(snapshot);
      current = snapshot;
    }
    for (const { inputs, request } of fields) {
      for (const input of inputs) input.disabled = disabled;
      if (request) request.disabled = disabled || editing || inputs[0].checked || Boolean(feedback.value.trim());
    }
    const count = unanswered().length;
    if (jump) {
      jump.hidden = disabled || rejecting || !count;
      jump.textContent = '还有 ' + count + ' 题待选';
    }
    return !rejecting && count > 0;
  }

  return { valid, matches, answers, sync };
};
