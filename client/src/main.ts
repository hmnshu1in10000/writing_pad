import './style.css';
import { Viewport } from './math';
import type { Point } from './math';
import { drawStroke } from './render';

let W_WIDTH = 2100;
let W_HEIGHT = 2970;

const bgCanvas = document.getElementById('bg-canvas') as HTMLCanvasElement;
const mainCanvas = document.getElementById('main-canvas') as HTMLCanvasElement;
const activeCanvas = document.getElementById('active-canvas') as HTMLCanvasElement;
const statusEl = document.getElementById('status')!;
const toolbar = document.getElementById('toolbar')!;

const bgCtx = bgCanvas.getContext('2d', { alpha: false })!;
const mainCtx = mainCanvas.getContext('2d')!;
const activeCtx = activeCanvas.getContext('2d')!;

let role: 'tablet' | 'laptop' = 'tablet';
let currentTool = 'pencil';

// State
type StrokeObj = { type?: string, id: string, tool: string, points: Point[], createdAt?: number, color?: string, dataUrl?: string, x?: number, y?: number, width?: number, height?: number };
let pages: Record<string, { size: string, strokes: StrokeObj[], bgImage?: string }> = {
  'page-1': { size: 'a4', strokes: [] }
};
let currentPageId = 'page-1';
let currentPoints: Point[] = [];
let renderRequested = false;

let currentPencilColor = 'black';
const myRecentStrokes: string[] = [];

const liveStrokes: Record<string, StrokeObj> = {};
let currentStrokeId = '';
let lastSentTime = 0;
let lastSentPoint: Point | null = null;

function updatePageDimensions() {
  if (!pages[currentPageId]) return;
  const size = pages[currentPageId].size;
  if (size === '16:9') {
    W_WIDTH = 3840; W_HEIGHT = 2160;
  } else {
    W_WIDTH = 2100; W_HEIGHT = 2970;
  }
}

// Viewports
const viewport = new Viewport();
// Initialize tablet to look at center with good zoom
viewport.scale = 0.3;
viewport.tx = 0;
viewport.ty = 0;

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  
  bgCanvas.width = w; bgCanvas.height = h;
  mainCanvas.width = w; mainCanvas.height = h;
  activeCanvas.width = w; activeCanvas.height = h;

  if (role === 'laptop') {
    viewport.fitToScreen(W_WIDTH, W_HEIGHT, w, h);
  }
  requestRender();
}

window.addEventListener('resize', resize);
resize(); 

// Event Listeners for UI
document.getElementById('btn-tablet')?.addEventListener('click', (e) => {
  role = 'tablet';
  document.body.classList.remove('laptop-mode');
  document.querySelector('.role-selector .active')?.classList.remove('active');
  (e.target as HTMLElement).classList.add('active');
  toolbar.classList.remove('hidden');
  document.getElementById('page-controls')?.classList.remove('hidden');
});

document.getElementById('btn-laptop')?.addEventListener('click', (e) => {
  role = 'laptop';
  document.body.classList.add('laptop-mode');
  document.querySelector('.role-selector .active')?.classList.remove('active');
  (e.target as HTMLElement).classList.add('active');
  toolbar.classList.add('hidden');
  document.getElementById('page-controls')?.classList.add('hidden');
  resize(); 
});

document.getElementById('btn-fullscreen')?.addEventListener('click', async () => {
  if (!document.fullscreenElement) {
    await document.documentElement.requestFullscreen().catch(err => console.error(err));
  } else {
    await document.exitFullscreen();
  }
});

document.addEventListener('fullscreenchange', () => {
   if (document.fullscreenElement) {
      document.body.classList.add('fullscreen-active');
   } else {
      document.body.classList.remove('fullscreen-active');
   }
});

document.getElementById('btn-zen-toggle')?.addEventListener('click', () => {
  document.body.classList.toggle('zen-mode');
});

