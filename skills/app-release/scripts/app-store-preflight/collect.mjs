import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { parsePlist } from './plist.mjs';
import { productionText, stripHashComments, ignoreMap, lineOf, findLine } from './source-text.mjs';
import { SIGNALS } from './signals.mjs';

const MAX_FILE_BYTES = 500_000;
const SKIP_DIRS = new Set(['node_modules', 'Pods', 'Carthage', 'DerivedData', 'build', 'dist', 'vendor', 'venv', '__pycache__', 'coverage', 'SourcePackages', 'xcuserdata']);
const TOP_DIRS = new Set(['server', 'backend', 'functions', 'supabase', 'scripts', 'docs', 'fastlane', 'tools', 'ci', 'dev-env', 'examples', 'example', 'demo', 'demos', 'website']);
const TEST_DIRS = new Set(['tests', 'test', 'uitests', '__tests__', '__mocks__', '__e2e__', 'fixtures', 'integration_test', 'test_driver', 'e2e']);
const I18N_DIRS = new Set(['locales', 'locale', 'l10n', 'i18n', 'translations', 'lang', 'langs', 'languages']);
const NATIVE_EXTS = new Set(['.swift', '.m', '.mm', '.h']);
const CODE_EXTS = new Set([...NATIVE_EXTS, '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.dart']);
const IB_EXTS = new Set(['.storyboard', '.xib']);
const SUFFIXES = ['.framework', '.xcframework', '.xcassets', '.xcarchive', '.app', '.bundle', '.dSYM'];
const DART_ONLY_NAMES = new Set(['in_app_purchase', 'purchases_flutter', 'flutter_stripe', 'flutter_paypal', 'flutter_facebook_auth', 'flutter_contacts', 'flutter_blue', 'geolocator', 'shared_preferences', 'local_auth', 'speech_to_text', 'photo_manager', 'image_gallery_saver', 'app_tracking_transparency', 'google_mobile_ads', 'flutter_branch_sdk', 'singular_flutter_sdk']);
const EXPO_PLUGIN_KEYS = {
  'expo-camera': ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription'],
  'react-native-vision-camera': ['NSCameraUsageDescription'],
  'expo-image-picker': ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSMicrophoneUsageDescription'],
  'expo-media-library': ['NSPhotoLibraryUsageDescription', 'NSPhotoLibraryAddUsageDescription'],
  'expo-location': ['NSLocationWhenInUseUsageDescription'],
  'expo-contacts': ['NSContactsUsageDescription'],
  'expo-local-authentication': ['NSFaceIDUsageDescription'],
  'expo-tracking-transparency': ['NSUserTrackingUsageDescription'],
  'expo-calendar': ['NSCalendarsUsageDescription', 'NSRemindersUsageDescription'],
  'expo-av': ['NSMicrophoneUsageDescription'],
  'expo-audio': ['NSMicrophoneUsageDescription'],
};
const APP_CONFIG = /^app\.config\.[cm]?[jt]s$/;
const GENERATED = /\.config\.[cm]?[jt]s$|\.d\.ts$|\.min\.m?js$|\.bundle\.js$|^strings_.*\.g\.dart$/;
const TEST_FILE = /(?:Tests?\.(?:swift|m|mm)|\.(?:test|spec|e2e)\.[cm]?[jt]sx?|_test\.dart)$/;
const compiledSignals = SIGNALS.map(([name, pattern, opts]) => [name, new RegExp(pattern, `g${opts.includes('i') ? 'i' : ''}`), opts]);

/** 保存扫描期的项目事实，供不同规则共享同一来源。 */
class Context {
  constructor(root) {
    this.root = root;
    this.docs = [];
    this.ib_docs = [];
    this.ignores = new Map();
    this.plists = [];
    this.manifests = [];
    this.pbx_keys = Object.create(null);
    this.pbx_rel = null;
    this.entitlements = {};
    this.expo = null;
    this.expo_rel = null;
    this.expo_dynamic = null;
    this.expo_plugins = new Set();
    this.package_deps = new Set();
    this.has_pubspec_flutter = false;
    this.native_markers = false;
    this.swiftui = false;
    this.has_ios_dir = false;
    this.files_scanned = 0;
    this.hits = Object.create(null);
    this.ignore_rules = new Set();
    this.ignore_paths = [];
    this._raw_expo = '';
  }

