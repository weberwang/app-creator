import { WechatPlatformApi } from './platform.generated';
import { claimFullscreen, guardFullscreenHandle } from '../fullscreen-ad';
import type { Wechat } from './types.generated';

export type { Wechat } from './types.generated';

/** 登录凭证只用于可信服务端换取会话，不代表客户端已经完成身份认证。 */
export type WechatLoginResult = { status: 'code_acquired'; code: string } | { status: 'error'; error: unknown };
/** 激励广告只有明确完整观看才返回 completed。 */
export type WechatRewardedAdResult = { status: 'completed' | 'dismissed' } | { status: 'error'; error: unknown };
/** 点击同步返回是否已提交展示，只有受理的请求才有后续结算。 */
export type WechatRewardedAdTrigger =
  | { status: 'started'; outcome: Promise<WechatRewardedAdResult> }
  | { status: 'not-ready' | 'busy' | 'unsupported' }
  | { status: 'error'; error: unknown };

/** 每个广告位最多缓存一个对象，已展示的对象由原结算所有者持有至结束。 */
interface RewardSlot {
  options: Wechat.CreateRewardedVideoAdOption;
  ad: Wechat.RewardedVideoAd;
  loading: Promise<void>;
  ready: boolean;
  settle?: (result: WechatRewardedAdResult) => void;
  fail: (error: unknown) => void;
}

/** 相同广告位的实例模式与分享设置也须匹配，避免在不同业务配置间串用。 */
function matchesRewardOptions(slot: RewardSlot, options: Wechat.CreateRewardedVideoAdOption): boolean {
  return !!slot.options.multiton === !!options.multiton
    && !!slot.options.disableFallbackSharePage === !!options.disableFallbackSharePage;
}
/** 支付成功仅表示客户端流程完成，权益必须由服务端核验。 */
export type WechatPaymentResult = { status: 'client_completed'; requiresVerification: true; receipt: unknown } | { status: 'cancelled' | 'error' | 'unsupported'; error: unknown };
/** 业务提交支付时不自行注入第二套成功或失败回调。 */
export type WechatMidasRequest = Omit<Wechat.RequestMidasPaymentOption, 'success' | 'fail' | 'complete'>;
/** 已签名支付原串原样传递，不能在客户端重新序列化。 */
export type WechatGameItemRequest = Omit<Wechat.RequestMidasPaymentGameItemOption, 'success' | 'fail' | 'complete'>;

/** 官方虚拟支付的签名参数；模式和资格由项目按实际渠道开通配置确定。 */
export interface WechatVirtualPaymentRequest { mode: string; paySig: string; signData: string; signature: string }
/** 虚拟支付回调保留平台提供的错误码，不合并各支付接口的码表。 */
export interface WechatVirtualPaymentError { errMsg: string; errCode?: number; errno?: number; [key: string]: unknown }
/** 未被 3.8.22 小游戏类型包声明的官方虚拟支付，按真实宿主提供能力核实。 */
export interface WechatVirtualPaymentOptions extends WechatVirtualPaymentRequest {
  success?: (receipt: Record<string, unknown>) => void;
  fail?: (error: WechatVirtualPaymentError) => void;
  complete?: (result: Record<string, unknown>) => void;
}
/** 仅补充已由官方 Unity 绑定确认的专属接口，不增加基础 API。 */
interface VirtualPaymentRuntime extends Wechat.Runtime { requestVirtualPayment?: (options: WechatVirtualPaymentOptions) => void }

/** 微信渠道具名接口及可直接复用的登录、激励广告与支付处理。 */
export class WechatApi extends WechatPlatformApi {
  private readonly rewardSlots = new Map<string, RewardSlot>();

  /** 直接使用具名插页句柄时也与激励视频共用宿主展示位。 */
  override createInterstitialAd(...args: [options: Wechat.CreateInterstitialAdOption]) {
    return guardFullscreenHandle(this.runtime, super.createInterstitialAd(...args), this.assertReady);
  }

