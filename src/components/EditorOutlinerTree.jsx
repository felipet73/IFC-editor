import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TreeViewComponent } from '@syncfusion/ej2-react-navigations';
import { MoveObjectCommand } from '../editor/legacy/core/commands/MoveObjectCommand.js';
import { focusIfcSelection, setIfcSelectionVisibility } from '../editor/runtime/ifcEditing.js';

const ROOT_ID = '__scene__';
const SCENE_DOC_PREFIX = '__scene_doc__';
const IFC_CLASS_PREFIX = '__ifc_class__';
const IFC_ITEM_PREFIX = '__ifc_item__';
const IFC_LEVEL_PREFIX = '__ifc_level__';

function makeIfcItemNodeId(modelId, localId) {
  return `${IFC_ITEM_PREFIX}${modelId}::${localId}`;
}

function getNodeId(nodeData) {
  if (!nodeData) return '';
  if (Array.isArray(nodeData)) return String(nodeData[0]?.id || '');
  return String(nodeData.id || '');
}

function getIconClass(object) {
  if (!object) return 'outliner-icon outliner-icon-root';
  if (object.isCamera) return 'outliner-icon outliner-icon-camera';
  if (object.isLight) return 'outliner-icon outliner-icon-light';
  if (object.isMesh) return 'outliner-icon outliner-icon-mesh';
  if (object.isGroup) return 'outliner-icon outliner-icon-group';
  return 'outliner-icon outliner-icon-object';
}

function toTreeNode(object) {
  return {
    id: object.uuid,
    name: object.name && object.name.trim() ? object.name : object.type,
    icon: getIconClass(object),
    nodeType: 'object',
    objectUuid: object.uuid,
    visible: object.visible !== false,
    expanded: true,
    children: object.children.map((child) => toTreeNode(child))
  };
}

function toIfcTreeNode(rootObject, ifcIndex) {
  const classNames = Object.keys(ifcIndex?.classMap || {}).sort((a, b) => a.localeCompare(b));
  const classNodes = classNames.map((ifcClass) => {
    const entries = (ifcIndex.classMap[ifcClass] || []).slice().sort((a, b) => a.name.localeCompare(b.name));
    const classId = `${IFC_CLASS_PREFIX}${rootObject.uuid}::${ifcClass}`;
    return {
      id: classId,
      name: `${ifcClass} (${entries.length})`,
      icon: 'outliner-icon outliner-icon-group',
      nodeType: 'ifc-class',
      modelId: ifcIndex.modelId,
      rootUuid: ifcIndex.rootUuid,
      localIds: entries.map((entry) => entry.localId),
      visible: true,
      children: entries.map((entry) => ({
        id: makeIfcItemNodeId(ifcIndex.modelId, entry.localId),
        name: entry.name || `${ifcClass} #${entry.localId}`,
        icon: 'outliner-icon outliner-icon-mesh',
        nodeType: 'ifc-item',
        modelId: ifcIndex.modelId,
        rootUuid: ifcIndex.rootUuid,
        localId: entry.localId,
        localIds: [entry.localId],
        ifcClass: entry.ifcClass,
        objectUuid: entry.objectUuid || null,
        visible: true,
        children: []
      }))
    };
  });

  return {
    id: rootObject.uuid,
    name: rootObject.name && rootObject.name.trim() ? rootObject.name : rootObject.type,
    icon: getIconClass(rootObject),
    nodeType: 'ifc-root',
    objectUuid: rootObject.uuid,
    visible: rootObject.visible !== false,
    expanded: true,
    children: classNodes
  };
}

