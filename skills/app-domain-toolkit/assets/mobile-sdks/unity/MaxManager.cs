#if APP_CREATOR_MAX_SDK
using System;
using System.Collections.Generic;
using System.Threading;
using Cysharp.Threading.Tasks;

namespace AppCreator.MobileSdk
{
    /// <summary>AppLovin MAX Unity 聚合，奖励使用平台回传的 placement 区分展示。</summary>
    public sealed class MaxManager : IMobileAds
    {
        /// <summary>单次展示的回调；隐藏和奖励可能以任意顺序到达。</summary>
        private sealed class RewardRequest
        {
            internal string Id;
            internal Action<string, AdReward> Reward;
            internal Action<string, AdEnd> End;
            internal bool Closed, Earned, Failed;
        }

        private readonly MainThread thread;
        private readonly SdkInitialization initialization;
        private readonly MaxFullscreenAdSlot interstitial, rewarded;
        private readonly AdUnits units;
        private readonly string sdkKey;
        private readonly int pendingLimit;
        private readonly Dictionary<string, RewardRequest> requests = new Dictionary<string, RewardRequest>();
        private AdPolicy policy;
        private bool disposed, subscribed, bannerCreated, bannerVisible, bannerReady;
        private bool consentSyncFailed;
        private bool? appliedConsent;
        // 以真实 placement 识别持锁展示，旧回调不能释放后续广告。
        private string activeShow;
        private Action<AdEnd> interstitialEnd;
        private Action<AdLoad> bannerLoaded;

        /// <summary>仅保存配置；构造时不触发广告 SDK。</summary>
        internal MaxManager(MainThread thread, int timeoutMilliseconds, AdUnits units, AdPolicy policy, string sdkKey, int pendingLimit)
        {
            this.thread = thread;
            initialization = new SdkInitialization(timeoutMilliseconds);
            this.units = units;
            this.policy = policy;
            this.sdkKey = sdkKey;
            this.pendingLimit = pendingLimit;
            interstitial = new MaxFullscreenAdSlot(() => Unit(units.Interstitial), MaxSdk.LoadInterstitial,
                MaxSdk.IsInterstitialReady, RequireRequest, Allowed, timeoutMilliseconds);
            rewarded = new MaxFullscreenAdSlot(() => Unit(units.Rewarded), MaxSdk.LoadRewardedAd,
                MaxSdk.IsRewardedAdReady, RequireRequest, Allowed, timeoutMilliseconds);
        }
        /// <summary>初始化状态。</summary>
        public SdkState State => initialization.State;
        /// <summary>厂商初始化是否仍在运行。</summary>
        public bool InitializationPending => initialization.Pending;
        /// <summary>检查真实隐私策略与广告源配置。</summary>
        private bool Allowed() => !disposed && !consentSyncFailed && policy.InitializationAllowed && policy.RequestsAllowed && policy.NonPersonalizedNetworksConfigured && policy.MaxFlowConfigured;
        /// <summary>业务必须在主线程及 SDK 就绪后请求广告。</summary>
        private void RequireRequest() { thread.Require(); initialization.RequireReady(); if (!Allowed()) throw new InvalidOperationException("MAX 广告请求当前受限。"); }
        /// <summary>拒绝空广告位。</summary>
        private static string Unit(string id) => !string.IsNullOrWhiteSpace(id) ? id : throw new InvalidOperationException("当前平台广告位未配置。");

        /// <summary>先完成构建期流程配置检查，再监听并启动唯一 MAX 实例。</summary>
        public UniTask InitializeAsync(CancellationToken cancellationToken = default)
        {
            thread.Require(); MobilePlatform.Require();
            if (units == null || policy == null) return initialization.Start(() => throw new InvalidOperationException("MAX 广告位或策略未配置。"), cancellationToken);
            if (!policy.InitializationAllowed || !policy.NonPersonalizedNetworksConfigured || !policy.MaxFlowConfigured)
            { initialization.Restrict(); throw new InvalidOperationException("MAX 初始化前置未满足。"); }
            return initialization.Start(() => {
                if (string.IsNullOrWhiteSpace(sdkKey)) throw new InvalidOperationException("MAX SDK Key 未配置。");
                if (pendingLimit <= 0) throw new InvalidOperationException("MAX 待决奖励记录上限必须大于零。");
                MaxSdk.SetSdkKey(sdkKey);
                Subscribe();
                if (policy.MaxUserConsent.HasValue) ApplyConsent(policy.MaxUserConsent);
                else if (!MaxSdk.IsUserConsentSet()) ApplyConsent(false);
                if (MaxSdk.IsInitialized())
                {
                    ApplyConsent(policy.MaxUserConsent);
                    return UniTask.CompletedTask;
                }
                var done = new UniTaskCompletionSource();
                Action<MaxSdkBase.SdkConfiguration> handler = null;
                int received = 0;
                // SDK 回调线程不由调用者控制，先去重再切回主线程解绑和完成。
                async UniTask Finish(MaxSdkBase.SdkConfiguration config)
                {
                    await UniTask.SwitchToMainThread();
                    MaxSdkCallbacks.OnSdkInitializedEvent -= handler;
                    if (config == null) done.TrySetException(new InvalidOperationException("MAX 未返回初始化配置。"));
                    else
                    {
                        // 初始化期间可以更新授权，发布就绪前按最后一次明确选择同步原生状态。
                        if (!disposed) ApplyConsent(policy.MaxUserConsent);
                        done.TrySetResult();
                    }
                }
                handler = config => { if (Interlocked.Exchange(ref received, 1) == 0) Finish(config).Forget(error => done.TrySetException(error)); };
                MaxSdkCallbacks.OnSdkInitializedEvent += handler;
                try { MaxSdk.InitializeSdk(); }
                catch (Exception error)
                {
                    if (Interlocked.Exchange(ref received, 1) == 0)
                    { MaxSdkCallbacks.OnSdkInitializedEvent -= handler; done.TrySetException(error); }
                }
                return done.Task;
            }, cancellationToken);
        }

