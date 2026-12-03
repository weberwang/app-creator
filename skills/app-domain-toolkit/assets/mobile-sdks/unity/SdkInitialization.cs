using System;
using System.Threading;
using AppCreator.UnitySdk;
using Cysharp.Threading.Tasks;

namespace AppCreator.MobileSdk
{
    /// <summary>管理单个 SDK 的共享初始化等待和厂商操作生命周期。</summary>
    internal sealed class SdkInitialization : IDisposable
    {
        /// <summary>一次初始化的等待结果与计时器。</summary>
        private sealed class Attempt
        {
            internal readonly UniTaskCompletionSource Completion = new UniTaskCompletionSource();
            internal readonly CancellationTokenSource Timer = new CancellationTokenSource();
            internal bool Pending = true;
        }

        private readonly object gate = new object();
        private readonly int timeoutMilliseconds;
        private Attempt current;
        private SdkState state = SdkState.Created;

        /// <summary>每个 SDK 独立计时和完成，避免批次屏障。</summary>
        internal SdkInitialization(int timeoutMilliseconds)
        {
            if (timeoutMilliseconds <= 0) throw new ArgumentOutOfRangeException(nameof(timeoutMilliseconds));
            this.timeoutMilliseconds = timeoutMilliseconds;
        }

        /// <summary>读取当前 SDK 状态。</summary>
        internal SdkState State { get { lock (gate) return state; } }
        /// <summary>超时或释放后仍反映厂商操作是否真正结束。</summary>
        internal bool Pending { get { lock (gate) return current != null && current.Pending; } }

        /// <summary>共享初始化结果，单个调用方取消只影响自己的等待。</summary>
        internal UniTask Start(Func<UniTask> action, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Attempt attempt;
            bool launch = false;
            lock (gate)
            {
                if (state == SdkState.Disposed) throw new ObjectDisposedException(nameof(SdkInitialization));
                if (state == SdkState.Ready) return UniTask.CompletedTask;
                if (state == SdkState.Initializing) attempt = current;
                else
                {
                    if (current != null && current.Pending) throw new InvalidOperationException("先前 SDK 初始化仍在运行。");
                    attempt = new Attempt();
                    current = attempt;
                    state = SdkState.Initializing;
                    launch = true;
                }
            }

            // 先建立完整状态，厂商同步回调或调用方重入也能看到同一次请求。
            if (launch)
            {
                WatchTimeoutAsync(attempt).Forget();
                lock (gate)
                {
                    // 必须先取得可用的计时阶段，避免计时失败后仍占用原生初始化。
                    launch = ReferenceEquals(current, attempt) && state == SdkState.Initializing;
                    if (!launch) attempt.Pending = false;
                }
                if (launch) RunAsync(action, attempt).Forget();
            }
            return UnitySdkAsync.WaitAsync(attempt.Completion.Task, cancellationToken);
        }

        /// <summary>观察实际厂商操作，超时后的迟到结果只释放占用。</summary>
        private async UniTask RunAsync(Func<UniTask> action, Attempt attempt)
        {
            Exception failure = null;
            try { await action(); }
            catch (Exception error) { failure = error; }
            await UniTask.SwitchToMainThread();

            bool publish;
            lock (gate)
            {
                attempt.Pending = false;
                publish = ReferenceEquals(current, attempt) && state == SdkState.Initializing;
                if (publish)
                {
                    state = failure == null ? SdkState.Ready : SdkState.Failed;
                    // 在同一把锁内结束计时，避免与超时观察者释放计时器竞争。
                    attempt.Timer.Cancel();
                }
            }
            if (!publish) return;
            if (failure == null) attempt.Completion.TrySetResult();
            else attempt.Completion.TrySetException(failure);
        }

        /// <summary>真实时间到期只结束等待，保留原生操作的进行状态。</summary>
        private async UniTask WatchTimeoutAsync(Attempt attempt)
        {
            try
            {
                await UniTask.Delay(TimeSpan.FromMilliseconds(timeoutMilliseconds), DelayType.Realtime,
                    cancellationToken: attempt.Timer.Token);
                bool publish;
                lock (gate)
                {
                    publish = ReferenceEquals(current, attempt) && state == SdkState.Initializing;
                    if (publish) state = SdkState.TimedOut;
                }
                if (publish) attempt.Completion.TrySetException(new TimeoutException("SDK 初始化超时，真实状态尚未确认。"));
            }
            catch (OperationCanceledException) { }
            catch (Exception error)
            {
                bool publish;
                lock (gate)
                {
                    publish = ReferenceEquals(current, attempt) && state == SdkState.Initializing;
                    if (publish) state = SdkState.Failed;
                }
                if (publish) attempt.Completion.TrySetException(error);
            }
            finally { lock (gate) attempt.Timer.Dispose(); }
        }

        /// <summary>标记当前授权不足，不触发任何 SDK 调用。</summary>
        internal void Restrict() { lock (gate) { if (state == SdkState.Created || state == SdkState.Failed) state = SdkState.Restricted; } }
        /// <summary>仅真实就绪后允许业务调用。</summary>
        internal void RequireReady() { lock (gate) if (state != SdkState.Ready) throw new InvalidOperationException("SDK 尚未就绪或已释放。"); }

        /// <summary>立即结束共享等待，同时保留仍在厂商内进行的操作。</summary>
        public void Dispose()
        {
            Attempt attempt;
            bool publish;
            lock (gate)
            {
                if (state == SdkState.Disposed) return;
                attempt = current;
                publish = state == SdkState.Initializing;
                state = SdkState.Disposed;
                if (publish) attempt.Timer.Cancel();
            }
            if (!publish) return;
            attempt.Completion.TrySetException(new ObjectDisposedException(nameof(SdkInitialization)));
        }
    }
}
