using System;
using System.Collections.Generic;
using SpaceCraft;
using TMPro;
using Unity.Netcode;
using UnityEngine;
using UnityEngine.UI;

namespace WispPlanetCrafterBridge.Companion
{
    public sealed class CompanionAvatarRig
    {
        public GameObject Root { get; set; } = null!;
        public PlayerUpdateAnimator? UpdateAnimator { get; set; }
        public PlayerUpdateVisualEquipment? VisualEquipment { get; set; }
        public Animator? Animator { get; set; }
        public TMP_Text? NameText { get; set; }
        public GameObject? BubbleRoot { get; set; }
        public TMP_Text? BubbleText { get; set; }
        public Camera? VisionCamera { get; set; }
        public bool IsFallbackCapsule { get; set; }
    }

    public static class CompanionAvatarFactory
    {
        private static Transform? _companionsRoot;

        public static Transform GetCompanionsRoot()
        {
            if (_companionsRoot == null)
            {
                var go = new GameObject("WispCompanionsRoot");
                UnityEngine.Object.DontDestroyOnLoad(go);
                _companionsRoot = go.transform;
            }
            return _companionsRoot;
        }

        public static CompanionAvatarRig Create(
            PlayerMainController? hostController,
            string username,
            int skinIndex,
            Vector3 spawnPos,
            Quaternion spawnRot,
            Action<string> logWarn)
        {
            CompanionAvatarRig? rig = null;
            if (hostController != null)
            {
                try
                {
                    rig = TryCloneFromHost(hostController, username, skinIndex, spawnPos, spawnRot);
                }
                catch (Exception ex)
                {
                    logWarn($"Failed to clone host player avatar for '{username}', falling back to capsule: {ex.Message}");
                }
            }

            if (rig == null)
            {
                rig = CreateFallbackCapsule(username, skinIndex, spawnPos, spawnRot);
            }

            AttachSpeechBubble(rig);
            AttachVisionCamera(rig);
            return rig;
        }

        private static CompanionAvatarRig TryCloneFromHost(
            PlayerMainController host,
            string username,
            int skinIndex,
            Vector3 spawnPos,
            Quaternion spawnRot)
        {
            var hostGo = host.gameObject;

            // Record proxy paths before cloning so we can resolve them on the clone without touching the host.
            var proxyActivatePaths = new List<string>();
            if (host._GOToActivateOnProxy != null)
            {
                foreach (var go in host._GOToActivateOnProxy)
                {
                    if (go != null) proxyActivatePaths.Add(GetRelativePath(hostGo.transform, go.transform));
                }
            }

            var proxyRemoveGoPaths = new List<string>();
            if (host._GOToRemoveOnProxy != null)
            {
                foreach (var go in host._GOToRemoveOnProxy)
                {
                    if (go != null) proxyRemoveGoPaths.Add(GetRelativePath(hostGo.transform, go.transform));
                }
            }

            string? nameTextPath = host._name != null ? GetRelativePath(hostGo.transform, host._name.transform) : null;
            string? nameMapPath = host._nameMap != null ? GetRelativePath(hostGo.transform, host._nameMap.transform) : null;

            // Instantiate under an inactive holder so Awake/OnEnable never fire on NetworkBehaviours/Cameras/Inputs!
            var inactiveHolder = new GameObject("_WispInactiveCloneHolder");
            inactiveHolder.SetActive(false);

            GameObject clone;
            try
            {
                clone = UnityEngine.Object.Instantiate(hostGo, spawnPos, spawnRot, inactiveHolder.transform);
                clone.name = $"WispCompanion_{username}";

                // Apply proxy visibility lists
                foreach (var path in proxyActivatePaths)
                {
                    var t = FindByRelativePath(clone.transform, path);
                    if (t != null) t.gameObject.SetActive(true);
                }

                foreach (var path in proxyRemoveGoPaths)
                {
                    if (string.IsNullOrEmpty(path)) continue;
                    var t = FindByRelativePath(clone.transform, path);
                    if (t != null) UnityEngine.Object.DestroyImmediate(t.gameObject);
                }

                // Disable/remove forbidden local-player / network / camera / audio / input components
                foreach (var cam in clone.GetComponentsInChildren<Camera>(true))
                {
                    UnityEngine.Object.DestroyImmediate(cam);
                }
                foreach (var listener in clone.GetComponentsInChildren<AudioListener>(true))
                {
                    UnityEngine.Object.DestroyImmediate(listener);
                }
                foreach (var cc in clone.GetComponentsInChildren<CharacterController>(true))
                {
                    UnityEngine.Object.DestroyImmediate(cc);
                }

                var allComponents = clone.GetComponentsInChildren<Component>(true);
                foreach (var comp in allComponents)
                {
                    if (comp == null) continue;
                    if (comp is NetworkBehaviour || comp is NetworkObject)
                    {
                        UnityEngine.Object.DestroyImmediate(comp);
                        continue;
                    }

                    if (comp is MonoBehaviour mb)
                    {
                        var tn = mb.GetType().Name;
                        if (ShouldStripBehaviour(tn))
                        {
                            UnityEngine.Object.DestroyImmediate(mb);
                        }
                    }
                }

                // Resolve kept visual components
                var visualEquip = clone.GetComponentInChildren<PlayerUpdateVisualEquipment>(true);
                var updateAnim = clone.GetComponentInChildren<PlayerUpdateAnimator>(true);
                var anim = clone.GetComponentInChildren<Animator>(true);

                // Resolve name tag
                TMP_Text? nameText = null;
                if (nameTextPath != null)
                {
                    var nt = FindByRelativePath(clone.transform, nameTextPath);
                    if (nt != null)
                    {
                        nameText = nt.GetComponent<TMP_Text>();
                        if (nameText != null)
                        {
                            nameText.text = username;
                            nameText.gameObject.SetActive(true);
                        }
                    }
                }
                if (nameMapPath != null)
                {
                    var nm = FindByRelativePath(clone.transform, nameMapPath);
                    if (nm != null)
                    {
                        var mapTmp = nm.GetComponent<TMP_Text>();
                        if (mapTmp != null) mapTmp.text = username;
                    }
                }

                // Reparent cleanly into active companions root and activate
                clone.transform.SetParent(GetCompanionsRoot(), true);
                clone.transform.SetPositionAndRotation(spawnPos, spawnRot);
                clone.SetActive(true);

                // Ensure visual equipment shows requested skin
                if (visualEquip != null)
                {
                    try
                    {
                        visualEquip.UpdateEquipements(1, 1, (short)Mathf.Clamp(skinIndex, 0, 20));
                    }
                    catch { }
                }

                return new CompanionAvatarRig
                {
                    Root = clone,
                    UpdateAnimator = updateAnim,
                    VisualEquipment = visualEquip,
                    Animator = anim,
                    NameText = nameText,
                    IsFallbackCapsule = false
                };
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(inactiveHolder);
            }
        }

