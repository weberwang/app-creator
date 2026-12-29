import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { workshopMarkdownBodyLines } from './app-workshop-markdown.mjs';
import { PLATFORM_RELEASE_CATALOG } from './platform-release-catalog.mjs';
import { WECHAT_GENRES, WECHAT_OPERATIONS, recommendWechatOperations, wechatOperationsPlan } from './wechat-operations.mjs';
import { checkedReviewChoices, projectReviewChoices } from './project-review-choices.mjs';

/** 渠道以首版范围表为准。类型只影响推荐，未注明时采用保守的通用选项。 */
export function wechatReviewBasis(channels, text, stack) {
  if (!PLATFORM_RELEASE_CATALOG.find(item => item.id === 'wechat-minigame').stacks.includes(stack)) return;
  if (![...channels.keys()].some(name => /微信小游戏|\bwechat-minigame\b/iu.test(name))) return;
  const declarations = workshopMarkdownBodyLines(text).map(line => line.match(/^微信运营类型[：:](.*)$/u)).filter(Boolean);
  const name = declarations[0]?.[1].trim();
  const genre = name ? WECHAT_GENRES.find(entry => entry.id === name || entry.label === name)?.id : 'other';
  if (!genre || declarations.length > 1 || name === '') throw new WorkflowError('请在持续游玩设计中填写唯一的微信运营类型，使用玩法类型标识或中文名');
  const recommended = recommendWechatOperations(genre);
  // 固定本次选项的含义和顺序，更新目录后不得按新顺序解释旧卡片的 o1、o2。
  const options = WECHAT_OPERATIONS.map(({ id, label, reason }, index) => ({
    id: 'o' + (index + 1), operation: id, label: label + '｜' + reason,
    ...(recommended.includes(id) && { recommended: true }),
  }));
  options.push({ id: 'o' + (options.length + 1), operation: 'none', label: '暂不接入微信运营能力' });
  return { genre, options };
}

/** 用同一份问题和签署文字重建执行范围，未选的功能不进入后续模块。 */
export function approvedWechatOperations(channels, text, card) {
  const basis = wechatReviewBasis(channels, text, card.stack);
  if (!isDeepStrictEqual(basis, card.basis?.wechatOperations)) {
    throw new WorkflowError('微信小游戏渠道、类型或运营候选已变化，请重新审阅版本范围');
  }
  if (!basis) return;
  const choices = projectReviewChoices(text, { basis: card.basis, kind: card.kind });
  const { summary, choiceAnswers } = checkedReviewChoices(choices, card.decision, card.choiceAnswers);
  if (!card.userText.endsWith('\n' + summary)) throw new WorkflowError('微信运营选择与用户签署内容不一致');
  const ids = choiceAnswers.at(-1).optionIds;
  const selected = basis.options.filter(row => ids.includes(row.id) && row.operation !== 'none').map(row => row.operation);
  return wechatOperationsPlan({ genre: basis.genre, selected });
}