  /** 汇总原生配置、构建参数与静态 Expo 配置的有效字段。 */
  *plistEntries() {
    for (const [rel, data, raw] of this.plists) {
      for (const [key, value] of Object.entries(data)) yield [key, value, rel, findLine(raw, `<key>${key}</key>`)];
    }
    for (const [key, [value, rel, line]] of Object.entries(this.pbx_keys)) yield [key, value, rel, line];
    const info = this.expo?.ios?.infoPlist;
    if (info && typeof info === 'object' && !Array.isArray(info)) {
      for (const [key, value] of Object.entries(info)) yield [key, value, this.expo_rel, findLine(this._raw_expo, `"${key}"`)];
    }
    if (this.expo_dynamic) {
      const [rel, text] = this.expo_dynamic;
      for (const match of text.matchAll(/\b(NS\w+UsageDescription|ITSAppUsesNonExemptEncryption|UILaunchScreen)\b/g)) {
        yield [match[1], null, rel, lineOf(text, match.index)];
      }
    }
  }

  /** Expo 插件可能在原生预构建时补齐权限字段。 */
  hasKey(...keys) {
    if (!this._keyset) {
      this._keyset = new Set(Array.from(this.plistEntries(), ([key]) => key));
      for (const plugin of this.expo_plugins) for (const key of EXPO_PLUGIN_KEYS[plugin] ?? []) this._keyset.add(key);
    }
    return keys.some((key) => this._keyset.has(key));
  }

  /** 检查指定信号是否出现在当前项目。 */
  has(signal) { return Boolean(this.hits[signal]?.length); }

  /** 返回信号的首个命中，便于规则给出位置。 */
  first(signal) { return this.hits[signal]?.[0] ?? null; }
}

/** 检查测试文件路径，避免开发夹具影响发布结果。 */
function isTestPath(rel) {
  const parts = rel.split('/');
  return parts.slice(0, -1).some((part) => TEST_DIRS.has(part.toLowerCase()) || part.endsWith('Tests')) || TEST_FILE.test(parts.at(-1));
}

/** 将忽略配置中的通配符转换成完整路径匹配表达式。 */
function globPattern(value) {
  let pattern = '';
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === '*') pattern += '.*';
    else if (char === '?') pattern += '.';
    else if (char === '[') {
      const end = value.indexOf(']', index + 1);
      if (end > index + 1) {
        const contents = value.slice(index + 1, end).replace(/^!/, '^').replaceAll('\\', '\\\\');
        pattern += `[${contents}]`;
        index = end;
      } else pattern += '\\[';
    } else pattern += char.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  }
  try { return new RegExp(`^${pattern}(?:/.*)?$`, process.platform === 'win32' ? 'i' : ''); }
  catch { return null; }
}

/** 支持项目忽略配置中的相对目录和通配符。 */
function ignored(rel, patterns) {
  return patterns.some((value) => {
    const pattern = String(value).trim();
    if (!pattern) return false;
    const base = pattern.replace(/\/+$/, '');
    return rel === base || rel.startsWith(`${base}/`) || Boolean(globPattern(base)?.test(rel));
  });
}

/** 只读取项目内普通文件，跳过过大文件及文件链接。 */
function readFile(path, limit = MAX_FILE_BYTES) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) return null;
    return readFileSync(path);
  } catch { return null; }
}

/** 加载用户显式声明的忽略规则和路径。 */
function loadConfig(ctx) {
  const path = join(ctx.root, '.app-store-preflight.json');
  let stat;
  try { stat = lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('.app-store-preflight.json 必须是普通文件');
  try {
    const cfg = JSON.parse(readFileSync(path, 'utf8'));
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg) ||
        (cfg.ignore_rules != null && !Array.isArray(cfg.ignore_rules)) || (cfg.ignore_paths != null && !Array.isArray(cfg.ignore_paths))) throw new Error('配置格式无效');
    ctx.ignore_rules = new Set((cfg.ignore_rules ?? []).map((value) => String(value).trim().toUpperCase()));
    ctx.ignore_paths = (cfg.ignore_paths ?? []).map(String);
  } catch (error) { throw new Error(`.app-store-preflight.json 无效：${error.message}`); }
}

/** 将真实运行依赖单独送入信号扫描，排除一般开发依赖。 */
function packageDocument(ctx, rel, raw) {
  let data;
  try { data = JSON.parse(raw); } catch { return; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  const deps = new Set();
  for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    const values = data[section];
    if (values && typeof values === 'object' && !Array.isArray(values)) for (const name of Object.keys(values)) deps.add(name);
  }
  for (const dep of deps) ctx.package_deps.add(dep);
  for (const dep of ['expo', 'react-native']) if (Object.hasOwn(data.devDependencies ?? {}, dep)) ctx.package_deps.add(dep);
  const lines = raw.split('\n').map((line) => {
    const match = line.match(/^\s*"((?:[^"\\]|\\.)+)"\s*:/);
    if (!match) return '';
    try { return deps.has(JSON.parse(`"${match[1]}"`)) ? line : ''; } catch { return ''; }
  });
  ctx.docs.push({ rel, kind: 'deps', ext: '.json', text: lines.join('\n') });
}

