/** 统一设备区域标签，忽略日历等扩展。设备未返回语言或返回无效值时继续匹配下一项。 */
function localeOf(code) {
  if (typeof code !== 'string' || !code) return;
  try {
    return new Intl.Locale(code.replaceAll('_', '-'));
  } catch {
    return;
  }
}

/** 从已确认的项目清单解析显示语言。由宿主提供设备首选语言和设置中保存的手选值。 */
export function resolveProjectLanguage(project, deviceLanguages, savedLanguage) {
  const { languages, defaultLanguage, allowLanguageSwitch } = project;
  // 手选失效后恢复自动匹配，不把旧偏好猜成另一种区域变体。
  if (allowLanguageSwitch && languages.length > 1 && languages.includes(savedLanguage)) return savedLanguage;
  const supported = languages.map(code => ({ code, locale: localeOf(code) })).filter(item => item.locale);
  for (const code of Array.isArray(deviceLanguages) ? deviceLanguages : [deviceLanguages]) {
    const device = localeOf(code);
    if (!device || device.language === 'und') continue;
    const exact = supported.find(item => item.locale.baseName === device.baseName);
    if (exact) return exact.code;
    // 同语种也可能使用不同文字系统，例如繁体与简体中文不能只按 zh 前缀互换。
    const script = device.maximize().script;
    const matches = supported.filter(({ locale }) => locale.language === device.language && locale.maximize().script === script);
    const generic = matches.find(({ locale }) => !locale.region && locale.script === script)
      ?? matches.find(({ locale }) => locale.baseName === device.language);
    if (generic) return generic.code;
    if (matches.length === 1) return matches[0].code;
  }
  return defaultLanguage;
}
