import { RULES, runChecks } from './checks.mjs';
import { collect, detectStacks } from './collect.mjs';
import { inspectMetadata } from './metadata.mjs';

const severityRank = { CRITICAL: 0, HIGH: 1, WARN: 2 };
const maxFindingsPerRule = 20;
const manualChecks = [
  '用沙盒账号在实际设备检查内购及恢复购买。',
  '核对 App Store Connect 的演示账号可登录并访问需要审核的页面。',
  '人工核对产品的独创性、持续价值及与同类产品的差异。',
  '确认商店截图和预览展示的是本次构建中的真实功能。',
  '确认隐私政策与支持页面无须登录即可访问。',
];

/** 按规则、文件、行和必要的详情去重，统一处理忽略项及命中限额。 */
function makeEmitter(context, report) {
  const seen = new Set();
  const counts = new Map();
  return (ruleId, file, line, detail, title, fix) => {
    const [severity, guideline, defaultTitle, defaultFix] = RULES[ruleId];
    const distinctDetail = line == null || /^IOS-(?:META|PLIST-00)/u.test(ruleId) ? detail : '';
    const identity = JSON.stringify([ruleId, file, line, distinctDetail]);
    if (seen.has(identity)) return;
    seen.add(identity);
    const marks = context.ignores.get(file)?.get(line);
    if (context.ignore_rules.has(ruleId) || marks?.has(ruleId) || marks?.has('*')) {
      report.suppressed += 1;
      return;
    }
    const count = counts.get(ruleId) ?? 0;
    if (count >= maxFindingsPerRule) return;
    counts.set(ruleId, count + 1);
    report.summary[severity.toLowerCase()] += 1;
    report.findings.push({ ruleId, severity, guideline, title: title || defaultTitle, file, line: line ?? null, detail, fix: fix || defaultFix });
  };
}

/** 使用字典序使同一份项目在不同系统语言环境下得到相同报告顺序。 */
function compareText(left, right) {
  return left === right ? 0 : left < right ? -1 : 1;
}

/** 使用工坊本地规则扫描源码、配置和随项目保存的商店资料。 */
export function scanAppStoreProject(directory) {
  const context = collect(directory);
  if (!context.files_scanned) throw new Error('预检未读到可扫描的源码或配置，请核对项目入口或 iOS 导出目录');
  const report = { stacks: detectStacks(context), filesScanned: context.files_scanned, suppressed: 0,
    summary: { critical: 0, high: 0, warn: 0 }, findings: [], manualChecks };
  const emit = makeEmitter(context, report);
  context.has_demo_account = false;
  inspectMetadata(context, emit);
  runChecks(context, emit);
  report.findings.sort((left, right) => severityRank[left.severity] - severityRank[right.severity] ||
    compareText(left.ruleId, right.ruleId) || compareText(left.file, right.file) || (left.line ?? 0) - (right.line ?? 0));
  return { scannerExitCode: report.summary.critical ? 2 : 0, ...report };
}
