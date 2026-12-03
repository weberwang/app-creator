#if APP_CREATOR_MAX_SDK
using System;
using System.Collections.Generic;
using System.Threading;
using Cysharp.Threading.Tasks;

namespace AppCreator.MobileSdk
{
    /// <summary>独立管理一个 MAX 全屏广告位的原生加载、就绪等待和授权隔离。</summary>
    internal sealed class MaxFullscreenAdSlot
    {
        private static readonly TimeSpan ReadinessInterval = TimeSpan.FromMilliseconds(100);
        private readonly Func<string> adUnit;
        private readonly Action<string> load;
        private readonly Func<string, bool> isReady;
        private readonly Action requireRequest;
        private readonly Func<bool> allowed;
        private readonly int timeoutMilliseconds;
        private readonly List<Action<AdLoad>> waiters = new List<Action<AdLoad>>();
        private CancellationTokenSource retry;
        private bool issued, pending, observing, quarantined, disposed;
        private int issueNumber, retryCount;

        /// <summary>配置广告位并共用插屏和激励的就绪逻辑，所有状态由主线程持有。</summary>
        internal MaxFullscreenAdSlot(Func<string> adUnit, Action<string> load, Func<string, bool> isReady,
            Action requireRequest, Func<bool> allowed, int timeoutMilliseconds)
        {
            this.adUnit = adUnit;
            this.load = load;
            this.isReady = isReady;
            this.requireRequest = requireRequest;
            this.allowed = allowed;
            this.timeoutMilliseconds = timeoutMilliseconds;
        }

        /// <summary>等待可展示库存，调用方退出自己的等待后保留原生状态。</summary>
        internal UniTask<AdLoad> WaitAsync(CancellationToken cancellationToken) =>
            MobileAdLoading.WaitAsync(BeginWait, RemoveWaiter, timeoutMilliseconds, cancellationToken);

        /// <summary>展示前重新核对原生缓存可用性和授权有效性。</summary>
        internal bool CanShow() => CanUseCache() && issued && isReady(adUnit());

        /// <summary>事件仅触发广告位就绪复查或退避，无法证明某次请求成功或失败。</summary>
        internal void ObserveSignal(MaxSdkBase.ErrorCode? error)
        {
            if (!CanUseCache() || RefreshReadiness() || !pending || !error.HasValue) return;
            // MAX 仍持有原生请求时继续观察，避免根据重入失败重复发起加载。
            if (error == MaxSdkBase.ErrorCode.FullscreenAdAlreadyLoading) { StopRetry(); return; }
            ScheduleRetry();
        }

        /// <summary>广告位曾发起加载后无法确认旧缓存已清空，隔离至当前 MAX 会话结束。</summary>
        internal void InvalidatePolicy()
        {
            if (issued) quarantined = true;
            StopRetry();
        }

        /// <summary>在两种格式都完成隔离后结束旧等待，避免业务续体重入另一格式。</summary>
        internal void FinishInvalidatedWaiters() => Notify(AdLoad.Failed);

        /// <summary>使在途回调及退避失效，并结束本槽的全部等待。</summary>
        internal void Dispose()
        {
            disposed = true;
            StopRetry();
            Notify(AdLoad.Failed);
        }

        /// <summary>检查广告位是否可以继续加载、观察或交付缓存。</summary>
        private bool CanUseCache() => !disposed && !quarantined && allowed();

        /// <summary>添加等待者，只在广告位没有在途加载时发起原生操作。</summary>
        private void BeginWait(Action<AdLoad> complete)
        {
            requireRequest();
            if (!CanUseCache()) { complete(AdLoad.Failed); return; }
            string id = adUnit();
            waiters.Add(complete);
            if (!RefreshReadiness() && !pending && retry == null) StartNativeLoad(id);
            if (waiters.Count != 0 && !observing) WatchReadinessAsync().Forget(UnityEngine.Debug.LogException);
        }

        /// <summary>取消或超时时仅移除该回调，厂商加载及其他调用方继续。</summary>
        private void RemoveWaiter(Action<AdLoad> callback) => waiters.Remove(callback);

        /// <summary>记录本地发起边界，兼容 SDK 在启动期间同步触发回调。</summary>
        private void StartNativeLoad(string id)
        {
            issued = pending = true;
            int attempt = ++issueNumber;
            try { load(id); }
            catch (Exception error)
            {
                // 启动返回前抛错时，只有尚未被同步回调结算的本地尝试可以安排重试。
                UnityEngine.Debug.LogException(error);
                if (attempt == issueNumber && pending) ScheduleRetry();
            }
        }

        /// <summary>依据 MAX 的当前库存通知等待者，并取消已经无用的重试。</summary>
        private bool RefreshReadiness()
        {
            if (!CanShow()) return false;
            pending = false;
            retryCount = 0;
            StopRetry();
            Notify(AdLoad.Loaded);
            return true;
        }

        /// <summary>只在有等待者时低频复查库存，覆盖回调抵达时缓存还未就绪的情况。</summary>
        private async UniTask WatchReadinessAsync()
        {
            observing = true;
            try
            {
                while (waiters.Count != 0 && CanUseCache())
                {
                    await UniTask.Delay(ReadinessInterval, DelayType.Realtime);
                    RefreshReadiness();
                }
            }
            finally { observing = false; }
        }

        /// <summary>同一广告位只保留一次退避计划，失败事件不能直接结算等待。</summary>
        private void ScheduleRetry()
        {
            if (retry != null || !CanUseCache()) return;
            var timer = new CancellationTokenSource();
            retry = timer;
            retryCount = Math.Min(retryCount + 1, 6);
            var delay = TimeSpan.FromSeconds(1 << retryCount);
            RetryAsync(timer, delay).Forget(UnityEngine.Debug.LogException);
        }

        /// <summary>按官方退避节奏重试，执行前再次核对授权和原生库存。</summary>
        private async UniTask RetryAsync(CancellationTokenSource timer, TimeSpan delay)
        {
            try
            {
                bool canceled = await UniTask.Delay(delay, DelayType.Realtime, cancellationToken: timer.Token).SuppressCancellationThrow();
                if (canceled || !ReferenceEquals(retry, timer)) return;
                retry = null;
                if (!CanUseCache() || RefreshReadiness()) return;
                // 最后一个调用方退出后只保留退避窗口，下次明确请求时才继续预加载。
                pending = false;
                if (waiters.Count != 0) StartNativeLoad(adUnit());
            }
            finally
            {
                if (ReferenceEquals(retry, timer)) retry = null;
                timer.Dispose();
            }
        }

        /// <summary>分离当前计时器再取消，避免旧协程清除新计划。</summary>
        private void StopRetry()
        {
            var timer = retry;
            retry = null;
            timer?.Cancel();
        }

        /// <summary>先取走本轮等待者，允许业务续体重入；隔离后剩余等待不得收到就绪。</summary>
        private void Notify(AdLoad result)
        {
            if (waiters.Count == 0) return;
            var current = waiters.ToArray();
            waiters.Clear();
            foreach (var callback in current)
                callback(result == AdLoad.Loaded && !CanUseCache() ? AdLoad.Failed : result);
        }
    }
}
#endif
