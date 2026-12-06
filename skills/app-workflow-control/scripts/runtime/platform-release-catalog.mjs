/** 发布目录列出候选能力，工程实际可用性须以项目和目标工具的检查结果为准。 */
const WEB_STACKS = ['unity', 'cocos', 'phaser', 'threejs'];
const MOBILE_STACKS = ['unity', 'cocos', 'flutter', 'expo'];
const DESKTOP_STACKS = ['unity', 'cocos', 'flutter'];

/** 公共材料的可选性由当前平台和产品实际范围决定。 */
const appIcon = { id: 'app-icon', label: '应用图标', kind: 'image', required: false, generate: true };
const startupImage = { id: 'startup-image', label: '引擎启动页图片', kind: 'image', required: false, generate: true };
const screenshots = { id: 'screenshots', label: '游戏或应用截图', kind: 'image', required: false };
const description = { id: 'description', label: '商店介绍', kind: 'text', required: false };
const cover = { id: 'cover', label: '商店封面', kind: 'image', required: false, generate: true };
const listingTitle = { id: 'listing-title', label: '商店标题', kind: 'text', required: true };
const privacyUrl = { id: 'privacy-url', label: '隐私政策网址', kind: 'text', required: true };

/** 字段仅定义输入要求，凭据值不得放入目录或静态配置。 */
const outputDirectory = { id: 'output-directory', label: '导出目录', kind: 'text', required: true };
const targetHost = { id: 'target-host', label: '目标系统或宿主', kind: 'text', required: true };
const packageName = { id: 'package-name', label: '应用包名', kind: 'text', required: true };
const keystore = { id: 'keystore', label: 'Android 签名密钥库', kind: 'file', required: true };
const keystorePassword = { id: 'keystore-password', label: '密钥库密码', kind: 'secret', required: true };
const keyAlias = { id: 'key-alias', label: '签名密钥别名', kind: 'text', required: true };
const keyPassword = { id: 'key-password', label: '签名密钥密码', kind: 'secret', required: true };
/** Apple 自动签名可使用已配置的开发团队，手动签名需要本地文件和凭据。 */
const appleManual = { mode: 'release', field: 'signing-method', values: ['manual', '手动'] };

/** 列表中的默认值表示选择建议，SDK 是否已启用应读取项目实际配置。 */
const optionalSdk = (id, label) => ({ id, label, required: false, defaultEnabled: false });
const requiredSdk = (id, label) => ({ id, label, required: true, defaultEnabled: true });

/** 构建模式声明仅用于展示适用输入，实际产物和工具能力须另行核实。 */
const mode = (label, artifactExtensions, fields = []) => ({
  label, artifactExtensions, fields: [outputDirectory, ...fields],
});

/** 游戏 SDK 能力依据当前产品选择与宿主资格确定。 */
const socialSdk = () => [optionalSdk('login', '账号登录'), optionalSdk('ads', '广告'),
  optionalSdk('payment', '支付'), optionalSdk('sharing', '分享与社交'), optionalSdk('cloud-save', '云存档')];

