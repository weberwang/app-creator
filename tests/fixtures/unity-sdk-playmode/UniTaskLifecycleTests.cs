using System;
using System.Collections;
using System.Threading;
using System.Threading.Tasks;
using AppCreator.ChannelSdk;
using AppCreator.MobileSdk;
using AppCreator.UnitySdk;
using Cysharp.Threading.Tasks;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.LowLevel;
using UnityEngine.TestTools;

namespace AppCreator.SdkTests
{
    /// <summary>在真实 Unity PlayerLoop 验证 UniTask 适配与可控厂商回调。</summary>
    public sealed class UniTaskLifecycleTests
    {
        private static readonly TimeSpan Deadline = TimeSpan.FromSeconds(5);

        /// <summary>同步回调可在 SDK 启动返回前触发，等待者只收到第一个终态。</summary>
        [UnityTest]
        public IEnumerator SynchronousAndDuplicateCallbacks() => UniTask.ToCoroutine(async () =>
        {
            bool startReturned = false;
            int result = await UnitySdkAsync.FromCallbackAsync<int>((complete, fail) =>
            {
                complete(7);
                fail(new InvalidOperationException("重复失败"));
                complete(8);
                startReturned = true;
            }, Deadline);
            Assert.That(result, Is.EqualTo(7));
            Assert.That(startReturned, Is.True);

            using var canceled = new CancellationTokenSource();
            canceled.Cancel();
            await ExpectAsync<OperationCanceledException>(UnitySdkAsync.FromCallbackAsync<int>(
                (_, _) => Assert.Fail("预先取消不应启动 SDK"), Deadline, canceled.Token).AsUniTask());
        });

        /// <summary>成功、取消来自同一工作线程时，按到达顺序仲裁并在 Unity 主线程续跑。</summary>
        [UnityTest]
        public IEnumerator WorkerThreadResultAndCancellation() => UniTask.ToCoroutine(async () =>
        {
            int mainThread = Thread.CurrentThread.ManagedThreadId;
            using var success = new CancellationTokenSource();
            Task worker = null;
            int value = await UnitySdkAsync.FromCallbackAsync<int>((complete, _) => worker = Task.Run(() =>
            {
                complete(42);
                success.Cancel();
            }), Deadline, success.Token);
            Assert.That(Thread.CurrentThread.ManagedThreadId, Is.EqualTo(mainThread));
            Assert.That(value, Is.EqualTo(42));
            await worker;

            using var canceled = new CancellationTokenSource();
            await ExpectAsync<OperationCanceledException>(UnitySdkAsync.FromCallbackAsync<int>((complete, _) => worker = Task.Run(() =>
            {
                canceled.Cancel();
                complete(43);
            }), Deadline, canceled.Token).AsUniTask());
            Assert.That(Thread.CurrentThread.ManagedThreadId, Is.EqualTo(mainThread));
            await worker;
        });

        /// <summary>暂停游戏时间后仍会超时，迟到信号不能进入新请求。</summary>
        [UnityTest]
        public IEnumerator RealtimeTimeoutAndLateCallback() => UniTask.ToCoroutine(async () =>
        {
            float scale = Time.timeScale;
            Time.timeScale = 0;
            try
            {
                Action<int> oldComplete = null;
                using var cancelAfterTimeout = new CancellationTokenSource();
                await ExpectAsync<TimeoutException>(UnitySdkAsync.FromCallbackAsync<int>(
                    (complete, _) => oldComplete = complete, TimeSpan.FromMilliseconds(40), cancelAfterTimeout.Token).AsUniTask());
                cancelAfterTimeout.Cancel();
                int next = await UnitySdkAsync.FromCallbackAsync<int>((complete, _) =>
                {
                    oldComplete(4);
                    complete(9);
                }, Deadline);
                Assert.That(next, Is.EqualTo(9));
            }
            finally { Time.timeScale = scale; }
        });

