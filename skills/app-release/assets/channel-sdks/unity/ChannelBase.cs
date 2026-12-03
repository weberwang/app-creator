using System;
using System.Linq;
using System.Reflection;
using System.Threading;
using AppCreator.UnitySdk;
using Cysharp.Threading.Tasks;

namespace AppCreator.ChannelSdk
{
    /// <summary>管理单个渠道的初始化、超时及旧回调隔离。</summary>
    public abstract class ChannelBase : IChannelCapabilities
    {
        private readonly object gate = new object();
        private readonly TimeSpan timeout;
        private UniTaskCompletionSource current;
        private CancellationTokenSource timeoutCancellation;
        private ChannelState state = ChannelState.Created;
        private bool sdkRequestPending;
        private int generation;
        private int activeAttempt;
        private bool starting;
        private bool sdkStarted;
        private bool callbackSeen;
        private Exception synchronousResult;

        /// <summary>创建渠道，不触发 SDK 加载或调用。</summary>
        protected ChannelBase(TimeSpan timeout)
        {
            if (timeout <= TimeSpan.Zero || timeout.TotalMilliseconds > int.MaxValue)
                throw new ArgumentOutOfRangeException(nameof(timeout));
            this.timeout = timeout;
        }

        /// <summary>当前渠道身份。</summary>
        public abstract string Platform { get; }
        /// <summary>读取单渠道状态。</summary>
        public ChannelState State { get { lock (gate) return state; } }
#if APP_CREATOR_WECHAT_SDK
        /// <summary>只在微信小游戏就绪后提供微信渠道的具名接口。</summary>
        public WechatMinigameSdk Wechat
        {
            get { lock (gate) { EnsureReady(); if (Platform != "wechat-minigame") throw new InvalidOperationException("当前渠道不支持微信小游戏能力。"); int attempt = generation; return new WechatMinigameSdk(() => EnsureAttemptReady(attempt)); } }
        }
#endif
#if APP_CREATOR_CRAZYGAMES_SDK
        /// <summary>只在 CrazyGames 就绪后提供平台的具名接口。</summary>
        public CrazyGamesSdk CrazyGames
        {
            get { lock (gate) { EnsureReady(); if (Platform != "crazygames") throw new InvalidOperationException("当前渠道不支持 CrazyGames 能力。"); int attempt = generation; return new CrazyGamesSdk(() => EnsureAttemptReady(attempt)); } }
        }
#endif
#if APP_CREATOR_TAPTAP_CORE
        /// <summary>只在 TapTap 当前初始化成功后提供具名接口。</summary>
        public TapTapSdk TapTap
        {
            get
            {
                lock (gate)
                {
                    EnsureReady();
                    if (!(this is TapTapChannel channel)) throw new InvalidOperationException("当前渠道不支持 TapTap 能力。");
                    int attempt = generation;
                    return new TapTapSdk(() => { EnsureAttemptReady(attempt); channel.EnsureServicePermission(); },
                        () => { EnsureAttemptReady(attempt); channel.EnsureServicePermission(); channel.EnsureAnalyticsPermission(); },
                        channel, () => EnsureAttemptReady(attempt));
                }
            }
        }
#endif

