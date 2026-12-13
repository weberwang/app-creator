using System.Collections;
using System.Linq;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;
using UnityEngine.TestTools;
using UnityEngine.U2D.Animation;

namespace Project.UnityWorkflow.Tests.Rigging
{
    /// <summary>在 Unity PlayMode 中回归真实 Animancer Pro、SpriteSkin 和动画事件实例行为。</summary>
    public sealed class RiggingCharacterRuntimeTests
    {
        private const string RootPathSessionKey = "UwtRiggingRuntimeFixtureRoot";
        private const string InstancePrefixSessionKey = "UwtRiggingRuntimeInstancePrefix";
        private const string PreviousCaptureDeltaSessionKey = "UwtRiggingPreviousCaptureDelta";
        private const string PreviousTimeScaleSessionKey = "UwtRiggingPreviousTimeScale";
        private const float FixedCaptureDelta = 1f / 60f;

        private RiggingTestAssets assets;

        /// <summary>先构建持久化 Unity 资产，并记录域重载后恢复夹具所需的唯一标识。</summary>
        [SetUp]
        public void SetUp()
        {
            string existingRootPath = SessionState.GetString(RootPathSessionKey, string.Empty);
            if (!string.IsNullOrEmpty(existingRootPath))
            {
                if (!existingRootPath.StartsWith("Assets/__UwtRiggingTests_", System.StringComparison.Ordinal) ||
                    existingRootPath.IndexOf("..", System.StringComparison.Ordinal) >= 0)
                {
                    throw new System.InvalidOperationException("运行时夹具 SessionState 路径无效，拒绝覆盖原标识。");
                }

                // Unity 在 EnterPlayMode 域重载后可能再次运行 [SetUp]；继续复用原夹具以免丢失清理路径。
                assets = RiggingTestAssets.Restore(existingRootPath);
                if (assets.Prefab == null || assets.BaseSprite == null || assets.IdleClip == null || assets.ActionClip == null || assets.HitClip == null)
                {
                    throw new System.InvalidOperationException("域重载后无法恢复原运行时夹具，保留其 SessionState 供 TearDown 清理。");
                }

                if (string.IsNullOrEmpty(SessionState.GetString(InstancePrefixSessionKey, string.Empty)))
                {
                    SessionState.SetString(
                        InstancePrefixSessionKey,
                        "UwtRiggingActor_" + System.Guid.NewGuid().ToString("N"));
                }

                return;
            }

            assets = RiggingTestAssets.Create();
            SessionState.SetString(RootPathSessionKey, assets.RootPath);
            SessionState.SetString(InstancePrefixSessionKey, "UwtRiggingActor_" + System.Guid.NewGuid().ToString("N"));
            SessionState.SetFloat(PreviousCaptureDeltaSessionKey, Time.captureDeltaTime);
            SessionState.SetFloat(PreviousTimeScaleSessionKey, Time.timeScale);
        }

        /// <summary>失败或成功时都恢复时间缩放、退出 PlayMode 并清理独占资产。</summary>
        [UnityTearDown]
        public IEnumerator TearDown()
        {
            // 缺插件而跳过的用例没有设置全局时间，无需覆盖项目的原始配置。
            if (assets == null && string.IsNullOrEmpty(SessionState.GetString(RootPathSessionKey, string.Empty)))
                yield break;
            if (EditorApplication.isPlaying)
            {
                Time.timeScale = 1f;
                DestroyRuntimeActors();
                yield return new ExitPlayMode();
            }

            RestoreTimeSettings();
            CleanupAssets();
        }

