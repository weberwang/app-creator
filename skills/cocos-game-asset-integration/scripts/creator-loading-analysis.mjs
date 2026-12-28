import { posix } from "node:path";
import loadDependency from "../../app-skill-runtime/dependencies.cjs";
import { inspectOutputConfig, inspectOutputNode, inspectPythonOutputs, inspectShellOutputs, unknownSegment } from "./creator-loading-importers.mjs";


/** 只认引擎对象上的加载入口，不凭孤立的 load 或 get 方法名推断消费者。 */
const resourceMethods = new Set(["load", "loadDir", "get", "preload", "preloadDir", "loadScene", "preloadScene"]);
const managerMethods = new Set(["loadBundle", "loadAny", "preloadAny", "loadRemote"]);
const legacyMethods = new Set(["loadRes", "loadResDir", "loadResArray", "getRes", "load"]);
const functions = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ObjectMethod", "ClassMethod"]);
const jsFile = /\.[cm]?[jt]sx?$/iu;
const outputNodes = new Set(["VariableDeclarator", "ObjectProperty", "ClassProperty", "AssignmentExpression", "CallExpression"]);

/** 未知值始终保留，禁止把含未解片段的键缩短成已知前缀。 */
function choices(items) {
  return items.length ? [...new Set(items)] : [null];
}

/** 限制极端配置的笛卡尔积；溢出时整项待核实，不拿前几项冒充完整结果。 */
function combine(left, right, delimiter, state) {
  if (left.length * right.length > 4096) return [null];
  return choices(left.flatMap((a) => right.map((b) => {
    if (a == null || b == null || typeof a === "object" || typeof b === "object") {
      if (!state.output) return null;
      a = typeof a === "object" ? unknownSegment : a;
      b = typeof b === "object" ? unknownSegment : b;
    }
    return delimiter ? a + delimiter + b : a + b;
  })));
}

/** 解析引擎命名空间和资源类型别名；普通回调、选项对象不充当资源类型。 */
function engineMember(owner, key) {
  if (owner === "cc") {
    if (["resources", "assetManager", "loader", "sp", "dragonBones"].includes(key)) return { native: key };
    if (/^[A-Z]/u.test(key)) return { assetType: key };
  }
  if (["sp", "dragonBones"].includes(owner) && /^[A-Z]/u.test(key)) return { assetType: key };
  if (owner === "assetManager" && key === "resources") return { native: "resources" };
  if (owner === "assetManager" && (managerMethods.has(key) || key === "getBundle")) return { method: owner + "." + key };
  if (owner === "resources" && resourceMethods.has(key)) return { method: owner + "." + key };
  if (owner === "loader" && legacyMethods.has(key)) return { method: "cc.loader." + key };
  if (owner === "path" && ["join", "resolve"].includes(key)) return { native: "path." + key };
  return null;
}

/** 区分引擎内置 resources 包和独立分包，避免 getBundle('resources') 绕开审计。 */
function bundle(name) {
  return name === "resources" ? { native: "resources" } : { bundle: typeof name === "string" ? name : null };
}

/** 读取 TypeScript 注解中的 Bundle；类型明确、包名未知时保留待核实入口。 */
function typedValue(node) {
  const type = node?.typeAnnotation?.typeAnnotation;
  const name = type?.typeName ?? type?.types?.find((item) => item.typeName)?.typeName;
  return name?.right?.name === "Bundle" || name?.name === "Bundle" ? bundle(null) : null;
}

/** 只读取 JSON 字段，不让配置键冒充分析器内部的原生方法、函数或模块。 */
function literal(value) {
  return value && typeof value === "object" ? { json: value } : value ?? null;
}

/** 解析项目内相对导入；不触碰文件系统，不加载或执行待审项目的任何代码。 */
function resolveModule(modules, file, specifier) {
  if (specifier === "cc") return { native: "cc" };
  if (/^(?:node:)?path(?:\/posix)?$/u.test(specifier)) return { native: "path" };
  if (!specifier?.startsWith(".")) return null;
  const path = posix.join(posix.dirname(file), specifier);
  if (modules.has(path)) return modules.get(path);
  const base = path.replace(jsFile, "");
  for (const prefix of [base, base + "/index"]) {
    for (const suffix of [".ts", ".js", ".tsx", ".mjs", ".mts", ".cjs", ".cts", ".jsx", ".json"]) {
      const value = modules.get(prefix + suffix);
      if (value) return value;
    }
  }
  return null;
}