document.querySelectorAll('.tool').forEach(btn => {
  btn.addEventListener('click', (e) => {
    document.querySelector('.tool.active')?.classList.remove('active');
    const target = e.currentTarget as HTMLElement;
    target.classList.add('active');
    currentTool = target.dataset.tool || 'pencil';
  });
});

document.getElementById('btn-clear')?.addEventListener('click', () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'clear' }));
  }
  if (pages[currentPageId]) pages[currentPageId].strokes = [];
  requestRender();
});

document.getElementById('btn-undo')?.addEventListener('click', () => {
  if (!pages[currentPageId]) return;
  
  let undoId = myRecentStrokes.pop();
  let strokeExists = false;
  
  while (undoId) {
    strokeExists = pages[currentPageId].strokes.some(s => s.id === undoId);
    if (strokeExists) break;
    undoId = myRecentStrokes.pop();
  }

  if (undoId && strokeExists) {
    pages[currentPageId].strokes = pages[currentPageId].strokes.filter((s: any) => s.id !== undoId);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'erase', id: undoId }));
    }
    requestRender();
  }
});

document.getElementById('btn-color-toggle')?.addEventListener('click', (e) => {
  const btn = e.target as HTMLElement;
  if (currentPencilColor === 'black') {
    currentPencilColor = 'blue';
    btn.style.background = 'blue';
  } else {
    currentPencilColor = 'black';
    btn.style.background = 'black';
  }
});

const updatePageUI = () => {
  const pageIds = Object.keys(pages);
  const currentIndex = pageIds.indexOf(currentPageId);
  const indicator = document.getElementById('page-indicator');
  if (indicator) indicator.textContent = `Page ${currentIndex + 1}/${pageIds.length || 1}`;

  const selectPageSize = document.getElementById('select-page-size') as HTMLSelectElement;
  if (selectPageSize && pages[currentPageId]) {
    selectPageSize.value = pages[currentPageId].size;
  }
};

// Initialize select-page-size value from localStorage on startup and set up change handler
const selectPageSize = document.getElementById('select-page-size') as HTMLSelectElement;
if (selectPageSize) {
  const savedSize = localStorage.getItem('lastSelectedSize') || 'a4';
  selectPageSize.value = savedSize;

  selectPageSize.addEventListener('change', () => {
    const size = selectPageSize.value;
    localStorage.setItem('lastSelectedSize', size);

    if (pages[currentPageId]) {
      pages[currentPageId].size = size;
      updatePageDimensions();
      if (role === 'laptop') {
        resize();
      } else {
        requestRender();
      }
    }

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'page-size-change', pageId: currentPageId, size }));
    }
  });
}

document.getElementById('btn-prev-page')?.addEventListener('click', () => {
  const pageIds = Object.keys(pages);
  const idx = pageIds.indexOf(currentPageId);
  if (idx > 0 && ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'page-switch', pageId: pageIds[idx - 1] }));
  }
});

document.getElementById('btn-next-page')?.addEventListener('click', () => {
  const pageIds = Object.keys(pages);
  const idx = pageIds.indexOf(currentPageId);
  if (idx < pageIds.length - 1 && ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'page-switch', pageId: pageIds[idx + 1] }));
  }
});

document.getElementById('btn-add-page')?.addEventListener('click', () => {
  const size = (document.getElementById('select-page-size') as HTMLSelectElement).value;
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'page-add', size }));
  }
});

const bgImageInput = document.getElementById('bg-image-input') as HTMLInputElement;
document.getElementById('btn-bg-image')?.addEventListener('click', () => bgImageInput.click());

bgImageInput?.addEventListener('change', (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (event) => {
    const dataUrl = event.target?.result as string;
    if (pages[currentPageId]) {
      pages[currentPageId].bgImage = dataUrl;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'set-bg', pageId: currentPageId, bgImage: dataUrl }));
      }
      requestRender();
    }
  };
  reader.readAsDataURL(file);
});