  /** 直接使用具名激励句柄时必须遵守同一互斥规则。 */
  override createRewardedVideoAd(...args: [options: Wechat.CreateRewardedVideoAdOption]) {
    return guardFullscreenHandle(this.runtime, super.createRewardedVideoAd(...args), this.assertReady);
  }

  /** 使用官方登录回调取得短期 code，失败不伪造游客身份或服务器会话。 */
  loginCredential(timeout?: number): Promise<WechatLoginResult> {
    this.assertReady();
    return new Promise((resolve) => {
      try {
        this.runtime.login({ timeout,
          success: (result) => resolve(result.code ? { status: 'code_acquired', code: result.code } : { status: 'error', error: new Error('微信登录没有返回凭证') }),
          fail: (error) => resolve({ status: 'error', error }),
        });
      } catch (error) { resolve({ status: 'error', error }); }
    });
  }

  /** 在后台准备一次性广告。加载结束只更新缓存，不保存点击意图或自动展示。 */
  async preloadRewardedAd(options: Wechat.CreateRewardedVideoAdOption): Promise<void> {
    this.assertReady();
    const { adUnitId } = options;
    const existing = this.rewardSlots.get(adUnitId);
    if (existing) {
      if (!matchesRewardOptions(existing, options)) throw new Error('广告位配置已变化，请先释放旧缓存');
      if (existing.settle) throw new Error('当前广告位仍在展示');
      return existing.loading;
    }
    const ad = this.runtime.createRewardedVideoAd({ ...options });
    let loaded!: () => void;
    let rejected!: (error: unknown) => void;
    const loading = new Promise<void>((resolve, reject) => { loaded = resolve; rejected = reject; });
    const slot: RewardSlot = { options: { ...options }, ad, loading, ready: false, fail };
    this.rewardSlots.set(adUnitId, slot);

    /** 同一个实例只处理首次终态。先撤销占用，再清理监听，防止销毁时重入。 */
    const finish = (result: WechatRewardedAdResult): void => {
      if (this.rewardSlots.get(adUnitId) !== slot) return;
      this.rewardSlots.delete(adUnitId);
      for (const cleanup of [() => ad.offClose(onClose), () => ad.offError(fail), () => ad.destroy()]) {
        try { cleanup(); } catch {}
      }
      if (slot.settle) slot.settle(result);
      else if (result.status === 'error') rejected(result.error);
    };
    /** 未触发展示时的关闭事件不能为本次或以后的请求提供奖励。 */
    const onClose = (event: Wechat.RewardedVideoAdOnCloseListenerResult): void => {
      if (!slot.settle || typeof event?.isEnded !== 'boolean') fail(new Error('广告关闭缺少有效展示或完成标记'));
      else finish({ status: event.isEnded ? 'completed' : 'dismissed' });
    };
    /** SDK 错误和预加载取消共用清理路径，迟到的加载结果不能复活缓存。 */
    function fail(error: unknown): void { finish({ status: 'error', error }); }

    try {
      ad.onClose(onClose);
      if (this.rewardSlots.get(adUnitId) === slot) ad.onError(fail);
      if (this.rewardSlots.get(adUnitId) === slot) {
        void ad.load().then(() => {
          if (this.rewardSlots.get(adUnitId) !== slot) return;
          slot.ready = true;
          loaded();
        }, fail);
      }
    } catch (error) { fail(error); }
    return loading;
  }

  /** 只消费点击当下同配置的已加载对象，未就绪立即结束，下一次须重新主动触发。 */
  showRewardedAd(options: Wechat.CreateRewardedVideoAdOption): WechatRewardedAdTrigger {
    try { this.assertReady(); } catch { return { status: 'not-ready' }; }
    if (typeof this.runtime.createRewardedVideoAd !== 'function') return { status: 'unsupported' };
    const slot = this.rewardSlots.get(options.adUnitId);
    if (slot?.settle) return { status: 'busy' };
    if (!slot?.ready || !matchesRewardOptions(slot, options)) return { status: 'not-ready' };
    const release = claimFullscreen(this.runtime);
    if (!release) return { status: 'busy' };

    // 宿主可能在 show 内同步关闭，必须在调用前锁定唯一结算对象。
    slot.ready = false;
    const outcome = new Promise<WechatRewardedAdResult>((resolve) => {
      slot.settle = (result) => { release(); resolve(result); };
    });
    try { void Promise.resolve(slot.ad.show()).catch(slot.fail); }
    catch (error) {
      if (this.rewardSlots.get(options.adUnitId) === slot) {
        slot.fail(error);
        return { status: 'error', error };
      }
    }
    return { status: 'started', outcome };
  }

