import { isDeepStrictEqual } from 'node:util';
import { checkControlGroup, compareControlCopy, controlCopy, isAdIcon, meaningful } from '../../../app-domain-toolkit/scripts/visual/control-copy.mjs';
import { checkObservedText, needsUiTask, validateGenerationPromptProjection } from '../../../app-domain-toolkit/scripts/visual/generation-prompt.mjs';
import { generationBody } from '../../../app-domain-toolkit/scripts/visual/global-visual-consistency-contract.mjs';
import { assertFigmaControls, readFigmaSnapshot, sameFigmaRef } from './figma-app-contract.mjs';
import { WorkflowError } from './io.mjs';
import { requireEqual } from './target-records.mjs';
import { compactFromComponents } from './compact-controls.mjs';

/** 一个出图任务仅接收本状态的控件，实际发送正文始终由制作输入生成。 */
export function stateControlSpecs(brief, stateId) {
  return (brief.controlSpecs ?? []).filter(spec => spec.stateId === stateId);
}

/** 交稿使用简报的原始数值复算，连同清单一起篡改制作输入也不能改变奖励。 */
export function checkGenerated(row, specs, issues, hasControls) {
  const { generationInputs: inputs, stateId, prompt } = row;
  const label = '状态 ' + stateId + ' 的 generationInputs';
  const body = generationBody(prompt);
  if (!inputs && !hasControls && row.observedVisibleText === undefined && !needsUiTask(body)) return;
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) {
    issues.push(label + ' 缺失，请提供实际提示词和控件 ' + specs.map(spec => spec.id).join('、') + ' 的文字归属');
    return;
  }
  // 有控件的模块切换到纯画面时也须冻结空清单，避免把主稿文字带入空态。
  const bound = hasControls || inputs.controlSpecs !== undefined;
  if (bound && (inputs.stateId !== stateId || !isDeepStrictEqual(inputs.controlSpecs, specs))) {
    issues.push(label + '.stateId 或 controlSpecs 与简报不符，期望本状态的 ' + specs.map(spec => spec.id).join('、'));
  }
  const actual = bound ? { ...inputs, stateId, controlSpecs: specs } : inputs;
  const problems = validateGenerationPromptProjection(actual, body);
  checkObservedText(inputs, row.observedVisibleText, problems);
  for (const issue of problems) issues.push(label + ' ' + issue);
}

/** 非生图路线按冻结的实际节点和预览核对，不能拿提示词或手抄标签充当设计证据。 */
function checkFigma(repo, work, row, specs) {
  if (!specs.length && !row.figmaDesignRef) return;
  const snapshot = readFigmaSnapshot(repo, row.figmaDesignRef, {
    projectId: work.projectId, stack: work.stack, objectId: work.visual.objectId, candidateId: work.visual.candidateId, work,
  });
  if (snapshot.stateId !== row.stateId || !sameFigmaRef(repo, snapshot.previewRef, row.imageRef)) {
    throw new WorkflowError('V2.1 状态 ' + row.stateId + ' 的 Figma 节点或预览与实际交稿不一致');
  }
  assertFigmaControls(snapshot, specs);
}

/** 可见内容完全相同的状态可以共用一稿，读屏名和后台条件仍分别核对。 */
function visibleControls(specs) {
  return new Map(specs.map(spec => {
    const { visibleText, iconMeaning } = controlCopy(spec, []);
    return [spec.id, { visibleText, iconMeaning, presentation: spec.presentation, baseVisible: spec.baseVisible }];
  }));
}

/** 手填清单只能补充同一画面的状态说明，不能代替新增控件、图标、文字或反馈的差异稿。 */
function checkOtherStates(record, pending, illustrated, issues) {
  if (record.stateControls !== undefined && !Array.isArray(record.stateControls)) {
    throw new WorkflowError('V2.1 stateControls 须为未单独出图的状态数组');
  }
  for (const row of record.stateControls ?? []) {
    const specs = pending.get(row?.stateId);
    if (!specs || !Array.isArray(row.controls)) throw new WorkflowError('V2.1 stateControls 状态重复、未登记或缺少控件 ' + row?.stateId);
    const visible = visibleControls(specs);
    if (!illustrated.some(other => isDeepStrictEqual(visible, other))) {
      throw new WorkflowError('V2.1 状态 ' + row.stateId + ' 的可见控件有变化，须先提交差异设计稿，不能只填 stateControls');
    }
    pending.delete(row.stateId);
    const byId = new Map(row.controls.map(item => [item?.id, item]));
    if (byId.size !== row.controls.length) issues.push('stateControls ' + row.stateId + ' 控件重复');
    for (const spec of specs) {
      compareControlCopy(spec, byId.get(spec.id), 'stateControls', issues);
      byId.delete(spec.id);
    }
    if (byId.size) issues.push('stateControls ' + row.stateId + ' 含未登记控件 ' + [...byId.keys()].join('、'));
  }
  for (const specs of pending.values()) {
    for (const spec of specs) compareControlCopy(spec, undefined, '差异状态 stateControls', issues);
  }
}