        /// <summary>按官方 SDK 回调独立初始化，超时不代表真实成功。</summary>
        public async UniTask InitializeAsync(CancellationToken cancellationToken = default)
        {
            await UniTask.SwitchToMainThread();
            cancellationToken.ThrowIfCancellationRequested();
            UniTaskCompletionSource completion;
            int attempt = 0;
            CancellationTokenSource timer = null;
            lock (gate)
            {
                if (state == ChannelState.Disposed) throw new ObjectDisposedException(Platform);
                if (state == ChannelState.Ready) return;
                if (state == ChannelState.Initializing) completion = current;
                else
                {
                    // 超时和单个等待方取消均不能证明厂商操作已终止。
                    if (sdkRequestPending) throw new InvalidOperationException("先前的 SDK 初始化仍未结束，暂不能重试。");
                    completion = current = new UniTaskCompletionSource();
                    timer = timeoutCancellation = new CancellationTokenSource();
                    attempt = ++generation;
                    activeAttempt = attempt;
                    state = ChannelState.Initializing;
                    sdkRequestPending = true;
                    starting = true;
                    sdkStarted = false;
                    callbackSeen = false;
                    synchronousResult = null;
                }
            }

            if (attempt != 0)
            {
                WatchTimeoutAsync(attempt, timer).Forget();
                bool resolve;
                lock (gate)
                {
                    resolve = state == ChannelState.Initializing && generation == attempt;
                    if (!resolve && activeAttempt == attempt) { starting = false; sdkRequestPending = false; }
                }
                if (!resolve)
                {
                    await UnitySdkAsync.WaitAsync(completion.Task, cancellationToken);
                    return;
                }
                try
                {
                    Type root = ResolveRoot();
                    bool launch;
                    lock (gate)
                    {
                        // 授权或类型检查可能同步释放渠道，必须在真正启动前再次检查。
                        launch = state == ChannelState.Initializing && generation == attempt;
                        if (launch) sdkStarted = true;
                        else if (activeAttempt == attempt) sdkRequestPending = false;
                    }
                    if (launch) StartSdk(root, error => ReceiveResult(attempt, error));
                }
                catch (Exception error) { ReceiveResult(attempt, Unwrap(error)); }
                finally
                {
                    Exception result = null;
                    bool received;
                    lock (gate)
                    {
                        starting = false;
                        received = callbackSeen;
                        if (received) result = synchronousResult;
                    }
                    // 厂商可能在 StartSdk 内同步回调；等注册动作全部返回后再向调用方发布。
                    if (received) CompleteAsync(attempt, result).Forget();
                }
            }
            await UnitySdkAsync.WaitAsync(completion.Task, cancellationToken);
        }

        /// <summary>由渠道文件定位官方根类型。</summary>
        protected abstract Type ResolveRoot();
        /// <summary>由渠道文件调用官方初始化，回调携带失败信息或 null。</summary>
        protected abstract void StartSdk(Type root, Action<Exception> complete);

        /// <summary>查找已经加载的确切官方根类型，避免按用户输入加载任意程序集。</summary>
        protected static Type FindSdkType(string fullName)
        {
            Type[] matches = AppDomain.CurrentDomain.GetAssemblies()
                .Select(assembly => assembly.GetType(fullName, false, false))
                .Where(type => type != null).ToArray();
            if (matches.Length != 1) throw new InvalidOperationException("官方 SDK 未安装或存在重复类型：" + fullName);
            return matches[0];
        }

        /// <summary>调用明确签名的官方静态方法，保留 SDK 抛出的原始异常。</summary>
        protected static void InvokeStatic(Type root, string method, Type parameter, object argument)
        {
            MethodInfo info = root.GetMethod(method, BindingFlags.Public | BindingFlags.Static | BindingFlags.FlattenHierarchy,
                null, new[] { parameter }, null);
            if (info == null) throw new MissingMethodException(root.FullName, method);
            try { info.Invoke(null, new[] { argument }); }
            catch (TargetInvocationException error) { System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(Unwrap(error)).Throw(); throw; }
        }

        /// <summary>去除反射包装而不暴露无关凭据到日志。</summary>
        private static Exception Unwrap(Exception error)
        {
            return error is TargetInvocationException invocation && invocation.InnerException != null ? invocation.InnerException : error;
        }

        /// <summary>仅当前尝试的真实回调可改变结果。</summary>
        private void ReceiveResult(int attempt, Exception error)
        {
            lock (gate)
            {
                if (attempt != activeAttempt || callbackSeen) return;
                callbackSeen = true;
                if (starting) { synchronousResult = error; return; }
            }
            CompleteAsync(attempt, error).Forget();
        }

