import { workshopMarkdownBodyLines } from './app-workshop-markdown.mjs';
import { WorkflowError } from './io.mjs';

/** 只识别技术方案正文中的独立注释，代码块里的用法示例既不分配模块也不隐藏。 */
function* declarations(text) {
  if (!text.includes('<!--')) return;
  for (const [index, line] of workshopMarkdownBodyLines(text.replace(/^\uFEFF/u, '')).entries()) {
    if (!/^\s*<!--\s*idea\s*:/u.test(line)) continue;
    const match = /^\s*<!--\s*idea:(\S+)\s+modules:([^<>]+)-->\s*$/u.exec(line);
    if (!match) throw new WorkflowError('创意分工须单独一行，例如 <!-- idea:history modules:orders,result -->');
    yield { index, id: match[1], moduleIds: match[2].split(',').map(id => id.trim()) };
  }
}

/** 按用户确认顺序绑定阶段 3 的工作项 ID，不向阶段 2.5 原始范围或其批准摘要写入模块。 */
export function assignIdeaModules(scope, text) {
  const assignments = new Map(scope.ideas.map(idea => [idea.id, undefined]));
  for (const { id, moduleIds } of declarations(text)) {
    if (!assignments.has(id)) throw new WorkflowError('技术方案不能分配未确认的创意 ' + id);
    if (assignments.get(id)) throw new WorkflowError('创意 ' + id + ' 的模块分工重复，请合并为一行');
    // 模块尚未创建，按 init --id 的规则核对，避免分配给将来无法登记的工作项。
    if (moduleIds.some(key => !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/u.test(key)) || new Set(moduleIds).size !== moduleIds.length) {
      throw new WorkflowError('创意 ' + id + ' 的模块 ID 无效或重复，请用英文逗号分隔工作项 ID');
    }
    assignments.set(id, moduleIds);
  }
  const missing = scope.ideas.filter(idea => !assignments.get(idea.id));
  if (missing.length) throw new WorkflowError('技术方案缺少已确认创意的模块分工：' + missing.map(idea => idea.id).join('、')
    + '。请逐项单独一行标注，例如 <!-- idea:' + missing[0].id + ' modules:orders,result -->');
  return { ideas: scope.ideas.map(idea => ({ ...idea, moduleIds: assignments.get(idea.id) })) };
}

/** 仅从审阅卡的展示副本隐藏分工注释，原稿、路线预览签署和冻结复验仍使用原字节。 */
export function ideaReviewText(text) {
  if (!text.includes('<!--')) return text;
  const lines = text.split(/\r?\n/u);
  for (const { index } of declarations(text)) lines[index] = '';
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
}
