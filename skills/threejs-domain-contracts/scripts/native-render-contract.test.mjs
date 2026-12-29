import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { validateVisualComponentContract } from "./visual-component-contract.mjs";
import { validateProductionContract } from "./visual-production-contract.mjs";
import { validateNativeRenderContract, validateNativeRuntimeEvidence } from "./native-render-contract.mjs";
import { validateSceneVisualRouteAnalysis, validateSceneVisualRouteContract } from "./scene-visual-route-contract.mjs";
import { nativeRenderContract, nativeRuntimeEvidence } from "./native-render-test-fixtures.mjs";
import { normalizeVisualRegionDefinition } from "../../threejs-game-asset-integration/scripts/effect_image_annotation_core.mjs";

const SHA = `sha256:${"a".repeat(64)}`;

/** 构造独立静态框体，按钮语义和动态标记均不能代替视觉能力判断。 */
function nativeRegion() {
  return {
    region_id: "button-frame", scene_id: "main", state_id: "default", annotation_number: 1,
    implementation_owner: "runtime-rendered", implementation_plan: { mode: "runtime-program" },
    assembly_analysis: { strategy: "atomic-scene-composition", uses_full_screen_capture: false, allows_atomic_image_assets: true, evidence: ["evidence/assembly.json"] },
    visual_route_analysis: {
      element_type: "button", visual_complexity: "simple", distinctive_visual: false,
      observed_features: ["纯色矩形，无描边"], asset_first_decision: "native-allowed", selected_route: "threejs-native",
      route_reason: "Graphics 可确定性表达矩形尺寸与均匀填色", dynamic_requirements: { is_dynamic: false, description: "静态框体" },
      native_suitability: { eligible: true, primitive_basis: ["pure-color", "basic-geometry"], evidence: ["evidence/graphics-capability.json"], render_contract: nativeRenderContract() },
      reuse_suitability: { eligible: false, evidence: ["无精确资产身份"], exact_asset_identity: "not-applicable" },
      final_owner: "runtime-rendered", implementation_plan_mode: "runtime-program", production_method: "threejs-graphics", delivery_kind: "runtime-drawing",
    },
  };
}

test("基础几何和进度裁切可使用纯色填充", () => {
  for (const element_type of ["button", "panel", "simple-geometry", "progress-fill"]) {
    const region = nativeRegion();
    region.visual_route_analysis.element_type = element_type;
    assert.deepEqual(validateSceneVisualRouteAnalysis(region, {}), []);
  }
});

test("特色图标、插画和材质不能通过静动态声明及简单原语获得原生资格", () => {
  for (const is_dynamic of [false, true]) for (const feature of ["复杂特色图标", "插画", "金属材质纹理", "不规则轮廓"]) {
    const region = nativeRegion();
    region.visual_route_analysis.dynamic_requirements.is_dynamic = is_dynamic;
    region.visual_route_analysis.observed_features = [feature];
    const errors = validateSceneVisualRouteAnalysis(region, {});
    assert(errors.some((error) => error.includes("等价性证据")), `${feature}: ${errors.join("\n")}`);
  }
});

test("原生路线必须完整冻结视觉参数，不支持特征、伪原语及漏状态均阻断", () => {
  const frozen = nativeRenderContract();
  for (const field of Object.keys(frozen)) {
    const incomplete = structuredClone(frozen);
    delete incomplete[field];
    assert(validateNativeRenderContract(incomplete).length > 0, field);
  }
  assert(validateNativeRenderContract({ ...frozen, unsupported_features: ["复杂材质"] }).some((error) => error.includes("禁止近似替代")));
  assert(validateNativeRenderContract(frozen, { state_id: "pressed" }).some((error) => error.includes("state_id")));
  const region = nativeRegion();
  region.visual_route_analysis.native_suitability.primitive_basis = ["not-applicable"];
  assert(validateSceneVisualRouteAnalysis(region, {}).some((error) => error.includes("not-applicable 原语")));
  for (const invalid of [{}, 1, null]) {
    region.visual_route_analysis.native_suitability.primitive_basis = invalid;
    assert(validateSceneVisualRouteAnalysis(region, {}).some((error) => error.includes("原生绘制原语")));
  }
});