  /** 离开渠道时仅清理准备中的请求和未展示缓存，保留已受理展示的结算。 */
  releaseRewardedAds(): void {
    for (const slot of [...this.rewardSlots.values()]) {
      if (!slot.settle) slot.fail(new Error('已释放激励广告缓存'));
    }
  }

  /** 发起米大师游戏币支付，客户端结果只交给已有订单服务继续核验。 */
  payMidas(options: WechatMidasRequest): Promise<WechatPaymentResult> {
    this.assertReady();
    if (typeof this.runtime.requestMidasPayment !== 'function') return Promise.resolve({ status: 'unsupported', error: new Error('当前宿主没有米大师支付接口') });
    return new Promise((resolve) => {
      try {
        this.runtime.requestMidasPayment({ ...options,
          success: (receipt) => resolve({ status: 'client_completed', requiresVerification: true, receipt }),
          fail: (error) => resolve({ status: error.errCode === 1 ? 'cancelled' : 'error', error }),
        });
      } catch (error) { resolve({ status: 'error', error }); }
    });
  }

  /** 发起游戏道具支付，严格保留服务端生成的 signData 字节串。 */
  payGameItem(options: WechatGameItemRequest): Promise<WechatPaymentResult> {
    this.assertReady();
    if (typeof this.runtime.requestMidasPaymentGameItem !== 'function') return Promise.resolve({ status: 'unsupported', error: new Error('当前宿主没有游戏道具支付接口') });
    if (typeof options.signData !== 'string') return Promise.resolve({ status: 'error', error: new Error('签名支付原串必须为字符串') });
    return new Promise((resolve) => {
      try {
        this.runtime.requestMidasPaymentGameItem({ ...options,
          success: (receipt) => resolve({ status: 'client_completed', requiresVerification: true, receipt }),
          fail: (error) => resolve({ status: error.errCode === 1 ? 'cancelled' : 'error', error }),
        });
      } catch (error) { resolve({ status: 'error', error }); }
    });
  }

  /** 直接调用官方虚拟支付，类型包遗漏不等于宿主已有能力或项目已开通。 */
  requestVirtualPayment(options: WechatVirtualPaymentOptions): void {
    this.assertReady();
    const runtime = this.runtime as VirtualPaymentRuntime;
    if (typeof runtime.requestVirtualPayment !== 'function') throw new Error('微信渠道能力不可用：requestVirtualPayment');
    if (typeof options.signData !== 'string') throw new Error('签名支付原串必须为字符串');
    runtime.requestVirtualPayment(options);
  }

  /** 虚拟支付返回只表示客户端流程完成，不自动核销订单或发放权益。 */
  payVirtual(options: WechatVirtualPaymentRequest): Promise<WechatPaymentResult> {
    this.assertReady();
    if (typeof (this.runtime as VirtualPaymentRuntime).requestVirtualPayment !== 'function') return Promise.resolve({ status: 'unsupported', error: new Error('当前宿主没有虚拟支付接口') });
    return new Promise((resolve) => {
      try {
        this.requestVirtualPayment({ ...options,
          success: (receipt) => resolve({ status: 'client_completed', requiresVerification: true, receipt }),
          // 虚拟支付错误码与米大师的码表分开，不把未核实错误猜成用户取消。
          fail: (error) => resolve({ status: 'error', error }),
        });
      } catch (error) { resolve({ status: 'error', error }); }
    });
  }
}
