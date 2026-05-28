figma.showUI(__html__, { width: 380, height: 700, themeColors: true });

const BASE_SIZES = {
  '1:1':  { w: 1024, h: 1024 },
  '16:9': { w: 1920, h: 1080 },
  '9:16': { w: 1080, h: 1920 }
};

const SHIMMER_NAME = '__gemini_shimmer_overlay__';
const HISTORY_KEY = 'gemini_history_v1';
const HISTORY_CAP = 12;

// Remove any leftover shimmer overlays from a previous aborted run.
function cleanupOrphanedShimmers() {
  try {
    const orphans = figma.currentPage.findAll(n => n.name === SHIMMER_NAME);
    orphans.forEach(n => { try { n.remove(); } catch (e) {} });
  } catch (e) {}
}
cleanupOrphanedShimmers();

const shimmers = new Map(); // nodeId -> { overlay, interval }

function startShimmer(nodeId) {
  if (!nodeId || shimmers.has(nodeId)) return;
  const node = figma.getNodeById(nodeId);
  if (!node || !node.absoluteBoundingBox) return;
  const box = node.absoluteBoundingBox;

  const overlay = figma.createRectangle();
  overlay.name = SHIMMER_NAME;
  overlay.resize(Math.max(1, box.width), Math.max(1, box.height));
  overlay.x = box.x;
  overlay.y = box.y;
  if ('cornerRadius' in node && typeof node.cornerRadius === 'number') {
    overlay.cornerRadius = node.cornerRadius;
  }
  overlay.locked = true;
  figma.currentPage.appendChild(overlay);

  const stops = [
    { position: 0.0,  color: { r: 1, g: 1, b: 1, a: 0    } },
    { position: 0.42, color: { r: 1, g: 1, b: 1, a: 0    } },
    { position: 0.5,  color: { r: 1, g: 1, b: 1, a: 0.55 } },
    { position: 0.58, color: { r: 1, g: 1, b: 1, a: 0    } },
    { position: 1.0,  color: { r: 1, g: 1, b: 1, a: 0    } }
  ];

  let phase = 0;
  const tick = () => {
    phase = (phase + 4) % 120;
    const tx = -0.6 + (phase / 120) * 1.6;
    try {
      overlay.fills = [{
        type: 'GRADIENT_LINEAR',
        gradientStops: stops,
        gradientTransform: [
          [1, 0.15, tx],
          [0, 1,    0 ]
        ]
      }];
    } catch (e) {
      stopShimmer(nodeId);
    }
  };
  tick();
  const interval = setInterval(tick, 55);
  shimmers.set(nodeId, { overlay, interval });
}

function stopShimmer(nodeId) {
  const s = shimmers.get(nodeId);
  if (!s) return;
  clearInterval(s.interval);
  try { s.overlay.remove(); } catch (e) {}
  shimmers.delete(nodeId);
}

function stopAllShimmers() {
  for (const id of Array.from(shimmers.keys())) stopShimmer(id);
}

function closestRatio(w, h) {
  const r = w / h;
  const candidates = { '1:1': 1, '16:9': 16 / 9, '9:16': 9 / 16 };
  let best = '1:1', bestErr = Infinity;
  for (const name in candidates) {
    const err = Math.abs(Math.log(r / candidates[name]));
    if (err < bestErr) { bestErr = err; best = name; }
  }
  return best;
}

function nodeHasImageFill(node) {
  if (!('fills' in node)) return false;
  const fills = node.fills;
  if (fills === figma.mixed || !Array.isArray(fills)) return false;
  return fills.some(f => f.type === 'IMAGE' && f.visible !== false);
}

function canHostImage(node) {
  return 'fills' in node && node.fills !== figma.mixed;
}

async function readOneNode(node) {
  const hasImage = nodeHasImageFill(node);
  const payload = {
    nodeId: node.id,
    nodeType: node.type,
    nodeName: node.name,
    kind: hasImage ? 'image' : 'frame',
    width: Math.round(node.width),
    height: Math.round(node.height),
    detectedRatio: closestRatio(node.width, node.height)
  };
  if (hasImage) {
    try {
      const bytes = await node.exportAsync({ format: 'PNG' });
      payload.imageBase64 = figma.base64Encode(bytes);
      payload.mimeType = 'image/png';
    } catch (e) {
      payload.kind = 'frame';
    }
  }
  return payload;
}

