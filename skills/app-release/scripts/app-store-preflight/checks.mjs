import { basename } from 'node:path';
import { findLine } from './source-text.mjs';

/** 规则目录保留严重度、依据、问题名称及修复建议。 */
export const RULES = {
  "IOS-PRIV-001": ["CRITICAL", "Apple 5.1.1 / ITMS-91053", "Required Reason API used without a privacy manifest", "Add PrivacyInfo.xcprivacy to the app target (Expo: expo.ios.privacyManifests in app.json) and declare every NSPrivacyAccessedAPIType with an approved reason code."],
  "IOS-PRIV-002": ["CRITICAL", "Apple 5.1.1 / ITMS-91053", "Privacy manifest does not cover a Required Reason API in use", "Add the missing NSPrivacyAccessedAPIType entry and give it at least one approved NSPrivacyAccessedAPITypeReasons code."],
  "IOS-PRIV-003": ["HIGH", "Apple 5.1.2", "Tracking / ads SDK without a complete App Tracking Transparency setup", "Add NSUserTrackingUsageDescription and call ATTrackingManager.requestTrackingAuthorization before the SDK reads the IDFA, or remove the SDK."],
  "IOS-PLIST-001": ["CRITICAL", "Apple 5.1.1", "Camera used without NSCameraUsageDescription", "Add NSCameraUsageDescription to Info.plist (Expo: ios.infoPlist or the camera config plugin) with a sentence that says what the camera is used for."],
  "IOS-PLIST-002": ["CRITICAL", "Apple 5.1.1", "Photo library used without a usage description", "Add NSPhotoLibraryUsageDescription (read) or NSPhotoLibraryAddUsageDescription (save only), or switch to PHPickerViewController, which needs no permission."],
  "IOS-PLIST-003": ["CRITICAL", "Apple 5.1.1", "Location used without NSLocationWhenInUseUsageDescription", "Add NSLocationWhenInUseUsageDescription explaining why the app needs the user's location."],
  "IOS-PLIST-004": ["HIGH", "Apple 5.1.1", "Protected resource used without its usage description", "Add the matching NS*UsageDescription key with a concrete, user-facing reason."],
  "IOS-PLIST-005": ["HIGH", "Apple 5.1.1", "Usage description is empty, a placeholder, or too vague", "Rewrite the string as a full sentence that tells the user what the data is used for."],
  "IOS-PLIST-006": ["HIGH", "Export Compliance", "ITSAppUsesNonExemptEncryption is not declared", "Set ITSAppUsesNonExemptEncryption in Info.plist (Expo: ios.config.usesNonExemptEncryption) so every upload does not stall on the export compliance question."],
  "IOS-PLIST-007": ["HIGH", "Apple 2.5 / ATS", "App Transport Security is disabled globally", "Remove NSAllowsArbitraryLoads and add NSExceptionDomains entries only for hosts that need them."],
  "IOS-PLIST-008": ["CRITICAL", "Apple 2.5.1 / ITMS-90809", "Deprecated UIWebView referenced", "Replace UIWebView with WKWebView (and update any dependency that still links it)."],
  "IOS-PLIST-009": ["WARN", "Apple 2.4.1", "No launch screen configured", "Add UILaunchScreen or UILaunchStoryboardName so the app runs full screen on current devices."],
  "IOS-AUTH-001": ["CRITICAL", "Apple 4.8", "Third-party social login without Sign in with Apple", "Offer Sign in with Apple (or another login that meets the 4.8 privacy requirements) next to the third-party login."],
  "IOS-AUTH-002": ["CRITICAL", "Apple 5.1.1(v)", "Account creation without in-app account deletion", "Add an in-app flow that lets the user delete the account and its data, not just sign out."],
  "IOS-AI-001": ["HIGH", "Apple 5.1.1(i) / 5.1.2(i)", "Data sent to an external AI provider without disclosure or consent", "Tell the user which AI provider receives their data and collect consent before the first request; mention it in the privacy policy as well."],
  "IOS-AI-002": ["WARN", "Apple 1.2", "User-generated or AI-generated content without moderation tools", "Add a way to report content, block abusive users, and filter objectionable material."],
  "IOS-IAP-001": ["CRITICAL", "Apple 3.1.1", "In-app purchases without a Restore Purchases flow", "Add a visible Restore Purchases button that calls AppStore.sync() / restorePurchases()."],
  "IOS-IAP-002": ["HIGH", "Apple 3.1.2", "Subscription paywall without Terms of Use and Privacy Policy links", "Link the Terms of Use (EULA) and the Privacy Policy from the paywall itself."],
  "IOS-IAP-003": ["HIGH", "Apple 3.1.1", "External payment SDK without StoreKit in-app purchase", "Sell digital goods and subscriptions through In-App Purchase. Physical goods and services used outside the app may keep the external processor: silence this rule if that is your case."],
  "IOS-BUILD-001": ["CRITICAL", "Apple 2.1", "Development host hardcoded in production code", "Point the release build at the production endpoint; keep local hosts behind #if DEBUG / __DEV__."],
  "IOS-BUILD-002": ["CRITICAL", "Apple 2.1 / Security", "Live API secret hardcoded in client code", "Revoke the key now, then move the call behind your own backend. Anything in the app binary is public."],
  "IOS-BUILD-003": ["HIGH", "Apple 2.1", "Placeholder content or auth / paywall bypass in production code", "Remove the placeholder or bypass, or wrap it in #if DEBUG / __DEV__ so it never ships."],
  "IOS-BUILD-004": ["HIGH", "Apple 2.5.1", "Private API usage", "Replace the private selector or class with a public API."],
  "IOS-BUILD-005": ["HIGH", "Apple 2.1 / ATS", "Insecure http:// URL in production code", "Use https://. App Transport Security blocks plain HTTP unless the host is explicitly excepted."],
  "IOS-META-001": ["HIGH", "Apple 2.3", "Store metadata problem", "Fix the metadata field before uploading it to App Store Connect."],
  "IOS-META-002": ["WARN", "Apple 2.1", "Login flow detected: App Review needs a working demo account", "Put a demo username and password plus step-by-step review notes in App Store Connect (App Review Information)."],
};

