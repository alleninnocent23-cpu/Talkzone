import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Film,
  Highlighter,
  Loader2,
  Pen,
  Plus,
  RotateCw,
  Send,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';

export interface DrawStroke {
  id: string;
  mode: 'highlight' | 'pen';
  color: string;
  sizeRatio: number; // relative to min(width, height)
  points: Array<{ x: number; y: number }>; // normalized 0..1
}

export interface TextOverlay {
  id: string;
  text: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  color: string;
  style: 'pill' | 'outline' | 'plain';
  scale: 'sm' | 'md' | 'lg';
}

export interface PendingMediaItem {
  id: string;
  file: File;
  kind: 'image' | 'video';
  previewUrl: string; // Object URL or data URL for previewing
  originalDataUrl?: string; // Loaded for images so Reset works cleanly
  workingDataUrl?: string; // Updated after crop/rotate
  caption: string;
  strokes: DrawStroke[];
  textOverlays: TextOverlay[];
}

export interface PreparedMediaOutput {
  file: File;
  kind: 'image' | 'video';
  caption: string;
  viewOnce: boolean;
  dataUrl?: string; // Present for edited/compressed images
  blob?: Blob;
  mime: string;
  fileName: string;
}

type ToolMode = 'idle' | 'crop' | 'draw' | 'text';
type CropAspect = 'free' | '1:1' | '4:3' | '3:4' | '16:9';

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const COLORS = [
  '#fde047', // Neon highlighter yellow
  '#25d366', // VibeChat emerald
  '#fb7185', // Coral rose
  '#38bdf8', // Sky blue
  '#c084fc', // Violet
  '#ffffff', // White
  '#111827', // Ink black
];

const BRUSH_SIZES: Array<{ id: 's' | 'm' | 'l'; label: string; ratio: number }> = [
  { id: 's', label: 'S', ratio: 0.011 },
  { id: 'm', label: 'M', ratio: 0.022 },
  { id: 'l', label: 'L', ratio: 0.038 },
];

const TEXT_SCALE_RATIO: Record<TextOverlay['scale'], number> = {
  sm: 0.045,
  md: 0.065,
  lg: 0.09,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = src;
  });
}