        /// <summary>调用方取消不终止共享请求，后台 SDK 结果在主线程提交。</summary>
        [UnityTest]
        public IEnumerator ChannelIndependentWaitersAndMainThread() => UniTask.ToCoroutine(async () =>
        {
            using var channel = new TestChannel(Deadline);
            using var cancel = new CancellationTokenSource();
            int mainThread = Thread.CurrentThread.ManagedThreadId;
            UniTask canceled = channel.InitializeAsync(cancel.Token);
            UniTask remaining = channel.InitializeAsync();
            await Task.Run(() => cancel.Cancel());
            await ExpectAsync<OperationCanceledException>(canceled);
            Assert.That(channel.State, Is.EqualTo(ChannelState.Initializing));
            Assert.That(channel.Starts, Is.EqualTo(1));
            Task callback = Task.Run(() => channel.Complete(null));
            await remaining;
            Assert.That(Thread.CurrentThread.ManagedThreadId, Is.EqualTo(mainThread));
            Assert.That(channel.State, Is.EqualTo(ChannelState.Ready));
            await callback;
        });

        /// <summary>渠道超时后仍持有原生请求，迟到结果只解除原生占用。</summary>
        [UnityTest]
        public IEnumerator ChannelTimeoutAndRetry() => UniTask.ToCoroutine(async () =>
        {
            using var channel = new TestChannel(TimeSpan.FromMilliseconds(60));
            UniTask first = channel.InitializeAsync();
            Action<Exception> oldComplete = channel.Complete;
            await ExpectAsync<TimeoutException>(first);
            Assert.That(channel.InitializationPending, Is.True);
            oldComplete(null);
            Assert.That(channel.State, Is.EqualTo(ChannelState.TimedOut));
            UniTask retry = channel.InitializeAsync();
            oldComplete(null);
            Assert.That(channel.State, Is.EqualTo(ChannelState.Initializing));
            channel.Complete(null);
            await retry;
            Assert.That(channel.State, Is.EqualTo(ChannelState.Ready));
        });

        /// <summary>渠道在授权检查中销毁时，不再发起原生初始化。</summary>
        [UnityTest]
        public IEnumerator ChannelDisposedDuringResolution() => UniTask.ToCoroutine(async () =>
        {
            using var channel = new TestChannel(Deadline);
            channel.OnResolve = channel.Dispose;
            await ExpectAsync<ObjectDisposedException>(channel.InitializeAsync());
            Assert.That(channel.Starts, Is.Zero);
            Assert.That(channel.InitializationPending, Is.False);
        });

        /// <summary>自定义循环缺少必要阶段时及时报告失败，并跳过厂商调用。</summary>
        [UnityTest]
        public IEnumerator RejectsMissingUpdateTiming() => UniTask.ToCoroutine(async () =>
        {
            using var channel = new TestChannel(Deadline);
            using var mobile = new SdkInitialization((int)Deadline.TotalMilliseconds);
            var original = PlayerLoop.GetCurrentPlayerLoop();
            var limited = PlayerLoop.GetDefaultPlayerLoop();
            try
            {
                PlayerLoopHelper.Initialize(ref limited, InjectPlayerLoopTimings.Initialization);
                UniTask operation = channel.InitializeAsync();
                Assert.That(operation.Status, Is.EqualTo(UniTaskStatus.Faulted));
                await ExpectAsync<InvalidOperationException>(operation);
                Assert.That(channel.State, Is.EqualTo(ChannelState.Failed));
                Assert.That(channel.Starts, Is.Zero);
                Assert.That(channel.InitializationPending, Is.False);

                operation = mobile.Start(() => throw new AssertionException("计时阶段不可用时不能发起移动 SDK"));
                Assert.That(operation.Status, Is.EqualTo(UniTaskStatus.Faulted));
                await ExpectAsync<InvalidOperationException>(operation);
                Assert.That(mobile.State, Is.EqualTo(SdkState.Failed));
                Assert.That(mobile.Pending, Is.False);

                var callback = UnitySdkAsync.FromCallbackAsync<int>((_, _) =>
                    Assert.Fail("计时阶段不可用时不能发起一次性 SDK 回调"), Deadline);
                Assert.That(callback.Status, Is.EqualTo(UniTaskStatus.Faulted));
                await ExpectAsync<InvalidOperationException>(callback.AsUniTask());
            }
            finally { PlayerLoopHelper.Initialize(ref original); }
        });