function toIfcTreeNodeByLevels(rootObject, ifcIndex) {
  const groups = Array.isArray(ifcIndex?.levelGroups) ? ifcIndex.levelGroups : [];
  if (groups.length === 0) return toIfcTreeNode(rootObject, ifcIndex);

  const levelNodes = groups
    .slice()
    .sort((a, b) => String(a.storeyName || '').localeCompare(String(b.storeyName || '')))
    .map((group) => {
      const entries = (group.entries || []).slice().sort((a, b) => a.name.localeCompare(b.name));
      const levelId = `${IFC_LEVEL_PREFIX}${rootObject.uuid}::${group.storeyLocalId}`;
      return {
        id: levelId,
        name: `${group.storeyName || `Level ${group.storeyLocalId}`} (${entries.length})`,
        icon: 'outliner-icon outliner-icon-group',
        nodeType: 'ifc-level',
        modelId: ifcIndex.modelId,
        rootUuid: ifcIndex.rootUuid,
        localIds: entries.map((entry) => entry.localId),
        visible: true,
        children: entries.map((entry) => ({
          id: makeIfcItemNodeId(ifcIndex.modelId, entry.localId),
          name: entry.name || `${entry.ifcClass} #${entry.localId}`,
          icon: 'outliner-icon outliner-icon-mesh',
          nodeType: 'ifc-item',
          modelId: ifcIndex.modelId,
          rootUuid: ifcIndex.rootUuid,
          localId: entry.localId,
          localIds: [entry.localId],
          ifcClass: entry.ifcClass,
          objectUuid: entry.objectUuid || null,
          visible: true,
          children: []
        }))
      };
    });

  return {
    id: rootObject.uuid,
    name: rootObject.name && rootObject.name.trim() ? rootObject.name : rootObject.type,
    icon: getIconClass(rootObject),
    nodeType: 'ifc-root',
    objectUuid: rootObject.uuid,
    visible: rootObject.visible !== false,
    expanded: true,
    children: levelNodes
  };
}

function toTreeData(editor, groupingMode) {
  const documents = editor.getSceneDocuments?.() || [];
  const fallbackSceneId = documents[0]?.id || 'default-scene-doc';
  const ifcByRootUuid = editor.runtime?.ifc?.indicesByRootUuid || {};

  const resolveSceneId = (object) => {
    const sceneId = object?.userData?.sceneDocumentId;
    return sceneId || fallbackSceneId;
  };

  const groupedChildren = new Map();
  for (const doc of documents) groupedChildren.set(doc.id, []);

  for (const child of editor.scene.children) {
    const sceneId = resolveSceneId(child);
    if (!groupedChildren.has(sceneId)) groupedChildren.set(sceneId, []);
    groupedChildren.get(sceneId).push(child);
  }

  const sceneChildren = documents.map((doc) => ({
    id: `${SCENE_DOC_PREFIX}${doc.id}`,
    name: doc.name || 'Scene',
    icon: 'outliner-icon outliner-icon-group',
    expanded: true,
    children: (groupedChildren.get(doc.id) || []).map((child) => {
      if (child?.userData?.ifcModelRoot && ifcByRootUuid[child.uuid]) {
        return groupingMode === 'levels'
          ? toIfcTreeNodeByLevels(child, ifcByRootUuid[child.uuid])
          : toIfcTreeNode(child, ifcByRootUuid[child.uuid]);
      }
      return toTreeNode(child);
    })
  }));

  return [
    {
      id: ROOT_ID,
      name: editor.scene.name || 'Scene',
      icon: 'outliner-icon outliner-icon-root',
      expanded: true,
      children: sceneChildren
    }
  ];
}

function findNodePath(nodes, targetId) {
  for (const node of nodes || []) {
    if (node.id === targetId) return [node.id];
    const childPath = findNodePath(node.children || [], targetId);
    if (childPath.length > 0) return [node.id, ...childPath];
  }
  return [];
}

function mergeExpandedNodes(current, path) {
  const set = new Set(current || []);
  for (let i = 0; i < path.length - 1; i += 1) {
    set.add(path[i]);
  }
  const merged = Array.from(set);
  const prev = current || [];
  const same = merged.length === prev.length && merged.every((id, index) => id === prev[index]);
  return same ? prev : merged;
}

