import { ChannelBase } from './channel-base';
import type { InitializationOptions } from './contracts';
import { YoutubePlayablesApi, type YoutubePlayablesRuntime } from './youtube-playables/api';

/** 从事先同步加载的 SDK 获取对象，可显式启用本地测试。 */
export interface YoutubePlayablesOptions extends InitializationOptions {
  readonly getYoutubeSdk?: () => object | undefined;
  readonly allowLocalTesting?: boolean;
}

/** 适配已由 HTML 入口加载的 YouTube Playables SDK。 */
export class YoutubePlayablesChannel extends ChannelBase<YoutubePlayablesApi> {
  readonly platform = 'youtube-playables' as const;

  /** 构造时不读取 SDK，也不加载脚本。 */
  constructor(private readonly config: YoutubePlayablesOptions) { super(config); }

  /** 创建与当前渠道生命周期绑定的具名能力。 */
  protected createApi(sdk: object, assertReady: () => void): YoutubePlayablesApi {
    return new YoutubePlayablesApi(sdk as YoutubePlayablesRuntime, assertReady);
  }

  /** 校验真实平台标识；SDK 本地模式须由调用者明确启用。 */
  protected async load(isCurrent: () => boolean): Promise<object> {
    if (!isCurrent()) throw new Error('渠道 SDK 初始化已失效');
    const sdk = this.config.getYoutubeSdk
      ? this.config.getYoutubeSdk()
      : (globalThis as { ytgame?: object }).ytgame;
    if (!sdk || typeof sdk !== 'object') throw new Error('YouTube Playables SDK 不可用');
    const { IN_PLAYABLES_ENV: environment, game, system } = sdk as Partial<YoutubePlayablesRuntime>;
    if (environment !== true && !(environment === false && this.config.allowLocalTesting === true)) {
      throw new Error('YouTube Playables SDK 环境不可用');
    }
    // 平台标识只能确认宿主，关键方法齐备后才允许接线游戏生命周期。
    if (typeof game?.firstFrameReady !== 'function' || typeof game?.gameReady !== 'function' ||
        typeof system?.isAudioEnabled !== 'function' || typeof system?.onAudioEnabledChange !== 'function' ||
        typeof system?.onPause !== 'function' || typeof system?.onResume !== 'function') {
      throw new Error('YouTube Playables SDK 缺少必需接口');
    }
    return sdk;
  }
}