/** 读取静态属性名，动态计算的访问由表达式求值器单独处理。 */
function nameOf(node) {
  return node?.name ?? node?.value;
}

/** 按程序、函数和语句块登记词法绑定，便于处理同名变量遮蔽及声明顺序。 */
function indexSource(file, ast, project) {
  const module = { exports: new Map() };
  project.modules.set(file, module);
  const locals = new Set();
  const references = [];

  /** 解构别名保留访问链，后续由同一个求值器统一解析。 */
  function bind(scope, id, binding, path = []) {
    if (id?.type === "Identifier") scope.names.set(id.name, { ...binding, path, id });
    if (id?.type === "AssignmentPattern") bind(scope, id.left, { ...binding, fallback: id.right }, path);
    if (id?.type === "ObjectPattern") {
      for (const prop of id.properties) bind(scope, prop.value, binding, [...path, nameOf(prop.key)]);
    }
    if (id?.type === "ArrayPattern") id.elements.forEach((item, index) => bind(scope, item, binding, [...path, index]));
  }

  /** 分开建立绑定和使用索引，跨模块调用不依赖文件扫描次序。 */
  function visit(node, outer, parent, field) {
    if (!node?.type || typeof node.type !== "string") return;
    let scope = outer;
    if (["FunctionDeclaration", "ClassDeclaration", "TSEnumDeclaration"].includes(node.type)) bind(outer, node.id, { node });
    if (node.type === "FunctionDeclaration" && node.id) locals.add(node);
    if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && functions.has(node.init?.type)) locals.add(node.init);
    // 属性名和声明名不构成引用。函数作为参数、赋值、简写属性或导出时均保留。
    if (node.type === "Identifier" && field !== "id" && field !== "params"
      && !((field === "property" || field === "key") && !parent.computed)) references.push(node);
    if (functions.has(node.type)) {
      scope = { ...outer, parent: outer, names: new Map(), fn: node, returns: [] };
      node.params.forEach((id, index) => bind(scope, id, { fn: node, index }));
      if (node.type === "ArrowFunctionExpression" && node.body.type !== "BlockStatement") scope.returns.push(node.body);
    } else if (["BlockStatement", "ForOfStatement", "CatchClause"].includes(node.type)) {
      scope = { ...outer, parent: outer, names: new Map() };
      if (node.param) bind(scope, node.param, {});
    } else if (["ClassDeclaration", "ClassExpression", "ObjectExpression"].includes(node.type)) {
      scope = { ...outer, parent: outer, names: new Map(), owner: node };
    }
    project.scopes.set(node, scope);
    if (node.type === "VariableDeclarator") bind(scope, node.id, { node: node.init, iteration: project.iterations.get(node) });
    if (node.type === "ForOfStatement" && node.left.declarations) project.iterations.set(node.left.declarations[0], node.right);
    if (node.type === "ReturnStatement") scope.returns?.push(node.argument);
    if (node.type === "ImportDeclaration" && node.importKind !== "type") {
      for (const part of node.specifiers) {
        if (part.importKind === "type") continue;
        const imported = part.type === "ImportDefaultSpecifier" ? "default" : nameOf(part.imported);
        bind(scope, part.local, { source: node.source.value, imported });
      }
    }
    if (node.type === "ExportDefaultDeclaration") module.exports.set("default", { node: node.declaration });
    if (node.type === "ExportNamedDeclaration") {
      const declaration = node.declaration;
      if (declaration?.id) module.exports.set(declaration.id.name, { node: declaration });
      for (const item of declaration?.declarations ?? []) module.exports.set(item.id.name, { node: item.init });
      for (const part of node.specifiers) {
        module.exports.set(nameOf(part.exported), node.source
          ? { source: node.source.value, imported: nameOf(part.local), file } : { node: part.local });
      }
    }
    if (node.type === "AssignmentExpression") {
      if (node.left.type === "Identifier") project.mutations.push(node.left);
      const target = node.left.object;
      if (target?.name === "exports" || (target?.object?.name === "module" && target.property?.name === "exports")) {
        module.exports.set(nameOf(node.left.property), { node: node.right });
      }
      if (target?.name === "module" && node.left.property?.name === "exports") module.common = node.right;
    }
    if (["CallExpression", "OptionalCallExpression"].includes(node.type)) project.sites.push(node);
    if (outputNodes.has(node.type)) project.outputs.push(node);
    for (const [key, child] of Object.entries(node)) {
      if (["loc", "extra", "comments", "tokens", "typeAnnotation"].includes(key)) continue;
      // 明确不可达的伪调用不能充当实际加载依据。其他分支按可能执行处理。
      if (node.test?.type === "BooleanLiteral" && key === (node.test.value ? "alternate" : "consequent")) continue;
      if (key === "right" && node.type === "LogicalExpression" && node.left.type === "BooleanLiteral"
        && ((node.operator === "&&" && !node.left.value) || (node.operator === "||" && node.left.value))) continue;
      if (Array.isArray(child)) {
        let terminated = false;
        for (const item of child) {
          // return/throw 后的函数声明仍可能因声明提升在前文被调用。
          if (!terminated || item?.type === "FunctionDeclaration") visit(item, scope, node, key);
          if (key === "body" && ["ReturnStatement", "ThrowStatement"].includes(item?.type)) terminated = true;
        }
      } else if (child?.type) visit(child, scope, node, key);
    }
  }
  visit(ast.program, { file, names: new Map() });
  // 只剔除明确没有被引用的具名局部函数。组件方法、生命周期、匿名回调没有此限制。
  for (const binding of module.exports.values()) locals.delete(binding.node);
  for (const id of references) {
    const scope = project.scopes.get(id);
    const binding = lookup(scope, id.name);
    if (binding?.node !== scope.fn) locals.delete(binding?.node);
  }
  for (const fn of locals) project.unused.add(fn);
}

