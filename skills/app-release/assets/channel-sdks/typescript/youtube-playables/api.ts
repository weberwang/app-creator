/** YouTube Playables SDK v1 的已使用接口。 */
export interface YoutubePlayablesRuntime {
  readonly IN_PLAYABLES_ENV: boolean;
  readonly SDK_VERSION: string;
  readonly game: {
    firstFrameReady(): void;
    gameReady(): void;
    loadData(): Promise<string>;
    saveData(data: string): Promise<void>;
  };
  readonly system: {
    getLanguage(): Promise<string>;
    isAudioEnabled(): boolean;
    onAudioEnabledChange(callback: (enabled: boolean) => void): () => void;
    onPause(callback: () => void): () => void;
    onResume(callback: () => void): () => void;
  };
  readonly engagement: { sendScore(score: { value: number }): Promise<void> };
  readonly ads: {
    requestInterstitialAd(): Promise<void>;
    requestRewardedAd(rewardId: string): Promise<boolean>;
  };
}

/** 将平台就绪与云存档调用映射到实际游戏状态。 */
export class YoutubePlayablesGame {
  private firstFrameSent = false;
  private loaded = false;

  /** 保存官方运行时和渠道有效性检查。 */
  constructor(private readonly sdk: YoutubePlayablesRuntime, private readonly ready: () => void) {}

  /** 游戏开始渲染时由业务上报首帧。 */
  firstFrameReady(): void {
    this.ready();
    this.sdk.game.firstFrameReady();
    this.firstFrameSent = true;
  }

  /** 游戏真正可交互时由业务上报，并遵守平台首帧先于就绪的要求。 */
  gameReady(): void {
    this.ready();
    if (!this.firstFrameSent) throw new Error('必须先上报首帧');
    this.sdk.game.gameReady();
  }

  /** 返回平台存档原文，读取失败继续向调用者传播。 */
  async loadData(): Promise<string> {
    this.ready();
    const data = await this.sdk.game.loadData();
    this.ready();
    this.loaded = true;
    return data;
  }

  /** 等待读取成功后才允许写入，避免覆盖尚未读取的云端进度。 */
  saveData(data: string): Promise<void> {
    this.ready();
    if (!this.loaded) return Promise.reject(new Error('必须先成功读取云存档'));
    return this.sdk.game.saveData(data);
  }
}

/** 暴露平台语言、音频和暂停恢复，业务持有注销函数并负责执行状态切换。 */
export class YoutubePlayablesSystem {
  /** 保存官方运行时和渠道有效性检查。 */
  constructor(private readonly sdk: YoutubePlayablesRuntime, private readonly ready: () => void) {}
  /** 获取 YouTube 语言设置。 */
  getLanguage(): Promise<string> { this.ready(); return this.sdk.system.getLanguage(); }
  /** 获取 YouTube 当前音频开关。 */
  isAudioEnabled(): boolean { this.ready(); return this.sdk.system.isAudioEnabled(); }
  /** 订阅音频设置，返回官方注销函数。 */
  onAudioEnabledChange(callback: (enabled: boolean) => void): () => void { this.ready(); return this.sdk.system.onAudioEnabledChange(callback); }
  /** 订阅平台暂停通知，返回官方注销函数。 */
  onPause(callback: () => void): () => void { this.ready(); return this.sdk.system.onPause(callback); }
  /** 订阅平台恢复通知，返回官方注销函数。 */
  onResume(callback: () => void): () => void { this.ready(); return this.sdk.system.onResume(callback); }
}

/** 将实际游戏分数提交给平台。 */
export class YoutubePlayablesEngagement {
  /** 保存官方运行时和渠道有效性检查。 */
  constructor(private readonly sdk: YoutubePlayablesRuntime, private readonly ready: () => void) {}
  /** 原样提交平台要求的分数对象。 */
  sendScore(score: { value: number }): Promise<void> { this.ready(); return this.sdk.engagement.sendScore(score); }
}

/** 提供官方广告请求，不将请求成功误认为广告已播放。 */
export class YoutubePlayablesAds {
  /** 保存官方运行时和渠道有效性检查。 */
  constructor(private readonly sdk: YoutubePlayablesRuntime, private readonly ready: () => void) {}
  /** 插屏完成表示请求结束，不提供奖励依据。 */
  requestInterstitialAd(): Promise<void> { this.ready(); return this.sdk.ads.requestInterstitialAd(); }
  /** 仅平台返回 true 时表示满足奖励条件。 */
  requestRewardedAd(rewardId: string): Promise<boolean> { this.ready(); return this.sdk.ads.requestRewardedAd(rewardId); }
}

/** YouTube Playables 的具名渠道能力集合。 */
export class YoutubePlayablesApi {
  readonly game: YoutubePlayablesGame;
  readonly system: YoutubePlayablesSystem;
  readonly engagement: YoutubePlayablesEngagement;
  readonly ads: YoutubePlayablesAds;

  /** 创建包装器，业务决定何时调用平台方法。 */
  constructor(private readonly sdk: YoutubePlayablesRuntime, private readonly ready: () => void) {
    this.game = new YoutubePlayablesGame(sdk, ready);
    this.system = new YoutubePlayablesSystem(sdk, ready);
    this.engagement = new YoutubePlayablesEngagement(sdk, ready);
    this.ads = new YoutubePlayablesAds(sdk, ready);
  }
  /** 读取官方环境标识，供区分宿主和显式本地测试。 */
  get inPlayablesEnvironment(): boolean { this.ready(); return this.sdk.IN_PLAYABLES_ENV; }
  /** 读取已加载的 SDK 版本。 */
  get sdkVersion(): string { this.ready(); return this.sdk.SDK_VERSION; }
}