        /// <summary>在真实 Animancer Pro 中验证循环、过渡、事件、中断、暂停、变体、实例隔离和池复用重置。</summary>
        [UnityTest]
        public IEnumerator CharacterAnimancerRuntime_TransitionsEventsPauseVariantsIsolationAndPoolReuse()
        {
            yield return new EnterPlayMode();
            // EnterPlayMode 会触发域重载；只从持久 SessionState 恢复标识，避免依赖协程局部变量。
            string rootPath = SessionState.GetString(RootPathSessionKey, string.Empty);
            string instancePrefix = SessionState.GetString(InstancePrefixSessionKey, string.Empty);
            Assert.That(rootPath, Does.StartWith("Assets/__UwtRiggingTests_"));
            Assert.That(instancePrefix, Does.StartWith("UwtRiggingActor_"));
            // 固定模拟步长让事件窗口与中断时点可重复，不依赖宿主实际帧率。
            Time.captureDeltaTime = FixedCaptureDelta;
            Time.timeScale = 1f;
            assets = RiggingTestAssets.Restore(rootPath);
            GameObject first = Object.Instantiate(assets.Prefab);
            first.name = instancePrefix + "_First";
            GameObject second = Object.Instantiate(assets.Prefab);
            second.name = instancePrefix + "_Second";

            Component firstPlayer = RiggingTestAssets.GetPlayer(first);
            Component secondPlayer = RiggingTestAssets.GetPlayer(second);
            SpriteSkin firstSkin = first.GetComponentInChildren<SpriteSkin>(true);
            SpriteSkin secondSkin = second.GetComponentInChildren<SpriteSkin>(true);
            SpriteRenderer firstRenderer = first.GetComponentInChildren<SpriteRenderer>(true);
            RiggingAnimationEventProbe firstProbe = first.GetComponent<RiggingAnimationEventProbe>();
            RiggingAnimationEventProbe secondProbe = second.GetComponent<RiggingAnimationEventProbe>();
            Assert.That(first.GetComponent<Animator>().runtimeAnimatorController, Is.Null);
            Assert.That(second.GetComponent<Animator>().runtimeAnimatorController, Is.Null);
            Assert.That(firstSkin.boneTransforms[0], Is.Not.SameAs(secondSkin.boneTransforms[0]),
                "每个角色实例必须拥有独立骨骼 Transform。");

            object idle = Play(firstPlayer, assets.IdleClip);
            Play(secondPlayer, assets.IdleClip);
            yield return AdvanceFrames(2);
            Assert.That(IsPlaying(firstPlayer, assets.IdleClip), Is.True);
            Assert.That(IsPlaying(secondPlayer, assets.IdleClip), Is.True);
            yield return WaitForDeformedVertices(firstSkin);
            Vector3[] idleVertices = ReadDeformedVertices(firstSkin);

            yield return AdvanceFrames(70);
            Assert.That(NormalizedTime(idle), Is.GreaterThan(1f),
                "待机状态应真实跨过一个循环周期并继续运行。");
            Assert.That(IsPlaying(firstPlayer, assets.IdleClip), Is.True);

            firstRenderer.sprite = assets.VariantSprite;
            yield return null;
            Assert.That(firstRenderer.sprite, Is.SameAs(assets.VariantSprite));
            Assert.That(firstSkin.SetRootBone(firstSkin.rootBone), Is.EqualTo(SpriteSkinState.Ready));
            Assert.That(firstSkin.SetBoneTransforms(firstSkin.boneTransforms), Is.EqualTo(SpriteSkinState.Ready));
            yield return WaitForDeformedVertices(firstSkin);
            firstRenderer.sprite = assets.BaseSprite;
            yield return null;
            Assert.That(firstRenderer.sprite, Is.SameAs(assets.BaseSprite));
            Assert.That(firstSkin.SetRootBone(firstSkin.rootBone), Is.EqualTo(SpriteSkinState.Ready));
            Assert.That(firstSkin.SetBoneTransforms(firstSkin.boneTransforms), Is.EqualTo(SpriteSkinState.Ready));
            yield return WaitForDeformedVertices(firstSkin);

            float actionStartedAt = Time.time;
            object action = Play(firstPlayer, assets.ActionClip);
            Assert.That(IsPlaying(secondPlayer, assets.IdleClip), Is.True,
                "触发一个实例的动作不得改变另一个实例的 Animancer 状态。");
            Assert.That(firstProbe.ImpactCount, Is.EqualTo(0), "AnimationEvent 不应在动作片段进入时立即触发。");

            yield return AdvanceFrames(3);
            float pausedNormalizedTime = NormalizedTime(action);
            float pausedArmAngle = firstSkin.boneTransforms[1].localEulerAngles.z;
            Time.timeScale = 0f;
            yield return AdvanceFrames(5);
            Assert.That(NormalizedTime(action),
                Is.EqualTo(pausedNormalizedTime).Within(0.0001f), "暂停时 Animancer 进度应保持不变。");
            Assert.That(Mathf.DeltaAngle(pausedArmAngle, firstSkin.boneTransforms[1].localEulerAngles.z),
                Is.EqualTo(0f).Within(0.01f), "暂停时骨骼姿势应保持不变。");
            Time.timeScale = 1f;

            yield return WaitForImpactCount(firstProbe, 1);
            Assert.That(firstProbe.LastImpactTime, Is.GreaterThan(actionStartedAt + 0.1f),
                "动画事件应按片段时间在动作中段到达，而非在状态切换时触发。");
            Assert.That(firstProbe.LastImpactTime, Is.LessThan(actionStartedAt + 0.7f));
            yield return WaitForDeformedVertices(firstSkin);
            Vector3[] actionVertices = ReadDeformedVertices(firstSkin);
            Assert.That(HasVertexPositionsChanged(idleVertices, actionVertices), Is.True,
                "骨骼动作应在运行时产生实际 Sprite 顶点变形。");
            Assert.That(secondProbe.ImpactCount, Is.EqualTo(0), "一个角色收到的事件不得串到另一个实例。");

            // 由播放调用者决定单次动作结束后的状态，先等待片段走完再显式切回待机。
            yield return WaitForEnd(action);
            Play(firstPlayer, assets.IdleClip);
            yield return null;
            Play(firstPlayer, assets.ActionClip);
            yield return AdvanceFrames(2);
            object hit = Play(firstPlayer, assets.HitClip);
            Assert.That(IsPlaying(firstPlayer, assets.ActionClip), Is.False);
            yield return WaitForEnd(hit);
            Assert.That(firstProbe.ImpactCount, Is.EqualTo(1), "受击中断应在 Action 事件到达前取消该事件。");
            Assert.That(IsPlaying(secondPlayer, assets.IdleClip), Is.True);

            Play(firstPlayer, assets.ActionClip);
            yield return AdvanceFrames(2);
            // 归池时停止并回卷所有 Animancer 状态，不能依赖 Animator.Rebind 或默认禁用行为。
            var stop = firstPlayer.GetType().GetMethod("Stop", System.Type.EmptyTypes);
            Assert.That(stop, Is.Not.Null, "当前 Animancer Pro 缺少 Stop()。");
            stop.Invoke(firstPlayer, null);
            first.SetActive(false);
            first.SetActive(true);
            idle = Play(firstPlayer, assets.IdleClip);
            Assert.That(NormalizedTime(idle), Is.EqualTo(0f).Within(0.001f),
                "池复用时不得继承上一次租用的动画进度。");
            yield return AdvanceFrames(20);
            Assert.That(firstProbe.ImpactCount, Is.EqualTo(1), "池重置后不应收到上一次租用遗留的动画事件。");
            Assert.That(secondProbe.ImpactCount, Is.EqualTo(0));

            DestroyRuntimeActors();
            Time.timeScale = 1f;
            yield return new ExitPlayMode();
        }