const REQUIRED_REASON_TYPES = ['UserDefaults', 'FileTimestamp', 'SystemBootTime', 'DiskSpace', 'ActiveKeyboards'];
const REQUIRED_REASON_PREFIX = 'NSPrivacyAccessedAPICategory';
const PERMISSIONS = [
  ['p_microphone', 'Microphone', ['NSMicrophoneUsageDescription']],
  ['p_speech', 'Speech recognition', ['NSSpeechRecognitionUsageDescription']],
  ['p_contacts', 'Contacts', ['NSContactsUsageDescription']],
  ['p_bluetooth', 'Bluetooth', ['NSBluetoothAlwaysUsageDescription', 'NSBluetoothPeripheralUsageDescription']],
  ['p_faceid', 'Face ID', ['NSFaceIDUsageDescription']],
  ['p_health', 'HealthKit', ['NSHealthShareUsageDescription', 'NSHealthUpdateUsageDescription']],
  ['p_calendar', 'Calendar', ['NSCalendarsUsageDescription', 'NSCalendarsFullAccessUsageDescription',
    'NSCalendarsWriteOnlyAccessUsageDescription', 'NSRemindersUsageDescription', 'NSRemindersFullAccessUsageDescription']],
];

/** 判断隐私清单中的受限 API 声明是否覆盖实际用法。 */
function checkPrivacy(ctx, emit) {
  const used = new Map();
  for (const category of REQUIRED_REASON_TYPES) {
    const hit = ctx.first(`rr_${category}`) || ctx.first(`rr_${category}_c`);
    if (hit) used.set(category, hit);
  }
  const declared = new Set();
  const empty = [];
  let hasTypes = false;
  for (const [file, manifest] of ctx.manifests) {
    const types = manifest.NSPrivacyAccessedAPITypes;
    if (!Array.isArray(types)) continue;
    hasTypes = true;
    for (const entry of types) {
      if (!entry || typeof entry !== 'object') continue;
      const category = String(entry.NSPrivacyAccessedAPIType || '');
      if (!category) continue;
      declared.add(category);
      if (!entry.NSPrivacyAccessedAPITypeReasons?.length) empty.push([file, category]);
    }
  }
  if (used.size && !ctx.manifests.length) {
    const [file, line, text] = [...used.values()].sort((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1])[0];
    const names = [...used.keys()].map((category) => REQUIRED_REASON_PREFIX + category).join(', ');
    emit('IOS-PRIV-001', file, line, `The app calls Required Reason APIs (${names}) but ships no PrivacyInfo.xcprivacy. First use: \`${text.trim()}\`.`);
  } else {
    for (const [category, [file, line, text]] of used) {
      if (!declared.has(REQUIRED_REASON_PREFIX + category)) {
        emit('IOS-PRIV-002', file, line, `\`${text.trim()}\` needs ${REQUIRED_REASON_PREFIX}${category} in the privacy manifest${hasTypes ? '' : ' (it has no NSPrivacyAccessedAPITypes)'}.`);
      }
    }
  }
  for (const [file, category] of empty) {
    emit('IOS-PRIV-002', file, 1, `${category} is declared with an empty NSPrivacyAccessedAPITypeReasons array.`);
  }
  const tracking = ctx.first('tracking');
  if (tracking) {
    const missing = [];
    if (!ctx.hasKey('NSUserTrackingUsageDescription')) missing.push('NSUserTrackingUsageDescription');
    if (!ctx.first('m_att')) missing.push('an ATT requestTrackingAuthorization call');
    if (missing.length) emit('IOS-PRIV-003', tracking[0], tracking[1], `Tracking SDK \`${tracking[2].trim()}\` is present, but the project lacks ${missing.join(' and ')}.`);
  }
}