function drawStrokesToContext(
  ctx: CanvasRenderingContext2D,
  strokes: DrawStroke[],
  width: number,
  height: number
) {
  const minDim = Math.min(width, height);
  for (const stroke of strokes) {
    if (stroke.points.length === 0) continue;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    if (stroke.mode === 'highlight') {
      ctx.globalAlpha = 0.42;
      ctx.lineWidth = Math.max(6, stroke.sizeRatio * minDim * 2.35);
    } else {
      ctx.globalAlpha = 1;
      ctx.lineWidth = Math.max(2, stroke.sizeRatio * minDim);
    }

    if (stroke.points.length === 1) {
      const p = stroke.points[0];
      ctx.beginPath();
      ctx.arc(p.x * width, p.y * height, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(stroke.points[0].x * width, stroke.points[0].y * height);
      for (let i = 1; i < stroke.points.length; i++) {
        const prev = stroke.points[i - 1];
        const curr = stroke.points[i];
        const midX = ((prev.x + curr.x) / 2) * width;
        const midY = ((prev.y + curr.y) / 2) * height;
        ctx.quadraticCurveTo(prev.x * width, prev.y * height, midX, midY);
      }
      const last = stroke.points[stroke.points.length - 1];
      ctx.lineTo(last.x * width, last.y * height);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawTextOverlaysToContext(
  ctx: CanvasRenderingContext2D,
  overlays: TextOverlay[],
  width: number,
  height: number
) {
  const minDim = Math.min(width, height);
  for (const item of overlays) {
    const text = item.text.trim();
    if (!text) continue;
    const fontSize = Math.max(14, Math.round(minDim * TEXT_SCALE_RATIO[item.scale]));
    ctx.save();
    ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const lines = text.split('\n');
    const lineHeight = fontSize * 1.24;
    const maxLineWidth = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const totalH = lines.length * lineHeight;
    const cx = item.x * width;
    const cy = item.y * height;

    if (item.style === 'pill') {
      const padX = fontSize * 0.55;
      const padY = fontSize * 0.3;
      const boxW = maxLineWidth + padX * 2;
      const boxH = totalH + padY * 2;
      const rx = cx - boxW / 2;
      const ry = cy - boxH / 2;
      const radius = Math.min(18, fontSize * 0.48);

      ctx.fillStyle = item.color === '#111827' ? 'rgba(255,255,255,0.92)' : item.color;
      ctx.beginPath();
      ctx.roundRect(rx, ry, boxW, boxH, radius);
      ctx.fill();

      const isLightBg =
        item.color === '#ffffff' ||
        item.color === '#fde047' ||
        item.color === '#25d366' ||
        item.color === '#38bdf8';
      ctx.fillStyle = item.color === '#111827' ? '#111827' : isLightBg ? '#0b0c0b' : '#ffffff';
      lines.forEach((line, idx) => {
        const y = cy - totalH / 2 + lineHeight * (idx + 0.5);
        ctx.fillText(line, cx, y);
      });
    } else if (item.style === 'outline') {
      ctx.lineWidth = Math.max(3, fontSize * 0.16);
      ctx.strokeStyle = item.color === '#111827' ? '#ffffff' : '#000000';
      ctx.lineJoin = 'round';
      ctx.fillStyle = item.color;
      lines.forEach((line, idx) => {
        const y = cy - totalH / 2 + lineHeight * (idx + 0.5);
        ctx.strokeText(line, cx, y);
        ctx.fillText(line, cx, y);
      });
    } else {
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = Math.max(4, fontSize * 0.25);
      ctx.fillStyle = item.color;
      lines.forEach((line, idx) => {
        const y = cy - totalH / 2 + lineHeight * (idx + 0.5);
        ctx.fillText(line, cx, y);
      });
    }

    ctx.restore();
  }
}

async function renderCroppedOrRotatedImage(
  src: string,
  crop: CropRect | null,
  rotateQuarterTurns = 0,
  maxEdge = 1440
): Promise<string> {
  const img = await loadHtmlImage(src);
  const sx = crop ? Math.round(crop.x * img.naturalWidth) : 0;
  const sy = crop ? Math.round(crop.y * img.naturalHeight) : 0;
  const sw = crop ? Math.max(16, Math.round(crop.w * img.naturalWidth)) : img.naturalWidth;
  const sh = crop ? Math.max(16, Math.round(crop.h * img.naturalHeight)) : img.naturalHeight;

  const turns = ((rotateQuarterTurns % 4) + 4) % 4;
  const rotated = turns === 1 || turns === 3;
  const rawOutW = rotated ? sh : sw;
  const rawOutH = rotated ? sw : sh;
  const scale = Math.min(1, maxEdge / Math.max(rawOutW, rawOutH));
  const outW = Math.max(16, Math.round(rawOutW * scale));
  const outH = Math.max(16, Math.round(rawOutH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return src;

  ctx.save();
  if (turns === 1) {
    ctx.translate(outW, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outH, outW);
  } else if (turns === 2) {
    ctx.translate(outW, outH);
    ctx.rotate(Math.PI);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
  } else if (turns === 3) {
    ctx.translate(0, outH);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outH, outW);
  } else {
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
  }
  ctx.restore();

  return canvas.toDataURL('image/jpeg', 0.88);
}

async function exportEditedImage(
  item: PendingMediaItem,
  pendingCrop: CropRect | null
): Promise<{ dataUrl: string; blob: Blob }> {
  const baseSrc = pendingCrop
    ? await renderCroppedOrRotatedImage(
        item.workingDataUrl || item.originalDataUrl || item.previewUrl,
        pendingCrop,
        0,
        1440
      )
    : item.workingDataUrl || item.originalDataUrl || item.previewUrl;

  const img = await loadHtmlImage(baseSrc);
  const scale = Math.min(1, 1440 / Math.max(img.naturalWidth, img.naturalHeight));
  const outW = Math.max(16, Math.round(img.naturalWidth * scale));
  const outH = Math.max(16, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  ctx.drawImage(img, 0, 0, outW, outH);
  if (item.strokes.length > 0) {
    drawStrokesToContext(ctx, item.strokes, outW, outH);
  }
  if (item.textOverlays.length > 0) {
    drawTextOverlaysToContext(ctx, item.textOverlays, outW, outH);
  }

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Export failed'))),
      'image/jpeg',
      0.85
    );
  });
  return { dataUrl, blob };
}

export const MediaPreviewModal: React.FC<{
  initialItems: PendingMediaItem[];
  recipientName: string;
  onCancel: () => void;
  onSend: (prepared: PreparedMediaOutput[]) => Promise<void>;
  onAddMoreFiles?: (files: FileList) => Promise<PendingMediaItem[]>;
}> = ({ initialItems, recipientName, onCancel, onSend, onAddMoreFiles }) => {
  const [items, setItems] = useState<PendingMediaItem[]>(initialItems);
  const [activeIdx, setActiveIdx] = useState(0);
  const [viewOnce, setViewOnce] = useState(false);
  const [viewOnceBanner, setViewOnceBanner] = useState(false);
  const [sending, setSending] = useState(false);

  const [tool, setTool] = useState<ToolMode>('idle');
  const [drawMode, setDrawMode] = useState<'highlight' | 'pen'>('highlight');
  const [drawColor, setDrawColor] = useState<string>(COLORS[0]);
  const [brushSizeIdx, setBrushSizeIdx] = useState<number>(1);
  const [liveStroke, setLiveStroke] = useState<DrawStroke | null>(null);

  // Crop state (normalized 0..1)
  const [cropRect, setCropRect] = useState<CropRect>({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
  const [cropAspect, setCropAspect] = useState<CropAspect>('free');
  const [applyingCrop, setApplyingCrop] = useState(false);

  // Text overlay composer state
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');
  const [draftTextColor, setDraftTextColor] = useState('#ffffff');
  const [draftTextStyle, setDraftTextStyle] = useState<TextOverlay['style']>('pill');
  const [draftTextScale, setDraftTextScale] = useState<TextOverlay['scale']>('md');

  // Stage sizing for 1:1 canvas & overlay coordinates
  const stageRef = useRef<HTMLDivElement | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const addMoreInputRef = useRef<HTMLInputElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 360, h: 420 });
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 1000, h: 1000 });

  const dragCropRef = useRef<{
    handle: 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e';
    startX: number;
    startY: number;
    startRect: CropRect;
  } | null>(null);

  const dragTextRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  const activeItem = items[activeIdx] || items[0];

  useEffect(() => {
    setItems(initialItems);
  }, [initialItems]);

  useEffect(() => {
    if (!stageRef.current) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setStageSize({ w: width, h: height });
        }
      }
    });
    ro.observe(stageRef.current);
    return () => ro.disconnect();
  }, []);

  // Load natural image dimensions whenever active image source changes
  const activeImageSrc =
    activeItem?.workingDataUrl || activeItem?.originalDataUrl || activeItem?.previewUrl || '';

  useEffect(() => {
    if (!activeItem || activeItem.kind !== 'image' || !activeImageSrc) return;
    let alive = true;
    loadHtmlImage(activeImageSrc)
      .then((img) => {
        if (!alive) return;
        setNaturalSize({
          w: Math.max(1, img.naturalWidth),
          h: Math.max(1, img.naturalHeight),
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeItem?.id, activeItem?.kind, activeImageSrc]);

  // Exact fitted display box matching the image's aspect ratio
  const boxSize = useMemo(() => {
    const availW = Math.max(120, stageSize.w - 16);
    const availH = Math.max(120, stageSize.h - 16);
    const scale = Math.min(availW / naturalSize.w, availH / naturalSize.h);
    return {
      w: Math.max(80, Math.round(naturalSize.w * scale)),
      h: Math.max(80, Math.round(naturalSize.h * scale)),
    };
  }, [stageSize, naturalSize]);

  // Render committed + live draw strokes onto the visible preview canvas
  useEffect(() => {
    const canvas = drawCanvasRef.current;
    if (!canvas || !activeItem || activeItem.kind !== 'image') return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(boxSize.w * dpr);
    canvas.height = Math.round(boxSize.h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, boxSize.w, boxSize.h);

    const allStrokes = liveStroke ? [...activeItem.strokes, liveStroke] : activeItem.strokes;
    drawStrokesToContext(ctx, allStrokes, boxSize.w, boxSize.h);
  }, [activeItem, activeItem?.strokes, liveStroke, boxSize]);

  const updateActiveItem = useCallback(
    (updater: (cur: PendingMediaItem) => PendingMediaItem) => {
      setItems((prev) =>
        prev.map((item, idx) => (idx === activeIdx ? updater(item) : item))
      );
    },
    [activeIdx]
  );

  // Apply aspect preset to cropRect cleanly in pixel ratio
  const selectCropAspect = (preset: CropAspect) => {
    setCropAspect(preset);
    if (preset === 'free') {
      setCropRect({ x: 0, y: 0, w: 1, h: 1 });
      return;
    }
    const [aw, ah] = preset.split(':').map(Number);
    const targetPxRatio = aw / ah;
    const imgRatio = naturalSize.w / naturalSize.h;
    // w / h in normalized coords satisfies (w * imgW) / (h * imgH) = targetPxRatio
    const normRatio = targetPxRatio / imgRatio;
    let w = 0.88;
    let h = w / normRatio;
    if (h > 0.88) {
      h = 0.88;
      w = h * normRatio;
    }
    setCropRect({
      x: (1 - w) / 2,
      y: (1 - h) / 2,
      w,
      h,
    });
  };

  const applyCropNow = async () => {
    if (!activeItem || activeItem.kind !== 'image') {
      setTool('idle');
      return;
    }
    setApplyingCrop(true);
    try {
      const croppedUrl = await renderCroppedOrRotatedImage(
        activeImageSrc,
        cropRect,
        0,
        1440
      );
      updateActiveItem((cur) => ({
        ...cur,
        workingDataUrl: croppedUrl,
        // Remap or clear strokes/text outside crop gently by keeping normalized relative to crop
        strokes: cur.strokes.map((st) => ({
          ...st,
          points: st.points.map((p) => ({
            x: (p.x - cropRect.x) / cropRect.w,
            y: (p.y - cropRect.y) / cropRect.h,
          })),
        })),
        textOverlays: cur.textOverlays.map((t) => ({
          ...t,
          x: clamp((t.x - cropRect.x) / cropRect.w, 0.08, 0.92),
          y: clamp((t.y - cropRect.y) / cropRect.h, 0.08, 0.92),
        })),
      }));
      setCropRect({ x: 0, y: 0, w: 1, h: 1 });
      setCropAspect('free');
      setTool('idle');
    } finally {
      setApplyingCrop(false);
    }
  };

  const rotateImage90 = async () => {
    if (!activeItem || activeItem.kind !== 'image') return;
    setApplyingCrop(true);
    try {
      const rotatedUrl = await renderCroppedOrRotatedImage(activeImageSrc, null, 1, 1440);
      updateActiveItem((cur) => ({
        ...cur,
        workingDataUrl: rotatedUrl,
        strokes: cur.strokes.map((st) => ({
          ...st,
          points: st.points.map((p) => ({ x: 1 - p.y, y: p.x })),
        })),
        textOverlays: cur.textOverlays.map((t) => ({
          ...t,
          x: 1 - t.y,
          y: t.x,
        })),
      }));
      setCropRect({ x: 0.04, y: 0.04, w: 0.92, h: 0.92 });
    } finally {
      setApplyingCrop(false);
    }
  };

  const resetEdits = () => {
    if (!activeItem || activeItem.kind !== 'image') return;
    updateActiveItem((cur) => ({
      ...cur,
      workingDataUrl: cur.originalDataUrl || cur.previewUrl,
      strokes: [],
      textOverlays: [],
    }));
    setCropRect({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
    setCropAspect('free');
  };

  const handleUndo = () => {
    if (!activeItem) return;
    if (activeItem.strokes.length > 0) {
      updateActiveItem((cur) => ({
        ...cur,
        strokes: cur.strokes.slice(0, -1),
      }));
      return;
    }
    if (activeItem.textOverlays.length > 0) {
      updateActiveItem((cur) => ({
        ...cur,
        textOverlays: cur.textOverlays.slice(0, -1),
      }));
    }
  };

  // Drawing pointer handlers
  const getNormalizedPoint = (clientX: number, clientY: number) => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return { x: 0.5, y: 0.5 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1),
      y: clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1),
    };
  };

  const onDrawPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool !== 'draw' || !activeItem || activeItem.kind !== 'image') return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getNormalizedPoint(e.clientX, e.clientY);
    setLiveStroke({
      id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      mode: drawMode,
      color: drawColor,
      sizeRatio: BRUSH_SIZES[brushSizeIdx].ratio,
      points: [pt],
    });
  };

  const onDrawPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!liveStroke || tool !== 'draw') return;
    e.preventDefault();
    const pt = getNormalizedPoint(e.clientX, e.clientY);
    setLiveStroke((prev) => {
      if (!prev) return null;
      const last = prev.points[prev.points.length - 1];
      if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.004) return prev;
      return { ...prev, points: [...prev.points, pt] };
    });
  };

  const finishDrawStroke = () => {
    if (!liveStroke) return;
    const finished = liveStroke;
    setLiveStroke(null);
    updateActiveItem((cur) => ({
      ...cur,
      strokes: [...cur.strokes, finished],
    }));
  };

  // Crop drag handlers
  const startCropDrag = (
    handle: 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e',
    e: React.PointerEvent
  ) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragCropRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startRect: { ...cropRect },
    };
  };

  const moveCropDrag = (e: React.PointerEvent) => {
    const drag = dragCropRef.current;
    if (!drag) return;
    e.preventDefault();
    const dx = (e.clientX - drag.startX) / Math.max(1, boxSize.w);
    const dy = (e.clientY - drag.startY) / Math.max(1, boxSize.h);
    const s = drag.startRect;
    const minSize = 0.14;

    if (drag.handle === 'move') {
      setCropRect({
        x: clamp(s.x + dx, 0, 1 - s.w),
        y: clamp(s.y + dy, 0, 1 - s.h),
        w: s.w,
        h: s.h,
      });
      return;
    }

    let left = s.x;
    let top = s.y;
    let right = s.x + s.w;
    let bottom = s.y + s.h;

    if (drag.handle.includes('w')) left = clamp(s.x + dx, 0, right - minSize);
    if (drag.handle.includes('e')) right = clamp(s.x + s.w + dx, left + minSize, 1);
    if (drag.handle.includes('n')) top = clamp(s.y + dy, 0, bottom - minSize);
    if (drag.handle.includes('s')) bottom = clamp(s.y + s.h + dy, top + minSize, 1);

    let nextW = right - left;
    let nextH = bottom - top;

    if (cropAspect !== 'free') {
      const [aw, ah] = cropAspect.split(':').map(Number);
      const normRatio = aw / ah / (naturalSize.w / naturalSize.h);
      if (drag.handle === 'n' || drag.handle === 's') {
        nextW = clamp(nextH * normRatio, minSize, 1 - left);
        nextH = nextW / normRatio;
      } else {
        nextH = clamp(nextW / normRatio, minSize, 1 - top);
        nextW = nextH * normRatio;
      }
      if (drag.handle.includes('w')) left = Math.max(0, right - nextW);
      if (drag.handle.includes('n')) top = Math.max(0, bottom - nextH);
    }

    setCropRect({
      x: clamp(left, 0, 1 - minSize),
      y: clamp(top, 0, 1 - minSize),
      w: clamp(nextW, minSize, 1 - left),
      h: clamp(nextH, minSize, 1 - top),
    });
  };

  const endCropDrag = () => {
    dragCropRef.current = null;
  };

  // Text modal handlers
  const openNewTextEditor = () => {
    setEditingTextId(null);
    setDraftText('');
    setDraftTextColor('#ffffff');
    setDraftTextStyle('pill');
    setDraftTextScale('md');
    setTool('text');
  };

  const openExistingTextEditor = (item: TextOverlay) => {
    setEditingTextId(item.id);
    setDraftText(item.text);
    setDraftTextColor(item.color);
    setDraftTextStyle(item.style);
    setDraftTextScale(item.scale);
    setTool('text');
  };

  const commitTextOverlay = () => {
    const clean = draftText.trim();
    if (editingTextId) {
      if (!clean) {
        updateActiveItem((cur) => ({
          ...cur,
          textOverlays: cur.textOverlays.filter((t) => t.id !== editingTextId),
        }));
      } else {
        updateActiveItem((cur) => ({
          ...cur,
          textOverlays: cur.textOverlays.map((t) =>
            t.id === editingTextId
              ? {
                  ...t,
                  text: clean,
                  color: draftTextColor,
                  style: draftTextStyle,
                  scale: draftTextScale,
                }
              : t
          ),
        }));
      }
    } else if (clean) {
      const newOverlay: TextOverlay = {
        id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text: clean,
        x: 0.5,
        y: 0.45,
        color: draftTextColor,
        style: draftTextStyle,
        scale: draftTextScale,
      };
      updateActiveItem((cur) => ({
        ...cur,
        textOverlays: [...cur.textOverlays, newOverlay],
      }));
      setSelectedTextId(newOverlay.id);
    }
    setEditingTextId(null);
    setTool('idle');
  };

  const toggleViewOnce = () => {
    setViewOnce((prev) => {
      const next = !prev;
      setViewOnceBanner(next);
      return next;
    });
  };

  useEffect(() => {
    if (!viewOnceBanner) return;
    const t = window.setTimeout(() => setViewOnceBanner(false), 2600);
    return () => clearTimeout(t);
  }, [viewOnceBanner]);

  const handleSendAll = async () => {
    if (sending || items.length === 0) return;
    setSending(true);
    try {
      const prepared: PreparedMediaOutput[] = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === 'image') {
          const pendingCrop = i === activeIdx && tool === 'crop' ? cropRect : null;
          const wasEdited =
            Boolean(pendingCrop) ||
            it.strokes.length > 0 ||
            it.textOverlays.length > 0 ||
            Boolean(it.workingDataUrl && it.originalDataUrl && it.workingDataUrl !== it.originalDataUrl);

          if (!wasEdited && items.length > 1) {
            // Pass unedited batch images directly so up to 1,000 images never freeze or OOM RAM
            prepared.push({
              file: it.file,
              kind: 'image',
              caption: it.caption.trim(),
              viewOnce,
              mime: it.file.type || 'image/jpeg',
              fileName: it.file.name || `photo-${i + 1}.jpg`,
            });
          } else {
            const { dataUrl, blob } = await exportEditedImage(it, pendingCrop);
            const cleanName = it.file.name.replace(/\.[^.]+$/, '') || 'photo';
            const outFile = new File([blob], `${cleanName}.jpg`, { type: 'image/jpeg' });
            prepared.push({
              file: outFile,
              kind: 'image',
              caption: it.caption.trim(),
              viewOnce,
              dataUrl,
              blob,
              mime: 'image/jpeg',
              fileName: outFile.name,
            });
          }
        } else {
          prepared.push({
            file: it.file,
            kind: 'video',
            caption: it.caption.trim(),
            viewOnce,
            mime: it.file.type || 'video/mp4',
            fileName: it.file.name || 'video.mp4',
          });
        }
      }
      await onSend(prepared);
    } finally {
      setSending(false);
    }
  };

  if (!activeItem) return null;

  const isImage = activeItem.kind === 'image';
  const hasEdits =
    isImage &&
    (activeItem.strokes.length > 0 ||
      activeItem.textOverlays.length > 0 ||
      (activeItem.workingDataUrl && activeItem.workingDataUrl !== activeItem.originalDataUrl));

  return (
    <div
      className="fixed inset-0 z-[155] bg-[#050605] flex flex-col select-none"
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      {/* Hidden input to add more photos/videos */}
      {onAddMoreFiles && (
        <input
          ref={addMoreInputRef}
          type="file"
          accept="image/*,video/*"
          multiple
          className="hidden"
          onChange={async (e) => {
            if (!e.target.files || e.target.files.length === 0) return;
            const added = await onAddMoreFiles(e.target.files);
            e.target.value = '';
            if (added.length > 0) {
              setItems((prev) => {
                const next = [...prev, ...added];
                setActiveIdx(next.length - added.length);
                return next;
              });
            }
          }}
        />
      )}

      {/* Top Editing Toolbar */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2.5 bg-gradient-to-b from-black/85 to-transparent z-20">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onCancel}
            disabled={sending}
            aria-label="Discard media"
            className="w-10 h-10 rounded-full liquid-glass-btn text-white flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="min-w-0 hidden sm:block">
            <p className="text-[12.5px] font-semibold text-white truncate">
              Send to {recipientName}
            </p>
            <p className="text-[10.5px] text-zinc-400 truncate">
              {items.length > 1 ? `${activeIdx + 1} of ${items.length} selected` : activeItem.file.name}
            </p>
          </div>
        </div>

        {isImage ? (
          <div className="flex items-center gap-1.5">
            {(activeItem.strokes.length > 0 || activeItem.textOverlays.length > 0) && (
              <button
                type="button"
                onClick={handleUndo}
                aria-label="Undo last edit"
                className="w-10 h-10 rounded-full liquid-glass-btn text-white flex items-center justify-center"
              >
                <Undo2 className="w-4.5 h-4.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSelectedTextId(null);
                if (tool === 'crop') {
                  setTool('idle');
                } else {
                  setCropRect({ x: 0.04, y: 0.04, w: 0.92, h: 0.92 });
                  setCropAspect('free');
                  setTool('crop');
                }
              }}
              aria-label="Crop and rotate"
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                tool === 'crop'
                  ? 'liquid-glass-active text-[#07130a]'
                  : 'liquid-glass-btn text-white'
              }`}
            >
              <Crop className="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedTextId(null);
                setTool((t) => (t === 'draw' ? 'idle' : 'draw'));
              }}
              aria-label="Highlight or draw"
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                tool === 'draw'
                  ? 'liquid-glass-active text-[#07130a]'
                  : 'liquid-glass-btn text-white'
              }`}
            >
              {drawMode === 'highlight' ? (
                <Highlighter className="w-4.5 h-4.5" />
              ) : (
                <Pen className="w-4.5 h-4.5" />
              )}
            </button>
            <button
              type="button"
              onClick={openNewTextEditor}
              aria-label="Add text"
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                tool === 'text'
                  ? 'liquid-glass-active text-[#07130a]'
                  : 'liquid-glass-btn text-white'
              }`}
            >
              <Type className="w-4.5 h-4.5" />
            </button>
            {hasEdits && (
              <button
                type="button"
                onClick={resetEdits}
                className="h-9 px-3 rounded-full liquid-glass-btn text-[11.5px] font-medium text-zinc-200 hover:text-white"
              >
                Reset
              </button>
            )}
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.08] border border-white/[0.12] text-[12px] text-zinc-200">
            <Film className="w-3.5 h-3.5 text-[#25d366]" />
            <span>Video preview</span>
          </div>
        )}
      </div>

      {/* Interactive Preview & Canvas Stage */}
      <div
        ref={stageRef}
        onClick={() => setSelectedTextId(null)}
        className="flex-1 min-h-0 relative flex items-center justify-center p-2 overflow-hidden"
      >
        {isImage ? (
          <div
            className="relative overflow-hidden rounded-2xl shadow-2xl bg-black"
            style={{ width: boxSize.w, height: boxSize.h }}
          >
            <img
              src={activeImageSrc}
              alt={activeItem.file.name}
              draggable={false}
              className="w-full h-full object-fill block select-none pointer-events-none"
            />

            {/* Highlight / Pen Canvas */}
            <canvas
              ref={drawCanvasRef}
              onPointerDown={onDrawPointerDown}
              onPointerMove={onDrawPointerMove}
              onPointerUp={finishDrawStroke}
              onPointerCancel={finishDrawStroke}
              className={`absolute inset-0 w-full h-full ${
                tool === 'draw' ? 'cursor-crosshair touch-none z-20' : 'pointer-events-none z-10'
              }`}
            />

            {/* Draggable Text Overlays */}
            {tool !== 'crop' &&
              activeItem.textOverlays.map((txt) => {
                const fontPx = Math.max(
                  13,
                  Math.round(Math.min(boxSize.w, boxSize.h) * TEXT_SCALE_RATIO[txt.scale])
                );
                const isSelected = selectedTextId === txt.id;
                const isLightBg =
                  txt.color === '#ffffff' ||
                  txt.color === '#fde047' ||
                  txt.color === '#25d366' ||
                  txt.color === '#38bdf8';
                return (
                  <div
                    key={txt.id}
                    onPointerDown={(e) => {
                      if (tool === 'draw') return;
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setSelectedTextId(txt.id);
                      dragTextRef.current = {
                        id: txt.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: txt.x,
                        origY: txt.y,
                        moved: false,
                      };
                    }}
                    onPointerMove={(e) => {
                      const drag = dragTextRef.current;
                      if (!drag || drag.id !== txt.id) return;
                      e.stopPropagation();
                      const dx = (e.clientX - drag.startX) / Math.max(1, boxSize.w);
                      const dy = (e.clientY - drag.startY) / Math.max(1, boxSize.h);
                      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 5) {
                        drag.moved = true;
                      }
                      updateActiveItem((cur) => ({
                        ...cur,
                        textOverlays: cur.textOverlays.map((t) =>
                          t.id === txt.id
                            ? {
                                ...t,
                                x: clamp(drag.origX + dx, 0.06, 0.94),
                                y: clamp(drag.origY + dy, 0.06, 0.94),
                              }
                            : t
                        ),
                      }));
                    }}
                    onPointerUp={(e) => {
                      const drag = dragTextRef.current;
                      dragTextRef.current = null;
                      if (drag && drag.id === txt.id && !drag.moved) {
                        e.stopPropagation();
                        openExistingTextEditor(txt);
                      }
                    }}
                    style={{
                      left: `${txt.x * 100}%`,
                      top: `${txt.y * 100}%`,
                      transform: 'translate(-50%, -50%)',
                      fontSize: `${fontPx}px`,
                      lineHeight: 1.22,
                    }}
                    className={`absolute z-30 touch-none cursor-grab active:cursor-grabbing max-w-[90%] text-center font-bold whitespace-pre-wrap break-words px-2.5 py-1 rounded-xl ${
                      isSelected ? 'ring-2 ring-[#25d366] ring-offset-2 ring-offset-black/50' : ''
                    } ${
                      txt.style === 'pill'
                        ? ''
                        : txt.style === 'outline'
                        ? 'drop-shadow-[0_2px_2px_rgba(0,0,0,0.95)]'
                        : 'drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)]'
                    }`}
                  >
                    <span
                      style={
                        txt.style === 'pill'
                          ? {
                              backgroundColor:
                                txt.color === '#111827' ? 'rgba(255,255,255,0.92)' : txt.color,
                              color:
                                txt.color === '#111827'
                                  ? '#111827'
                                  : isLightBg
                                  ? '#0b0c0b'
                                  : '#ffffff',
                              padding: '0.18em 0.5em',
                              borderRadius: '0.45em',
                              display: 'inline-block',
                            }
                          : txt.style === 'outline'
                          ? {
                              color: txt.color,
                              WebkitTextStroke: `${Math.max(1, fontPx * 0.06)}px ${
                                txt.color === '#111827' ? '#ffffff' : '#000000'
                              }`,
                            }
                          : { color: txt.color }
                      }
                    >
                      {txt.text}
                    </span>

                    {isSelected && (
                      <button
                        type="button"
                        aria-label="Delete text"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          updateActiveItem((cur) => ({
                            ...cur,
                            textOverlays: cur.textOverlays.filter((t) => t.id !== txt.id),
                          }));
                          setSelectedTextId(null);
                        }}
                        className="absolute -top-3 -right-3 w-6 h-6 rounded-full bg-red-500 text-white flex items-center justify-center shadow-lg border border-black/40"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}

            {/* Crop Interactive Frame */}
            {tool === 'crop' && (
              <div
                className="absolute inset-0 z-30 touch-none"
                onPointerMove={moveCropDrag}
                onPointerUp={endCropDrag}
                onPointerCancel={endCropDrag}
              >
                {/* Dimmed surroundings + draggable crop frame */}
                <div
                  onPointerDown={(e) => startCropDrag('move', e)}
                  style={{
                    left: `${cropRect.x * 100}%`,
                    top: `${cropRect.y * 100}%`,
                    width: `${cropRect.w * 100}%`,
                    height: `${cropRect.h * 100}%`,
                    boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.62)',
                  }}
                  className="absolute border-2 border-white cursor-move"
                >
                  {/* Rule-of-thirds guides */}
                  <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                    <div className="border-r border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-r border-b border-white/25" />
                    <div className="border-b border-white/25" />
                    <div className="border-r border-white/25" />
                    <div className="border-r border-white/25" />
                    <div />
                  </div>

                  {/* Corner Handles */}
                  {(
                    [
                      ['nw', '-top-2.5 -left-2.5 cursor-nwse-resize'],
                      ['ne', '-top-2.5 -right-2.5 cursor-nesw-resize'],
                      ['sw', '-bottom-2.5 -left-2.5 cursor-nesw-resize'],
                      ['se', '-bottom-2.5 -right-2.5 cursor-nwse-resize'],
                    ] as const
                  ).map(([corner, posClass]) => (
                    <button
                      key={corner}
                      type="button"
                      aria-label={`Resize crop ${corner}`}
                      onPointerDown={(e) => startCropDrag(corner, e)}
                      className={`absolute ${posClass} w-6 h-6 flex items-center justify-center`}
                    >
                      <span className="w-3.5 h-3.5 rounded-full bg-white border-2 border-[#050605] shadow" />
                    </button>
                  ))}

                  {/* Edge Handles */}
                  <button
                    type="button"
                    aria-label="Resize crop top"
                    onPointerDown={(e) => startCropDrag('n', e)}
                    className="absolute -top-2 left-1/2 -translate-x-1/2 w-8 h-4 flex items-center justify-center cursor-ns-resize"
                  >
                    <span className="w-6 h-1 rounded-full bg-white shadow" />
                  </button>
                  <button
                    type="button"
                    aria-label="Resize crop bottom"
                    onPointerDown={(e) => startCropDrag('s', e)}
                    className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-8 h-4 flex items-center justify-center cursor-ns-resize"
                  >
                    <span className="w-6 h-1 rounded-full bg-white shadow" />
                  </button>
                  <button
                    type="button"
                    aria-label="Resize crop left"
                    onPointerDown={(e) => startCropDrag('w', e)}
                    className="absolute top-1/2 -left-2 -translate-y-1/2 w-4 h-8 flex items-center justify-center cursor-ew-resize"
                  >
                    <span className="w-1 h-6 rounded-full bg-white shadow" />
                  </button>
                  <button
                    type="button"
                    aria-label="Resize crop right"
                    onPointerDown={(e) => startCropDrag('e', e)}
                    className="absolute top-1/2 -right-2 -translate-y-1/2 w-4 h-8 flex items-center justify-center cursor-ew-resize"
                  >
                    <span className="w-1 h-6 rounded-full bg-white shadow" />
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <video
            key={activeItem.previewUrl}
            src={activeItem.previewUrl}
            controls
            playsInline
            className="max-h-full max-w-full rounded-2xl bg-black shadow-2xl"
          />
        )}

        {/* Inline Text Editor Overlay */}
        {tool === 'text' && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-0 z-40 bg-black/80 backdrop-blur-md flex flex-col items-center justify-between p-4"
          >
            <div className="w-full flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingTextId(null);
                  setTool('idle');
                }}
                className="px-3.5 py-2 rounded-full liquid-glass-btn text-[13px] text-zinc-200"
              >
                Cancel
              </button>

              <div className="flex items-center gap-1.5">
                {(['pill', 'outline', 'plain'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setDraftTextStyle(st)}
                    className={`px-3 py-1.5 rounded-full text-[11.5px] font-semibold capitalize ${
                      draftTextStyle === st
                        ? 'liquid-glass-active text-[#07130a]'
                        : 'liquid-glass-btn text-zinc-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
                {(['sm', 'md', 'lg'] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => setDraftTextScale(sc)}
                    className={`w-8 h-8 rounded-full text-[11px] font-bold uppercase ${
                      draftTextScale === sc
                        ? 'bg-white text-black'
                        : 'liquid-glass-btn text-zinc-200'
                    }`}
                  >
                    {sc}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={commitTextOverlay}
                className="px-4 py-2 rounded-full liquid-glass-green text-[#07130a] text-[13px] font-semibold flex items-center gap-1"
              >
                <Check className="w-4 h-4" />
                Done
              </button>
            </div>

            <textarea
              autoFocus
              rows={3}
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder="Type text to add to photo…"
              style={{
                color: draftTextColor,
                fontSize: draftTextScale === 'sm' ? '20px' : draftTextScale === 'lg' ? '32px' : '26px',
              }}
              className="w-full max-w-md bg-transparent text-center font-bold placeholder:text-zinc-500 focus:outline-none resize-none"
            />

            <div className="flex items-center gap-2.5 py-2">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setDraftTextColor(c)}
                  aria-label={`Text color ${c}`}
                  style={{ backgroundColor: c }}
                  className={`w-7 h-7 rounded-full border-2 transition-transform ${
                    draftTextColor === c ? 'border-white scale-115' : 'border-white/30'
                  }`}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Contextual Sub-toolbar: Crop Controls OR Highlight/Draw Controls */}
      {isImage && tool === 'crop' && (
        <div className="shrink-0 px-3 py-2 bg-black/80 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {(['free', '1:1', '4:3', '3:4', '16:9'] as const).map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => selectCropAspect(ratio)}
                className={`px-2.5 py-1.5 rounded-full text-[11.5px] font-medium uppercase ${
                  cropAspect === ratio
                    ? 'liquid-glass-active text-[#07130a] font-semibold'
                    : 'bg-white/[0.08] text-zinc-200 hover:bg-white/[0.14]'
                }`}
              >
                {ratio}
              </button>
            ))}
            <button
              type="button"
              onClick={rotateImage90}
              disabled={applyingCrop}
              className="px-2.5 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-zinc-100 text-[11.5px] font-medium inline-flex items-center gap-1"
            >
              <RotateCw className="w-3.5 h-3.5" />
              Rotate
            </button>
          </div>
          <button
            type="button"
            onClick={applyCropNow}
            disabled={applyingCrop}
            className="px-4 py-1.5 rounded-full liquid-glass-green text-[#07130a] text-[12px] font-semibold inline-flex items-center gap-1.5"
          >
            {applyingCrop ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            Apply crop
          </button>
        </div>
      )}

      {isImage && tool === 'draw' && (
        <div className="shrink-0 px-3 py-2 bg-black/80 border-t border-white/[0.08] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDrawMode('highlight')}
                className={`px-3 py-1.5 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 ${
                  drawMode === 'highlight'
                    ? 'liquid-glass-active text-[#07130a] font-semibold'
                    : 'bg-white/[0.08] text-zinc-200'
                }`}
              >
                <Highlighter className="w-3.5 h-3.5" />
                Highlight
              </button>
              <button
                type="button"
                onClick={() => setDrawMode('pen')}
                className={`px-3 py-1.5 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 ${
                  drawMode === 'pen'
                    ? 'liquid-glass-active text-[#07130a] font-semibold'
                    : 'bg-white/[0.08] text-zinc-200'
                }`}
              >
                <Pen className="w-3.5 h-3.5" />
                Pen
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {BRUSH_SIZES.map((sz, idx) => (
                <button
                  key={sz.id}
                  type="button"
                  onClick={() => setBrushSizeIdx(idx)}
                  className={`w-7 h-7 rounded-full text-[11px] font-bold ${
                    brushSizeIdx === idx
                      ? 'bg-white text-black'
                      : 'bg-white/[0.08] text-zinc-300'
                  }`}
                >
                  {sz.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setTool('idle')}
                className="ml-1 px-3 py-1.5 rounded-full liquid-glass-green text-[#07130a] text-[12px] font-semibold inline-flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" />
                Done
              </button>
            </div>
          </div>

          <div className="flex items-center justify-center gap-2.5 overflow-x-auto no-scrollbar py-0.5">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setDrawColor(c)}
                aria-label={`Color ${c}`}
                style={{ backgroundColor: c }}
                className={`w-6 h-6 rounded-full border-2 shrink-0 transition-transform ${
                  drawColor === c ? 'border-white scale-115' : 'border-white/30'
                }`}
              />
            ))}
          </div>
        </div>
      )}

      {/* Multi-file strip + View-once banner + Caption + View-once Toggle + Send */}
      <div className="shrink-0 px-3 pt-2 pb-3 bg-gradient-to-t from-black via-black/90 to-transparent space-y-2">
        {items.length > 1 && (() => {
          const maxThumbs = 36;
          const half = Math.floor(maxThumbs / 2);
          const start = items.length > maxThumbs ? Math.max(0, Math.min(items.length - maxThumbs, activeIdx - half)) : 0;
          const end = Math.min(items.length, start + maxThumbs);
          const visibleItems = items.slice(start, end);
          return (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
              {start > 0 && (
                <span className="shrink-0 px-2 py-1 rounded-lg bg-white/[0.08] text-[10.5px] font-medium text-zinc-300 tabular-nums">
                  +{start}
                </span>
              )}
              {visibleItems.map((it, offsetIdx) => {
                const idx = start + offsetIdx;
                return (
                  <div key={it.id} className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setTool('idle');
                        setSelectedTextId(null);
                        setActiveIdx(idx);
                      }}
                      className={`w-12 h-12 rounded-xl overflow-hidden border-2 block ${
                        idx === activeIdx ? 'border-[#25d366]' : 'border-white/20 opacity-70'
                      }`}
                    >
                      {it.kind === 'image' ? (
                        <img
                          src={it.workingDataUrl || it.previewUrl}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-zinc-900 flex items-center justify-center">
                          <Film className="w-5 h-5 text-zinc-300" />
                        </div>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label="Remove media"
                      onClick={() => {
                        if (items.length === 1) {
                          onCancel();
                          return;
                        }
                        setItems((prev) => prev.filter((_, i) => i !== idx));
                        setActiveIdx((cur) => Math.max(0, Math.min(cur, items.length - 2)));
                      }}
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-black/90 border border-white/25 text-white flex items-center justify-center"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                  </div>
                );
              })}
              {end < items.length && (
                <span className="shrink-0 px-2 py-1 rounded-lg bg-white/[0.08] text-[10.5px] font-medium text-zinc-300 tabular-nums">
                  +{items.length - end}
                </span>
              )}
              {onAddMoreFiles && (
                <button
                  type="button"
                  onClick={() => addMoreInputRef.current?.click()}
                  aria-label="Add more media"
                  className="w-12 h-12 rounded-xl border border-dashed border-white/30 bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 flex items-center justify-center shrink-0"
                >
                  <Plus className="w-5 h-5" />
                </button>
              )}
            </div>
          );
        })()}

        {(viewOnceBanner || viewOnce) && (
          <div className="flex justify-center">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#25d366]/15 border border-[#25d366]/40 text-[#86efac] text-[11.5px] font-medium">
              <span className="w-4 h-4 rounded-full border border-[#25d366] text-[#25d366] text-[9.5px] font-bold flex items-center justify-center">
                1
              </span>
              {viewOnce
                ? 'View once ON — disappears after recipient opens it'
                : 'View once turned off'}
            </span>
          </div>
        )}

        <div className="flex items-center gap-2">
          <div className="liquid-glass flex-1 flex items-center gap-2 rounded-full pl-4 pr-2 py-1.5 border border-white/[0.15]">
            <input
              type="text"
              value={activeItem.caption}
              onChange={(e) => {
                const val = e.target.value;
                updateActiveItem((cur) => ({ ...cur, caption: val }));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSendAll();
                }
              }}
              placeholder="Add a caption..."
              className="flex-1 bg-transparent text-[14px] text-white placeholder:text-zinc-400 focus:outline-none min-w-0"
            />
            {onAddMoreFiles && items.length === 1 && (
              <button
                type="button"
                onClick={() => addMoreInputRef.current?.click()}
                aria-label="Add another photo or video"
                title="Add more media"
                className="w-8 h-8 rounded-full hover:bg-white/[0.1] text-zinc-300 flex items-center justify-center shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={toggleViewOnce}
              aria-pressed={viewOnce}
              aria-label="Toggle view once media"
              title={viewOnce ? 'View once enabled' : 'Send as view once'}
              className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-all ${
                viewOnce
                  ? 'bg-[#25d366] text-[#07130a] shadow-[0_0_12px_rgba(37,211,102,0.45)]'
                  : 'hover:bg-white/[0.1] text-zinc-200'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center ${
                  viewOnce
                    ? 'border-[1.5px] border-[#07130a]'
                    : 'border-[1.5px] border-dashed border-zinc-300'
                }`}
              >
                1
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleSendAll()}
            disabled={sending}
            aria-label="Send media"
            className="w-12 h-12 rounded-full liquid-glass-green text-[#07130a] flex items-center justify-center shrink-0 disabled:opacity-60 shadow-lg active:scale-95 transition-transform"
          >
            {sending ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Send className="w-5 h-5 ml-0.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
