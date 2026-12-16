/** 程序可以处理排版、裁切和交互。美术外观只允许基础控件和简单几何的均匀纯色填充。 */
const NATIVE_TYPES = new Set([
  "button", "panel", "background", "simple-geometry", "progress-fill",
  "dynamic-data", "mask", "layout", "interaction", "text", "text-node", "label", "caption",
]);
const RENDER_FIELDS = new Set([
  "renderer", "dimensions", "colors", "line_width", "corner_radius", "gradient", "opacity", "applicable_states", "unsupported_features",
]);
const ART_FEATURES = /特色|复杂|distinctive|complex|材质|纹理|texture|material|不规则|非规则|irregular|描边|边框|渐变|多色|拼绘|发光|光晕|图标|图案|阴影|高光|装饰|品牌|像素美术|绘制细节|插画|outline|stroke|gradient|multi[- ]?colou?r|glow|icon|pattern|shadow|highlight|brand|pixel\s*art|paint(?:ed)?\s*detail|illustration/i;

/** 即使渲染参数被简化为单色，也须核对实际观察事实，避免把图标或特效拆作多块色形。 */
export function isNativeFillEligible(analysis) {
  if (!NATIVE_TYPES.has(analysis.element_type) || analysis.distinctive_visual !== false || analysis.visual_complexity !== "simple") return false;
  const features = Array.isArray(analysis.observed_features) ? analysis.observed_features : [analysis.observed_features];
  return !features.some((feature) => {
    // 允许“纯色，无渐变”等明确排除装饰的描述，不把缺失特征当作需要绘制的内容。
    const text = typeof feature === "string" ? feature : JSON.stringify(feature);
    return ART_FEATURES.test(text?.replace(/(?:无|没有|不含)(?:渐变|纹理|描边|边框|阴影|发光)|\bno\s+(?:gradient|texture|stroke|shadow|glow)\b/gi, ""));
  });
}

/** 核对三栈共用的冻结参数，运行时不得叠加第二个色标、边线或未登记的画笔。 */
export function validateNativeRenderContract(value, region = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["render_contract 必须冻结原生渲染参数"];
  const errors = [];
  if (Object.keys(value).some((key) => !RENDER_FIELDS.has(key))) errors.push("render_contract 仅允许纯色基础填充参数，其他外观请使用独立素材");
  if (typeof value.renderer !== "string" || !value.renderer.trim()) errors.push("render_contract.renderer 必须指明实际渲染能力");
  if (!value.dimensions || Object.keys(value.dimensions).length !== 2
    || ![value.dimensions.width, value.dimensions.height].every((size) => Number.isFinite(size) && size > 0)) errors.push("render_contract.dimensions 必须冻结正数 width/height");
  if (!Array.isArray(value.colors) || value.colors.length !== 1 || typeof value.colors[0] !== "string" || !/^#[a-fA-F0-9]{6}$/.test(value.colors[0])) {
    errors.push("render_contract.colors 只能声明一个 #RRGGBB 纯色");
  }
  if (value.line_width !== 0) errors.push("render_contract.line_width 必须为 0，描边须使用素材");
  if (!Number.isFinite(value.corner_radius) || value.corner_radius < 0) errors.push("render_contract.corner_radius 必须是非负有限数值");
  if (!Number.isFinite(value.opacity) || value.opacity < 0 || value.opacity > 1) errors.push("render_contract.opacity 必须在 0..1 范围内");
  if (!Array.isArray(value.applicable_states) || !value.applicable_states.length || !value.applicable_states.every((state) => typeof state === "string" && state.trim())) errors.push("render_contract.applicable_states 必须冻结适用状态");
  else if (region.state_id && !value.applicable_states.includes(region.state_id)) errors.push("render_contract.applicable_states 未覆盖当前 state_id");
  if (!Array.isArray(value.unsupported_features) || value.unsupported_features.length) errors.push("render_contract.unsupported_features 必须显式为空，不支持的视觉特征禁止近似替代");
  const gradient = value.gradient;
  if (gradient?.type !== "none" || !Array.isArray(gradient.stops) || gradient.stops.length || Object.keys(gradient).length !== 2) {
    errors.push("render_contract.gradient 必须声明 none 和空 stops，禁止程序绘制渐变");
  }
  return errors;
}

/** 非绘制逻辑可不带画笔。显式绘制和标为运行时渲染的区域都必须提供可核对的纯色合同。 */
export function validateNativeImplementation(owner, implementation) {
  if (owner !== "runtime-rendered" && implementation?.kind === "runtime-program" && implementation.render_contract == null) return [];
  return validateNativeRenderContract(implementation?.render_contract);
}