/** 对照代码调用、用途说明及 Expo 配置插件识别权限缺口。 */
function checkPermissions(ctx, emit) {
  let camera = ctx.first('camera');
  if (!camera) {
    const cameraFiles = new Set((ctx.hits.picker_camera || []).map(([file]) => file));
    camera = (ctx.hits.picker || []).find(([file]) => cameraFiles.has(file));
  }
  if (camera && !ctx.hasKey('NSCameraUsageDescription')) {
    emit('IOS-PLIST-001', camera[0], camera[1], `\`${camera[2].trim()}\` accesses the camera; the app will crash on first access and be rejected without NSCameraUsageDescription.`);
  }
  const photos = ctx.first('photos');
  if (photos && !ctx.hasKey('NSPhotoLibraryUsageDescription', 'NSPhotoLibraryAddUsageDescription')) {
    emit('IOS-PLIST-002', photos[0], photos[1], `\`${photos[2].trim()}\` touches the photo library, but neither NSPhotoLibraryUsageDescription nor NSPhotoLibraryAddUsageDescription is set.`);
  }
  const location = ctx.first('location');
  if (location && !ctx.hasKey('NSLocationWhenInUseUsageDescription')) {
    emit('IOS-PLIST-003', location[0], location[1], `\`${location[2].trim()}\` requests location, but NSLocationWhenInUseUsageDescription is missing.`);
  }
  for (const [signal, label, keys] of PERMISSIONS) {
    const hit = ctx.first(signal);
    if (hit && !ctx.hasKey(...keys)) {
      emit('IOS-PLIST-004', hit[0], hit[1], `\`${hit[2].trim()}\` needs ${keys.join(' or ')}, which is not set.`, `${label} used without ${keys[0]}`);
    }
  }
  const placeholder = /\b(?:todo|tbd|fixme|placeholder|lorem ipsum)\b|^\s*(?:test|testing|xxx+|n\/?a|description|usage description|change ?me)\s*\.?\s*$/i;
  for (const [key, value, file, line] of ctx.plistEntries()) {
    if (!key.startsWith('NS') || !key.endsWith('UsageDescription') || typeof value !== 'string') continue;
    const text = value.trim();
    let reason;
    if (!text) reason = 'is empty';
    else if (placeholder.test(text)) reason = `looks like a placeholder ("${text.slice(0, 40)}")`;
    else if (text.length < 16) reason = `is too short to explain the purpose ("${text}")`;
    if (reason) emit('IOS-PLIST-005', file, line, `${key} ${reason}.`);
  }
}