        /// <summary>移动 SDK 的厂商任务超时仍受跟踪，调用方取消与晚到结果都不改变终态。</summary>
        [UnityTest]
        public IEnumerator MobileTimeoutAndRetry() => UniTask.ToCoroutine(async () =>
        {
            using var initialization = new SdkInitialization(60);
            using var cancel = new CancellationTokenSource();
            var vendor = new UniTaskCompletionSource();
            int mainThread = Thread.CurrentThread.ManagedThreadId;
            UniTask canceled = initialization.Start(() => vendor.Task, cancel.Token);
            UniTask remaining = initialization.Start(() => throw new Exception("不能重复开始厂商初始化"));
            cancel.Cancel();
            await ExpectAsync<OperationCanceledException>(canceled);
            await ExpectAsync<TimeoutException>(remaining);
            Assert.That(Thread.CurrentThread.ManagedThreadId, Is.EqualTo(mainThread));
            Assert.That(initialization.Pending, Is.True);
            await Task.Run(() => vendor.TrySetResult());
            using var waitLimit = new CancellationTokenSource();
            using var waitTimer = waitLimit.CancelAfterSlim(Deadline, DelayType.Realtime);
            await UniTask.WaitUntil(() => !initialization.Pending, cancellationToken: waitLimit.Token);
            Assert.That(initialization.State, Is.EqualTo(SdkState.TimedOut));
            await initialization.Start(() => UniTask.CompletedTask);
            Assert.That(initialization.State, Is.EqualTo(SdkState.Ready));
        });

#if APP_CREATOR_MAX_SDK
        /// <summary>后台已排队的重复加载事件不能结算业务续体触发的新请求。</summary>
        [UnityTest]
        public IEnumerator MaxQueuedDuplicatesCannotCompleteNextLoad() => UniTask.ToCoroutine(async () =>
        {
            const string unit = "interstitial";
            var units = new AdUnits("banner", unit, "rewarded");
            using var ads = new MaxManager(new MainThread(), (int)Deadline.TotalMilliseconds,
                units, new AdPolicy(true, true, true, true), "test", 1);
            var flags = System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic;
            // 原生初始化在 Editor 有平台保护，此处只装配状态和事件来测试真实加载流程。
            var initialization = (SdkInitialization)typeof(MaxManager).GetField("initialization", flags).GetValue(ads);
            await initialization.Start(() => UniTask.CompletedTask);
            typeof(MaxManager).GetMethod("Subscribe", flags).Invoke(ads, null);

            using var cancel = new CancellationTokenSource();
            Action<string> original = MaxSdk.InterstitialLoad;
            int loads = 0;
            UniTask<AdLoad> next = default;
            MaxSdk.InterstitialLoad = _ => loads++;
            try
            {
                UniTask first = RestartAfterFirstAsync();
                Assert.That(loads, Is.EqualTo(1));
                // 在主线程继续 PlayerLoop 前送达两个通知，确保它们都属于首个原生请求。
                Task worker = Task.Run(() =>
                {
                    MaxSdk.InterstitialReady = true;
                    MaxSdkCallbacks.Interstitial.Loaded(unit);
                    MaxSdkCallbacks.Interstitial.Loaded(unit);
                });
                Assert.That(worker.Wait(Deadline), Is.True);
                await first;
                await UniTask.NextFrame();
                Assert.That(loads, Is.EqualTo(2));
                Assert.That(next.Status, Is.EqualTo(UniTaskStatus.Pending));
                MaxSdk.InterstitialReady = true;
                MaxSdkCallbacks.Interstitial.Loaded(unit);
                Assert.That(await next, Is.EqualTo(AdLoad.Loaded));
            }
            finally
            {
                cancel.Cancel();
                MaxSdk.InterstitialLoad = original;
                MaxSdk.InterstitialReady = false;
            }

            // 首个等待者在完成续体中消费缓存，并立即发起下一次加载。
            async UniTask RestartAfterFirstAsync()
            {
                Assert.That(await ads.LoadInterstitialAsync(cancel.Token), Is.EqualTo(AdLoad.Loaded));
                Assert.That(ads.ShowInterstitial(null), Is.True);
                next = ads.LoadInterstitialAsync(cancel.Token);
            }
        });