        /// <summary>同步明确的同意状态，厂商设置失败时保持广告请求门关闭。</summary>
        private void ApplyConsent(bool? consent)
        {
            if (!consent.HasValue || (!consentSyncFailed && appliedConsent == consent)) return;
            consentSyncFailed = true;
            MaxSdk.SetHasUserConsent(consent.Value);
            appliedConsent = consent;
            consentSyncFailed = false;
        }

        /// <summary>策略变化使旧缓存和在途加载失效；不改变未提供的真实同意状态。</summary>
        public void UpdatePolicy(AdPolicy next)
        {
            thread.Require();
            if (next == null) throw new ArgumentNullException(nameof(next));
            var previous = policy;
            policy = next;
            bool changed = previous == null || previous.InitializationAllowed != next.InitializationAllowed ||
                previous.RequestsAllowed != next.RequestsAllowed ||
                previous.NonPersonalizedNetworksConfigured != next.NonPersonalizedNetworksConfigured ||
                previous.MaxFlowConfigured != next.MaxFlowConfigured || previous.MaxUserConsent != next.MaxUserConsent;
            if (changed)
            {
                interstitial.InvalidatePolicy();
                rewarded.InvalidatePolicy();
            }
            try
            {
                if (State == SdkState.Ready) ApplyConsent(next.MaxUserConsent);
            }
            finally
            {
                try { if (!Allowed()) DestroyBanner(); }
                finally
                {
                    if (changed)
                    {
                        interstitial.FinishInvalidatedWaiters();
                        rewarded.FinishInvalidatedWaiters();
                    }
                }
            }
        }
        /// <summary>注册广告回调；所有 MAX 调用由主线程执行。</summary>
        private void Subscribe()
        {
            if (subscribed) return; subscribed = true;
            MaxSdkCallbacks.Interstitial.OnAdLoadedEvent += InterstitialLoaded;
            MaxSdkCallbacks.Interstitial.OnAdLoadFailedEvent += InterstitialFailed;
            MaxSdkCallbacks.Interstitial.OnAdHiddenEvent += InterstitialHidden;
            MaxSdkCallbacks.Interstitial.OnAdDisplayFailedEvent += InterstitialDisplayFailed;
            MaxSdkCallbacks.Rewarded.OnAdLoadedEvent += RewardedLoaded;
            MaxSdkCallbacks.Rewarded.OnAdLoadFailedEvent += RewardedFailed;
            MaxSdkCallbacks.Rewarded.OnAdHiddenEvent += RewardedHidden;
            MaxSdkCallbacks.Rewarded.OnAdDisplayFailedEvent += RewardedDisplayFailed;
            MaxSdkCallbacks.Rewarded.OnAdReceivedRewardEvent += RewardedReceived;
            MaxSdkCallbacks.Banner.OnAdLoadedEvent += BannerLoaded;
            MaxSdkCallbacks.Banner.OnAdLoadFailedEvent += BannerFailed;
        }
        /// <summary>移除广告回调；展示中的奖励仍需保留直到厂商回调。</summary>
        private void Unsubscribe()
        {
            if (!subscribed) return; subscribed = false;
            MaxSdkCallbacks.Interstitial.OnAdLoadedEvent -= InterstitialLoaded;
            MaxSdkCallbacks.Interstitial.OnAdLoadFailedEvent -= InterstitialFailed;
            MaxSdkCallbacks.Interstitial.OnAdHiddenEvent -= InterstitialHidden;
            MaxSdkCallbacks.Interstitial.OnAdDisplayFailedEvent -= InterstitialDisplayFailed;
            MaxSdkCallbacks.Rewarded.OnAdLoadedEvent -= RewardedLoaded;
            MaxSdkCallbacks.Rewarded.OnAdLoadFailedEvent -= RewardedFailed;
            MaxSdkCallbacks.Rewarded.OnAdHiddenEvent -= RewardedHidden;
            MaxSdkCallbacks.Rewarded.OnAdDisplayFailedEvent -= RewardedDisplayFailed;
            MaxSdkCallbacks.Rewarded.OnAdReceivedRewardEvent -= RewardedReceived;
            MaxSdkCallbacks.Banner.OnAdLoadedEvent -= BannerLoaded;
            MaxSdkCallbacks.Banner.OnAdLoadFailedEvent -= BannerFailed;
        }
        /// <summary>按当前广告位库存等待插屏就绪。</summary>
        public UniTask<AdLoad> LoadInterstitialAsync(CancellationToken cancellationToken = default)
        {
            thread.Require();
            return interstitial.WaitAsync(cancellationToken);
        }
        /// <summary>插屏成功通知触发主线程库存复查。</summary>
        private void InterstitialLoaded(string id, MaxSdkBase.AdInfo info)
        { if (id == units.Interstitial) DispatchAsync(() => interstitial.ObserveSignal(null)).Forget(UnityEngine.Debug.LogException); }
        /// <summary>插屏失败作为退避提示，业务等待仍取决于可用库存。</summary>
        private void InterstitialFailed(string id, MaxSdkBase.ErrorInfo error)
        { if (id == units.Interstitial) DispatchAsync(() => interstitial.ObserveSignal(error?.Code ?? MaxSdkBase.ErrorCode.Unspecified)).Forget(UnityEngine.Debug.LogException); }