const insertImageInput = document.getElementById('insert-image-input') as HTMLInputElement;
document.getElementById('btn-insert-image')?.addEventListener('click', () => insertImageInput.click());

insertImageInput?.addEventListener('change', (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (event) => {
    const dataUrl = event.target?.result as string;
    const img = new Image();
    img.onload = () => {
       const centerWp = viewport.screenToWorld(window.innerWidth / 2, window.innerHeight / 2);
       let w = img.width;
       let h = img.height;
       
       const maxW = 500;
       if (w > maxW) {
         h = (maxW / w) * h;
         w = maxW;
       }
       
       const x = centerWp.x - w / 2;
       const y = centerWp.y - h / 2;
       
       const strokeObj: StrokeObj = {
         id: Date.now() + '-' + Math.floor(Math.random()*1000),
         type: 'draw',
         tool: 'image',
         points: [],
         dataUrl: dataUrl,
         x, y, width: w, height: h
       };
       
       myRecentStrokes.push(strokeObj.id);
       if (pages[currentPageId]) {
         pages[currentPageId].strokes.push(strokeObj);
         if (ws && ws.readyState === WebSocket.OPEN) {
           ws.send(JSON.stringify(strokeObj));
         }
         requestRender();
       }
       
       insertImageInput.value = '';
    };
    img.src = dataUrl;
  };
  reader.readAsDataURL(file);
});

// WebSocket Setup
let ws: WebSocket;
function connectWs() {
  statusEl.innerHTML = 'Connecting...';
  statusEl.className = 'disconnected';
  
  ws = new WebSocket(`ws://${window.location.hostname}:8080`);
  
  ws.onopen = () => {
    statusEl.innerHTML = 'Connected';
    statusEl.className = 'connected';
  };
  
  ws.onmessage = (msg) => {
    const data = JSON.parse(msg.data);
    if (data.type === 'init' || data.type === 'page-sync') {
      pages = data.pages;
      currentPageId = data.currentPageId;
      updatePageDimensions();
      updatePageUI();
      if (role === 'laptop') resize();
      requestRender();
    } else if (data.type === 'draw') {
      if (data.tool === 'glow') data.createdAt = Date.now();
      if (pages[currentPageId]) pages[currentPageId].strokes.push(data);
      requestRender();
    } else if (data.type === 'start') {
      if (data.tool === 'glow') data.createdAt = Date.now();
      liveStrokes[data.id] = { id: data.id, tool: data.tool, points: [data.point], createdAt: data.createdAt, color: data.color };
      requestRender();
    } else if (data.type === 'move') {
      if (liveStrokes[data.id]) {
        liveStrokes[data.id].points.push(data.point);
        requestRender();
      }
    } else if (data.type === 'end') {
      if (liveStrokes[data.id]) {
         if (pages[currentPageId]) pages[currentPageId].strokes.push(liveStrokes[data.id]);
         delete liveStrokes[data.id];
         requestRender();
      }
    } else if (data.type === 'erase') {
      if (liveStrokes[data.id]) delete liveStrokes[data.id];
      if (pages[currentPageId]) pages[currentPageId].strokes = pages[currentPageId].strokes.filter((s:any) => s.id !== data.id);
      requestRender();
    } else if (data.type === 'clear') {
      if (pages[currentPageId]) pages[currentPageId].strokes = [];
      requestRender();
    } else if (data.type === 'set-bg') {
      if (pages[data.pageId]) {
        pages[data.pageId].bgImage = data.bgImage;
        if (currentPageId === data.pageId) requestRender();
      }
    }
  };
  
  ws.onclose = () => {
    statusEl.innerHTML = 'Disconnected';
    statusEl.className = 'disconnected';
    setTimeout(connectWs, 2000);
  };
}
connectWs();

// Input handling
let isDrawing = false;
let isPanning = false;
let startPanY = 0;
let startPanX = 0;

