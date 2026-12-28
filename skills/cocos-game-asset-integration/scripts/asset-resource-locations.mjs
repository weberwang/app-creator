import { DECISION_METHODS } from "./creator-resource-plan.mjs";
import { resolveOutputMetadata } from "../../cocos-domain-contracts/scripts/visual-raster-contract.mjs";
import { normalizeProjectRelativePath, resolveProductionContract } from "../../cocos-domain-contracts/scripts/visual-production-contract.mjs";
import { creatorResourcePathForFile, validateCreatorResourcePlacement } from "./creator-resource-location.mjs";

/** 统一已有输出合同使用的文件路径分隔符。 */
function normalizedFile(value) {
  return typeof value === "string" ? value.replaceAll("\\", "/") : "";
}

/** 文件身份沿用项目路径比较规则，加载键自身仍保留真实文件的大小写。 */
function fileIdentity(value) {
  return normalizeProjectRelativePath(value) ?? normalizedFile(value);
}

/** 按现有权威解析器收集正式输出，不把只读生产源文件误当成新交付目标。 */
export function formalOutputs(asset) {
  const contract = resolveProductionContract(asset);
  // 不允许普通路径掩盖嵌套生产合同中的另一份动态输出，源图仍仅作输入。
  const explicit = [asset, asset.production_contract, asset.productionContract].filter(Boolean).flatMap(row => {
    const output = resolveOutputMetadata({ ...row, source_file: undefined, sourceFile: undefined });
    const entries = [row.expected_assets, row.expectedAssets].filter(Array.isArray).flat();
    return [row.runtime_outputs, row.runtimeOutputs, row.runtime_file, row.runtimeFile, row.planned_path,
      row.frame_animation?.spritesheet?.file, output.file, row.output_file, row.outputFile, row.runtime_output_file,
      row.runtimeOutputFile, row.output?.file, row.output?.path, row.output_metadata?.file, row.output_metadata?.path,
      ...entries.flatMap(item => [item?.runtime_file, item?.runtimeFile])].flat();
  });
  const paths = [...explicit, ...(Array.isArray(contract.expected_assets) ? contract.expected_assets.map(item => item?.runtime_file) : [])]
    .filter(file => typeof file === "string" && file.length > 0).map(normalizedFile);
  const identities = new Map();
  // 规范化生产合同会折叠大小写；保留优先级更高的真实输出拼写，避免重复误判。
  for (const file of paths) if (!identities.has(fileIdentity(file))) identities.set(fileIdentity(file), file);
  return [...identities.values()];
}

/** 静态资产无需声明。动态声明只引用事先形成的决策，不能靠声明或图集键自行获得输出权限。 */
export function validateAssetResourceLocations(asset, errors = [], label = "asset", plan) {
  let outputs;
  try { outputs = formalOutputs(asset); }
  catch (error) { errors.push(label + " 无法解析正式资源目录：" + error.message); return errors; }
  const loading = asset.resource_loading;
  const sheet = asset.frame_animation?.spritesheet;
  const bound = plan?.groups.filter(row => row.entries.some(entry => outputs.includes(entry.file))) ?? [];
  const group = bound.find(row => row.id === loading?.decision && row.method === loading?.method);
  if (loading !== undefined && (!DECISION_METHODS.has(loading?.method) || !loading?.decision || !group
    || Object.keys(loading).some(key => !["method", "decision"].includes(key)))) {
    errors.push(label + ".resource_loading 未绑定有效的项目动态决策，须有匹配的 method、decision、业务依据和入口文件");
  }
  for (const file of outputs) {
    if (sheet?.file && fileIdentity(sheet.file) === fileIdentity(file)) {
      validateCreatorResourcePlacement(sheet.file, sheet.creator_resource_path, errors, label + ".spritesheet");
    }
    const special = creatorResourcePathForFile(file) !== undefined;
    const expected = special || bound.some(row => row.entries.some(entry => entry.file === file));
    if (expected && !group?.entries.some(entry => entry.file === file)) {
      errors.push(label + ".resource_loading 只有显式动态加载且通过必要性检查的入口才可使用特殊目录，未绑定 " + file);
    }
  }
  return errors;
}