        /// <summary>只在编辑器测试内按公开方法签名调用插件，通用测试程序集不硬引用商业包。</summary>
        private static object Play(Component player, AnimationClip clip)
        {
            var play = player.GetType().GetMethod("Play", new[] { typeof(AnimationClip) });
            Assert.That(play, Is.Not.Null, "当前 Animancer Pro 缺少 Play(AnimationClip)。");
            object state = play.Invoke(player, new object[] { clip });
            Assert.That(state, Is.Not.Null);
            Assert.That(IsPlaying(player, clip), Is.True, "Animancer Pro 未开始播放 " + clip.name);
            return state;
        }

        /// <summary>查询当前播放器的指定片段，防止实例之间串用播放状态。</summary>
        private static bool IsPlaying(Component player, AnimationClip clip)
        {
            var method = player.GetType().GetMethod("IsPlaying", new[] { typeof(AnimationClip) });
            Assert.That(method, Is.Not.Null, "当前 Animancer Pro 缺少 IsPlaying(AnimationClip)。");
            return (bool)method.Invoke(player, new object[] { clip });
        }

        /// <summary>只读取实际 AnimancerState 进度，不根据协程等待时长推测播放结果。</summary>
        private static float NormalizedTime(object state)
        {
            var property = state.GetType().GetProperty("NormalizedTime");
            Assert.That(property, Is.Not.Null, "当前 AnimancerState 缺少 NormalizedTime。");
            return (float)property.GetValue(state);
        }