        private static bool ShouldStripBehaviour(string typeName)
        {
            return typeName is
                "PlayerMainController" or
                "PlayerInputDispatcher" or
                "PlayerMovable" or
                "PlayerAimController" or
                "PlayerMultitool" or
                "PlayerBuilder" or
                "PlayerDirectEnvironment" or
                "PlayerGaugesHandler" or
                "PlayerBackpack" or
                "PlayerEquipment" or
                "PlayerCanAct" or
                "PlayerStatus" or
                "PlayerLookable" or
                "PlayerCameraShake" or
                "PlayerView" or
                "PlayerThirdPersonView" or
                "PlayerThirdPersonController" or
                "PlayerToxicArea" or
                "PlayerShareState" or
                "PlayerEffects" or
                "PlayerAudio" or
                "PlayerParticles" or
                "PlayerVegetationAround" or
                "PlayerLarvaeAround" or
                "PlayerInput";
        }

        private static CompanionAvatarRig CreateFallbackCapsule(
            string username,
            int skinIndex,
            Vector3 spawnPos,
            Quaternion spawnRot)
        {
            var root = new GameObject($"WispCompanion_{username}");
            root.transform.SetParent(GetCompanionsRoot(), false);
            root.transform.SetPositionAndRotation(spawnPos, spawnRot);

            var body = GameObject.CreatePrimitive(PrimitiveType.Capsule);
            body.name = "Body";
            body.transform.SetParent(root.transform, false);
            body.transform.localPosition = new Vector3(0f, 0.9f, 0f);
            body.transform.localScale = new Vector3(0.7f, 0.9f, 0.7f);
            var bodyCol = body.GetComponent<Collider>();
            if (bodyCol != null) UnityEngine.Object.Destroy(bodyCol);

            var visor = GameObject.CreatePrimitive(PrimitiveType.Cube);
            visor.name = "Visor";
            visor.transform.SetParent(root.transform, false);
            visor.transform.localPosition = new Vector3(0f, 1.48f, 0.28f);
            visor.transform.localScale = new Vector3(0.45f, 0.22f, 0.16f);
            var visorCol = visor.GetComponent<Collider>();
            if (visorCol != null) UnityEngine.Object.Destroy(visorCol);

            var suitColor = (skinIndex % 4) switch
            {
                0 => new Color(0.95f, 0.45f, 0.20f),
                1 => new Color(0.25f, 0.65f, 0.98f),
                2 => new Color(0.30f, 0.85f, 0.55f),
                _ => new Color(0.85f, 0.75f, 0.98f)
            };
            var bodyRen = body.GetComponent<Renderer>();
            if (bodyRen != null && bodyRen.material != null) bodyRen.material.color = suitColor;
            var visorRen = visor.GetComponent<Renderer>();
            if (visorRen != null && visorRen.material != null) visorRen.material.color = new Color(0.1f, 0.85f, 1f);

            // Overhead name label
            var nameGo = new GameObject("NameCanvas");
            nameGo.transform.SetParent(root.transform, false);
            nameGo.transform.localPosition = new Vector3(0f, 2.2f, 0f);
            var canvas = nameGo.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.WorldSpace;
            var rt = nameGo.GetComponent<RectTransform>();
            rt.sizeDelta = new Vector2(240f, 40f);
            nameGo.transform.localScale = Vector3.one * 0.01f;

            var textGo = new GameObject("NameText");
            textGo.transform.SetParent(nameGo.transform, false);
            var tmp = textGo.AddComponent<TextMeshProUGUI>();
            tmp.text = username;
            tmp.fontSize = 26;
            tmp.alignment = TextAlignmentOptions.Center;
            tmp.color = Color.white;
            var textRt = textGo.GetComponent<RectTransform>();
            textRt.anchorMin = Vector2.zero;
            textRt.anchorMax = Vector2.one;
            textRt.offsetMin = Vector2.zero;
            textRt.offsetMax = Vector2.zero;

            return new CompanionAvatarRig
            {
                Root = root,
                NameText = tmp,
                IsFallbackCapsule = true
            };
        }