        /// <summary>厂商回调可能来自工作线程，状态和业务续体统一回到主线程。</summary>
        private async UniTask CompleteAsync(int attempt, Exception error)
        {
            await UniTask.SwitchToMainThread();
            UniTaskCompletionSource completion = null;
            CancellationTokenSource timer = null;
            lock (gate)
            {
                if (attempt != activeAttempt) return;
                sdkRequestPending = false;
                if (attempt != generation || state != ChannelState.Initializing) return;
                state = error == null ? ChannelState.Ready : ChannelState.Failed;
                completion = current;
                timer = timeoutCancellation;
                // Delay 默认在 PlayerLoop 轮询取消，锁内取消与计时器释放串行且不会立即运行续体。
                timer.Cancel();
            }
            // 投递完成通知，避免调用方续体在选择器或厂商回调的锁中重入。
            UniTask.Post(() => { if (error == null) completion.TrySetResult(); else completion.TrySetException(error); });
        }

        /// <summary>供唯一选择器避免在旧官方初始化仍运行时创建第二套管理器。</summary>
        internal bool InitializationPending { get { lock (gate) return sdkRequestPending; } }
        /// <summary>使用渠道配置的超时限制一次性业务回调。</summary>
        internal TimeSpan CallbackTimeout => timeout;

        /// <summary>到期只限制此 SDK，并使迟到完成结果不能改写状态。</summary>
        private async UniTask WatchTimeoutAsync(int attempt, CancellationTokenSource timer)
        {
            try
            {
                bool canceled = await UniTask.Delay(timeout, DelayType.Realtime, cancellationToken: timer.Token).SuppressCancellationThrow();
                if (canceled) return;
                UniTaskCompletionSource completion;
                lock (gate)
                {
                    if (attempt != generation || state != ChannelState.Initializing) return;
                    state = ChannelState.TimedOut;
                    completion = current;
                }
                UniTask.Post(() => completion.TrySetException(new TimeoutException("SDK 初始化超时，状态未确认。")));
            }
            catch (Exception error)
            {
                UniTaskCompletionSource completion = null;
                lock (gate)
                {
                    if (attempt == activeAttempt && !sdkStarted) sdkRequestPending = false;
                    if (attempt == generation && (state == ChannelState.Initializing || state == ChannelState.TimedOut))
                    {
                        state = ChannelState.Failed;
                        completion = current;
                    }
                }
                // 此处已在主线程，PlayerLoop 创建失败时不能再次依赖 Post 传递异常。
                completion?.TrySetException(error);
            }
            finally { lock (gate) timer.Dispose(); }
        }

        /// <summary>阻止未就绪或销毁后的 SDK 操作。</summary>
        protected void EnsureReady()
        {
            lock (gate) if (state != ChannelState.Ready) throw new InvalidOperationException("渠道 SDK 尚未就绪或已释放。");
        }

        /// <summary>禁止重试后复活旧尝试产生的 SDK 句柄。</summary>
        private void EnsureAttemptReady(int attempt)
        {
            lock (gate) if (state != ChannelState.Ready || generation != attempt)
                throw new InvalidOperationException("渠道 SDK 句柄已失效。");
        }

        /// <summary>使当前任务和已发出的全部句柄失效。</summary>
        public void Dispose()
        {
            UniTaskCompletionSource completion;
            CancellationTokenSource timer;
            lock (gate)
            {
                if (state == ChannelState.Disposed) return;
                completion = state == ChannelState.Initializing ? current : null;
                timer = state == ChannelState.Initializing ? timeoutCancellation : null;
                state = ChannelState.Disposed;
                generation++;
                // 与监视器的 finally 持同一把锁，避免并发取消和释放。
                timer?.Cancel();
            }
            if (completion != null) DisposePendingAsync(completion).Forget();
        }

        /// <summary>释放可以从工作线程请求，等待终态在主线程发布。</summary>
        private async UniTask DisposePendingAsync(UniTaskCompletionSource completion)
        {
            await UniTask.SwitchToMainThread();
            UniTask.Post(() => completion.TrySetException(new ObjectDisposedException(Platform)));
        }
    }
}