/** Flutter 清单只分析生产依赖段，保留原始行号。 */
function pubspecDocument(ctx, rel, raw) {
  const text = stripHashComments(raw);
  if (/^\s+flutter\s*:|^\s*sdk\s*:\s*flutter/m.test(text)) ctx.has_pubspec_flutter = true;
  let section = null;
  const lines = text.split('\n').map((line) => {
    const match = line.match(/^([A-Za-z_][\w]*)\s*:/);
    if (match) section = match[1];
    return section === 'dependencies' ? line : '';
  });
  ctx.docs.push({ rel, kind: 'deps', ext: '.yaml', text: lines.join('\n') });
}

/** 将静态 Expo 配置中的插件和隐私清单并入项目事实。 */
function appJson(ctx, rel, raw) {
  let data;
  try { data = JSON.parse(raw); } catch { return; }
  const expo = data?.expo;
  if (!expo || typeof expo !== 'object' || Array.isArray(expo) || ctx.expo) return;
  ctx.expo = expo;
  ctx.expo_rel = rel;
  ctx._raw_expo = raw;
  const names = new Set();
  for (let plugin of Array.isArray(expo.plugins) ? expo.plugins : []) {
    if (Array.isArray(plugin)) plugin = plugin[0];
    if (typeof plugin === 'string') names.add(plugin);
  }
  for (const name of names) ctx.expo_plugins.add(name);
  const text = raw.split('\n').map((line) => [...names].some((name) => line.includes(`"${name}"`)) ? line : '').join('\n');
  ctx.docs.push({ rel, kind: 'deps', ext: '.json', text });
  if (expo.ios?.privacyManifests && typeof expo.ios.privacyManifests === 'object' && !Array.isArray(expo.ios.privacyManifests)) {
    ctx.manifests.push([rel, expo.ios.privacyManifests]);
  }
}

/** 收集 Xcode 构建设置中的 Info.plist 字段和对应行号。 */
function pbxproj(ctx, rel, raw) {
  ctx.pbx_rel ||= rel;
  const pattern = /"?INFOPLIST_KEY_(\w+)(?:\[[^\]\n]*\])*"?\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;\n]*));/g;
  for (const match of raw.matchAll(pattern)) {
    let key = match[1];
    const value = match[2] ?? match[3].trim();
    if (key === 'UILaunchScreen_Generation') {
      if (value.toUpperCase() !== 'YES') continue;
      key = 'UILaunchScreen';
    }
    if (!Object.hasOwn(ctx.pbx_keys, key)) ctx.pbx_keys[key] = [value, rel, lineOf(raw, match.index)];
  }
}

/** 对生产源码及依赖逐项检测信号，保留命中行和每文件匹配策略。 */
function scanDocument(ctx, rel, kind, ext, raw) {
  const native = NATIVE_EXTS.has(ext);
  const todo = compiledSignals.filter(([name, , opts]) => !(kind !== 'code' && opts.includes('c')) &&
    !(opts.includes('n') && !native) && !(ctx.hits[name]?.length && !opts.includes('m') && !opts.includes('a')));
  if (!todo.length) return null;
  const text = kind === 'code' ? productionText(raw, ext) : raw;
  if (!text.trim()) return text;
  for (const [name, regex, opts] of todo) {
    regex.lastIndex = 0;
    let match;
    let line = 1;
    let nextBreak = text.indexOf('\n');
    while ((match = regex.exec(text))) {
      if (!['.dart', '.yaml'].includes(ext) && DART_ONLY_NAMES.has(match[0])) continue;
      // 同一个表达式的命中按位置递增，无需每次从文件首行重新计数。
      while (nextBreak !== -1 && nextBreak < match.index) {
        line += 1;
        nextBreak = text.indexOf('\n', nextBreak + 1);
      }
      (ctx.hits[name] ??= []).push([rel, line, match[0]]);
      if (!opts.includes('m')) break;
    }
  }
  return text;
}