test("仅允许均匀纯色和统一透明度，冻结角度和完整色标也不能放行渐变", () => {
  assert.deepEqual(validateNativeRenderContract(nativeRenderContract({ opacity: 0.6, corner_radius: 6 })), []);
  for (const fields of [
    { colors: ["#000000", "#ffffff"] }, { line_width: 1 }, { shadow: "#000000" },
    { gradient: { type: "linear", angle: 90, stops: [{ offset: 0, color: "#000000" }, { offset: 1, color: "#ffffff" }] } },
    { gradient: { type: "none", stops: [], angle: 90 } }, { gradient: { type: "none", stops: [{}] } },
  ]) assert(validateNativeRenderContract(nativeRenderContract(fields)).length > 0, JSON.stringify(fields));
});

test("单色参数不能掩盖图标、特效或渐变，热区与普通文本仍可独立处理", () => {
  const region = nativeRegion();
  const analysis = region.visual_route_analysis;
  for (const element of ["icon", "particle", "shader", "decoration"]) {
    analysis.element_type = element;
    assert.match(validateSceneVisualRouteAnalysis(region, {}).join("\n"), /独立素材/);
  }
  analysis.element_type = "interaction";
  assert.deepEqual(validateSceneVisualRouteAnalysis(region, {}), []);
  Object.assign(analysis, { element_type: "text", text_decomposition_ref: "amount", observed_features: ["普通文本"] });
  analysis.native_suitability.primitive_basis = ["text"];
  assert.deepEqual(validateSceneVisualRouteAnalysis(region, {}), []);
  analysis.observed_features = ["渐变发光"];
  assert.match(validateSceneVisualRouteAnalysis(region, {}).join("\n"), /独立素材/);
});

test("冻结生成式图片合同在区域、coverage 和实施包绑定处均禁止静默替换", () => {
  const region = nativeRegion();
  region.image_generation_required = true;
  assert(validateSceneVisualRouteAnalysis(region, {}).some((error) => error.includes("冻结合同禁止自动替换")));
  delete region.image_generation_required;
  const imageRegion = { region_id: "art", visual_route_analysis: { ...region.visual_route_analysis, selected_route: "image-asset" } };
  const contract = { coverage_regions: [region, imageRegion] };
  for (const bound of ["coverage_audit", "visualProductionUnits"]) {
    const manifest = bound === "coverage_audit" ? { coverage_audit: { regions: [{ id: region.region_id, image_generation_required: true }] } } : { visualProductionUnits: [{ region_id: region.region_id, image_generation_required: true }] };
    assert(validateSceneVisualRouteContract(contract, manifest).some((error) => error.includes("冻结合同禁止自动替换")), bound);
  }
});

test("人工确认范围冻结原生参数，实际装配合同必须精确镜像", () => {
  const region = nativeRegion();
  const bound = { id: region.region_id, production_method: "threejs-graphics", runtime_implementation: { kind: "threejs-graphics", integration_files: ["src/ui.mjs"], render_contract: nativeRenderContract() } };
  const original = structuredClone(normalizeVisualRegionDefinition(bound));
  bound.runtime_implementation.render_contract.line_width = 3;
  assert.notDeepEqual(normalizeVisualRegionDefinition(bound), original);
  const errors = validateSceneVisualRouteContract({ coverage_regions: [region] }, { coverage_audit: { regions: [bound] } });
  assert(errors.some((error) => error.includes("精确镜像冻结原生参数")));
  const nested = { id: bound.id, production_contract: { production_method: bound.production_method, runtime_implementation: bound.runtime_implementation } };
  assert(validateSceneVisualRouteContract({ coverage_regions: [region] }, { coverage_audit: { regions: [nested] } }).some((error) => error.includes("精确镜像冻结原生参数")));
});