        private static void AttachSpeechBubble(CompanionAvatarRig rig)
        {
            var bubbleGo = new GameObject("WispSpeechBubble");
            bubbleGo.transform.SetParent(rig.Root.transform, false);
            bubbleGo.transform.localPosition = new Vector3(0f, 2.55f, 0f);
            bubbleGo.transform.localScale = Vector3.one * 0.0085f;

            var canvas = bubbleGo.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.WorldSpace;
            var rt = bubbleGo.GetComponent<RectTransform>();
            rt.sizeDelta = new Vector2(360f, 110f);

            var bgGo = new GameObject("Background");
            bgGo.transform.SetParent(bubbleGo.transform, false);
            var bgImg = bgGo.AddComponent<Image>();
            bgImg.color = new Color(0.06f, 0.10f, 0.16f, 0.82f);
            var bgRt = bgGo.GetComponent<RectTransform>();
            bgRt.anchorMin = Vector2.zero;
            bgRt.anchorMax = Vector2.one;
            bgRt.offsetMin = Vector2.zero;
            bgRt.offsetMax = Vector2.zero;

            var textGo = new GameObject("Text");
            textGo.transform.SetParent(bgGo.transform, false);
            var tmp = textGo.AddComponent<TextMeshProUGUI>();
            tmp.text = string.Empty;
            tmp.fontSize = 22;
            tmp.alignment = TextAlignmentOptions.Center;
            tmp.color = new Color(0.95f, 0.98f, 1f, 1f);
            tmp.enableWordWrapping = true;
            var textRt = textGo.GetComponent<RectTransform>();
            textRt.anchorMin = Vector2.zero;
            textRt.anchorMax = Vector2.one;
            textRt.offsetMin = new Vector2(14f, 10f);
            textRt.offsetMax = new Vector2(-14f, -10f);

            bubbleGo.SetActive(false);
            rig.BubbleRoot = bubbleGo;
            rig.BubbleText = tmp;
        }

        private static void AttachVisionCamera(CompanionAvatarRig rig)
        {
            var camGo = new GameObject("WispVisionCamera");
            camGo.transform.SetParent(rig.Root.transform, false);
            camGo.transform.localPosition = new Vector3(0f, 1.55f, 0.25f);
            var cam = camGo.AddComponent<Camera>();
            cam.enabled = false;
            cam.fieldOfView = 70f;
            cam.nearClipPlane = 0.2f;
            cam.farClipPlane = 600f;
            rig.VisionCamera = cam;
        }

        private static string GetRelativePath(Transform root, Transform target)
        {
            if (target == root) return string.Empty;
            var parts = new Stack<string>();
            var cur = target;
            while (cur != null && cur != root)
            {
                parts.Push(cur.name);
                cur = cur.parent;
            }
            return string.Join("/", parts);
        }

        private static Transform? FindByRelativePath(Transform root, string path)
        {
            return string.IsNullOrEmpty(path) ? root : root.Find(path);
        }
    }
}