        /// <summary>旧成功和失败事件不能结算新的原生加载，重复加载码不会触发重试。</summary>
        [UnityTest]
        public IEnumerator MaxStaleSuccessAndFailureKeepCurrentWaiters() => UniTask.ToCoroutine(async () =>
        {
            const string unit = "interstitial";
            var original = MaxSdk.InterstitialLoad;
            MaxSdk.InterstitialReady = false;
            int loads = 0;
            MaxSdk.InterstitialLoad = _ => loads++;
            try
            {
                using var ads = await CreateMaxAsync((int)Deadline.TotalMilliseconds);
                var current = ads.LoadInterstitialAsync();
                MaxSdkCallbacks.Interstitial.Loaded(unit);
                await UniTask.NextFrame();
                Assert.That(current.Status, Is.EqualTo(UniTaskStatus.Pending), "未就绪的成功通知不能结算请求");

                MaxSdkCallbacks.Interstitial.Failed(unit, MaxSdkBase.ErrorCode.FullscreenAdAlreadyLoading);
                await UniTask.Delay(TimeSpan.FromMilliseconds(2200), DelayType.Realtime);
                Assert.That(current.Status, Is.EqualTo(UniTaskStatus.Pending));
                Assert.That(loads, Is.EqualTo(1), "原生仍在加载时不能盲目重复加载");

                MaxSdkCallbacks.Interstitial.Failed(unit, MaxSdkBase.ErrorCode.Unspecified);
                await UniTask.NextFrame();
                Assert.That(current.Status, Is.EqualTo(UniTaskStatus.Pending), "旧失败不能使当前等待失败");
                MaxSdk.InterstitialReady = true;
                MaxSdkCallbacks.Interstitial.Loaded(unit);
                Assert.That(await current, Is.EqualTo(AdLoad.Loaded));
            }
            finally { MaxSdk.InterstitialLoad = original; MaxSdk.InterstitialReady = false; }
        });

        /// <summary>单个等待者超时后，后续等待继续观察同一个原生加载。</summary>
        [UnityTest]
        public IEnumerator MaxWaiterTimeoutKeepsNativeLoad() => UniTask.ToCoroutine(async () =>
        {
            const string unit = "rewarded";
            var original = MaxSdk.RewardedLoad;
            MaxSdk.RewardedReady = false;
            int loads = 0;
            MaxSdk.RewardedLoad = _ => loads++;
            try
            {
                using var ads = await CreateMaxAsync(90);
                using var cancel = new CancellationTokenSource();
                var abandoned = ads.LoadRewardedAsync(cancel.Token);
                cancel.Cancel();
                await ExpectAsync<OperationCanceledException>(abandoned.AsUniTask());
                await ExpectAsync<TimeoutException>(ads.LoadRewardedAsync().AsUniTask());
                var next = ads.LoadRewardedAsync();
                Assert.That(loads, Is.EqualTo(1), "等待超时不应再次发起原生加载");
                MaxSdk.RewardedReady = true;
                MaxSdkCallbacks.Rewarded.Loaded(unit);
                Assert.That(await next, Is.EqualTo(AdLoad.Loaded));
            }
            finally { MaxSdk.RewardedLoad = original; MaxSdk.RewardedReady = false; }
        });

        /// <summary>合并重复失败的退避，等待者退出后暂停重试直至新的请求。</summary>
        [UnityTest]
        public IEnumerator MaxCoalescesRetryAndStopsWithoutWaiters() => UniTask.ToCoroutine(async () =>
        {
            const string unit = "interstitial";
            var backoff = TimeSpan.FromMilliseconds(2200);
            var original = MaxSdk.InterstitialLoad;
            MaxSdk.InterstitialReady = false;
            int loads = 0;
            MaxSdk.InterstitialLoad = _ => loads++;
            try
            {
                using var ads = await CreateMaxAsync((int)Deadline.TotalMilliseconds);
                var waiting = ads.LoadInterstitialAsync();
                MaxSdkCallbacks.Interstitial.Failed(unit, MaxSdkBase.ErrorCode.Unspecified);
                MaxSdkCallbacks.Interstitial.Failed(unit, MaxSdkBase.ErrorCode.Unspecified);
                await UniTask.Delay(backoff, DelayType.Realtime);
                Assert.That(loads, Is.EqualTo(2));
                Assert.That(waiting.Status, Is.EqualTo(UniTaskStatus.Pending));
                // 没有额外成功回调时，只要原生库存变为就绪，观察器也应完成等待。
                MaxSdk.InterstitialReady = true;
                Assert.That(await waiting, Is.EqualTo(AdLoad.Loaded));
                Assert.That(ads.ShowInterstitial(null), Is.True);
                MaxSdkCallbacks.Interstitial.Closed(unit, MaxSdk.Placement);

                using var cancel = new CancellationTokenSource();
                var abandoned = ads.LoadInterstitialAsync(cancel.Token);
                MaxSdkCallbacks.Interstitial.Failed(unit, MaxSdkBase.ErrorCode.Unspecified);
                cancel.Cancel();
                await ExpectAsync<OperationCanceledException>(abandoned.AsUniTask());
                await UniTask.Delay(backoff, DelayType.Realtime);
                Assert.That(loads, Is.EqualTo(3));
                var next = ads.LoadInterstitialAsync();
                Assert.That(loads, Is.EqualTo(4));
                MaxSdk.InterstitialReady = true;
                MaxSdkCallbacks.Interstitial.Loaded(unit);
                Assert.That(await next, Is.EqualTo(AdLoad.Loaded));
            }
            finally { MaxSdk.InterstitialLoad = original; MaxSdk.InterstitialReady = false; }
        });