/** 解析所支持的普通文件，同时按生产环境过滤生成代码。 */
function collectFile(ctx, directory, name, rel, codeDocs) {
  const ext = extname(name).toLowerCase();
  if (!CODE_EXTS.has(ext) && !IB_EXTS.has(ext) && !['.xcprivacy', '.entitlements'].includes(ext) &&
      !name.endsWith('Info.plist') && !['package.json', 'app.json', 'pubspec.yaml', 'Podfile', 'project.pbxproj'].includes(name)) return;
  if (isTestPath(rel) || ignored(rel, ctx.ignore_paths) || (GENERATED.test(name) && !APP_CONFIG.test(name))) return;
  const content = readFile(join(directory, name), name === 'project.pbxproj' ? 1_500_000 : MAX_FILE_BYTES);
  if (content === null) return;
  if (name.endsWith('Info.plist') || ['.xcprivacy', '.entitlements'].includes(ext)) {
    let data;
    try { data = parsePlist(content); } catch { return; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const raw = content.subarray(0, 6).toString() === 'bplist' ? '' : content.toString('utf8');
    ctx.files_scanned += 1;
    if (raw) ctx.ignores.set(rel, ignoreMap(raw));
    if (ext === '.xcprivacy') ctx.manifests.push([rel, data]);
    else if (ext === '.entitlements') Object.assign(ctx.entitlements, data);
    else ctx.plists.push([rel, data, raw]);
    return;
  }
  const raw = content.toString('utf8');
  if (CODE_EXTS.has(ext) && raw.length > 20_000 && (raw.length > 400 * raw.split('\n').length || I18N_DIRS.has(basename(directory).toLowerCase()))) return;
  ctx.files_scanned += 1;
  const marks = ignoreMap(raw);
  if (marks.size) ctx.ignores.set(rel, marks);
  if (name === 'package.json') packageDocument(ctx, rel, raw);
  else if (name === 'app.json') appJson(ctx, rel, raw);
  else if (name === 'pubspec.yaml') pubspecDocument(ctx, rel, raw);
  else if (name === 'Podfile') ctx.docs.push({ rel, kind: 'deps', ext: '', text: stripHashComments(raw) });
  else if (name === 'project.pbxproj') pbxproj(ctx, rel, raw);
  else if (IB_EXTS.has(ext)) ctx.ib_docs.push({ rel, kind: 'ib', ext, text: raw });
  else if (APP_CONFIG.test(name)) {
    const text = productionText(raw, ext);
    ctx.expo_dynamic = [rel, text];
    for (const plugin of Object.keys(EXPO_PLUGIN_KEYS)) if (text.includes(plugin)) ctx.expo_plugins.add(plugin);
    if (text.includes('NSPrivacyAccessedAPITypes')) {
      const cats = new Set(Array.from(text.matchAll(/NSPrivacyAccessedAPICategory(\w+)/g), (match) => match[1]));
      ctx.manifests.push([rel, { NSPrivacyAccessedAPITypes: [...cats].sort().map((cat) => ({ NSPrivacyAccessedAPIType: `NSPrivacyAccessedAPICategory${cat}`, NSPrivacyAccessedAPITypeReasons: ['?'] })) }]);
    }
  } else {
    if (NATIVE_EXTS.has(ext) || name === 'Package.swift') ctx.native_markers = true;
    if (ext === '.swift' && /^\s*import\s+SwiftUI\b/m.test(raw)) ctx.swiftui = true;
    const text = scanDocument(ctx, rel, 'code', ext, raw);
    if (text !== null) codeDocs.push({ rel, kind: 'code', ext, text });
  }
}

/** 深度遍历生产目录，拒绝追随符号链接及 Windows junction。 */
function visit(ctx, directory, relDir, codeDocs) {
  const entries = readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
  const directories = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name) || SUFFIXES.some((suffix) => entry.name.endsWith(suffix)) ||
          entry.name === 'scripts' || (!relDir && TOP_DIRS.has(entry.name)) || isTestPath(`${rel}/x`) || ignored(rel, ctx.ignore_paths)) continue;
      if (entry.name.endsWith('.xcodeproj') || entry.name.endsWith('.xcworkspace')) ctx.native_markers = true;
      if (entry.name === 'ios' && !relDir) ctx.has_ios_dir = true;
      directories.push([join(directory, entry.name), rel]);
    } else if (entry.isFile()) collectFile(ctx, directory, entry.name, rel, codeDocs);
  }
  for (const [path, rel] of directories) visit(ctx, path, rel, codeDocs);
}

/** 扫描当前项目的可识别源码与配置，优先保留源码中的命中位置。 */
export function collect(root) {
  const ctx = new Context(root);
  loadConfig(ctx);
  const codeDocs = [];
  visit(ctx, root, '', codeDocs);
  for (const doc of ctx.docs) scanDocument(ctx, doc.rel, doc.kind, doc.ext, doc.text);
  for (const doc of ctx.ib_docs) {
    for (const match of doc.text.matchAll(/\bUIWebView\b|<webView\b/g)) (ctx.hits.uiwebview ??= []).push([doc.rel, lineOf(doc.text, match.index), match[0]]);
  }
  ctx.docs = codeDocs.concat(ctx.docs);
  return ctx;
}

/** 根据实际配置和源码识别受本次扫描覆盖的技术栈。 */
export function detectStacks(ctx) {
  const stacks = [];
  if (ctx.expo || ctx.package_deps.has('expo')) stacks.push('expo');
  if (ctx.package_deps.has('react-native')) stacks.push('react-native');
  if (ctx.has_pubspec_flutter) stacks.push('flutter');
  if (!stacks.length && (ctx.native_markers || ctx.plists.length)) stacks.push(ctx.swiftui ? 'swiftui' : 'ios-native');
  return stacks;
}