// Multi-touch tracking
const activePointers = new Map<number, PointerEvent>();
let initialPinchDistance = 0;
let initialScale = 1;

function clampWorldPoint(wp: Point): Point {
  return {
    ...wp,
    x: Math.max(0, Math.min(wp.x, W_WIDTH)),
    y: Math.max(0, Math.min(wp.y, W_HEIGHT))
  };
}

activeCanvas.addEventListener('pointerdown', (e) => {
  if (role === 'laptop') return;
  activeCanvas.setPointerCapture(e.pointerId);
  activePointers.set(e.pointerId, e);
  
  if (activePointers.size === 2) {
    if (isDrawing && currentStrokeId && currentTool !== 'eraser' && ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'erase', id: currentStrokeId }));
    }
    
    // 2 fingers = pan & zoom
    isDrawing = false;
    currentPoints = []; // cancel any active stroke
    activeCtx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
    isPanning = true;
    
    const pts = Array.from(activePointers.values());
    const dx = pts[0].clientX - pts[1].clientX;
    const dy = pts[0].clientY - pts[1].clientY;
    initialPinchDistance = Math.hypot(dx, dy);
    initialScale = viewport.scale;
    
    startPanX = (pts[0].clientX + pts[1].clientX) / 2;
    startPanY = (pts[0].clientY + pts[1].clientY) / 2;
    return;
  }
  
  if (e.button === 1 || e.button === 2) { // Middle or Right click for Pan
    isPanning = true;
    startPanX = e.clientX;
    startPanY = e.clientY;
    return;
  }
  
  if (activePointers.size === 1) {
    let wp = viewport.screenToWorld(e.clientX, e.clientY);
    if (wp.x < 0 || wp.x > W_WIDTH || wp.y < 0 || wp.y > W_HEIGHT) return;
    isDrawing = true;
    currentPoints = [clampWorldPoint(wp)];
    currentPoints[0].pressure = e.pressure !== 0 ? e.pressure : 0.5;
    
    if (currentTool !== 'eraser') {
      currentStrokeId = Date.now() + '-' + Math.floor(Math.random()*1000);
      lastSentTime = Date.now();
      lastSentPoint = currentPoints[0];
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'start',
          id: currentStrokeId,
          tool: currentTool,
          point: lastSentPoint,
          createdAt: currentTool === 'glow' ? Date.now() : undefined,
          color: currentPencilColor
        }));
      }
    }
  }
});

activeCanvas.addEventListener('pointermove', (e) => {
  if (role === 'laptop') return;
  if (!activePointers.has(e.pointerId)) return;
  activePointers.set(e.pointerId, e);
  
  if (isPanning && activePointers.size === 2) {
    // Handle 2-finger zoom and pan
    const pts = Array.from(activePointers.values());
    const cx = (pts[0].clientX + pts[1].clientX) / 2;
    const cy = (pts[0].clientY + pts[1].clientY) / 2;
    const dx = pts[0].clientX - pts[1].clientX;
    const dy = pts[0].clientY - pts[1].clientY;
    const dist = Math.hypot(dx, dy);
    
    if (initialPinchDistance > 0) {
      // Zoom scaling relative to starting pinch distance
      const zoomFactor = dist / initialPinchDistance;
      const newScale = initialScale * zoomFactor;
      
      const worldPoint = viewport.screenToWorld(startPanX, startPanY);
      viewport.scale = newScale;
      
      // Pan translation based on midpoint displacement
      const newScreenPointX = worldPoint.x * viewport.scale + viewport.tx;
      const newScreenPointY = worldPoint.y * viewport.scale + viewport.ty;
      
      viewport.tx += (cx - newScreenPointX);
      viewport.ty += (cy - newScreenPointY);
      
      // Re-anchor pan metrics to current pos
      startPanX = cx;
      startPanY = cy;
      initialPinchDistance = dist;
      initialScale = newScale;
      
      requestRender();
    }
    return;
  }
  
  if (isPanning && activePointers.size === 1) {
    viewport.tx += e.clientX - startPanX;
    viewport.ty += e.clientY - startPanY;
    startPanX = e.clientX;
    startPanY = e.clientY;
    requestRender();
    return;
  }
  
  if (!isDrawing) return;
  
  let wp = viewport.screenToWorld(e.clientX, e.clientY);
  const pt = {
    ...clampWorldPoint(wp),
    pressure: e.pressure !== 0 ? e.pressure : 0.5
  };
  currentPoints.push(pt);
  
  if (currentTool !== 'eraser' && currentStrokeId) {
    const now = Date.now();
    if (now - lastSentTime > 25 && lastSentPoint) {
      const dist = Math.hypot(pt.x - lastSentPoint.x, pt.y - lastSentPoint.y);
      if (dist > 2) {
        lastSentTime = now;
        lastSentPoint = pt;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'move', id: currentStrokeId, point: pt }));
        }
      }
    }
  }
  
  renderActive();
});

