import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { ViewHelper } from 'three/addons/helpers/ViewHelper.js';
import { EditorControls } from '../editor/legacy/core/EditorControls.js';
import { SetPositionCommand } from '../editor/legacy/core/commands/SetPositionCommand.js';
import { SetRotationCommand } from '../editor/legacy/core/commands/SetRotationCommand.js';
import { SetScaleCommand } from '../editor/legacy/core/commands/SetScaleCommand.js';
import { applyIfcElementTransformFromObject, focusIfcSelection, getIfcSelectionForObject } from '../editor/runtime/ifcEditing.js';

function createRenderer(container, editor) {
  const antialias = !!editor.config.getKey('project/renderer/antialias');
  const renderer = new THREE.WebGLRenderer({ antialias });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.autoClear = false;
  container.appendChild(renderer.domElement);
  return renderer;
}

function getMousePosition(dom, x, y) {
  const rect = dom.getBoundingClientRect();
  return new THREE.Vector2((x - rect.left) / rect.width, (y - rect.top) / rect.height);
}

export function ViewportCanvas({ editor }) {
  const hostRef = useRef(null);
  const VIEW_HELPER_DIM = 128;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const renderer = createRenderer(host, editor);
    editor.runtime.renderer = renderer;
    editor.signals.rendererCreated.dispatch(renderer);

    const grid = new THREE.GridHelper(30, 30, 0x666666, 0x333333);
    editor.sceneHelpers.add(grid);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1.1);
    editor.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffffff, 1.2);
    dir.position.set(5, 10, 7);
    editor.scene.add(dir);

    const controls = new EditorControls(editor.camera);
    controls.connect(renderer.domElement);
    editor.controls = controls;

    const viewHelperState = { left: 10, top: 72 };
    const updateViewHelperPlacement = () => {
      const margin = 10;
      viewHelperState.left = margin;
      viewHelperState.top = Math.min(72, Math.max(margin, host.clientHeight - VIEW_HELPER_DIM - margin));

      viewHelperDom.style.left = `${viewHelperState.left}px`;
      viewHelperDom.style.top = `${viewHelperState.top}px`;
      viewHelperDom.style.width = `${VIEW_HELPER_DIM}px`;
      viewHelperDom.style.height = `${VIEW_HELPER_DIM}px`;
    };

    const viewHelperDom = document.createElement('div');
    viewHelperDom.className = 'view-helper-overlay';
    host.appendChild(viewHelperDom);
    const viewHelperDomProxy = {
      get offsetWidth() {
        return VIEW_HELPER_DIM;
      },
      get offsetHeight() {
        return VIEW_HELPER_DIM;
      },
      getBoundingClientRect() {
        return viewHelperDom.getBoundingClientRect();
      }
    };
    const viewHelper = new ViewHelper(editor.camera, viewHelperDomProxy);
    viewHelper.center = controls.center;
    updateViewHelperPlacement();

    const onViewHelperPointerDown = (event) => {
      event.stopPropagation();
    };

    const onViewHelperPointerUp = (event) => {
      event.stopPropagation();
      viewHelper.handleClick(event);
    };

    viewHelperDom.addEventListener('pointerdown', onViewHelperPointerDown);
    viewHelperDom.addEventListener('pointerup', onViewHelperPointerUp);

    let activeCamera = editor.viewportCamera || editor.camera;
    let ifcHighlightSelection = null;
    let ghostEnabled = editor.config.getKey('settings/viewport/ghostMode') === true;
    const ifcHighlightStyle = {
      color: new THREE.Color(0.16, 0.6, 1),
      opacity: 0.45,
      transparent: true
    };
    const ifcGhostHighlightStyle = {
      color: new THREE.Color(1, 0.45, 0.05),
      opacity: 1,
      transparent: true
    };
    const resolveIfcIndex = (selection) => {
      if (!selection) return null;
      if (selection.rootUuid) {
        const byRoot = editor.runtime?.ifc?.indicesByRootUuid?.[selection.rootUuid];
        if (byRoot) return byRoot;
      }
      return editor.runtime?.ifc?.indicesByModelId?.[selection.modelId] || null;
    };
    const resolveIfcRootFromObject = (object) => {
      let current = object || null;
      while (current) {
        if (current.userData?.ifcModelRoot) return current;
        current = current.parent || null;
      }
      return null;
    };
    const isIfcRenderable = (object) => {
      let current = object || null;
      while (current) {
        if (current.userData?.ifcModelRoot || current.userData?.ifc) return true;
        current = current.parent || null;
      }
      return false;
    };
    const ghostedRenderables = new Map();
    const ghostMaterialCache = new Map();
    const selectedAccentStates = new Map();

    const eachMaterial = (target, fn) => {
      if (!target) return;
      const material = target.material;
      if (Array.isArray(material)) {
        for (let i = 0; i < material.length; i += 1) fn(material[i]);
        return;
      }
      fn(material);
    };

    const getGhostMaterial = (material) => {
      try {
        if (!material || typeof material.clone !== 'function') return null;
        const key = material.uuid || `${material.type || 'material'}-${ghostMaterialCache.size}`;
        if (ghostMaterialCache.has(key)) return ghostMaterialCache.get(key);
        const ghost = material.clone();
        if (!ghost || typeof ghost !== 'object') return null;

        if (ghost?.color && typeof ghost.color.lerp === 'function') {
          ghost.color = ghost.color.clone().lerp(new THREE.Color(0x8ba5bf), 0.45);
        }

        ghost.transparent = true;
        ghost.opacity = Math.max(0.05, Math.min(0.16, Number(material.opacity) * 0.3 || 0.12));
        ghost.depthWrite = false;
        ghost.needsUpdate = true;
        ghostMaterialCache.set(key, ghost);
        return ghost;
      } catch (error) {
        console.warn('Ghost material clone failed:', error);
        return null;
      }
    };

    const restoreAllGhostMaterials = () => {
      for (const [renderable, originalMaterial] of ghostedRenderables.entries()) {
        if (!renderable) continue;
        renderable.material = originalMaterial;
      }
      ghostedRenderables.clear();
      for (const [renderable, prev] of selectedAccentStates.entries()) {
        if (!renderable) continue;
        eachMaterial(renderable, (material) => {
          const state = prev.get(material?.uuid || '');
          if (!material || !state) return;
          if (material.color && state.color) material.color.copy(state.color);
          if (material.emissive && state.emissive) material.emissive.copy(state.emissive);
          if ('emissiveIntensity' in material && state.emissiveIntensity !== null) material.emissiveIntensity = state.emissiveIntensity;
          if ('opacity' in material && state.opacity !== null) material.opacity = state.opacity;
          if ('transparent' in material && state.transparent !== null) material.transparent = state.transparent;
          material.needsUpdate = true;
        });
      }
      selectedAccentStates.clear();
    };

    const applySelectedAccent = (renderable) => {
      if (!renderable) return;
      if (!selectedAccentStates.has(renderable)) {
        const snapshot = new Map();
        eachMaterial(renderable, (material) => {
          if (!material) return;
          snapshot.set(material.uuid || '', {
            color: material.color?.clone?.() || null,
            emissive: material.emissive?.clone?.() || null,
            emissiveIntensity: 'emissiveIntensity' in material ? material.emissiveIntensity : null,
            opacity: 'opacity' in material ? material.opacity : null,
            transparent: 'transparent' in material ? material.transparent : null
          });
        });
        selectedAccentStates.set(renderable, snapshot);
      }

      eachMaterial(renderable, (material) => {
        if (!material) return;
        if (material.color && typeof material.color.lerp === 'function') {
          material.color = material.color.clone().lerp(new THREE.Color(0xffd58a), 0.35);
        }
        if (material.emissive && typeof material.emissive.lerp === 'function') {
          material.emissive = material.emissive.clone().lerp(new THREE.Color(0xff8c3a), 0.65);
          if ('emissiveIntensity' in material) material.emissiveIntensity = Math.max(0.6, material.emissiveIntensity || 0.6);
        }
        if ('transparent' in material) material.transparent = false;
        if ('opacity' in material) material.opacity = 1;
        material.needsUpdate = true;
      });
    };

    const removeSelectedAccent = (renderable) => {
      const prev = selectedAccentStates.get(renderable);
      if (!prev) return;
      eachMaterial(renderable, (material) => {
        const state = prev.get(material?.uuid || '');
        if (!material || !state) return;
        if (material.color && state.color) material.color.copy(state.color);
        if (material.emissive && state.emissive) material.emissive.copy(state.emissive);
        if ('emissiveIntensity' in material && state.emissiveIntensity !== null) material.emissiveIntensity = state.emissiveIntensity;
        if ('opacity' in material && state.opacity !== null) material.opacity = state.opacity;
        if ('transparent' in material && state.transparent !== null) material.transparent = state.transparent;
        material.needsUpdate = true;
      });
      selectedAccentStates.delete(renderable);
    };

    const isInsideSelectedBranch = (object, selectedObject) => {
      if (!object || !selectedObject) return false;
      if (object === selectedObject) return true;
      let current = object.parent;
      while (current) {
        if (current === selectedObject) return true;
        current = current.parent;
      }
      return false;
    };

    const resolveGhostProtectedObjects = () => {
      const selectedObject = editor.selected || null;
      if (!selectedObject) return [];

      const ifcSelection = editor.selectedIfcElement || null;
      if (ifcSelection) {
        if (ifcSelection.objectUuid) {
          const ifcObject = editor.objectByUuid(ifcSelection.objectUuid);
          if (ifcObject) return [ifcObject];
        }
        return [];
      }

      return [selectedObject];
    };

    const getSelectedIfcLocalIds = (selection) => {
      if (!selection) return [];
      if (Array.isArray(selection.localIds) && selection.localIds.length > 0) {
        return selection.localIds.map((id) => Number(id)).filter((id) => Number.isFinite(id));
      }
      const localId = Number(selection.localId);
      return Number.isFinite(localId) ? [localId] : [];
    };

    const applyFragmentsGhostState = async () => {
      const indicesByModelId = editor.runtime?.ifc?.indicesByModelId || {};
      const indices = Object.values(indicesByModelId);
      if (indices.length === 0) return false;

      const resetAll = indices.map((index) =>
        Promise.all([
          index.model.resetOpacity(undefined),
          index.model.resetColor(undefined)
        ]).catch((error) => console.warn('IFC ghost reset failed:', error))
      );
      await Promise.all(resetAll);

      if (!ghostEnabled) return true;

      const baseColor = new THREE.Color(0x77889d);
      const applyBaseGhost = indices.map((index) =>
        Promise.all([
          index.model.setOpacity(undefined, 0.12),
          index.model.setColor(undefined, baseColor)
        ]).catch((error) => console.warn('IFC ghost apply failed:', error))
      );
      await Promise.all(applyBaseGhost);

      const selection = editor.selectedIfcElement || null;
      const selectedIndex = resolveIfcIndex(selection);
      const selectedLocalIds = getSelectedIfcLocalIds(selection);
      if (selectedIndex?.model && selectedLocalIds.length > 0) {
        await Promise.all([
          selectedIndex.model.resetOpacity(selectedLocalIds),
          selectedIndex.model.resetColor(selectedLocalIds)
        ]).catch((error) => console.warn('IFC ghost selected reset failed:', error));
      }

      return true;
    };

    const applyGhostState = () => {
      const selectedObject = editor.selected || null;
      if (!ghostEnabled || !selectedObject || selectedObject === editor.scene || selectedObject === editor.camera) {
        restoreAllGhostMaterials();
        return;
      }

      const protectedObjects = resolveGhostProtectedObjects();
      const ifcSelection = editor.selectedIfcElement || null;
      const ifcStrict = !!(ifcSelection && (Number.isFinite(Number(ifcSelection.localId)) || (Array.isArray(ifcSelection.localIds) && ifcSelection.localIds.length > 0)));
      if (ifcStrict && protectedObjects.length === 0 && selectedObject) {
        protectedObjects.push(selectedObject);
      }

      if (!ifcStrict && protectedObjects.length === 0) {
        restoreAllGhostMaterials();
        return;
      }

      editor.scene.traverse((object) => {
        if (isIfcRenderable(object)) return;
        if (!(object?.isMesh || object?.isLine || object?.isPoints || object?.isSprite)) return;
        const keepOpaque = ifcStrict
          ? protectedObjects.some((candidate) => object === candidate)
          : protectedObjects.some((candidate) => isInsideSelectedBranch(object, candidate));

        if (keepOpaque) {
          const originalMaterial = ghostedRenderables.get(object);
          if (originalMaterial !== undefined) {
            object.material = originalMaterial;
            ghostedRenderables.delete(object);
          }
          applySelectedAccent(object);
          return;
        }
        removeSelectedAccent(object);

        if (!ghostedRenderables.has(object)) {
          ghostedRenderables.set(object, object.material);
        }

        const sourceMaterial = ghostedRenderables.get(object);
        if (Array.isArray(sourceMaterial)) {
          const ghostMaterials = sourceMaterial.map((material) => getGhostMaterial(material)).filter(Boolean);
          if (ghostMaterials.length > 0) {
            object.material = ghostMaterials;
          }
        } else {
          const ghostMaterial = getGhostMaterial(sourceMaterial);
          if (ghostMaterial) {
            object.material = ghostMaterial;
          }
        }
      });
    };
    let ghostRafId = 0;
    let ghostApplyToken = 0;
    const scheduleGhostState = () => {
      if (ghostRafId) return;
      ghostRafId = window.requestAnimationFrame(() => {
        ghostRafId = 0;
        const token = ++ghostApplyToken;
        applyFragmentsGhostState()
          .catch((error) => console.warn('IFC ghost update failed:', error))
          .finally(() => {
            if (token !== ghostApplyToken) return;
            try {
              applyGhostState();
            } catch (error) {
              console.warn('Ghost update failed:', error);
            }
          });
      });
    };

    const transformControls = new TransformControls(activeCamera, renderer.domElement);
    editor.sceneHelpers.add(transformControls.getHelper());

    const wireframeOverride = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true });
    const normalsOverride = new THREE.MeshNormalMaterial();

    let objectPositionOnDown = null;
    let objectRotationOnDown = null;
    let objectScaleOnDown = null;

    transformControls.addEventListener('objectChange', () => {
      if (transformControls.object) {
        editor.signals.objectChanged.dispatch(transformControls.object);
      }
    });

    transformControls.addEventListener('mouseDown', () => {
      const object = transformControls.object;
      if (!object) return;
      objectPositionOnDown = object.position.clone();
      objectRotationOnDown = object.rotation.clone();
      objectScaleOnDown = object.scale.clone();
      controls.enabled = false;
    });

    transformControls.addEventListener('mouseUp', async () => {
      const object = transformControls.object;
      if (!object) {
        controls.enabled = true;
        return;
      }

      const ifcSelection = getIfcSelectionForObject(editor, object);
      if (ifcSelection) {
        try {
          await applyIfcElementTransformFromObject(editor, ifcSelection, object);
          editor.selectIfcElement(ifcSelection);
          editor.focus(object);
        } catch (error) {
          console.error('Failed to apply IFC transform:', error);
        } finally {
          controls.enabled = true;
        }
        return;
      }

      const mode = transformControls.getMode();
      if (mode === 'translate' && !objectPositionOnDown.equals(object.position)) {
        editor.execute(new SetPositionCommand(editor, object, object.position, objectPositionOnDown));
      }

      if (mode === 'rotate' && !objectRotationOnDown.equals(object.rotation)) {
        editor.execute(new SetRotationCommand(editor, object, object.rotation, objectRotationOnDown));
      }

      if (mode === 'scale' && !objectScaleOnDown.equals(object.scale)) {
        editor.execute(new SetScaleCommand(editor, object, object.scale, objectScaleOnDown));
      }

      controls.enabled = true;
    });

    const onSelected = (object) => {
      if (object && object !== editor.camera && object.parent) {
        transformControls.attach(object);
      } else {
        transformControls.detach();
      }
      scheduleGhostState();
    };

    const clearIfcHighlight = async (selection) => {
      if (!selection) return;
      const model = resolveIfcIndex(selection)?.model;
      if (!model) return;
      try {
        await model.resetHighlight(selection.localIds || (Number.isFinite(selection.localId) ? [selection.localId] : undefined));
      } catch (error) {
        console.warn('IFC reset highlight failed:', error);
      }
    };

    const applyIfcHighlight = async (selection) => {
      if (!selection) return;
      const model = resolveIfcIndex(selection)?.model;
      if (!model) return;
      try {
        const style = ghostEnabled ? ifcGhostHighlightStyle : ifcHighlightStyle;
        await model.highlight(selection.localIds || (Number.isFinite(selection.localId) ? [selection.localId] : undefined), style);
      } catch (error) {
        console.warn('IFC highlight failed:', error);
      }
    };

    const onIfcElementSelected = (selection) => {
      const previous = ifcHighlightSelection;
      ifcHighlightSelection = selection || null;
      clearIfcHighlight(previous).finally(() => {
        applyIfcHighlight(ifcHighlightSelection);
      });
      scheduleGhostState();
    };

    const onGhostModeChanged = (enabled) => {
      ghostEnabled = !!enabled;
      if (ifcHighlightSelection) {
        clearIfcHighlight(ifcHighlightSelection).finally(() => {
          applyIfcHighlight(ifcHighlightSelection);
        });
      }
      scheduleGhostState();
    };

    const onTransformModeChanged = (mode) => transformControls.setMode(mode);
    const onSpaceChanged = (space) => transformControls.setSpace(space);

    const onSnapChanged = (value) => {
      transformControls.setTranslationSnap(value);
      transformControls.setScaleSnap(value === null ? null : value / 10);
      transformControls.setRotationSnap(value === null ? null : THREE.MathUtils.degToRad(value));
    };

    const onFocus = (object) => controls.focus(object);

    const onViewportCameraChanged = () => {
      activeCamera = editor.viewportCamera || editor.camera;
      transformControls.camera = activeCamera;
    };

    const onViewportShadingChanged = () => {
      const mode = editor.viewportShading;

      if (mode === 'wireframe') {
        editor.scene.overrideMaterial = wireframeOverride;
      } else if (mode === 'normals') {
        editor.scene.overrideMaterial = normalsOverride;
      } else {
        editor.scene.overrideMaterial = null;
      }
    };

    const onShowHelpersChanged = (states) => {
      grid.visible = !!states.gridHelper;

      const helpers = Object.values(editor.helpers);
      for (const helper of helpers) {
        let sourceObject = null;

        helper.traverse((child) => {
          if (sourceObject) return;
          if (child.name === 'picker' && child.userData?.object) {
            sourceObject = child.userData.object;
          }
        });

        if (!sourceObject) {
          helper.visible = true;
          continue;
        }

        if (sourceObject.isCamera) {
          helper.visible = !!states.cameraHelpers;
        } else if (sourceObject.isLight) {
          helper.visible = !!states.lightHelpers;
        } else if (sourceObject.isBone || sourceObject.isSkinnedMesh) {
          helper.visible = !!states.skeletonHelpers;
        } else {
          helper.visible = true;
        }
      }
    };

    editor.signals.objectSelected.add(onSelected);
    editor.signals.ifcElementSelected.add(onIfcElementSelected);
    editor.signals.objectChanged.add(scheduleGhostState);
    editor.signals.transformModeChanged.add(onTransformModeChanged);
    editor.signals.spaceChanged.add(onSpaceChanged);
    editor.signals.snapChanged.add(onSnapChanged);
    editor.signals.objectFocused.add(onFocus);
    editor.signals.showHelpersChanged.add(onShowHelpersChanged);
    editor.signals.sceneGraphChanged.add(scheduleGhostState);
    editor.signals.viewportCameraChanged.add(onViewportCameraChanged);
    editor.signals.viewportShadingChanged.add(onViewportShadingChanged);
    editor.signals.ghostModeChanged.add(onGhostModeChanged);

    const down = new THREE.Vector2();
    const up = new THREE.Vector2();

    const onPointerDown = (event) => {
      if (event.target !== renderer.domElement) return;
      down.copy(getMousePosition(host, event.clientX, event.clientY));
    };

    const onPointerUp = async (event) => {
      if (event.target !== renderer.domElement) return;
      up.copy(getMousePosition(host, event.clientX, event.clientY));
      if (down.distanceTo(up) > 0.001) return;

      const ifcRuntime = editor.runtime?.ifc;
      if (ifcRuntime?.fragments && activeCamera) {
        try {
          const hit = await ifcRuntime.fragments.raycast({
            camera: activeCamera,
            mouse: new THREE.Vector2(event.clientX, event.clientY),
            dom: renderer.domElement
          });

          if (hit?.fragments?.modelId && Number.isFinite(Number(hit.localId))) {
            const modelId = hit.fragments.modelId;
            const localId = Number(hit.localId);
            const rootFromHit = resolveIfcRootFromObject(hit.object);
            const index = rootFromHit?.uuid
              ? ifcRuntime.indicesByRootUuid?.[rootFromHit.uuid]
              : ifcRuntime.indicesByModelId?.[modelId];
            const entry = index?.byLocalId?.[localId] || null;

            if (entry && !entry.objectUuid && hit.object?.uuid) {
              entry.objectUuid = hit.object.uuid;
              ifcRuntime.indicesByObjectUuid[hit.object.uuid] = entry;
            }

            const object = entry?.objectUuid ? editor.objectByUuid(entry.objectUuid) : (index?.rootUuid ? editor.objectByUuid(index.rootUuid) : null);
            if (object) {
              if (!object.userData) object.userData = {};
              object.userData.ifc = {
                modelId,
                rootUuid: index?.rootUuid || rootFromHit?.uuid || null,
                localId,
                expressId: localId,
                ifcClass: entry?.ifcClass || 'IFCUNKNOWN'
              };
              editor.select(object);
              editor.focus(object);
            }

              const ifcSelection = {
                modelId,
                rootUuid: index?.rootUuid || rootFromHit?.uuid || null,
                localId,
                localIds: [localId],
                expressId: localId,
                ifcClass: entry?.ifcClass || 'IFCUNKNOWN',
                objectUuid: entry?.objectUuid || hit.object?.uuid || null
              };
              editor.selectIfcElement(ifcSelection);
              if (editor.config.getKey('settings/ifc/autoFocusSelection') !== false) {
                focusIfcSelection(editor, ifcSelection).catch((error) => console.warn('IFC focus failed:', error));
              }
              return;
            }
        } catch (error) {
          console.warn('IFC raycast failed, falling back to legacy selector:', error);
        }
      }

      const intersects = editor.selector.getPointerIntersects(up, activeCamera);
      editor.signals.intersectionsDetected.dispatch(intersects);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const updateAspectRatio = () => {
      const aspect = host.clientWidth / Math.max(1, host.clientHeight);

      for (const uuid in editor.cameras) {
        const camera = editor.cameras[uuid];

        if (camera.isPerspectiveCamera) {
          camera.aspect = aspect;
        } else if (camera.isOrthographicCamera) {
          camera.left = -aspect;
          camera.right = aspect;
        }

        camera.updateProjectionMatrix();

        const cameraHelper = editor.helpers[camera.id];
        if (cameraHelper) cameraHelper.update();
      }
    };

    const resizeObserver = new ResizeObserver(() => {
      updateAspectRatio();
      updateViewHelperPlacement();
      renderer.setSize(host.clientWidth, host.clientHeight);
      editor.signals.rendererUpdated.dispatch(renderer);
      editor.signals.windowResize.dispatch();
    });
    resizeObserver.observe(host);

    editor.setViewportCamera(editor.camera.uuid);
    editor.setViewportShading('solid');
    editor.signals.transformModeChanged.dispatch('translate');
    editor.signals.spaceChanged.dispatch('world');
    scheduleGhostState();

    const clock = new THREE.Clock();
    let frameId = 0;
    let ifcUpdateInFlight = false;
    const tick = () => {
      frameId = requestAnimationFrame(tick);
      const delta = clock.getDelta();

      if (viewHelper.animating === true) {
        viewHelper.update(delta);
      }

      renderer.clear();
      renderer.render(editor.scene, activeCamera);
      renderer.render(editor.sceneHelpers, activeCamera);

      const ifcRuntime = editor.runtime?.ifc;
      if (ifcRuntime?.fragments?.core && !ifcUpdateInFlight) {
        ifcUpdateInFlight = true;
        ifcRuntime.fragments.core
          .update()
          .catch((error) => console.error('IFC fragments update failed:', error))
          .finally(() => {
            ifcUpdateInFlight = false;
          });
      }

      if (activeCamera === editor.camera) {
        const yFromBottom = Math.max(0, host.clientHeight - viewHelperState.top - VIEW_HELPER_DIM);
        const originalSetViewport = renderer.setViewport.bind(renderer);
        renderer.setViewport = (x, y, width, height) => {
          if (width === VIEW_HELPER_DIM && height === VIEW_HELPER_DIM) {
            return originalSetViewport(viewHelperState.left, yFromBottom, width, height);
          }
          return originalSetViewport(x, y, width, height);
        };
        viewHelper.render(renderer);
        renderer.setViewport = originalSetViewport;
      }
    };
    tick();

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);

      editor.signals.objectSelected.remove(onSelected);
      editor.signals.ifcElementSelected.remove(onIfcElementSelected);
      editor.signals.objectChanged.remove(scheduleGhostState);
      editor.signals.transformModeChanged.remove(onTransformModeChanged);
      editor.signals.spaceChanged.remove(onSpaceChanged);
      editor.signals.snapChanged.remove(onSnapChanged);
      editor.signals.objectFocused.remove(onFocus);
      editor.signals.showHelpersChanged.remove(onShowHelpersChanged);
      editor.signals.sceneGraphChanged.remove(scheduleGhostState);
      editor.signals.viewportCameraChanged.remove(onViewportCameraChanged);
      editor.signals.viewportShadingChanged.remove(onViewportShadingChanged);
      editor.signals.ghostModeChanged.remove(onGhostModeChanged);

      if (ghostRafId) window.cancelAnimationFrame(ghostRafId);
      editor.scene.overrideMaterial = null;
      wireframeOverride.dispose();
      normalsOverride.dispose();
      restoreAllGhostMaterials();
      for (const material of ghostMaterialCache.values()) {
        material.dispose?.();
      }
      ghostMaterialCache.clear();

      viewHelperDom.removeEventListener('pointerdown', onViewHelperPointerDown);
      viewHelperDom.removeEventListener('pointerup', onViewHelperPointerUp);
      editor.sceneHelpers.remove(grid);
      editor.sceneHelpers.remove(transformControls.getHelper());
      editor.scene.remove(hemi);
      editor.scene.remove(dir);
      controls.disconnect();
      transformControls.dispose();
      renderer.dispose();
      editor.runtime.renderer = null;
      host.innerHTML = '';
    };
  }, [editor]);

  return <div ref={hostRef} className="viewport-canvas" />;
}