/** 九个渠道按仓库的渠道接入规范列出，平台规则与目标引擎版本仍需实际核对。 */
export const PLATFORM_RELEASE_CATALOG = [
  {
    id: 'steam', label: 'Steam', description: '桌面分发，按目标系统、AppID 和 depot 确认实际打包路线。',
    reference: 'skills/app-release/references/channel-platforms/steam.md', stacks: DESKTOP_STACKS,
    materials: [appIcon, startupImage, cover, screenshots, description,
      { id: 'steam-build-vdf', label: 'SteamPipe 构建脚本', kind: 'file', required: false }],
    sdks: [optionalSdk('steamworks', 'Steamworks SDK')],
    modes: {
      debug: mode('Debug', ['zip', 'exe', 'x86_64'], [targetHost]),
      release: mode('Release', ['zip', 'exe', 'x86_64'], [targetHost,
        { id: 'steam-app-id', label: 'Steam AppID', kind: 'text', required: true },
        { id: 'steam-depot-id', label: 'Depot ID', kind: 'text', required: true }]),
    },
  },
  {
    id: 'itchio', label: 'itch.io', description: '支持桌面、Android 和 HTML，需按项目实际宿主选择构建。',
    reference: 'skills/app-release/references/channel-platforms/itchio.md',
    stacks: ['unity', 'cocos', 'phaser', 'threejs', 'flutter', 'expo'],
    materials: [appIcon, startupImage, cover, screenshots, description],
    sdks: [],
    modes: {
      debug: mode('Debug', ['zip', 'exe', 'apk'], [targetHost]),
      release: mode('Release', ['zip', 'exe', 'apk'], [targetHost,
        { id: 'itch-project', label: 'itch.io 项目', kind: 'text', required: true },
        { id: 'itch-channel', label: '目标频道', kind: 'text', required: true }]),
    },
  },
  {
    id: 'youtube-playables', label: 'YouTube Playables', description: 'Web 游戏包和平台预览素材。',
    reference: 'skills/app-release/references/channel-platforms/youtube-playables.md',
    stacks: ['unity', 'cocos', 'phaser', 'threejs', 'flutter'],
    materials: [appIcon, startupImage, listingTitle, { ...description, required: true },
      { id: 'genre', label: '游戏类型', kind: 'text', required: true },
      { id: 'developer', label: '开发者信息', kind: 'text', required: true },
      { id: 'publisher', label: '发行商信息', kind: 'text', required: true },
      { id: 'listing-language', label: '标题和描述语言', kind: 'text', required: true },
      { id: 'thumbnail-landscape', label: '横版缩略图（16:9）', kind: 'image', required: true, generate: true },
      { id: 'thumbnail-portrait', label: '竖版缩略图（5:7）', kind: 'image', required: true, generate: true },
      { id: 'thumbnail-square', label: '方形缩略图（1:1）', kind: 'image', required: true, generate: true }],
    sdks: [requiredSdk('playables-sdk', 'Playables SDK、就绪与生命周期'),
      optionalSdk('cloud-save', '云存档'), optionalSdk('score', '成绩上报'),
      optionalSdk('interstitial-ads', '插页广告'), optionalSdk('rewarded-ads', '激励广告')],
    modes: {
      debug: mode('Debug', ['zip'], [{ id: 'web-entry', label: 'Web 入口文件', kind: 'text', required: true }]),
      release: mode('Release', ['zip'], [{ id: 'web-entry', label: 'Web 入口文件', kind: 'text', required: true }]),
    },
  },
  {
    id: 'crazygames', label: 'CrazyGames', description: 'Web 游戏按 Basic 或 Full Launch 的实际条件接入。',
    reference: 'skills/app-release/references/channel-platforms/crazygames.md', stacks: WEB_STACKS,
    materials: [appIcon, startupImage,
      { id: 'cover-landscape', label: '横版封面', kind: 'image', required: true, generate: true },
      { id: 'cover-portrait', label: '竖版封面', kind: 'image', required: true, generate: true },
      { id: 'cover-square', label: '方形封面', kind: 'image', required: true, generate: true },
      { id: 'video-landscape', label: '横版预览视频', kind: 'file', required: true },
      { id: 'video-portrait', label: '竖版预览视频', kind: 'file', required: true }, description],
    sdks: [{ ...optionalSdk('crazygames-sdk', 'CrazyGames SDK（Full Launch 必接）'),
      requiredWhen: { mode: 'release', field: 'launch-stage', values: ['full', 'full launch'] } },
      optionalSdk('ads', '平台广告'), optionalSdk('login', '账号'), optionalSdk('cloud-save', '云存档')],
    modes: {
      debug: mode('Debug', ['zip'], [{ id: 'web-entry', label: 'Web 入口文件', kind: 'text', required: true }]),
      release: mode('Release', ['zip'], [{ id: 'launch-stage', label: '上线阶段（Basic 或 Full）', kind: 'text', required: true },
        { id: 'web-entry', label: 'Web 入口文件', kind: 'text', required: true }]),
    },
  },
  {
    id: 'wechat-minigame', label: '微信小游戏', description: '使用已验证的微信小游戏专用引擎适配路线。',
    reference: 'skills/app-release/references/channel-platforms/wechat-minigame.md', stacks: WEB_STACKS,
    materials: [appIcon, startupImage, cover, screenshots, description],
    sdks: [requiredSdk('wechat-adapter', '小游戏适配与生命周期'), ...socialSdk()],
    modes: {
      debug: mode('Debug', ['zip'], [{ id: 'wechat-app-id', label: '微信 AppID', kind: 'text', required: true }]),
      release: mode('Release', ['zip'], [{ id: 'wechat-app-id', label: '微信 AppID', kind: 'text', required: true }]),
    },
  },
  {
    id: 'douyin-minigame', label: '抖音小游戏', description: '使用已验证的抖音小游戏专用引擎适配路线。',
    reference: 'skills/app-release/references/channel-platforms/douyin-minigame.md', stacks: WEB_STACKS,
    materials: [appIcon, startupImage, cover, screenshots, description],
    sdks: [requiredSdk('douyin-adapter', '小游戏适配与生命周期'), ...socialSdk()],
    modes: {
      debug: mode('Debug', ['zip'], [{ id: 'douyin-app-id', label: '抖音 AppID', kind: 'text', required: true }]),
      release: mode('Release', ['zip'], [{ id: 'douyin-app-id', label: '抖音 AppID', kind: 'text', required: true }]),
    },
  },
  {
    id: 'taptap', label: 'TapTap', description: 'APK、PC、H5 与小游戏按目标宿主分别核对。',
    reference: 'skills/app-release/references/channel-platforms/taptap.md',
    stacks: ['unity', 'cocos', 'phaser', 'threejs', 'flutter', 'expo'],
    materials: [appIcon, startupImage, cover, screenshots, description],
    sdks: [optionalSdk('taptap-login', 'TapTap 登录'), optionalSdk('taptap-compliance', 'TapTap 合规认证'),
      optionalSdk('taptap-ads', 'Dirichlet 广告聚合'), optionalSdk('payment', '支付'),
      optionalSdk('cloud-save', '云存档'), optionalSdk('social', '好友与社交')],
    modes: {
      debug: mode('Debug', ['apk', 'zip'], [targetHost]),
      release: mode('Release', ['apk', 'zip'], [targetHost,
        { id: 'taptap-app-id', label: 'TapTap 应用 ID', kind: 'text', required: true },
        { ...keystore, required: false }, { ...keystorePassword, required: false },
        { ...keyAlias, required: false }, { ...keyPassword, required: false }]),
    },
  },
  {
    id: 'google-play', label: 'Google Play', description: 'Android 商店候选，发布签名依项目和 Play App Signing 配置确定。',
    reference: 'skills/app-release/references/channel-platforms/google-play.md', stacks: MOBILE_STACKS,
    materials: [{ ...appIcon, label: '商店图标（512 × 512 PNG）', required: true }, startupImage, listingTitle,
      { ...cover, label: '精选大图（1024 × 500）', required: true },
      { ...screenshots, required: true }, { ...description, required: true }, privacyUrl,
      { id: 'short-description', label: '简短介绍（最多 80 字符）', kind: 'text', required: true }],
    sdks: [optionalSdk('billing', 'Google Play Billing'), optionalSdk('play-games', 'Play Games'),
      optionalSdk('admob', 'AdMob'), optionalSdk('max', 'AppLovin MAX'),
      optionalSdk('firebase-analytics', 'Firebase Analytics'), optionalSdk('firebase-crashlytics', 'Firebase Crashlytics'),
      optionalSdk('appsflyer', 'AppsFlyer')],
    modes: {
      debug: mode('Debug', ['apk', 'aab'], [packageName]),
      release: mode('Release', ['aab'], [packageName, keystore, keystorePassword, keyAlias, keyPassword]),
    },
  },
  {
    id: 'app-store', label: 'App Store', description: 'Apple 平台商店候选，签名配置按实际构建环境确定。',
    reference: 'skills/app-release/references/channel-platforms/app-store.md', stacks: MOBILE_STACKS,
    materials: [{ ...appIcon, required: true }, startupImage, listingTitle, privacyUrl,
      { ...screenshots, required: true }, { ...description, required: true }],
    sdks: [optionalSdk('storekit', 'StoreKit'), optionalSdk('apple-sign-in', 'Apple 登录'),
      optionalSdk('admob', 'AdMob'), optionalSdk('max', 'AppLovin MAX'),
      optionalSdk('firebase-analytics', 'Firebase Analytics'), optionalSdk('firebase-crashlytics', 'Firebase Crashlytics'),
      optionalSdk('appsflyer', 'AppsFlyer')],
    modes: {
      debug: mode('Debug', ['zip', 'ipa'], [{ id: 'bundle-id', label: 'Bundle ID', kind: 'text', required: true },
        { id: 'team-id', label: '开发团队 ID', kind: 'text', required: false }]),
      release: mode('Release', ['ipa', 'pkg'], [{ id: 'bundle-id', label: 'Bundle ID', kind: 'text', required: true },
        { id: 'team-id', label: '开发团队 ID', kind: 'text', required: true },
        { id: 'signing-method', label: '签名方式（自动或手动）', kind: 'text', required: true, options: ['自动', '手动'] },
        { id: 'certificate', label: '签名证书（手动签名）', kind: 'file', required: false, requiredWhen: appleManual },
        { id: 'certificate-password', label: '证书密码（手动签名）', kind: 'secret', required: false, requiredWhen: appleManual },
        { id: 'provisioning-profile', label: '描述文件（手动签名）', kind: 'file', required: false, requiredWhen: appleManual }]),
    },
  },
];