function handlePointerUp(e: PointerEvent) {
  if (role === 'laptop') return;
  activePointers.delete(e.pointerId);
  activeCanvas.releasePointerCapture(e.pointerId);
  
  if (activePointers.size < 2) {
    isPanning = false; 
  }
  
  if (e.button === 1 || e.button === 2) {
    return;
  }
  
  if (isDrawing && activePointers.size === 0) {
    isDrawing = false;
    if (currentPoints.length > 0) {
      if (currentTool === 'eraser') {
        handleErase(currentPoints);
      } else {
        const strokeObj: StrokeObj = {
          id: currentStrokeId || (Date.now() + '-' + Math.floor(Math.random()*1000)),
          type: 'draw',
          tool: currentTool,
          points: currentPoints,
          createdAt: currentTool === 'glow' ? Date.now() : undefined,
          color: currentPencilColor
        };
        
        myRecentStrokes.push(strokeObj.id);
        
        if (pages[currentPageId]) pages[currentPageId].strokes.push(strokeObj);
        if (ws && ws.readyState === WebSocket.OPEN && currentStrokeId) {
          const lastPoint = currentPoints[currentPoints.length - 1];
          if (lastSentPoint && lastPoint && (lastPoint.x !== lastSentPoint.x || lastPoint.y !== lastSentPoint.y)) {
             ws.send(JSON.stringify({ type: 'move', id: currentStrokeId, point: lastPoint }));
          }
          ws.send(JSON.stringify({ type: 'end', id: currentStrokeId }));
        }
      }
    }
    currentPoints = [];
    activeCtx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
    requestRender();
  }
}

activeCanvas.addEventListener('pointerup', handlePointerUp);
activeCanvas.addEventListener('pointercancel', handlePointerUp);
activeCanvas.addEventListener('contextmenu', e => e.preventDefault());

activeCanvas.addEventListener('wheel', (e) => {
  if (role === 'laptop') return;
  e.preventDefault();
  const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
  
  const x = e.clientX;
  const y = e.clientY;
  const worldPoint = viewport.screenToWorld(x, y);
  viewport.scale *= zoomFactor;
  
  const newScreenPointX = worldPoint.x * viewport.scale + viewport.tx;
  const newScreenPointY = worldPoint.y * viewport.scale + viewport.ty;
  
  viewport.tx += (x - newScreenPointX);
  viewport.ty += (y - newScreenPointY);
  
  requestRender();
}, { passive: false });

const joystick = document.getElementById('pan-joystick')!;
let lastJoyX = 0;
let lastJoyY = 0;

joystick.addEventListener('pointerdown', (e) => {
  if (role === 'laptop') return;
  joystick.setPointerCapture(e.pointerId);
  lastJoyX = e.clientX;
  lastJoyY = e.clientY;
  e.preventDefault();
});