/** 只把应用自己的 Info.plist 作为导出合规和启动屏判断依据。 */
function mainPlists(ctx) {
  return ctx.plists.filter(([file, data]) => !('NSExtension' in data) && !('NSExtensionPointIdentifier' in data)
    && !['FMWK', 'BNDL', 'XPC!'].includes(data.CFBundlePackageType)
    && (basename(file) === 'Info.plist' || file.endsWith('-Info.plist')));
}

/** 检查 Info.plist、Expo 配置及原生构建设置。 */
function checkPlist(ctx, emit) {
  const main = mainPlists(ctx);
  const hasExpo = ctx.expo != null || ctx.expo_dynamic != null;
  const declared = ctx.hasKey('ITSAppUsesNonExemptEncryption')
    || ctx.expo?.ios?.config?.usesNonExemptEncryption != null
    || (ctx.expo_dynamic && ctx.expo_dynamic[1].includes('usesNonExemptEncryption'));
  if (!declared) {
    const where = main[0]?.[0] || (ctx.expo != null && ctx.expo_rel) || ctx.expo_dynamic?.[0]
      || (Object.keys(ctx.pbx_keys || {}).length && ctx.pbx_rel);
    if (where) emit('IOS-PLIST-006', where, 1, 'ITSAppUsesNonExemptEncryption is missing, so App Store Connect asks the export compliance question on every build and the build waits in "Missing Compliance".');
  }
  for (const [key, value, file, line] of ctx.plistEntries()) {
    if (key !== 'NSAppTransportSecurity' || value?.NSAllowsArbitraryLoads !== true) continue;
    const raw = ctx.plists.find(([path]) => path === file)?.[2] || (file === ctx.expo_rel ? ctx._raw_expo : '');
    emit('IOS-PLIST-007', file, raw ? findLine(raw, 'NSAllowsArbitraryLoads') : line,
      'NSAllowsArbitraryLoads is true: every connection may use plain HTTP, which App Review asks you to justify.');
  }
  if (ctx.expo_dynamic && /NSAllowsArbitraryLoads["']?\s*:\s*true/.test(ctx.expo_dynamic[1])) {
    emit('IOS-PLIST-007', ctx.expo_dynamic[0], findLine(ctx.expo_dynamic[1], 'NSAllowsArbitraryLoads'), 'NSAllowsArbitraryLoads is true in the Expo config.');
  }
  for (const [file, line] of ctx.hits.uiwebview || []) {
    emit('IOS-PLIST-008', file, line, 'UIWebView is referenced here; App Store Connect rejects binaries that contain it.');
  }
  if (main.length && !hasExpo && !ctx.hasKey('UILaunchStoryboardName', 'UILaunchScreen')) {
    emit('IOS-PLIST-009', main[0][0], 1, 'Neither UILaunchStoryboardName nor UILaunchScreen is set; the app runs letterboxed on modern screens.');
  }
}

/** 核对账号、第三方 AI、用户内容和审核演示入口。 */
function checkAccounts(ctx, emit) {
  const siwa = ctx.first('m_siwa') || Object.hasOwn(ctx.entitlements || {}, 'com.apple.developer.applesignin')
    || ctx.expo?.ios?.usesAppleSignIn === true;
  const checks = [
    ['social_login', 'IOS-AUTH-001', siwa, (hit) => `\`${hit}\` offers a third-party login, but no Sign in with Apple code was found.`],
    ['signup', 'IOS-AUTH-002', ctx.first('m_delete'), (hit) => `\`${hit}\` creates accounts, but nothing in the app deletes one.`],
    ['ai_provider', 'IOS-AI-001', ctx.first('m_ai_consent'), (hit) => `\`${hit}\` sends user content to a third-party AI service; no disclosure or consent handling was found in the app.`],
    ['ugc', 'IOS-AI-002', ctx.first('m_moderation'), (hit) => `\`${hit}\` produces user- or AI-generated content, but no report / block / moderation code was found.`],
    ['login', 'IOS-META-002', ctx.has_demo_account, (hit) => `\`${hit}\` gates content behind sign-in. Reviewers reject builds they cannot log in to.`],
  ];
  for (const [signal, rule, satisfied, message] of checks) {
    const hit = ctx.first(signal);
    if (hit && !satisfied) emit(rule, hit[0], hit[1], message(hit[2].trim()));
  }
}

/** 根据应用内购买信号核对恢复购买、条款及支付实现。 */
function checkIap(ctx, emit) {
  const purchase = ctx.first('iap_purchase');
  if (purchase && !ctx.first('m_restore')) emit('IOS-IAP-001', purchase[0], purchase[1], `\`${purchase[2].trim()}\` sells in-app purchases, but no restore call was found.`);
  const paywall = ctx.first('paywall');
  if (paywall) {
    const missing = [['Terms of Use', 'm_terms'], ['Privacy Policy', 'm_privacy']]
      .filter(([, signal]) => !ctx.first(signal)).map(([label]) => label);
    if (missing.length) emit('IOS-IAP-002', paywall[0], paywall[1], `\`${paywall[2].trim()}\` shows a subscription offer, but no ${missing.join(' or ')} link was found in the app.`);
  }
  const payment = ctx.first('ext_payment');
  if (payment && !ctx.first('m_iap')) emit('IOS-IAP-003', payment[0], payment[1], `\`${payment[2].trim()}\` takes payment outside StoreKit and the app has no In-App Purchase code.`);
}

/** 判断本机地址是否仅作为提示、日志或运行时地址比较出现。 */
function benignDevHost(host, source, previous) {
  if (!/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host)) return false;
  const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hint = new RegExp(`\\b(?:placeholder|hintText|helperText)\\s*[:=][^"'\x60,;\\n]{0,40}(["'\x60])(?:(?!\\1).)*?${escaped}|<code\\b[^>]*>[^<]*?${escaped}`, 'i');
  const log = new RegExp(`^\\s*(?:console\\.(?:log|info|warn|error|debug)|print|println|debugPrint|NSLog|os_log|(?:\\w+\\.)?(?:log|logger|Logger)\\.\\w+)\\s*\\([^()]*?${escaped}`);
  if (hint.test(source) || log.test(source)) return true;
  const runtimeHost = String.raw`(?:\blocation\??\.(?:host|hostname|origin)|\bUri\.base\.(?:host|origin))`;
  const literal = String.raw`["'\x60](?:(?:https?|wss?|capacitor|ionic):\/\/)?(?:localhost|127\.0\.0\.1)`;
  const compare = new RegExp(`${runtimeHost}\\s*(?:[!=]==?\\s*|\\??\\.(?:startsWith|endsWith|includes|contains)\\(\\s*)${literal}`);
  const guard = new RegExp(`${runtimeHost}\\s*(?:===?\\s*|\\??\\.(?:startsWith|endsWith|includes|contains)\\(\\s*)${literal}`);
  const fallback = new RegExp(String.raw`\blocation\??\.origin\s*(?:\|\||\?\?)\s*` + literal);
  return compare.test(source) || fallback.test(source) || guard.test(previous)
    || /\blocation\??\.origin\s*(?:\|\||\?\?)\s*$/.test(previous);
}

