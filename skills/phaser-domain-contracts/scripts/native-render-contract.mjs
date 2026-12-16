/** 原生视觉参数与运行消费共用合同，禁止用近似绘制掩盖不支持的特征。 */
import { isDeepStrictEqual } from "node:util";
import { existsSync, readFileSync, statSync } from "node:fs";
import { isPlainObject } from "./visual-contract-core.mjs";
import { manifestEvidenceIdentity, safeProjectPath, validateEvidenceIdentity } from "./visual-runtime-evidence.mjs";

import { validateNativeRenderContract } from "../../app-domain-toolkit/scripts/visual/native-solid-fill.mjs";
export { validateNativeRenderContract };

/** V3 核对实际原生输出和消费证据；规划参数本身不能充当运行验收结果。 */
export function validateNativeRuntimeEvidence(region, contract, manifest, options = {}) {
  if (String(options.stage).toUpperCase() !== "V3") return [];
  const analysis = region.visual_route_analysis;
  const evidence = region.native_runtime_evidence;
  if (!isPlainObject(evidence)) return ["V3 原生路线缺少 native_runtime_evidence 实际输出与运行消费证据"];
  // 同样被篡改的冻结值和观测值仍不能让非纯色通过。
  const errors = validateNativeRenderContract(evidence.render_contract, region);
  if (evidence.status !== "passed") errors.push("native_runtime_evidence.status 必须为 passed");
  if (evidence.observed_method !== analysis.production_method || evidence.observed_delivery_kind !== analysis.delivery_kind) errors.push("native_runtime_evidence 实际生产方式/交付类型与冻结路线不一致");
  if (!isDeepStrictEqual(evidence.render_contract, analysis.native_suitability?.render_contract)) errors.push("native_runtime_evidence.render_contract 与冻结原生参数不一致");
  const identity = manifestEvidenceIdentity(manifest);
  errors.push(...validateEvidenceIdentity(evidence, { stage: "V3", region_id: region.region_id, annotation_number: region.annotation_number, expectedMethod: analysis.production_method, observedMethod: evidence.observed_method }, identity, options));
  if (options.projectRoot) {
    const path = safeProjectPath(options.projectRoot, evidence.evidence);
    if (path && existsSync(path) && statSync(path).isFile()) {
      // 必须读取工件中的实际消费事实，避免把无关文件绑定为原生输出证据。
      try {
        const report = JSON.parse(readFileSync(path, "utf8"));
        if (!isPlainObject(report) || report.report_schema !== "native-render-consumption/1.0" || report.consumed !== true) errors.push("原生运行工件必须记录 native-render-consumption/1.0 和 consumed=true");
        else {
          for (const field of ["region_id", "scene_id", "state_id"]) if (report[field] !== region[field]) errors.push(`原生运行工件 ${field} 未绑定当前区域`);
          for (const field of ["observed_method", "observed_delivery_kind", "render_contract"]) if (!isDeepStrictEqual(report[field], evidence[field])) errors.push(`原生运行工件 ${field} 与消费证据不一致`);
        }
      } catch {
        errors.push("原生运行工件必须是可读取的 JSON 消费记录");
      }
    }
  }
  return errors;
}