/** 从最内层作用域向上查找，局部 resources 优先于同名全局。 */
function lookup(scope, name) {
  for (let current = scope; current; current = current.parent) {
    if (current.names.has(name)) return current.names.get(name);
  }
}

/** 每次调用独立保存参数来源和求值预算，防止不同消费者的参数互相串用。 */
function context(frames = new Map(), output = false) {
  return { frames, output, active: new Set(), fields: new Set(), budget: 12000, need: new Set() };
}

/** 创建只支持有限表达式的静态求值器；不使用 eval、动态 import 或项目函数。 */
function evaluator(project) {
  const { modules, scopes, callbacks } = project;

  /** 处理函数实参回溯、模块导入和局部常量，未知实参暂存为上游追踪点。 */
  function resolve(binding, file, state) {
    if (!binding || binding.mutable) return [null];
    let values;
    if (binding.source) {
      const target = resolveModule(modules, binding.file ?? file, binding.source);
      values = binding.imported ? member(target, binding.imported, state) : [target];
    } else if (binding.fn) {
      const call = state.frames.get(binding.fn);
      const callback = callbacks.get(binding.fn);
      if (call) values = read(call.arguments[binding.index] ?? binding.fallback, state);
      else if (callback?.bundles && binding.index === 1) {
        values = callback.bundles.flatMap((site) => read(site.arguments[0], state).map(bundle));
      } else if (callback?.items && binding.index === 0) {
        values = read(callback.items, state).flatMap((item) => member(item, null, state));
      }
      else {
        state.need.add(binding.fn);
        values = binding.fallback ? read(binding.fallback, state) : [typedValue(binding.id)];
      }
    } else if (binding.iteration && !binding.node) {
      values = read(binding.iteration, state).flatMap((value) => member(value, null, state));
    } else values = binding.node ? read(binding.node, state) : [typedValue(binding.id)];
    for (const key of binding.path ?? []) values = values.flatMap((item) => member(item, key, state));
    return choices(values);
  }

  /** 模块循环重导出和对象循环展开不一定会重复访问表达式节点，单独防止字段递归。 */
  function member(value, key, state) {
    if (!value || typeof value !== "object" || --state.budget < 0) return [null];
    if (state.fields.has(value) || state.fields.size > 64) return [null];
    state.fields.add(value);
    const result = fieldValues(value, key, state);
    state.fields.delete(value);
    return result;
  }

  /** 只有已知有限表的动态下标可以展开；代码对象的任意属性不作猜测。 */
  function fieldValues(value, key, state) {
    if (value.native) {
      if (key === "default") return [value];
      return [engineMember(value.native, key)];
    }
    if (Object.hasOwn(value, "bundle") && resourceMethods.has(key)) return [{ method: "bundle." + key, bundle: value.bundle }];
    if (value.exports) {
      const binding = value.exports.get(key);
      if (binding?.data) return [binding.data];
      if (binding) return resolve(binding, null, state);
      if (value.common) return read(value.common, state).flatMap((item) => member(item, key, state));
    }
    if (value.json) {
      if (key == null) return choices(Object.values(value.json).map(literal));
      return [Object.hasOwn(value.json, key) ? literal(value.json[key]) : null];
    }
    if (value.type === "ArrayExpression") {
      if (key == null) return choices(value.elements.flatMap((item) => read(item, state)));
      return read(value.elements[key], state);
    }
    const entries = value.properties ?? value.members ?? (value.body?.type === "ClassBody" ? value.body.body : null);
    if (!Array.isArray(entries) || (key == null && value.type !== "ObjectExpression")) return [null];
    const results = [];
    for (const prop of entries) {
      if (prop.type === "SpreadElement") {
        results.push(...read(prop.argument, state).flatMap((obj) => member(obj, key, state)));
        continue;
      }
      const keys = prop.computed ? read(prop.key, state) : [nameOf(prop.key ?? prop.id)];
      if (key != null && !keys.some((name) => String(name) === String(key))) continue;
      if (functions.has(prop.type)) results.push(prop);
      else if (prop.value || prop.initializer) results.push(...read(prop.value ?? prop.initializer, state));
      else results.push(typedValue(prop));
    }
    return choices(results);
  }

  /** 仅模拟纯路径拼接、常量映射、函数返回值与已知的 Bundle 获取模式。 */
  function callResult(node, state) {
    const args = node.arguments;
    if (node.callee.name === "require" && args[0]?.type === "StringLiteral") {
      const target = resolveModule(modules, scopes.get(node).file, args[0].value);
      if (target?.common) return read(target.common, state);
      return [target?.exports?.get("default")?.data ?? target];
    }
    if (node.callee.object?.name === "Object" && node.callee.property?.name === "freeze") return read(args[0], state);
    if (node.callee.property?.name === "bind") return read(node.callee.object, state);
    if (node.callee.property?.name === "get") {
      const result = [];
      for (const value of read(node.callee.object, state)) {
        if (value?.map) {
          const keys = read(args[0], state);
          for (const entry of member(value.map, null, state)) {
            if (keys.includes(null) || member(entry, 0, state).some((key) => keys.includes(key))) result.push(...member(entry, 1, state));
          }
        }
      }
      if (result.length) return result;
    }
    return read(node.callee, state).flatMap((fn) => {
      if (["assetManager.getBundle", "assetManager.loadBundle"].includes(fn?.method)) return read(args[0], state).map(bundle);
      if (fn?.native === "path.join" || fn?.native === "path.resolve") {
        return args.slice(1).reduce((paths, arg) => combine(paths, read(arg, state), "/", state), read(args[0], state));
      }
      if (!functions.has(fn?.type)) return [null];
      const previous = state.frames.get(fn);
      state.frames.set(fn, node);
      const results = scopes.get(fn).returns.flatMap((item) => read(item, state));
      if (previous) state.frames.set(fn, previous);
      else state.frames.delete(fn);
      return choices(results);
    });
  }

  /** 识别常见 TS 包装表达式和 JS 常量；传递对象使用 AST 引用，按访问键延迟读取。 */
  function evaluate(node, state) {
    const scope = scopes.get(node);
    if (functions.has(node.type)) return [node];
    switch (node.type) {
      case "Identifier": {
        const binding = lookup(scope, node.name);
        if (binding) return resolve(binding, scope.file, state);
        if (["cc", "resources", "assetManager", "sp", "path"].includes(node.name)) return [{ native: node.name }];
        if (/^(?:SpriteFrame|Prefab|AudioClip|AnimationClip|JsonAsset|ImageAsset|Texture2D|SpriteAtlas|Font|TextAsset|Material|Asset|VideoClip|Mesh|SceneAsset|BitmapFont|TTFFont|ParticleAsset|BufferAsset|SkeletonData)$/u.test(node.name)) return [{ assetType: node.name }];
        if (state.output && ["join", "resolve"].includes(node.name)) return [{ native: "path." + node.name }];
        return [null];
      }
      case "ThisExpression": return [scope.owner ?? null];
      case "StringLiteral": case "NumericLiteral": case "BooleanLiteral": return [node.value];
      case "ObjectExpression": case "ArrayExpression": case "ClassDeclaration": case "ClassExpression": case "TSEnumDeclaration": return [node];
      case "TSAsExpression": case "TSNonNullExpression": case "TSSatisfiesExpression":
      case "TSTypeAssertion": case "TSInstantiationExpression": case "ParenthesizedExpression": return read(node.expression, state);
      case "AwaitExpression": return read(node.argument, state);
      case "SequenceExpression": return read(node.expressions.at(-1), state);
      case "NewExpression":
        if (node.callee.name === "Map") return read(node.arguments[0], state).map((map) => ({ map }));
        return read(node.callee, state);
      case "ConditionalExpression": {
        const test = read(node.test, state);
        if (test.length === 1 && typeof test[0] === "boolean") return read(test[0] ? node.consequent : node.alternate, state);
        return choices([...read(node.consequent, state), ...read(node.alternate, state)]);
      }
      case "BinaryExpression": return node.operator === "+" ? combine(read(node.left, state), read(node.right, state), "", state) : [null];
      case "TemplateLiteral": {
        let parts = [node.quasis[0].value.cooked];
        for (const [i, item] of node.expressions.entries()) {
          parts = combine(parts, read(item, state), "", state);
          parts = combine(parts, [node.quasis[i + 1].value.cooked], "", state);
        }
        return parts;
      }
      case "CallExpression": case "OptionalCallExpression": return callResult(node, state);
      case "MemberExpression": case "OptionalMemberExpression": {
        const keys = node.computed ? read(node.property, state) : [nameOf(node.property)];
        return choices(read(node.object, state).flatMap((value) => keys.flatMap((key) => member(value, key, state))));
      }
      default: return [null];
    }
  }

  /** 阻断循环依赖和递归函数，避免不可信项目消耗无界资源。 */
  function read(node, state) {
    if (!node || !scopes.has(node) || state.active.has(node) || state.active.size > 64 || --state.budget < 0) return [null];
    state.active.add(node);
    const result = evaluate(node, state);
    state.active.delete(node);
    return result;
  }

  /** 数组加载按每个真实键拆分，loadAny 的对象请求保留独立类型和包名。 */
  function requests(target, site, state) {
    const values = read(site.arguments[0], state).flatMap((value) => {
      if (value?.type === "ArrayExpression" || Array.isArray(value?.json)) return member(value, null, state);
      return [value];
    });
    const isBundle = target.method === "assetManager.loadBundle";
    const types = isBundle ? [null] : choices(read(site.arguments[1], state).map((value) => value?.assetType ?? null));
    return values.flatMap((value) => {
      const result = { method: target.method };
      if (Object.hasOwn(target, "bundle")) result.bundle = target.bundle;
      if (isBundle) result.bundle = typeof value === "string" ? value : null;
      if (value && typeof value === "object" && /Any$/u.test(target.method)) {
        const name = member(value, "bundle", state)[0];
        const type = member(value, "type", state)[0]?.assetType ?? null;
        if (typeof name === "string") result.bundle = name;
        for (const field of ["path", "dir", "url", "uuid"]) {
          const keys = member(value, field, state);
          if (keys.some((key) => typeof key === "string")) {
            return keys.map((key) => ({ ...result, key: typeof key === "string" ? key : null, type }));
          }
        }
      }
      return types.map((type) => ({ ...result, key: typeof value === "string" ? value : null, type }));
    });
  }
  return { read, requests };
}