/** 仅保留协议和主机，避免把可能存在的 URL 凭据写入报告。 */
function safeUrl(text) {
  try {
    const url = new URL(text);
    return `${url.protocol}//${url.host}`;
  } catch {
    return '[地址已隐藏]';
  }
}

/** 核对发布代码中的测试地址、密钥、占位项和受限 API。 */
function checkBuild(ctx, emit) {
  const docs = new Map(ctx.docs.map((doc) => [doc.rel, doc.text]));
  const cachedLines = new Map();
  /** 仅拆分已命中文件，避免为未命中的大项目源码分配整份行数组。 */
  function textAt(file, line) {
    if (!cachedLines.has(file)) cachedLines.set(file, (docs.get(file) ?? '').split('\n'));
    return cachedLines.get(file)[line - 1] ?? '';
  }
  for (const [file, line, text] of ctx.hits.dev_host || []) {
    if (benignDevHost(text, textAt(file, line), textAt(file, line - 1))) continue;
    emit('IOS-BUILD-001', file, line, `Development host \`${text}\` is reachable only from your machine; the reviewer will see a broken app.`);
  }
  for (const [file, line, text] of ctx.hits.secret || []) {
    const tail = text.split('-').at(-1).split('_').at(-1);
    if (/your|example|placeholder|xxxx|sample|dummy|redacted|0000000/i.test(text) || new Set(tail).size < 6) continue;
    // 密钥命中只报告位置，任何前缀和原文都不写入证据。
    emit('IOS-BUILD-002', file, line, '扫描器标记了疑似生产密钥，请按位置核对。');
  }
  for (const [file, line, text] of ctx.hits.placeholder || []) {
    emit('IOS-BUILD-003', file, line, `Placeholder text "${text}" would be visible to reviewers.`);
  }
  for (const [file, line, text] of ctx.hits.bypass || []) {
    const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`${escaped}\\s*(?::\\s*\\w+\\s*)?[:=]\\s*(?:false|NO|__DEV__|kDebugMode)\\b`).test(textAt(file, line))) continue;
    emit('IOS-BUILD-003', file, line, `Bypass flag \`${text}\` is compiled into the release build.`);
  }
  for (const [file, line, text] of ctx.hits.private_api || []) {
    emit('IOS-BUILD-004', file, line, `\`${text}\` reaches a private API; automated checks flag these symbols.`);
  }
  const allowed = /^(?:localhost|127\.0\.0\.1|10\.0\.2\.2|0\.0\.0\.0|(?:[\w-]+\.)*apple\.com|(?:[\w-]+\.)*w3\.org|schemas\.[\w.-]+|ns\.adobe\.com|purl\.org|xml\.org|(?:www\.)?example\.(?:com|org|net)|json-schema\.org|[\w.-]+\.ngrok(?:-free)?\.(?:io|app|dev)|[\w.-]+\.local|(?:www\.)?opengis\.net|search\.yahoo\.com|(?:www\.)?itunes\.com|(?:www\.)?rssboard\.org|a9\.com|wellformedweb\.org|backend\.userland\.com|web\.resource\.org|creativecommons\.org|dublincore\.org|xmlns\.com|ogp\.me|schema\.org|(?:www\.)?sitemaps\.org)$/i;
  for (const [file, line, text] of ctx.hits.http_url || []) {
    const host = text.slice(7).replace(/\.+$/, '');
    if (allowed.test(host) || !host.includes('.')) continue;
    const source = textAt(file, line);
    if (/xmlns|xml_?namespace/i.test(source) || /xmlns|xml_?namespace/i.test(basename(file))) continue;
    if (/^(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2})$/.test(host) && /hint|placeholder|prompt|example/i.test(source)) continue;
    emit('IOS-BUILD-005', file, line, `Plain HTTP request target \`${safeUrl(text)}\`.`);
  }
}

/** 按原规则顺序执行静态检查，去重和结果汇总由调用方负责。 */
export function runChecks(ctx, emit) {
  checkPrivacy(ctx, emit);
  checkPermissions(ctx, emit);
  checkPlist(ctx, emit);
  checkAccounts(ctx, emit);
  checkIap(ctx, emit);
  checkBuild(ctx, emit);
}
