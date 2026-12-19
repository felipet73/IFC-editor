import * as THREE from 'three';

function normalizeIfcSelection(selection) {
  if (!selection) return null;
  const modelId = String(selection.modelId || '');
  const localId = Number(selection.localId ?? selection.expressId);
  const localIds = Array.isArray(selection.localIds)
    ? selection.localIds.map((id) => Number(id)).filter((id) => Number.isFinite(id))
    : [];
  if (Number.isFinite(localId) && !localIds.includes(localId)) localIds.unshift(localId);
  if (!modelId || localIds.length === 0) return null;
  return {
    modelId,
    rootUuid: selection.rootUuid || null,
    localId: Number.isFinite(localId) ? localId : null,
    localIds,
    expressId: Number.isFinite(localId) ? Number(selection.expressId ?? localId) : null,
    ifcClass: selection.ifcClass || 'IFCUNKNOWN',
    objectUuid: selection.objectUuid || null,
    label: selection.label || null,
    groupType: selection.groupType || null
  };
}

function resolveIfcIndex(editor, selection) {
  const runtimeIfc = editor?.runtime?.ifc;
  if (!runtimeIfc || !selection) return null;
  if (selection.rootUuid) {
    const byRoot = runtimeIfc.indicesByRootUuid?.[selection.rootUuid];
    if (byRoot) return byRoot;
  }
  return runtimeIfc.indicesByModelId?.[selection.modelId] || null;
}

export function getIfcSelectionForObject(editor, object) {
  const selectedIfc = normalizeIfcSelection(editor?.selectedIfcElement);
  if (selectedIfc) return selectedIfc;
  return normalizeIfcSelection(object?.userData?.ifc);
}

async function getIfcElement(editor, ifcSelection) {
  const selection = normalizeIfcSelection(ifcSelection);
  if (!selection || selection.localId === null) return null;
  const index = resolveIfcIndex(editor, selection);
  const fragmentsEditor = editor?.runtime?.ifc?.fragments?.core?.editor;
  if (!fragmentsEditor) return null;
  const modelId = index?.modelId || selection.modelId;
  const elements = await fragmentsEditor.getElements(modelId, [selection.localId]);
  if (!elements || elements.length === 0) return null;
  return { selection: { ...selection, modelId }, fragmentsEditor, element: elements[0] };
}

async function persistIfcElement(editor, selection, fragmentsEditor, element) {
  await fragmentsEditor.applyChanges(selection.modelId, [element]);
  const core = editor?.runtime?.ifc?.fragments?.core;
  if (core) await core.update(true);
  editor.signals.objectChanged.dispatch(editor.selected || null);
  editor.signals.sceneGraphChanged.dispatch();
}

export async function applyIfcElementTransformFromObject(editor, ifcSelection, sourceObject) {
  const context = await getIfcElement(editor, ifcSelection);
  if (!context || !sourceObject) return false;

  const { selection, fragmentsEditor, element } = context;
  const meshes = await element.getMeshes();
  if (!meshes) return false;

  sourceObject.updateWorldMatrix(true, false);

  meshes.matrixAutoUpdate = false;
  meshes.matrix.copy(sourceObject.matrixWorld);
  meshes.matrix.decompose(meshes.position, meshes.quaternion, meshes.scale);
  meshes.updateMatrixWorld(true);

  await element.setMeshes(meshes);
  await persistIfcElement(editor, selection, fragmentsEditor, element);
  return true;
}

export async function applyIfcElementPrs(editor, ifcSelection, nextPrs = {}) {
  const context = await getIfcElement(editor, ifcSelection);
  if (!context) return false;

  const { selection, fragmentsEditor, element } = context;
  const meshes = await element.getMeshes();
  if (!meshes) return false;

  if (nextPrs.position instanceof THREE.Vector3) {
    meshes.position.copy(nextPrs.position);
  }

  if (nextPrs.rotation instanceof THREE.Euler) {
    meshes.rotation.copy(nextPrs.rotation);
  }

  if (nextPrs.scale instanceof THREE.Vector3) {
    meshes.scale.copy(nextPrs.scale);
  }

  meshes.updateMatrix();
  meshes.updateMatrixWorld(true);

  await element.setMeshes(meshes);
  await persistIfcElement(editor, selection, fragmentsEditor, element);
  return true;
}

export async function setIfcSelectionVisibility(editor, ifcSelection, visible) {
  const selection = normalizeIfcSelection(ifcSelection);
  if (!selection) return false;
  const model = resolveIfcIndex(editor, selection)?.model;
  if (!model) return false;
  await model.setVisible(selection.localIds, !!visible);
  const core = editor?.runtime?.ifc?.fragments?.core;
  if (core) await core.update(true);
  editor.signals.sceneGraphChanged.dispatch();
  return true;
}

export async function updateIfcItemAttributes(editor, ifcSelection, patch = {}) {
  const selection = normalizeIfcSelection(ifcSelection);
  if (!selection || selection.localId === null) return false;
  const index = resolveIfcIndex(editor, selection);
  const fragmentsEditor = editor?.runtime?.ifc?.fragments?.core?.editor;
  const model = index?.model;
  if (!fragmentsEditor || !model) return false;

  const [item] = await model.getItemsData([selection.localId]);
  if (!item) return false;

  const next = { ...item };
  for (const [key, value] of Object.entries(patch)) {
    next[key] = { value };
  }

  fragmentsEditor.setItem(index.modelId, next);
  await fragmentsEditor.applyChanges(index.modelId);
  const core = editor?.runtime?.ifc?.fragments?.core;
  if (core) await core.update(true);
  editor.signals.objectChanged.dispatch(editor.selected || null);
  editor.signals.sceneGraphChanged.dispatch();
  return true;
}

export async function focusIfcSelection(editor, ifcSelection) {
  const selection = normalizeIfcSelection(ifcSelection);
  if (!selection) return false;
  const model = resolveIfcIndex(editor, selection)?.model;
  const camera = editor?.viewportCamera || editor?.camera;
  const controls = editor?.controls;
  if (!model || !camera || !controls) return false;

  const box = await model.getMergedBox(selection.localIds);
  if (!box || box.isEmpty()) return false;
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(0.1, box.getSize(new THREE.Vector3()).length() * 0.5);

  const direction = new THREE.Vector3(0, 0, 1).applyQuaternion(camera.quaternion).normalize();
  camera.position.copy(center.clone().add(direction.multiplyScalar(radius * 3.5)));
  camera.lookAt(center);
  camera.updateProjectionMatrix();
  controls.center.copy(center);
  editor.signals.cameraChanged.dispatch(camera);
  return true;
}
