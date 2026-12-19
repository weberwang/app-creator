import type { CrazyAdCallbacks, CrazyAdType, CrazyGamesError, CrazyGamesRuntime, ReadyCheck, RewardedAdResult, RewardedAdTrigger } from './types';
import { claimFullscreen } from '../fullscreen-ad';

/** CrazyGames 广告 SDK 的具名方法及激励结果处理。 */
export class CrazyGamesAd {
  /** 注入已选择且完成初始化的官方 SDK。 */
  constructor(private readonly sdk: CrazyGamesRuntime, private readonly ready: ReadyCheck) {}
  /** 具名请求也须与激励快捷入口互斥。冲突只返回本次错误，不排队。 */
  requestAd(type: CrazyAdType, callbacks?: CrazyAdCallbacks): void {
    this.ready();
    const release = claimFullscreen(this.sdk);
    if (!release) {
      callbacks?.adError?.({ code: 'requestInProgress', message: '已有全屏广告' });
      return;
    }
    let settled = false;
    /** 只转发首个终态，迟到的回调不能重复触发业务续玩。 */
    const finish = (notify: () => void): void => {
      if (settled) return;
      settled = true;
      release();
      notify();
    };
    try {
      this.sdk.ad.requestAd(type, {
        adStarted: () => { if (!settled) callbacks?.adStarted?.(); },
        adFinished: () => finish(() => callbacks?.adFinished?.()),
        adError: (error) => finish(() => callbacks?.adError?.(error)),
      });
    } catch (error) {
      settled = true;
      release();
      throw error;
    }
  }
  /** 按 SDK 实际结果检查广告拦截器。 */
  hasAdblock(): Promise<boolean> { this.ready(); return this.sdk.ad.hasAdblock(); }
  /** 同步返回请求状态，不等待广告加载或播放；已发起的请求另由平台回调结算。 */
  showRewardedAd(onStarted?: () => void): RewardedAdTrigger {
    try { this.ready(); } catch { return { status: 'not-ready' }; }
    const release = claimFullscreen(this.sdk);
    if (!release) return { status: 'busy' };
    // Promise 执行器同步运行，能在返回前区分请求抛错和平台的正常回调。
    let failure: RewardedAdTrigger | undefined;
    const outcome = new Promise<RewardedAdResult>((resolve) => {
      let settled = false;
      let started = false;
      let startHandlerFailed = false;
      let onStartedError: unknown;
      /** 已受理的广告即使场景退出也只结算首次终态，只有平台完成回调才允许发奖。 */
      const finish = (result: RewardedAdResult): void => {
        if (settled) return;
        settled = true;
        release();
        resolve(startHandlerFailed ? { ...result, onStartedError } : result);
      };
      try {
        this.sdk.ad.requestAd('rewarded', {
          /** SDK 可能重复通知开始，业务暂停只执行一次。 */
          adStarted: () => {
            if (settled || started) return;
            started = true;
            // 业务暂停回调发生异常时，仍需接收平台最终完成或失败结果。
            try { onStarted?.(); } catch (error) { startHandlerFailed = true; onStartedError = error; }
          },
          /** 仅平台完成通知可以确认观看完成。 */
          adFinished: () => finish({ status: 'completed' }),
          /** 保留平台错误，区分广告禁用和请求失败。 */
          adError: (error: CrazyGamesError) => finish({ status: error?.code === 'adsDisabled' ? 'unsupported' : 'error', error }),
        });
      } catch (error) {
        // 同步终态优先于随后抛出的异常，避免覆盖已确认的结果或释放下一次请求。
        if (settled) return;
        failure = { status: 'error', error };
        finish(failure);
      }
    });
    return failure ?? { status: 'started', outcome };
  }
}