async function readSelections() {
  const sel = figma.currentPage.selection;
  if (sel.length === 0) return { ok: false, reason: 'Nothing selected', nodes: [] };
  const valid = sel.filter(n => 'width' in n && 'height' in n && canHostImage(n));
  if (valid.length === 0) {
    return { ok: false, reason: 'Selected nodes cannot hold an image fill', nodes: [] };
  }
  const nodes = [];
  for (const n of valid) nodes.push(await readOneNode(n));
  return { ok: true, nodes, skipped: sel.length - valid.length };
}

async function sendSelection() {
  const sel = await readSelections();
  figma.ui.postMessage({ type: 'selection', payload: sel });
}

figma.on('selectionchange', sendSelection);

async function loadHistory() {
  try {
    const raw = await figma.clientStorage.getAsync(HISTORY_KEY);
    return Array.isArray(raw) ? raw : [];
  } catch (e) { return []; }
}

async function saveHistoryArr(arr) {
  try {
    await figma.clientStorage.setAsync(HISTORY_KEY, arr);
    return true;
  } catch (e) {
    return false;
  }
}

figma.ui.onmessage = async (msg) => {
  if (msg.type === 'init') {
    let freeKey = await figma.clientStorage.getAsync('gemini_api_key_free');
    let paidKey = await figma.clientStorage.getAsync('gemini_api_key_paid');
    let openrouterKey = await figma.clientStorage.getAsync('openrouter_api_key');
    let openrouterCustomModel = await figma.clientStorage.getAsync('openrouter_custom_model_id');
    const legacyKey = await figma.clientStorage.getAsync('gemini_api_key');
    if (legacyKey && !paidKey && !freeKey) {
      paidKey = legacyKey;
      await figma.clientStorage.setAsync('gemini_api_key_paid', legacyKey);
      await figma.clientStorage.deleteAsync('gemini_api_key');
    }
    const history = await loadHistory();
    figma.ui.postMessage({
      type: 'init-data',
      freeKey: freeKey || '',
      paidKey: paidKey || '',
      openrouterKey: openrouterKey || '',
      openrouterCustomModelId: openrouterCustomModel || '',
      history
    });
    await sendSelection();
    return;
  }

  if (msg.type === 'save-api-keys') {
    await figma.clientStorage.setAsync('gemini_api_key_free', msg.freeKey || '');
    await figma.clientStorage.setAsync('gemini_api_key_paid', msg.paidKey || '');
    await figma.clientStorage.setAsync('openrouter_api_key', msg.openrouterKey || '');
    await figma.clientStorage.setAsync('openrouter_custom_model_id', msg.openrouterCustomModelId || '');
    figma.ui.postMessage({ type: 'api-keys-saved' });
    return;
  }

  if (msg.type === 'refresh-selection') {
    await sendSelection();
    return;
  }

  if (msg.type === 'generate-start') {
    const ids = Array.isArray(msg.nodeIds) ? msg.nodeIds : (msg.nodeId ? [msg.nodeId] : []);
    ids.forEach(startShimmer);
    return;
  }

  if (msg.type === 'generate-end') {
    if (Array.isArray(msg.nodeIds)) msg.nodeIds.forEach(stopShimmer);
    else if (msg.nodeId) stopShimmer(msg.nodeId);
    else stopAllShimmers();
    return;
  }

  if (msg.type === 'clone-node') {
    try {
      const original = figma.getNodeById(msg.nodeId);
      if (!original || !('clone' in original)) {
        figma.ui.postMessage({ type: 'clone-error', message: 'Node cannot be cloned' });
        return;
      }
      const parent = original.parent || figma.currentPage;
      const gap = 20;
      const w = original.width || 1024;
      const ids = [original.id];
      for (let i = 1; i < msg.count; i++) {
        const copy = original.clone();
        if ('x' in copy) copy.x = (original.x || 0) + i * (w + gap);
        if ('y' in copy) copy.y = original.y || 0;
        try { parent.appendChild(copy); } catch (e) { figma.currentPage.appendChild(copy); }
        ids.push(copy.id);
      }
      figma.ui.postMessage({ type: 'clone-done', ids, requestId: msg.requestId });
    } catch (e) {
      figma.ui.postMessage({ type: 'clone-error', message: e.message, requestId: msg.requestId });
    }
    return;
  }

  if (msg.type === 'apply-image') {
    try {
      if (msg.nodeId) stopShimmer(msg.nodeId);
      const node = msg.nodeId ? figma.getNodeById(msg.nodeId) : figma.currentPage.selection[0];
      if (!node || !canHostImage(node)) {
        figma.ui.postMessage({ type: 'apply-error', nodeId: msg.nodeId, message: 'Target node lost' });
        return;
      }

      let bytes;
      try {
        bytes = figma.base64Decode(msg.imageBase64);
      } catch (e) {
        throw new Error('Invalid base64: ' + e.message);
      }
      if (!bytes || bytes.length === 0) {
        throw new Error('Decoded image is empty.');
      }

      let image;
      try {
        image = figma.createImage(bytes);
      } catch (e) {
        // Check magic bytes for common formats to give a better hint.
        const magic = Array.from(bytes.slice(0, 4)).map(b => b.toString(16).padStart(2, '0')).join(' ');
        throw new Error(`${e.message} (first bytes: ${magic}, length: ${bytes.length})`);
      }

      if (msg.resize && msg.targetWidth && msg.targetHeight && 'resize' in node) {
        node.resize(msg.targetWidth, msg.targetHeight);
      }

      node.fills = [{ type: 'IMAGE', scaleMode: 'FILL', imageHash: image.hash }];
      figma.ui.postMessage({ type: 'apply-done', nodeId: msg.nodeId });
    } catch (e) {
      if (msg.nodeId) stopShimmer(msg.nodeId);
      figma.ui.postMessage({ type: 'apply-error', nodeId: msg.nodeId, message: e.message });
    }
    return;
  }

  if (msg.type === 'apply-svg') {
    try {
      if (msg.nodeId) stopShimmer(msg.nodeId);
      const node = msg.nodeId ? figma.getNodeById(msg.nodeId) : figma.currentPage.selection[0];
      if (!node) {
        figma.ui.postMessage({ type: 'apply-error', nodeId: msg.nodeId, message: 'Target node lost' });
        return;
      }

      const svgNode = figma.createNodeFromSvg(msg.svgString);
      const parent = node.parent || figma.currentPage;

      // Position the SVG group where the target node is.
      if ('x' in node && 'y' in node) {
        svgNode.x = node.x;
        svgNode.y = node.y;
      }

      // Resize preserving aspect ratio (scale-to-fit) rather than stretching.
      const origW = svgNode.width;
      const origH = svgNode.height;
      const targetW = msg.resize && msg.targetWidth ? msg.targetWidth : ('width' in node ? node.width : origW);
      const targetH = msg.resize && msg.targetHeight ? msg.targetHeight : ('height' in node ? node.height : origH);
      if ('resize' in svgNode && origW > 0 && origH > 0) {
        const scale = Math.min(targetW / origW, targetH / origH);
        svgNode.resize(origW * scale, origH * scale);
      }

      // Try to insert at the same index so layering order is preserved.
      try {
        const idx = parent.children.indexOf(node);
        parent.insertChild(Math.max(0, idx), svgNode);
      } catch (e) {
        parent.appendChild(svgNode);
      }

      try { node.remove(); } catch (e) {}
      // Send the original nodeId so pendingApplies can drain correctly.
      figma.ui.postMessage({ type: 'apply-done', nodeId: msg.nodeId });
    } catch (e) {
      if (msg.nodeId) stopShimmer(msg.nodeId);
      figma.ui.postMessage({ type: 'apply-error', nodeId: msg.nodeId, message: e.message });
    }
    return;
  }

  if (msg.type === 'notify') {
    figma.notify(msg.message || '', msg.error ? { error: true } : undefined);
    return;
  }

  if (msg.type === 'save-history-item') {
    const history = await loadHistory();
    history.unshift(msg.entry);
    while (history.length > HISTORY_CAP) history.pop();
    const ok = await saveHistoryArr(history);
    figma.ui.postMessage({ type: 'history-updated', history, ok });
    return;
  }

  if (msg.type === 'delete-history-item') {
    const history = await loadHistory();
    const next = history.filter(h => h.id !== msg.id);
    await saveHistoryArr(next);
    figma.ui.postMessage({ type: 'history-updated', history: next, ok: true });
    return;
  }

  if (msg.type === 'clear-history') {
    await saveHistoryArr([]);
    figma.ui.postMessage({ type: 'history-updated', history: [], ok: true });
    return;
  }

  if (msg.type === 'close') {
    stopAllShimmers();
    figma.closePlugin();
  }
};