/** 登记、打开审批和冻结回读复用同一检查，不将结构结果写成人工视觉结论。 */
export function assertDesignControls(repo, work, brief, record) {
  const pending = new Map();
  for (const spec of brief.controlSpecs ?? []) {
    if (!pending.has(spec.stateId)) pending.set(spec.stateId, []);
    pending.get(spec.stateId).push(spec);
  }
  const issues = [];
  const illustrated = [];
  checkControlGroup(brief.controlSpecs ?? [], issues);
  for (const row of [record, ...(record.variants ?? [])]) {
    const specs = pending.get(row.stateId) ?? [];
    if (record.stateControls?.length) illustrated.push(visibleControls(specs));
    if (brief.method === 'figma-direct') checkFigma(repo, work, row, specs);
    else checkGenerated(row, specs, issues, Boolean(brief.controlSpecs?.length));
    pending.delete(row.stateId);
  }
  checkOtherStates(record, pending, illustrated, issues);
  if (issues.length) throw new WorkflowError('V2.1 ' + issues.join('；'));
}

/** 复用只覆盖仍在本轮的状态。任何保留控件的条件、收益或文案变化都需要重新出稿。 */
export function assertReusableControls(brief, prior) {
  const expected = brief.controlSpecs ?? [];
  const retained = (prior.controlSpecs ?? []).filter(spec => Object.hasOwn(brief.stateLabels, spec.stateId));
  const previous = new Map(retained.map(spec => [JSON.stringify([spec.stateId, spec.id]), spec]));
  for (const spec of expected) {
    const key = JSON.stringify([spec.stateId, spec.id]);
    const old = previous.get(key);
    const { label, visibleText } = controlCopy(spec, []);
    if (!isDeepStrictEqual(old, spec)) {
      const actual = old ? JSON.stringify(controlCopy(old, []).visibleText) : '缺失';
      throw new WorkflowError('V2.1 ' + label + ' 的原稿规格已变，实际 ' + actual + '，期望 ' + JSON.stringify(visibleText) + '，请重新出稿');
    }
    previous.delete(key);
  }
  if (previous.size) throw new WorkflowError('V2.1 原稿含已撤销的控件 ' + [...previous.values()].map(spec => spec.id).join('、'));
}

/** 拆解时按要素和状态找到正式文字组件，避免主稿正确、复用或拆解时却换成另一份文字。 */
export function assertControlComponents(brief, components) {
  // 反向查找未归属的文字，防止在清单外另建副标题或挂到互斥状态。
  if (brief.controlSpecs?.length) for (const item of components) {
    if (item.role !== 'text' && !item.iconMeaning) continue;
    for (const state of item.stateIds) {
      const owners = brief.controlSpecs.filter(spec => spec.stateId === state && item.elementIds.includes(spec.id));
      if (owners.length !== 1) throw new WorkflowError('V2.2 ' + item.id + '/' + state + ' 的文字或图标须唯一归属当态控件');
    }
  }
  for (const spec of brief.controlSpecs ?? []) {
    const rows = components.filter(item => item.elementIds.includes(spec.id) && item.stateIds.includes(spec.stateId));
    const issues = [];
    const { label, visibleText } = controlCopy(spec, issues);
    if (issues.length) throw new WorkflowError('V2.2 ' + issues.join('；'));
    if (!rows.length) throw new WorkflowError('V2.2 ' + label + ' 缺少对应的可见组件');
    const text = rows.filter(item => item.role === 'text').map(item => item.text.value);
    requireEqual(text, visibleText, 'V2.2 ' + label + ' 的 text.value 实际 ' + JSON.stringify(text) + '，期望 ' + JSON.stringify(visibleText));
  }
  assertRewardIcons(brief, components);
  return compactFromComponents(brief.controlSpecs ?? [], components);
}

/** 广告语义必须落到本状态的独立图形。运行时沿用美术消费记录，不能拿文字角标或其他组的图标充数。 */
export function assertRewardIcons(brief, components, observations) {
  for (const spec of brief.controlSpecs ?? []) {
    if (spec.condition !== 'ad' || !spec.benefit) continue;
    const label = '激励控件 ' + spec.id + '（' + spec.stateId + '）';
    const icons = components.filter(item => item.role === 'asset' && isAdIcon(item.iconMeaning) && spec.presentation.icons.includes(item.iconMeaning)
      && meaningful(item.artTarget) && item.elementIds.includes(spec.id) && item.stateIds.includes(spec.stateId));
    if (!icons.length) throw new WorkflowError('V2.2 ' + label + ' 须拆出独立广告图标素材，iconMeaning 与控件一致，不能用文字角标代替');
    if (!observations) continue;
    const row = observations.find(item => item.stateId === spec.stateId && item.controls?.some(control => control.id === spec.id));
    const target = row?.controls.find(control => control.id === spec.id)?.iconArtTarget;
    if (!icons.some(icon => icon.groupId === row?.groupId && icon.artTarget === target)) {
      throw new WorkflowError('V3 ' + label + ' 缺少同组同状态的广告图标消费记录，请从实际图形节点回读 art');
    }
  }
}