test("V3 原生实际输出和消费须匹配冻结尺寸、颜色、线宽与路线", () => {
  const region = nativeRegion();
  const contract = { target_conditions: { target_sha256: SHA }, candidate_identity: { sha256: SHA } };
  const options = { stage: "V3" };
  assert(validateNativeRuntimeEvidence(region, contract, null, options).some((error) => error.includes("实际输出与运行消费")));
  region.native_runtime_evidence = nativeRuntimeEvidence(region.visual_route_analysis, { candidate: SHA, target: SHA });
  assert.deepEqual(validateNativeRuntimeEvidence(region, contract, null, options), []);
  for (const [field, value] of [["line_width", 3], ["colors", ["#ff0000"]], ["dimensions", { width: 121, height: 48 }]]) {
    const changed = structuredClone(region);
    changed.native_runtime_evidence.render_contract[field] = value;
    assert(validateNativeRuntimeEvidence(changed, contract, null, options).some((error) => error.includes("冻结原生参数不一致")), field);
  }
  region.native_runtime_evidence.observed_method = "authored-raster";
  assert(validateNativeRuntimeEvidence(region, contract, null, options).some((error) => error.includes("交付类型与冻结路线不一致")));
  region.native_runtime_evidence.observed_method = "threejs-graphics";
  region.native_runtime_evidence.candidate_sha256 = "stale-summary";
  assert.deepEqual(validateNativeRuntimeEvidence(region, contract, null, options), []);
});

test("V3 原生消费工件读取真实消费内容，声明通过不能掩盖损坏或参数漂移", async () => {
  const projectRoot = await mkdtemp(join(tmpdir(), "native-evidence-"));
  try {
    const region = nativeRegion();
    region.native_runtime_evidence = { ...nativeRuntimeEvidence(region.visual_route_analysis, { candidate: SHA, target: SHA }), evidence: "native.json" };
    const report = { ...structuredClone(region.native_runtime_evidence), report_schema: "native-render-consumption/1.0", consumed: true, region_id: region.region_id, scene_id: region.scene_id, state_id: region.state_id };
    const bytes = Buffer.from(JSON.stringify(report));
    await writeFile(join(projectRoot, "native.json"), bytes);
    region.native_runtime_evidence.evidence_sha256 = "stale-summary";
    const contract = { target_conditions: { target_sha256: SHA }, candidate_identity: { sha256: SHA } };
    assert.deepEqual(validateNativeRuntimeEvidence(region, contract, null, { stage: "V3", projectRoot }), []);
    await writeFile(join(projectRoot, "native.json"), "tampered");
    assert(validateNativeRuntimeEvidence(region, contract, null, { stage: "V3", projectRoot }).some((error) => error.includes("可读取的 JSON")));
    // 摘要记录即使陈旧，仍读取并核对工件内真实消费参数。
    report.render_contract.line_width = 5;
    const changedBytes = Buffer.from(JSON.stringify(report));
    await writeFile(join(projectRoot, "native.json"), changedBytes);
    assert(validateNativeRuntimeEvidence(region, contract, null, { stage: "V3", projectRoot }).some((error) => error.includes("运行工件 render_contract")));
  } finally {
    await rm(projectRoot, { recursive: true, force: true });
  }
});

test("独立装配和生产门禁止省略绘制参数或使用非纯色，数据逻辑不要求画笔", () => {
  const method = nativeRegion().visual_route_analysis.production_method;
  const implementation = { kind: method, integration_files: ["src/panel.mjs"] };
  const region = {
    owner_type: "runtime-rendered", production_origin: "independent-production", production_method: method,
    delivery_kind: "runtime-drawing", runtime_implementation: implementation,
    image_generation_required: false, generation_record_required: false, substitution_policy: "forbid",
  };
  for (const validate of [validateVisualComponentContract, validateProductionContract]) {
    assert.match(validate(region).join("\n"), /render_contract/);
    implementation.render_contract = nativeRenderContract({ colors: ["#000000", "#ffffff"] });
    assert.match(validate(region).join("\n"), /只能声明一个/);
    implementation.render_contract = nativeRenderContract();
    assert.deepEqual(validate(region), []);
    delete implementation.render_contract;
    assert.deepEqual(validate({ ...region, owner_type: "runtime-data", production_method: "runtime-program",
      delivery_kind: "runtime-program", runtime_implementation: { ...implementation, kind: "runtime-program" } }), []);
  }
});
