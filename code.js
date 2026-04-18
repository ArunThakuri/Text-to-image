figma.showUI(__html__, { width: 380, height: 640, themeColors: true });

const BASE_SIZES = {
  '1:1':  { w: 1024, h: 1024 },
  '16:9': { w: 1920, h: 1080 },
  '9:16': { w: 1080, h: 1920 }
};

const SHIMMER_NAME = '__gemini_shimmer_overlay__';

// Remove any leftover shimmer overlays from a previous aborted run.
function cleanupOrphanedShimmers() {
  try {
    const orphans = figma.currentPage.findAll(n => n.name === SHIMMER_NAME);
    orphans.forEach(n => { try { n.remove(); } catch (e) {} });
  } catch (e) {}
}
cleanupOrphanedShimmers();

let shimmer = null; // { overlay, interval }

function startShimmer(nodeId) {
  stopShimmer();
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
    const tx = -0.6 + (phase / 120) * 1.6; // sweep the bright band across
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
      stopShimmer();
    }
  };
  tick();
  const interval = setInterval(tick, 55);
  shimmer = { overlay, interval };
}

function stopShimmer() {
  if (!shimmer) return;
  clearInterval(shimmer.interval);
  try { shimmer.overlay.remove(); } catch (e) {}
  shimmer = null;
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

async function readSelection() {
  const sel = figma.currentPage.selection;
  if (sel.length === 0) return { ok: false, reason: 'Nothing selected' };
  if (sel.length > 1)  return { ok: false, reason: 'Select a single node' };
  const node = sel[0];
  if (!('width' in node) || !('height' in node)) {
    return { ok: false, reason: 'Selected node has no size' };
  }
  if (!canHostImage(node)) {
    return { ok: false, reason: 'This node type cannot hold an image fill' };
  }

  const hasImage = nodeHasImageFill(node);
  const kind = hasImage ? 'image' : 'frame';
  const detectedRatio = closestRatio(node.width, node.height);

  const payload = {
    ok: true,
    kind,
    nodeId: node.id,
    nodeType: node.type,
    width: Math.round(node.width),
    height: Math.round(node.height),
    detectedRatio
  };

  if (hasImage) {
    try {
      const bytes = await node.exportAsync({ format: 'PNG' });
      payload.imageBase64 = figma.base64Encode(bytes);
      payload.mimeType = 'image/png';
    } catch (e) {
      payload.kind = 'frame';
      payload.exportWarning = 'Could not read selected image, switching to text-to-image mode.';
    }
  }

  return payload;
}

async function sendSelection() {
  const sel = await readSelection();
  figma.ui.postMessage({ type: 'selection', payload: sel });
}

figma.on('selectionchange', sendSelection);

figma.ui.onmessage = async (msg) => {
  if (msg.type === 'init') {
    let freeKey = await figma.clientStorage.getAsync('gemini_api_key_free');
    let paidKey = await figma.clientStorage.getAsync('gemini_api_key_paid');
    // Migrate the old single-key setting into the paid slot.
    const legacyKey = await figma.clientStorage.getAsync('gemini_api_key');
    if (legacyKey && !paidKey && !freeKey) {
      paidKey = legacyKey;
      await figma.clientStorage.setAsync('gemini_api_key_paid', legacyKey);
      await figma.clientStorage.deleteAsync('gemini_api_key');
    }
    figma.ui.postMessage({ type: 'init-data', freeKey: freeKey || '', paidKey: paidKey || '' });
    await sendSelection();
    return;
  }

  if (msg.type === 'save-api-keys') {
    await figma.clientStorage.setAsync('gemini_api_key_free', msg.freeKey || '');
    await figma.clientStorage.setAsync('gemini_api_key_paid', msg.paidKey || '');
    figma.ui.postMessage({ type: 'api-keys-saved' });
    return;
  }

  if (msg.type === 'refresh-selection') {
    await sendSelection();
    return;
  }

  if (msg.type === 'generate-start') {
    if (msg.nodeId) startShimmer(msg.nodeId);
    return;
  }

  if (msg.type === 'generate-end') {
    stopShimmer();
    return;
  }

  if (msg.type === 'apply-image') {
    try {
      stopShimmer();
      const node = msg.nodeId ? figma.getNodeById(msg.nodeId) : figma.currentPage.selection[0];
      if (!node || !canHostImage(node)) {
        figma.notify('Target node lost — reselect a frame or image', { error: true });
        figma.ui.postMessage({ type: 'apply-error', message: 'Target node lost' });
        return;
      }

      const bytes = figma.base64Decode(msg.imageBase64);
      const image = figma.createImage(bytes);

      if (msg.resize && msg.targetWidth && msg.targetHeight && 'resize' in node) {
        node.resize(msg.targetWidth, msg.targetHeight);
      }

      node.fills = [{ type: 'IMAGE', scaleMode: 'FILL', imageHash: image.hash }];

      figma.notify('Image applied');
      figma.ui.postMessage({ type: 'apply-done' });
    } catch (e) {
      stopShimmer();
      figma.notify('Apply failed: ' + e.message, { error: true });
      figma.ui.postMessage({ type: 'apply-error', message: e.message });
    }
    return;
  }

  if (msg.type === 'close') {
    stopShimmer();
    figma.closePlugin();
  }
};