        /// <summary>展示单次插屏。</summary>
        public bool ShowInterstitial(Action<AdEnd> ended)
        {
            RequireRequest(); if (activeShow != null || interstitialEnd != null || !interstitial.CanShow()) return false;
            interstitialEnd = ended ?? (_ => { }); activeShow = Guid.NewGuid().ToString("N");
            try { MaxSdk.ShowInterstitial(units.Interstitial, activeShow); return true; } catch { EndInterstitial(AdEnd.Failed); return false; }
        }
        /// <summary>只交付一次结束事件。</summary>
        private void EndInterstitial(AdEnd result) { var callback = interstitialEnd; interstitialEnd = null; activeShow = null; callback?.Invoke(result); }
        /// <summary>插屏真实关闭。</summary>
        private void InterstitialHidden(string id, MaxSdkBase.AdInfo info) { if (id == units.Interstitial && info?.Placement == activeShow && interstitialEnd != null) EndInterstitial(AdEnd.Closed); }
        /// <summary>插屏展示失败。</summary>
        private void InterstitialDisplayFailed(string id, MaxSdkBase.ErrorInfo error, MaxSdkBase.AdInfo info) { if (id == units.Interstitial && info?.Placement == activeShow && interstitialEnd != null) EndInterstitial(AdEnd.Failed); }
        /// <summary>按当前广告位库存等待激励广告就绪。</summary>
        public UniTask<AdLoad> LoadRewardedAsync(CancellationToken cancellationToken = default)
        {
            thread.Require();
            return rewarded.WaitAsync(cancellationToken);
        }
        /// <summary>激励加载通知触发主线程库存复查。</summary>
        private void RewardedLoaded(string id, MaxSdkBase.AdInfo info)
        { if (id == units.Rewarded) DispatchAsync(() => rewarded.ObserveSignal(null)).Forget(UnityEngine.Debug.LogException); }
        /// <summary>激励失败只用于广告位重试调度。</summary>
        private void RewardedFailed(string id, MaxSdkBase.ErrorInfo error)
        { if (id == units.Rewarded) DispatchAsync(() => rewarded.ObserveSignal(error?.Code ?? MaxSdkBase.ErrorCode.Unspecified)).Forget(UnityEngine.Debug.LogException); }