/** 先建立实际调用关系，再沿用到的形参回溯，避免把未使用的包装器参数算成消费者。 */
function traceCalls(project, result) {
  const { read, requests } = evaluator(project);
  const callers = new Map();
  const { scopes } = project;
  /** 不将未引用函数内的嵌套回调、封装调用或导入工具当成真实执行入口。 */
  function reachable(node) {
    for (let scope = scopes.get(node); scope; scope = scope.parent) {
      if (project.unused.has(scope.fn)) return false;
    }
    return true;
  }
  const sites = project.sites.filter(reachable);
  for (const id of project.mutations) {
    const binding = lookup(scopes.get(id), id.name);
    if (binding) binding.mutable = true;
  }
  for (const node of project.outputs) {
    if (!reachable(node)) continue;
    inspectOutputNode(result.importers, scopes.get(node).file, node, (expr) => read(expr, context(new Map(), true)));
  }
  for (const site of sites) {
    if (["forEach", "map"].includes(nameOf(site.callee.property)) && functions.has(site.arguments[0]?.type)) {
      project.callbacks.set(site.arguments[0], { items: site.callee.object });
    }
    for (const target of read(site.callee, context())) {
      if (target?.method === "assetManager.loadBundle") {
        for (const fn of read(site.arguments.at(-1), context())) {
          if (!functions.has(fn?.type)) continue;
          if (!project.callbacks.has(fn)) project.callbacks.set(fn, { bundles: [] });
          project.callbacks.get(fn).bundles?.push(site);
        }
      } else if (functions.has(target?.type)) {
        if (!callers.has(target)) callers.set(target, []);
        callers.get(target).push(site);
      }
    }
  }

  /** 只有装载所需的参数由上游传入时才移动消费位置；硬编码键留在实际调用点。 */
  function trace(site, frames, location, via, budget) {
    const state = context(frames);
    const calls = [];
    const targets = read(site.callee, state);
    for (const target of targets) {
      if (target?.method && target.method !== "assetManager.getBundle") calls.push(...requests(target, site, state));
    }
    const method = nameOf(site.callee.property);
    if (!calls.length && site.callee.computed && read(site.callee.property, state).includes(null)) {
      const owners = read(site.callee.object, state);
      if (owners.some((owner) => owner && (["resources", "assetManager", "loader"].includes(owner.native) || Object.hasOwn(owner, "bundle")))) {
        result.uncertain.push({ file: scopes.get(site).file, line: site.loc.start.line, reason: "引擎资源入口使用动态方法名，需核实加载方式" });
      }
    }
    if (!calls.length && !resourceMethods.has(method) && site.callee.type !== "Identifier") return;
    const fn = [...state.need].find((item) => callers.has(item) && !frames.has(item));
    if (fn && frames.size < 12 && budget.left >= callers.get(fn).length) {
      budget.left -= callers.get(fn).length;
      for (const parent of callers.get(fn)) {
        trace(site, new Map(frames).set(fn, parent), parent, [scopes.get(location).file, ...via], budget);
      }
      return;
    }
    const file = scopes.get(location).file;
    const line = location.loc.start.line;
    if (fn && calls.length) result.uncertain.push({ file, line, reason: "加载封装调用链过深或分支过多，需要核实实际参数" });
    for (const call of calls) result.calls.push({ file, line, ...call, ...(via.length ? { via } : {}) });
  }
  for (const site of sites) trace(site, new Map(), site, [], { left: 4096 });
}