        /// <summary>授权配置变化隔离已接触广告位，未接触格式继续可用。</summary>
        [UnityTest]
        public IEnumerator MaxPolicyChangeRejectsOldCachePerFormat() => UniTask.ToCoroutine(async () =>
        {
            var originalInterstitial = MaxSdk.InterstitialLoad;
            var originalRewarded = MaxSdk.RewardedLoad;
            MaxSdk.InterstitialReady = MaxSdk.RewardedReady = false;
            MaxSdk.InterstitialLoad = _ => { };
            MaxSdk.RewardedLoad = _ => { };
            try
            {
                using var ads = await CreateMaxAsync((int)Deadline.TotalMilliseconds);
                var old = ads.LoadInterstitialAsync();
                ads.UpdatePolicy(new AdPolicy(true, true, true, true, true));
                Assert.That(await old, Is.EqualTo(AdLoad.Failed));
                MaxSdk.InterstitialReady = true;
                MaxSdkCallbacks.Interstitial.Loaded("interstitial");
                Assert.That(await ads.LoadInterstitialAsync(), Is.EqualTo(AdLoad.Failed));
                Assert.That(ads.ShowInterstitial(null), Is.False);

                var untouched = ads.LoadRewardedAsync();
                MaxSdk.RewardedReady = true;
                MaxSdkCallbacks.Rewarded.Loaded("rewarded");
                Assert.That(await untouched, Is.EqualTo(AdLoad.Loaded));
            }
            finally
            {
                MaxSdk.InterstitialLoad = originalInterstitial;
                MaxSdk.RewardedLoad = originalRewarded;
                MaxSdk.InterstitialReady = MaxSdk.RewardedReady = false;
            }
        });

        /// <summary>绕过 Editor 原生平台保护，只安装测试所需的真实管理器状态和事件。</summary>
        private static async UniTask<MaxManager> CreateMaxAsync(int timeout)
        {
            var ads = new MaxManager(new MainThread(), timeout, new AdUnits("banner", "interstitial", "rewarded"),
                new AdPolicy(true, true, true, true), "test", 1);
            var flags = System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic;
            var initialization = (SdkInitialization)typeof(MaxManager).GetField("initialization", flags).GetValue(ads);
            await initialization.Start(() => UniTask.CompletedTask);
            typeof(MaxManager).GetMethod("Subscribe", flags).Invoke(ads, null);
            return ads;
        }
#endif

        /// <summary>直接观察 UniTask 的失败，保留异常类型与续体调度。</summary>
        private static async UniTask ExpectAsync<T>(UniTask task) where T : Exception
        {
            try { await task; }
            catch (T) { return; }
            Assert.Fail("未收到 " + typeof(T).Name);
        }

        /// <summary>用可控的厂商初始化回调驱动真实渠道状态机。</summary>
        private sealed class TestChannel : ChannelBase
        {
            internal int Starts { get; private set; }
            internal Action<Exception> Complete { get; private set; }
            internal Action OnResolve { get; set; }

            /// <summary>创建用于 Play Mode 的可控渠道。</summary>
            internal TestChannel(TimeSpan timeout) : base(timeout) { }

            /// <summary>返回本地测试渠道标识。</summary>
            public override string Platform => "test";

            /// <summary>用测试类身份替代厂商程序集类型。</summary>
            protected override Type ResolveRoot()
            {
                OnResolve?.Invoke();
                return typeof(TestChannel);
            }

            /// <summary>记录请求并保留回调，由用例决定完成线程和时机。</summary>
            protected override void StartSdk(Type root, Action<Exception> complete)
            {
                Starts++;
                Complete = complete;
            }
        }
    }
}