function isAncestor(potentialAncestor, object) {
  let current = object?.parent;
  while (current) {
    if (current === potentialAncestor) return true;
    current = current.parent;
  }
  return false;
}

function computeAfterReference(targetObject) {
  if (!targetObject?.parent) return null;
  const siblings = targetObject.parent.children;
  const index = siblings.indexOf(targetObject);
  return siblings[index + 1] || null;
}

export const EditorOutlinerTree = memo(function EditorOutlinerTree({ editor, sceneGraphVersion }) {
  const _sceneGraphVersion = sceneGraphVersion;
  const hostRef = useRef(null);
  const treeRef = useRef(null);
  const [treeHeight, setTreeHeight] = useState(240);
  const [labelsVersion, setLabelsVersion] = useState(0);
  const [groupingMode, setGroupingMode] = useState('classes');
  const [expandedNodeIds, setExpandedNodeIds] = useState([ROOT_ID]);
  const treeData = useMemo(() => toTreeData(editor, groupingMode), [editor, groupingMode, labelsVersion]);
  const treeFields = useMemo(
    () => ({ dataSource: treeData, id: 'id', text: 'name', child: 'children', iconCss: 'icon' }),
    [treeData]
  );
  const nodeById = useMemo(() => {
    const result = {};
    const visit = (nodes) => {
      for (const node of nodes || []) {
        result[node.id] = node;
        visit(node.children || []);
      }
    };
    visit(treeData);
    return result;
  }, [treeData]);
  const allTreeNodeIds = useMemo(() => Object.keys(nodeById), [nodeById]);
  const [selectedUuid, setSelectedUuid] = useState(() => {
    if (!editor.selected) return '';
    return editor.selected === editor.scene ? ROOT_ID : editor.selected.uuid;
  });
  const [selectedIfcNodeId, setSelectedIfcNodeId] = useState('');
  const [selectedVirtualNodeId, setSelectedVirtualNodeId] = useState('');
  const lastAppliedSelectionRef = useRef('');
  const objectLabelCacheRef = useRef(new Map());
  const sceneStructureSignatureRef = useRef('');

  useEffect(() => {
    const onSelected = (object) => {
      if (!object) {
        setSelectedUuid('');
        setSelectedVirtualNodeId('');
        return;
      }
      if (object?.userData?.ifc) {
        setSelectedVirtualNodeId('');
        return;
      }
      setSelectedUuid(object === editor.scene ? ROOT_ID : object.uuid);
      setSelectedVirtualNodeId('');
    };

    const onCleared = () => setSelectedUuid('');

    editor.signals.objectSelected.add(onSelected);
    editor.signals.editorCleared.add(onCleared);
    return () => {
      editor.signals.objectSelected.remove(onSelected);
      editor.signals.editorCleared.remove(onCleared);
    };
  }, [editor]);

  useEffect(() => {
    const onIfcSelected = (selection) => {
      if (!selection?.modelId || !Number.isFinite(Number(selection.localId))) {
        setSelectedIfcNodeId('');
        return;
      }
      setSelectedVirtualNodeId('');
      setSelectedIfcNodeId(makeIfcItemNodeId(selection.modelId, Number(selection.localId)));
    };

    editor.signals.ifcElementSelected.add(onIfcSelected);
    return () => {
      editor.signals.ifcElementSelected.remove(onIfcSelected);
    };
  }, [editor]);

  useEffect(() => {
    let rafId = 0;
    let queued = false;

    const bumpLabels = () => {
      if (queued) return;
      queued = true;
      rafId = window.requestAnimationFrame(() => {
        queued = false;
        setLabelsVersion((value) => value + 1);
      });
    };

    const toLabel = (object) => {
      if (!object) return '';
      const name = typeof object.name === 'string' ? object.name.trim() : '';
      return name || object.type || '';
    };

    const cacheObjectLabel = (object) => {
      if (!object?.uuid) return;
      objectLabelCacheRef.current.set(object.uuid, toLabel(object));
    };

    const onObjectChanged = (object) => {
      if (!object?.uuid) return;
      const nextLabel = toLabel(object);
      const prevLabel = objectLabelCacheRef.current.get(object.uuid);
      if (prevLabel === undefined) {
        objectLabelCacheRef.current.set(object.uuid, nextLabel);
        return;
      }
      if (prevLabel !== nextLabel) {
        objectLabelCacheRef.current.set(object.uuid, nextLabel);
        bumpLabels();
      }
    };

    const getSceneStructureSignature = () => {
      const docs = (editor.getSceneDocuments?.() || [])
        .map((doc) => `${String(doc.id || '')}:${String(doc.name || '')}`)
        .join('|');
      const nodes = [];
      editor.scene.traverse((child) => {
        nodes.push(`${child.uuid}:${child.parent?.uuid || ''}`);
      });
      return `${docs}#${nodes.join('|')}`;
    };

    const rebuildCache = () => {
      const nextSignature = getSceneStructureSignature();
      if (sceneStructureSignatureRef.current === nextSignature) return;
      sceneStructureSignatureRef.current = nextSignature;
      objectLabelCacheRef.current.clear();
      editor.scene.traverse((child) => cacheObjectLabel(child));
      bumpLabels();
    };

    rebuildCache();
    editor.signals.objectChanged.add(onObjectChanged);
    editor.signals.sceneGraphChanged.add(rebuildCache);
    editor.signals.editorCleared.add(rebuildCache);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      editor.signals.objectChanged.remove(onObjectChanged);
      editor.signals.sceneGraphChanged.remove(rebuildCache);
      editor.signals.editorCleared.remove(rebuildCache);
    };
  }, [editor]);

  useEffect(() => {
    const targetSelected = selectedVirtualNodeId || selectedIfcNodeId || selectedUuid;
    const treeObj = treeRef.current;
    if (!treeObj || !targetSelected) return;
    if (lastAppliedSelectionRef.current === targetSelected) return;
    lastAppliedSelectionRef.current = targetSelected;
    try {
      treeObj.selectedNodes = [targetSelected];
    } catch {
      // ignore selection sync failures
    }
  }, [selectedUuid, selectedIfcNodeId, selectedVirtualNodeId]);

  useEffect(() => {
    const targetId = selectedVirtualNodeId || selectedIfcNodeId || selectedUuid;
    if (!targetId) return;
    const path = findNodePath(treeData, targetId);
    if (path.length === 0) return;
    setExpandedNodeIds((prev) => mergeExpandedNodes(prev, path));
  }, [treeData, selectedUuid, selectedIfcNodeId, selectedVirtualNodeId]);

  useEffect(() => {
    const validIds = new Set(allTreeNodeIds);
    setExpandedNodeIds((prev) => {
      const filtered = (prev || []).filter((id) => validIds.has(id));
      if (!filtered.includes(ROOT_ID)) filtered.unshift(ROOT_ID);
      const same = filtered.length === prev.length && filtered.every((id, index) => id === prev[index]);
      return same ? prev : filtered;
    });
  }, [allTreeNodeIds]);

  useEffect(() => {
    const targetSelected = selectedVirtualNodeId || selectedIfcNodeId || selectedUuid;
    if (!targetSelected) return;
    const host = hostRef.current;
    if (!host) return;

    const scrollToSelected = (retries = 0) => {
      let selectedNode = null;
      const treeObj = treeRef.current;
      const getNode = treeObj?.getNode || treeObj?.treeview?.getNode;
      if (typeof getNode === 'function') {
        try {
          selectedNode = getNode.call(treeObj, targetSelected);
        } catch {
          selectedNode = null;
        }
      }
      try {
        const escapedId = window.CSS?.escape ? window.CSS.escape(targetSelected) : targetSelected;
        if (!(selectedNode instanceof HTMLElement)) {
          selectedNode = host.querySelector(`.outliner-treeview.e-treeview .e-list-item[data-uid="${escapedId}"]`);
        }
      } catch {
        // ignore invalid selector errors
      }
      if (!(selectedNode instanceof HTMLElement)) {
        selectedNode =
          host.querySelector('.outliner-treeview.e-treeview .e-list-item.e-active') ||
          host.querySelector('.outliner-treeview.e-treeview .e-list-item[aria-selected="true"]');
      }

      if (selectedNode instanceof HTMLElement) {
        selectedNode.scrollIntoView({ block: 'nearest' });
        return;
      }

      const ensureVisible = treeObj?.ensureVisible || treeObj?.treeview?.ensureVisible;
      if (treeObj && typeof ensureVisible === 'function') {
        try {
          ensureVisible.call(treeObj, targetSelected);
        } catch {
          // ignore
        }
      }

      if (retries < 4) {
        window.setTimeout(() => scrollToSelected(retries + 1), 80);
      }
    };

    const rafId = window.requestAnimationFrame(() => scrollToSelected(0));
    const timeoutId = window.setTimeout(() => scrollToSelected(0), 120);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timeoutId);
    };
  }, [selectedUuid, selectedIfcNodeId, selectedVirtualNodeId, expandedNodeIds, treeData]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const measure = () => {
      const shell = host.closest('.right-dock-shell');
      if (!shell) {
        const fallback = Math.max(120, Math.floor(host.clientHeight));
        setTreeHeight((prev) => (prev === fallback ? prev : fallback));
        return;
      }

      const shellRect = shell.getBoundingClientRect();
      const hostRect = host.getBoundingClientRect();
      const available = Math.floor(shellRect.bottom - hostRect.top - 8);
      const next = Math.max(120, available);
      setTreeHeight((prev) => (prev === next ? prev : next));
    };

    const rafId = window.requestAnimationFrame(measure);
    const timeoutId = window.setTimeout(measure, 120);
    window.addEventListener('resize', measure);
    window.addEventListener('editor-timeline-height', measure);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timeoutId);
      window.removeEventListener('resize', measure);
      window.removeEventListener('editor-timeline-height', measure);
    };
  }, []);

  const handleNodeSelected = useCallback((args) => {
    const id = getNodeId(args.nodeData);
    if (!id) return;
    if (id === ROOT_ID) {
      setSelectedVirtualNodeId('');
      editor.select(editor.scene);
      return;
    }
    if (id.startsWith(SCENE_DOC_PREFIX)) {
      const sceneDocId = id.slice(SCENE_DOC_PREFIX.length);
      editor.setActiveSceneDocumentMeta?.(sceneDocId);
      setSelectedVirtualNodeId(id);
      return;
    }

    if (id.startsWith(IFC_CLASS_PREFIX)) {
      setSelectedVirtualNodeId(id);
      const node = nodeById[id];
      const localIds = node?.localIds || [];
      const modelId = node?.modelId;
      const rootUuid = node?.rootUuid || null;
      if (modelId && localIds.length > 0) {
        const selection = {
          modelId,
          rootUuid,
          localIds,
          ifcClass: 'IFCGROUP',
          groupType: 'class',
          label: node?.name || 'IFC Class'
        };
        editor.selectIfcElement(selection);
        if (editor.config.getKey('settings/ifc/autoFocusSelection') !== false) {
          focusIfcSelection(editor, selection).catch((error) => console.warn('IFC focus group failed:', error));
        }
      }
      return;
    }

    if (id.startsWith(IFC_LEVEL_PREFIX)) {
      setSelectedVirtualNodeId(id);
      const node = nodeById[id];
      const localIds = node?.localIds || [];
      const modelId = node?.modelId;
      const rootUuid = node?.rootUuid || null;
      if (modelId && localIds.length > 0) {
        const selection = {
          modelId,
          rootUuid,
          localIds,
          ifcClass: 'IFCLEVEL',
          groupType: 'level',
          label: node?.name || 'IFC Level'
        };
        editor.selectIfcElement(selection);
        if (editor.config.getKey('settings/ifc/autoFocusSelection') !== false) {
          focusIfcSelection(editor, selection).catch((error) => console.warn('IFC focus level failed:', error));
        }
      }
      return;
    }

    if (id.startsWith(IFC_ITEM_PREFIX)) {
      setSelectedVirtualNodeId('');
      const payload = id.slice(IFC_ITEM_PREFIX.length);
      const [modelId, localIdRaw] = payload.split('::');
      const localId = Number(localIdRaw);
      const node = nodeById[id];
      const rootUuid = node?.rootUuid || null;
      const index = rootUuid
        ? editor.runtime?.ifc?.indicesByRootUuid?.[rootUuid]
        : editor.runtime?.ifc?.indicesByModelId?.[modelId];
      const entry = Number.isFinite(localId) ? index?.byLocalId?.[localId] : null;
      const object = entry?.objectUuid ? editor.objectByUuid(entry.objectUuid) : (index?.rootUuid ? editor.objectByUuid(index.rootUuid) : null);
      if (object) {
        if (!object.userData) object.userData = {};
        object.userData.ifc = {
          modelId,
          rootUuid,
          localId,
          expressId: localId,
          ifcClass: entry?.ifcClass || 'IFCUNKNOWN'
        };
        editor.select(object);
        if (editor.config.getKey('settings/ifc/autoFocusSelection') !== false) {
          editor.focus(object);
        }
      }
        editor.selectIfcElement({
          modelId,
          rootUuid,
          localId,
          expressId: localId,
        localIds: [localId],
        ifcClass: entry?.ifcClass || 'IFCUNKNOWN',
        objectUuid: entry?.objectUuid || null
      });
      if (editor.config.getKey('settings/ifc/autoFocusSelection') !== false) {
        focusIfcSelection(editor, { modelId, rootUuid, localId, localIds: [localId], ifcClass: entry?.ifcClass || 'IFCUNKNOWN' }).catch((error) => console.warn('IFC focus item failed:', error));
      }
      return;
    }

    const object = editor.objectByUuid(id);
    if (object) {
      setSelectedVirtualNodeId('');
      editor.select(object);
      if (editor.config.getKey('settings/ifc/autoFocusSelection') !== false) {
        editor.focus(object);
      }
    }
  }, [editor, nodeById]);

  const toggleNodeVisibility = useCallback(async (node) => {
    if (!node) return;
    if (node.nodeType === 'object' || node.nodeType === 'ifc-root') {
      const object = editor.objectByUuid(node.objectUuid || node.id);
      if (!object) return;
      const next = !object.visible;
      object.visible = next;
      editor.signals.objectChanged.dispatch(object);
      editor.signals.sceneGraphChanged.dispatch();
      return;
    }

    if (node.nodeType === 'ifc-item' || node.nodeType === 'ifc-class' || node.nodeType === 'ifc-level') {
      const modelId = node.modelId;
      const rootUuid = node.rootUuid || null;
      const localIds = node.localIds || (Number.isFinite(node.localId) ? [node.localId] : []);
      if (!modelId || localIds.length === 0) return;
      const index = rootUuid
        ? editor.runtime?.ifc?.indicesByRootUuid?.[rootUuid]
        : editor.runtime?.ifc?.indicesByModelId?.[modelId];
      const model = index?.model;
      if (!model) return;
      const visibilityStates = await model.getVisible(localIds);
      const allVisible = visibilityStates.every((state) => !!state);
      await setIfcSelectionVisibility(editor, { modelId, rootUuid, localIds }, !allVisible);
      return;
    }
  }, [editor]);

  const nodeTemplate = useCallback((node) => (
    <div className="outliner-node-template">
      <span className={node.icon} />
      <span className="outliner-node-label">{node.name}</span>
      {node.nodeType !== undefined && (
        <button
          type="button"
          className="outliner-node-eye"
          title="Toggle visibility"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            toggleNodeVisibility(node).catch((error) => console.warn('Toggle visibility failed:', error));
          }}
        >
          <span className="e-icons e-eye" />
        </button>
      )}
    </div>
  ), [toggleNodeVisibility]);

  const handleNodeDragStop = useCallback((args) => {
    const draggedId = getNodeId(args.draggedNodeData);
    const droppedId = getNodeId(args.droppedNodeData);
    if (
      !draggedId ||
      draggedId.startsWith(SCENE_DOC_PREFIX) ||
      draggedId.startsWith(IFC_CLASS_PREFIX) ||
      draggedId.startsWith(IFC_LEVEL_PREFIX) ||
      draggedId.startsWith(IFC_ITEM_PREFIX)
    ) {
      args.cancel = true;
      return;
    }
    if (
      droppedId &&
      (droppedId.startsWith(SCENE_DOC_PREFIX) || droppedId.startsWith(IFC_CLASS_PREFIX) || droppedId.startsWith(IFC_LEVEL_PREFIX) || droppedId.startsWith(IFC_ITEM_PREFIX))
    ) {
      args.cancel = true;
      return;
    }
    const draggedObject = editor.objectByUuid(draggedId);
    if (!draggedObject || !draggedObject.parent) return;

    let newParent = null;
    let newBefore = null;

    if (args.position === 'Inside') {
      if (droppedId === ROOT_ID || !droppedId) {
        newParent = editor.scene;
      } else {
        const droppedObject = editor.objectByUuid(droppedId);
        if (!droppedObject) return;
        newParent = droppedObject;
      }
    } else {
      if (!droppedId || droppedId === ROOT_ID) return;
      const droppedObject = editor.objectByUuid(droppedId);
      if (!droppedObject?.parent) return;
      newParent = droppedObject.parent;
      newBefore = args.position === 'Before' ? droppedObject : computeAfterReference(droppedObject);
    }

    if (!newParent || draggedObject === newParent || isAncestor(draggedObject, newParent)) {
      args.cancel = true;
      return;
    }

    const oldParent = draggedObject.parent;
    const oldIndex = oldParent.children.indexOf(draggedObject);
    const nextBefore = newBefore || null;

    if (oldParent === newParent) {
      const nextIndex = nextBefore ? newParent.children.indexOf(nextBefore) : newParent.children.length;
      if (nextIndex === oldIndex || nextIndex === oldIndex + 1) {
        args.cancel = true;
        return;
      }
    }

    args.cancel = true;
    editor.execute(new MoveObjectCommand(editor, draggedObject, newParent, nextBefore));
  }, [editor]);

  const handleNodeExpanded = useCallback((args) => {
    const id = getNodeId(args.nodeData);
    if (!id) return;
    setExpandedNodeIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  const handleNodeCollapsed = useCallback((args) => {
    const id = getNodeId(args.nodeData);
    if (!id || id === ROOT_ID) return;
    setExpandedNodeIds((prev) => prev.filter((value) => value !== id));
  }, []);

  return (
    <div ref={hostRef} className="outliner-tree-host" data-scene-version={_sceneGraphVersion} style={{ height: `${treeHeight}px` }}>
      <div className="outliner-group-toggle">
        <button type="button" className={`outliner-group-btn${groupingMode === 'classes' ? ' active' : ''}`} onClick={() => setGroupingMode('classes')}>
          Classes
        </button>
        <button type="button" className={`outliner-group-btn${groupingMode === 'levels' ? ' active' : ''}`} onClick={() => setGroupingMode('levels')}>
          Levels
        </button>
      </div>
      <TreeViewComponent
        ref={treeRef}
        cssClass="outliner-treeview"
        height={`${Math.max(120, treeHeight - 34)}px`}
        fields={treeFields}
        nodeTemplate={nodeTemplate}
        expandedNodes={expandedNodeIds}
        allowDragAndDrop={true}
        nodeSelected={handleNodeSelected}
        nodeDragStop={handleNodeDragStop}
        nodeExpanded={handleNodeExpanded}
        nodeCollapsed={handleNodeCollapsed}
      />
    </div>
  );
});