        /// <summary>广告回调可能在工作线程触发，先回主线程处理 Unity 对象。</summary>
        private static async UniTask DispatchAsync(Action callback)
        { await UniTask.SwitchToMainThread(); callback(); }
        /// <summary>随机 placement 用于真实 SDK 回调关联，绝不传入业务订单。</summary>
        public bool ShowRewarded(string requestId, Action<string, AdReward> reward, Action<string, AdEnd> ended)
        {
            RequireRequest(); if (string.IsNullOrWhiteSpace(requestId)) throw new ArgumentException("奖励请求必须有唯一身份。", nameof(requestId));
            // 不删除未决记录猜测结算结果；达到上限时拒绝新的展示。
            if (activeShow != null || requests.Count >= pendingLimit || !rewarded.CanShow()) return false;
            string token = Guid.NewGuid().ToString("N");
            var request = new RewardRequest { Id = requestId, Reward = reward, End = ended }; requests.Add(token, request); activeShow = token;
            try { MaxSdk.ShowRewardedAd(units.Rewarded, token); return true; }
            catch { requests.Remove(token); activeShow = null; request.End?.Invoke(request.Id, AdEnd.Failed); return false; }
        }
        /// <summary>根据 SDK 原始 placement 查找展示；未知或缺失 placement 不发奖。</summary>
        private RewardRequest Find(string id, MaxSdkBase.AdInfo info)
        { return id == units.Rewarded && info != null && info.Placement != null && requests.TryGetValue(info.Placement, out var value) ? value : null; }
        /// <summary>关闭不推断奖励，保留记录处理迟到奖励。</summary>
        private void RewardedHidden(string id, MaxSdkBase.AdInfo info)
        { var r = Find(id, info); if (r == null || r.Closed) return; r.Closed = true; if (activeShow == info.Placement) activeShow = null; r.End?.Invoke(r.Id, AdEnd.Closed); if (r.Earned) requests.Remove(info.Placement); if (disposed && requests.Count == 0) Unsubscribe(); }
        /// <summary>展示失败不发放奖励。</summary>
        private void RewardedDisplayFailed(string id, MaxSdkBase.ErrorInfo error, MaxSdkBase.AdInfo info)
        { var r = Find(id, info); if (r == null || r.Closed) return; r.Closed = r.Failed = true; if (activeShow == info.Placement) activeShow = null; requests.Remove(info.Placement); r.End?.Invoke(r.Id, AdEnd.Failed); if (disposed && requests.Count == 0) Unsubscribe(); }
        /// <summary>只依据官方奖励事件发奖并确保每次最多一次。</summary>
        private void RewardedReceived(string id, MaxSdkBase.Reward reward, MaxSdkBase.AdInfo info)
        { var r = Find(id, info); if (r == null || r.Earned || r.Failed) return; r.Earned = true; r.Reward?.Invoke(r.Id, new AdReward(reward.Label, reward.Amount)); if (r.Closed) requests.Remove(info.Placement); if (disposed && requests.Count == 0) Unsubscribe(); }
        /// <summary>创建横幅时 SDK 会开始加载，必须先检查请求授权。</summary>
        public void ShowBanner(BannerAnchor anchor, Action<AdLoad> loaded)
        {
            RequireRequest(); bannerVisible = true; bannerLoaded = loaded;
            if (!bannerCreated) {
                bannerCreated = true;
                try { MaxSdk.CreateBanner(Unit(units.Banner), new MaxSdkBase.AdViewConfiguration(anchor == BannerAnchor.Top ? MaxSdkBase.AdViewPosition.TopCenter : MaxSdkBase.AdViewPosition.BottomCenter)); }
                catch { bannerCreated = false; bannerLoaded = null; loaded?.Invoke(AdLoad.Failed); }
            } else if (bannerReady) { MaxSdk.ShowBanner(units.Banner); bannerLoaded = null; loaded?.Invoke(AdLoad.Loaded); }
        }
        /// <summary>报告 SDK 横幅加载成功。</summary>
        private void BannerLoaded(string id, MaxSdkBase.AdInfo info) { if (id == units.Banner && bannerCreated && Allowed()) { bannerReady = true; if (bannerVisible) MaxSdk.ShowBanner(id); var callback = bannerLoaded; bannerLoaded = null; callback?.Invoke(AdLoad.Loaded); } }
        /// <summary>报告 SDK 横幅加载失败。</summary>
        private void BannerFailed(string id, MaxSdkBase.ErrorInfo error) { if (id == units.Banner && bannerCreated) { bannerReady = false; var callback = bannerLoaded; bannerLoaded = null; callback?.Invoke(AdLoad.Failed); } }
        /// <summary>隐藏横幅。</summary>
        public void HideBanner() { thread.Require(); bannerVisible = false; if (bannerCreated) MaxSdk.HideBanner(units.Banner); }
        /// <summary>销毁横幅和其自动刷新。</summary>
        public void DestroyBanner() { thread.Require(); bannerVisible = false; bannerReady = false; bannerLoaded = null; if (bannerCreated) { MaxSdk.DestroyBanner(units.Banner); bannerCreated = false; } }
        /// <summary>释放未展示资源；保留已受理的真实奖励回调。</summary>
        public void Dispose()
        {
            thread.Require();
            if (disposed) return;
            disposed = true;
            interstitial.Dispose();
            rewarded.Dispose();
            initialization.Dispose();
            DestroyBanner();
            if (requests.Count == 0) Unsubscribe();
        }
    }
}
#endif