/** 在内存中审计项目源码；解析失败和未解键均不能补成正向加载证据。 */
export function analyzeCreatorLoading(files) {
  const result = { calls: [], importers: [], uncertain: [] };
  const project = { modules: new Map(), scopes: new WeakMap(), callbacks: new Map(), iterations: new WeakMap(),
    unused: new WeakSet(), mutations: [], sites: [], outputs: [] };
  for (const { path: file, text } of files) {
    if (/\.py$/iu.test(file)) inspectPythonOutputs(result.importers, file, text);
    if (/\.(?:sh|ps1)$/iu.test(file)) inspectShellOutputs(result.importers, file, text);
    if (/\.json$/iu.test(file)) {
      try {
        const data = JSON.parse(text.replace(/^\uFEFF/u, ""));
        project.modules.set(file, { exports: new Map([["default", { data: literal(data) }]]), common: null });
        inspectOutputConfig(result.importers, file, text, data);
      } catch { /* 非标准 JSON 不作为正向证据；依赖其内容的加载键将保留为未知。 */ }
    }
    if (!jsFile.test(file) || /\.d\.[cm]?ts$/iu.test(file)) continue;
    // 只在遇到项目脚本时加载语法解析器，纯结构合同可在尚未安装运行依赖时独立导入。
    // 缺少解析器须明确阻止源码核验，不能按空调用集合放行。
    const { parse } = loadDependency("@babel/parser");
    try {
      const plugins = ["decorators-legacy", "typescript", "importAttributes"];
      if (file.endsWith("x")) plugins.push("jsx");
      indexSource(file, parse(text, { sourceType: "unambiguous", plugins }), project);
    } catch (error) {
      result.uncertain.push({ file, line: error.loc?.line ?? 1, reason: "源码无法解析，需核实资源加载与输出行为：" + error.message });
    }
  }
  traceCalls(project, result);
  for (const [key, entries] of Object.entries(result)) {
    result[key] = [...new Map(entries.map((item) => [JSON.stringify(item), item])).values()];
  }
  return result;
}