joystick.addEventListener('pointermove', (e) => {
  if (role === 'laptop') return;
  if (joystick.hasPointerCapture(e.pointerId)) {
    viewport.tx += e.clientX - lastJoyX;
    viewport.ty += e.clientY - lastJoyY;
    lastJoyX = e.clientX;
    lastJoyY = e.clientY;
    requestRender();
  }
});

joystick.addEventListener('pointerup', (e) => joystick.releasePointerCapture(e.pointerId));
joystick.addEventListener('pointercancel', (e) => joystick.releasePointerCapture(e.pointerId));

const imageCache: Record<string, HTMLImageElement> = {};
function getOrLoadImage(dataUrl: string, callback: () => void) {
  if (imageCache[dataUrl]) return imageCache[dataUrl];
  const img = new Image();
  img.onload = () => {
    imageCache[dataUrl] = img;
    callback();
  };
  img.src = dataUrl;
  return null;
}

// Rendering Orchestrator
function renderActive() {
  activeCtx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
  if (currentPoints.length > 0 && currentTool !== 'eraser') {
    activeCtx.globalCompositeOperation = currentTool === 'highlighter' ? 'multiply' : 'source-over';
    drawStroke(activeCtx, currentPoints, currentTool, viewport, currentPencilColor);
  } else if (currentTool === 'eraser') {
    activeCtx.beginPath();
    activeCtx.lineWidth = 15;
    activeCtx.lineCap = 'round';
    activeCtx.lineJoin = 'round';
    activeCtx.strokeStyle = 'rgba(239, 68, 68, 0.4)';
    const p0 = viewport.worldToScreen(currentPoints[0].x, currentPoints[0].y);
    activeCtx.moveTo(p0.x, p0.y);
    for (let i = 1; i < currentPoints.length; i++) {
        const p = viewport.worldToScreen(currentPoints[i].x, currentPoints[i].y);
        activeCtx.lineTo(p.x, p.y);
    }
    activeCtx.stroke();
  }
}

function requestRender() {
  if (!renderRequested) {
    renderRequested = true;
    requestAnimationFrame(renderMain);
  }
}

