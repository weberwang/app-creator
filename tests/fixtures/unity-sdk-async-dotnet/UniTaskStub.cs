// 仅供离线 .NET 测试使用，不模拟 Unity PlayerLoop 或验证主线程切换。
using System;
using System.Runtime.CompilerServices;
using System.Threading;
using System.Threading.Tasks;

namespace Cysharp.Threading.Tasks
{
    /// <summary>提供测试所需的延时类型。</summary>
    public enum DelayType { DeltaTime, UnscaledDeltaTime, Realtime }

    /// <summary>以 .NET 任务模拟测试所需的 UniTask 表面。</summary>
    [AsyncMethodBuilder(typeof(AsyncUniTaskMethodBuilder))]
    public readonly struct UniTask
    {
        internal readonly Task Inner;
        public UniTask(Task task) { Inner = task; }
        public static UniTask CompletedTask => new UniTask(Task.CompletedTask);
        public TaskAwaiter GetAwaiter() => (Inner ?? Task.CompletedTask).GetAwaiter();
        public UniTask AttachExternalCancellation(CancellationToken token) => new UniTask((Inner ?? Task.CompletedTask).WaitAsync(token));
        public Task AsTask() => Inner ?? Task.CompletedTask;
        public void Forget(Action<Exception> handler = null) { _ = Observe(AsTask(), handler); }
        private static async Task Observe(Task task, Action<Exception> handler) { try { await task; } catch (Exception error) { handler?.Invoke(error); } }
        public static UniTask Delay(TimeSpan delay, DelayType delayType = DelayType.DeltaTime, CancellationToken cancellationToken = default) => new UniTask(Task.Delay(delay, cancellationToken));
        public static UniTask Delay(int millisecondsDelay, DelayType delayType = DelayType.DeltaTime, CancellationToken cancellationToken = default) => new UniTask(Task.Delay(millisecondsDelay, cancellationToken));
        public static UniTask SwitchToMainThread() => CompletedTask;
        public static void Post(Action action) { _ = Task.Run(action); }
        public async UniTask<bool> SuppressCancellationThrow() { try { await this; return false; } catch (OperationCanceledException) { return true; } }
    }

    /// <summary>模拟有返回值的任务，测试夹具不提供池化语义。</summary>
    [AsyncMethodBuilder(typeof(AsyncUniTaskMethodBuilder<>))]
    public readonly struct UniTask<T>
    {
        internal readonly Task<T> Inner;
        public UniTask(Task<T> task) { Inner = task; }
        public TaskAwaiter<T> GetAwaiter() => Inner.GetAwaiter();
        public UniTask<T> AttachExternalCancellation(CancellationToken token) => new UniTask<T>(Inner.WaitAsync(token));
        public Task<T> AsTask() => Inner;
        public bool IsCompleted => Inner.IsCompleted;
        public void Forget(Action<Exception> handler = null) => new UniTask(Inner).Forget(handler);
        public static implicit operator UniTask(UniTask<T> task) => new UniTask(task.Inner);
    }

    /// <summary>模拟无返回值的共享完成源。</summary>
    public sealed class UniTaskCompletionSource
    {
        private readonly TaskCompletionSource<bool> source = new TaskCompletionSource<bool>();
        public UniTask Task => new UniTask(source.Task);
        public bool TrySetResult() => source.TrySetResult(true);
        public bool TrySetException(Exception error) => source.TrySetException(error);
        public bool TrySetCanceled(CancellationToken token = default) => source.TrySetCanceled(token);
    }

    /// <summary>模拟可供多个等待者使用的完成源。</summary>
    public sealed class UniTaskCompletionSource<T>
    {
        private readonly TaskCompletionSource<T> source = new TaskCompletionSource<T>();
        public UniTask<T> Task => new UniTask<T>(source.Task);
        public bool TrySetResult(T result) => source.TrySetResult(result);
        public bool TrySetException(Exception error) => source.TrySetException(error);
        public bool TrySetCanceled(CancellationToken token = default) => source.TrySetCanceled(token);
    }

    /// <summary>允许测试工程编译 async UniTask 方法。</summary>
    public struct AsyncUniTaskMethodBuilder
    {
        private AsyncTaskMethodBuilder builder;
        public static AsyncUniTaskMethodBuilder Create() => new AsyncUniTaskMethodBuilder { builder = AsyncTaskMethodBuilder.Create() };
        public UniTask Task => new UniTask(builder.Task);
        public void SetResult() => builder.SetResult();
        public void SetException(Exception exception) => builder.SetException(exception);
        public void SetStateMachine(IAsyncStateMachine machine) => builder.SetStateMachine(machine);
        public void Start<T>(ref T state) where T : IAsyncStateMachine => builder.Start(ref state);
        public void AwaitOnCompleted<TAwaiter, TState>(ref TAwaiter awaiter, ref TState state) where TAwaiter : INotifyCompletion where TState : IAsyncStateMachine => builder.AwaitOnCompleted(ref awaiter, ref state);
        public void AwaitUnsafeOnCompleted<TAwaiter, TState>(ref TAwaiter awaiter, ref TState state) where TAwaiter : ICriticalNotifyCompletion where TState : IAsyncStateMachine => builder.AwaitUnsafeOnCompleted(ref awaiter, ref state);
    }

    /// <summary>允许测试工程编译 async UniTask&lt;T&gt; 方法。</summary>
    public struct AsyncUniTaskMethodBuilder<T>
    {
        private AsyncTaskMethodBuilder<T> builder;
        public static AsyncUniTaskMethodBuilder<T> Create() => new AsyncUniTaskMethodBuilder<T> { builder = AsyncTaskMethodBuilder<T>.Create() };
        public UniTask<T> Task => new UniTask<T>(builder.Task);
        public void SetResult(T value) => builder.SetResult(value);
        public void SetException(Exception exception) => builder.SetException(exception);
        public void SetStateMachine(IAsyncStateMachine machine) => builder.SetStateMachine(machine);
        public void Start<TState>(ref TState state) where TState : IAsyncStateMachine => builder.Start(ref state);
        public void AwaitOnCompleted<TAwaiter, TState>(ref TAwaiter awaiter, ref TState state) where TAwaiter : INotifyCompletion where TState : IAsyncStateMachine => builder.AwaitOnCompleted(ref awaiter, ref state);
        public void AwaitUnsafeOnCompleted<TAwaiter, TState>(ref TAwaiter awaiter, ref TState state) where TAwaiter : ICriticalNotifyCompletion where TState : IAsyncStateMachine => builder.AwaitUnsafeOnCompleted(ref awaiter, ref state);
    }
}
