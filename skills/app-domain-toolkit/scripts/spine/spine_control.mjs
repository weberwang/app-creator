import { readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { ReskinError } from "./spine_atlas.mjs";

/** 解析控制面中允许的内嵌或文件型证据引用。 */
async function evidenceReference(value, basePath, label) {
  if (!value) throw new ReskinError(`控制面缺少 ${label}`);
  const pathValue = typeof value === "string" ? value : value.path ?? value.file;
  if (!pathValue) return { path: null, inline: true };
  const path = isAbsolute(pathValue) ? pathValue : resolve(dirname(basePath), pathValue);
  try { if (!(await stat(path)).isFile()) throw new Error("not a file"); } catch { throw new ReskinError(`${label} 证据文件不存在：${path}`); }
  if (!(await stat(path)).size) throw new ReskinError(label + " 证据文件为空");
  return { path, inline: false };
}

/** 从控制面 Work Item 提取最小 Spine 绑定，不写入全局 Approval Ledger。 */
export async function readSpineControlBinding(path) {
  const controlPath = resolve(path);
  let control;
  try { control = JSON.parse(await readFile(controlPath, "utf8")); } catch (error) { throw new ReskinError(`无法读取控制面 manifest：${error.message}`); }
  const workItemId = control.workItemId ?? control.work_item_id;
  const contract = control.production_contract ?? control.productionContract ?? control.production_contract_audit ?? control.productionContractAudit ?? control.sceneReconstructionContract ?? control.scene_reconstruction_contract;
  const approval = control.visual_human_approval ?? control.visualHumanApproval;
  if (typeof workItemId !== "string" || !workItemId) throw new ReskinError("控制面 manifest 必须包含 workItemId");
  if (!contract || typeof contract !== "object") throw new ReskinError("控制面 manifest 缺少 production contract");
  if (!approval || !["PASS", "passed"].includes(String(approval.status))) throw new ReskinError("控制面 manifest 缺少唯一 LAYOUT visual_human_approval PASS");
  const contractEvidence = await evidenceReference(contract, controlPath, "production contract");
  const approvalEvidence = await evidenceReference(approval.evidence, controlPath, "LAYOUT approval");
  if (!approval.evidence) throw new ReskinError("LAYOUT approval 必须包含 evidence");
  return { control_manifest_path: controlPath, work_item_id: workItemId, production_contract_path: contractEvidence.path, visual_human_approval_evidence_path: approvalEvidence.path };
}

/** 重新读取控制面的工作项及证据路径，保持任务归属。 */
export async function assertSpineControlBinding(document) {
  const binding = document.control_binding;
  if (!binding?.control_manifest_path) throw new ReskinError("缺少 Spine 控制面 manifest 绑定");
  const current = await readSpineControlBinding(binding.control_manifest_path);
  const fields = ["work_item_id", "production_contract_path", "visual_human_approval_evidence_path"];
  for (const field of fields) if (current[field] !== binding[field]) throw new ReskinError(`控制面绑定漂移：${field}`);
  return current;
}