        /// <summary>等待非循环动作到达片段末尾，限制等待帧数以发现状态停滞。</summary>
        private static IEnumerator WaitForEnd(object state)
        {
            for (int frame = 0; frame < 120; frame++)
            {
                if (NormalizedTime(state) >= 1f) yield break;
                yield return null;
            }

            Assert.Fail("Animancer Pro 未在 120 帧内完成动作。");
        }

        /// <summary>等待指定实例收到真实 AnimationEvent。</summary>
        /// <param name="probe">该角色自己的事件接收器。</param>
        /// <param name="expectedCount">预期事件次数。</param>
        /// <param name="maxFrames">允许等待的最大帧数。</param>
        /// <returns>逐帧检查动画事件计数的 Unity 协程。</returns>
        private static IEnumerator WaitForImpactCount(
            RiggingAnimationEventProbe probe,
            int expectedCount,
            int maxFrames = 120)
        {
            for (int frame = 0; frame < maxFrames; frame++)
            {
                if (probe.ImpactCount >= expectedCount)
                {
                    yield break;
                }

                yield return null;
            }

            Assert.Fail("Animancer Pro 在 " + maxFrames + " 帧内未派发预期动画事件。");
        }

        /// <summary>等待 Unity 实际生成 SpriteSkin 变形顶点，避免读取尚未准备的缓冲区。</summary>
        /// <param name="skin">当前角色的 SpriteSkin。</param>
        /// <param name="maxFrames">允许等待的最大帧数。</param>
        /// <returns>等待当前帧变形数据的 Unity 协程。</returns>
        private static IEnumerator WaitForDeformedVertices(SpriteSkin skin, int maxFrames = 60)
        {
            for (int frame = 0; frame < maxFrames; frame++)
            {
                if (skin.HasCurrentDeformedVertices())
                {
                    yield break;
                }

                yield return null;
            }

            Assert.Fail("SpriteSkin 在 " + maxFrames + " 帧内没有当前变形顶点数据。");
        }

        /// <summary>只在 Unity 确认变形顶点有效时复制当前角色网格位置。</summary>
        /// <param name="skin">已准备变形数据的角色 SpriteSkin。</param>
        /// <returns>当前帧的顶点位置副本。</returns>
        private static Vector3[] ReadDeformedVertices(SpriteSkin skin)
        {
            Assert.That(skin.HasCurrentDeformedVertices(), Is.True,
                "读取 SpriteSkin 顶点前必须通过 HasCurrentDeformedVertices 检查。");
            Vector3[] positions = skin.GetDeformedVertexPositionData().ToArray();
            Assert.That(positions, Is.Not.Empty);
            return positions;
        }