function renderMain() {
  renderRequested = false;
  mainCtx.clearRect(0, 0, mainCanvas.width, mainCanvas.height);
  bgCtx.fillRect(0,0, bgCanvas.width, bgCanvas.height);
  
  const nw = viewport.worldToScreen(0, 0);
  const se = viewport.worldToScreen(W_WIDTH, W_HEIGHT);
  
  bgCtx.fillStyle = '#ffffff';
  bgCtx.fillRect(nw.x, nw.y, se.x - nw.x, se.y - nw.y);

  if (pages[currentPageId] && pages[currentPageId].bgImage) {
    const img = getOrLoadImage(pages[currentPageId].bgImage!, () => {
      if (!renderRequested) requestRender();
    });
    if (img) {
      bgCtx.drawImage(img, nw.x, nw.y, se.x - nw.x, se.y - nw.y);
    }
  }

  if (role === 'tablet') {
    bgCtx.beginPath();
    bgCtx.strokeStyle = '#cbd5e1'; // stronger grid lines
    bgCtx.lineWidth = 1 * viewport.scale;
    const GRID_SIZE = 100;
    for (let x = 0; x <= W_WIDTH; x += GRID_SIZE) {
      const p1 = viewport.worldToScreen(x, 0);
      const p2 = viewport.worldToScreen(x, W_HEIGHT);
      bgCtx.moveTo(p1.x, p1.y);
      bgCtx.lineTo(p2.x, p2.y);
    }
    for (let y = 0; y <= W_HEIGHT; y += GRID_SIZE) {
      const p1 = viewport.worldToScreen(0, y);
      const p2 = viewport.worldToScreen(W_WIDTH, y);
      bgCtx.moveTo(p1.x, p1.y);
      bgCtx.lineTo(p2.x, p2.y);
    }
    bgCtx.stroke();
  }

  bgCtx.lineWidth = 1.5;
  bgCtx.strokeStyle = '#475569'; // High contrast border frame
  bgCtx.strokeRect(nw.x, nw.y, se.x - nw.x, se.y - nw.y);
  
  const now = Date.now();
  let hasGlow = false;
  
  if (!pages[currentPageId]) return;

  pages[currentPageId].strokes = pages[currentPageId].strokes.filter(stroke => {
    if (stroke.tool === 'glow') {
      if (now - stroke.createdAt! > 2000) return false;
      hasGlow = true;
    }
    return true;
  });

  const normalStrokes = pages[currentPageId].strokes.filter(s => s.tool !== 'highlighter' && s.tool !== 'image');
  const hStrokes = pages[currentPageId].strokes.filter(s => s.tool === 'highlighter');
  const imageStrokes = pages[currentPageId].strokes.filter(s => s.tool === 'image');

  mainCtx.globalCompositeOperation = 'source-over';
  imageStrokes.forEach(s => {
    if (s.dataUrl && s.x !== undefined && s.y !== undefined && s.width && s.height) {
      const img = getOrLoadImage(s.dataUrl, requestRender);
      if (img) {
        const screenPos = viewport.worldToScreen(s.x, s.y);
        mainCtx.drawImage(img, screenPos.x, screenPos.y, s.width * viewport.scale, s.height * viewport.scale);
      }
    }
  });

  normalStrokes.forEach(s => drawStroke(mainCtx, s.points, s.tool, viewport, s.color));
  
  mainCtx.globalCompositeOperation = 'multiply';
  hStrokes.forEach(s => drawStroke(mainCtx, s.points, s.tool, viewport, s.color));
  
  // Render live strokes with ghosting cursor
  Object.values(liveStrokes).forEach(s => {
    mainCtx.globalCompositeOperation = s.tool === 'highlighter' ? 'multiply' : 'source-over';
    drawStroke(mainCtx, s.points, s.tool, viewport, s.color);
    
    // Ghosting technique: small brush marker at tip
    const lastPt = s.points[s.points.length - 1];
    if (lastPt) {
       const scPt = viewport.worldToScreen(lastPt.x, lastPt.y);
       mainCtx.globalCompositeOperation = 'source-over';
       mainCtx.beginPath();
       mainCtx.arc(scPt.x, scPt.y, 6, 0, Math.PI * 2);
       mainCtx.fillStyle = s.tool === 'glow' ? '#a78bfa' : (s.tool === 'highlighter' ? '#facc15' : 'rgba(0,0,0,0.5)');
       mainCtx.fill();
       mainCtx.strokeStyle = '#fff';
       mainCtx.lineWidth = 1.5;
       mainCtx.stroke();
    }
  });

  if (hasGlow) requestAnimationFrame(() => requestRender());
}

function handleErase(eraserPath: Point[]) {
   if (!pages[currentPageId]) return;
   const eraseRadiusSq = (20 / viewport.scale) ** 2;
   const idsToRemove: string[] = [];
   
   for (let s of pages[currentPageId].strokes) {
     if (idsToRemove.includes(s.id)) continue;
     
     for (let p1 of s.points) {
       let erased = false;
       for (let p2 of eraserPath) {
         const dx = p1.x - p2.x;
         const dy = p1.y - p2.y;
         if (dx*dx + dy*dy < eraseRadiusSq) {
           idsToRemove.push(s.id);
           erased = true;
           break;
         }
       }
       if (erased) break;
     }
   }
   
   if (idsToRemove.length > 0) {
     pages[currentPageId].strokes = pages[currentPageId].strokes.filter(s => !idsToRemove.includes(s.id));
     idsToRemove.forEach(id => {
       if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'erase', id }));
     });
     requestRender();
   }
}