        /// <summary>将同一 Sprite 的两个变形快照逐顶点比较。</summary>
        /// <param name="before">动画前的顶点位置。</param>
        /// <param name="after">动画后的顶点位置。</param>
        /// <returns>至少一个顶点移动超过容差时返回 true。</returns>
        private static bool HasVertexPositionsChanged(Vector3[] before, Vector3[] after)
        {
            if (before == null || after == null || before.Length != after.Length)
            {
                return false;
            }

            for (int index = 0; index < before.Length; index++)
            {
                if ((before[index] - after[index]).sqrMagnitude > 0.000001f)
                {
                    return true;
                }
            }

            return false;
        }

        /// <summary>逐帧推进 Unity PlayMode，并让 Animancer Pro 和 SpriteSkin 执行真实更新。</summary>
        /// <param name="frameCount">需要推进的帧数。</param>
        /// <returns>逐帧等待协程。</returns>
        private static IEnumerator AdvanceFrames(int frameCount)
        {
            for (int frame = 0; frame < frameCount; frame++)
            {
                yield return null;
            }
        }

        /// <summary>销毁当前测试专属事件探针所在的角色根对象。</summary>
        private static void DestroyRuntimeActors()
        {
            string instancePrefix = SessionState.GetString(InstancePrefixSessionKey, string.Empty);
            if (string.IsNullOrEmpty(instancePrefix))
            {
                return;
            }

            RiggingAnimationEventProbe[] probes = Object.FindObjectsByType<RiggingAnimationEventProbe>(FindObjectsSortMode.None);
            foreach (RiggingAnimationEventProbe probe in probes)
            {
                if (probe != null && probe.gameObject.name.StartsWith(instancePrefix, System.StringComparison.Ordinal))
                {
                    Object.Destroy(probe.gameObject);
                }
            }
        }

        /// <summary>从编辑器测试夹具目录清理已创建的导入资源。</summary>
        private void CleanupAssets()
        {
            string rootPath = SessionState.GetString(RootPathSessionKey, string.Empty);
            if (string.IsNullOrEmpty(rootPath))
            {
                rootPath = assets == null ? string.Empty : assets.RootPath;
                if (string.IsNullOrEmpty(rootPath))
                {
                    // 清理凭据缺失时保留其他 SessionState，避免把可能的残留状态伪装成已完成清理。
                    return;
                }
            }

            if (!rootPath.StartsWith("Assets/__UwtRiggingTests_", System.StringComparison.Ordinal) ||
                rootPath.IndexOf("..", System.StringComparison.Ordinal) >= 0)
            {
                throw new System.InvalidOperationException("清理阶段拒绝删除非测试专属 Assets 路径：" + rootPath);
            }

            RiggingTestAssets.Cleanup(rootPath);
            AssetDatabase.Refresh(ImportAssetOptions.ForceSynchronousImport);
            string diskPath = System.IO.Path.Combine(UnityEngine.Application.dataPath, System.IO.Path.GetFileName(rootPath));
            string[] remainingAssets = AssetDatabase.FindAssets(string.Empty, new[] { rootPath });
            if (AssetDatabase.IsValidFolder(rootPath) || remainingAssets.Length > 0 || System.IO.Directory.Exists(diskPath))
            {
                // 保留 SessionState 清理凭据，让下一次 TearDown 或诊断能定位尚未清除的目录。
                throw new System.InvalidOperationException("运行时测试夹具清理未完成：" + rootPath);
            }

            SessionState.EraseString(RootPathSessionKey);
            SessionState.EraseString(InstancePrefixSessionKey);
            SessionState.EraseString(PreviousCaptureDeltaSessionKey);
            SessionState.EraseString(PreviousTimeScaleSessionKey);
            assets = null;
        }

        /// <summary>在 PlayMode 退出后恢复测试开始前的全局时间设置。</summary>
        private static void RestoreTimeSettings()
        {
            Time.captureDeltaTime = SessionState.GetFloat(PreviousCaptureDeltaSessionKey, 0f);
            Time.timeScale = SessionState.GetFloat(PreviousTimeScaleSessionKey, 1f);
        }
    }
}
