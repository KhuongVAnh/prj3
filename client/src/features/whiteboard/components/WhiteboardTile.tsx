/**
 * ============================================================================
 * MODULE: WHITEBOARD TILE (BẢNG TRẮNG TƯƠNG TÁC)
 * ============================================================================
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  PenTool,
  Pin,
  PinOff,
  Maximize2,
  Minimize2,
  X
} from 'lucide-react';
import {
  WhiteboardAlign,
  WhiteboardLiveDraw,
  WhiteboardObjectPatch,
  WhiteboardPoint,
  WhiteboardStroke,
  WhiteboardTool,
  WhiteboardUpdateMode
} from '../../../types';
import {
  FONT_SIZES,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  NOTE_COLORS,
  constrainShapeEnd,
  isObjectTool,
  isShapeTool,
  paintObjectsForExport,
  renderShape
} from '../utils/whiteboardGeometry';
import { prepareWhiteboardImage } from '../utils/whiteboardImage';
import { WhiteboardObjects } from './WhiteboardObjects';
import { PEN_COLORS, STROKE_SIZES, WhiteboardToolbar } from './WhiteboardToolbar';

export interface WhiteboardTileProps {
  roomId?: string;
  strokes: WhiteboardStroke[];
  showGrid: boolean;
  ownerName: string | null;
  isOwner: boolean;
  isPinned?: boolean;
  isThumbnail?: boolean;
  onTogglePin?: (id: string) => void;
  onCloseWhiteboard?: () => void;
  onLiveDraw: (payload: {
    strokeId: string;
    tool: WhiteboardTool;
    color: string;
    size: number;
    points: WhiteboardPoint[];
    replace?: boolean;
    cancel?: boolean;
  }) => void;
  onCommitStroke: (stroke: Omit<WhiteboardStroke, 'authorId' | 'authorName'>) => void;
  onUndo: () => void;
  onRedo: () => void;
  onUpdateObject: (id: string, patch: WhiteboardObjectPatch, mode: WhiteboardUpdateMode) => void;
  onDeleteObject: (id: string) => void;
  notice?: string | null;
  onClear: () => void;
  onToggleGrid: () => void;
  registerLiveHandler: (handler: ((draw: WhiteboardLiveDraw) => void) | null) => void;
  className?: string;
  style?: React.CSSProperties;
}

function renderStrokeOnContext(
  ctx: CanvasRenderingContext2D,
  tool: WhiteboardTool,
  color: string,
  size: number,
  points: WhiteboardPoint[]
) {
  if (isShapeTool(tool)) {
    if (points.length < 2) return;
    renderShape(ctx, tool, color, size, points[0], points[points.length - 1]);
    return;
  }
  if (isObjectTool(tool) || points.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.fillStyle = 'rgba(0,0,0,1)';
    ctx.lineWidth = Math.max(8, size * LOGICAL_WIDTH * 3.4);
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(2, size * LOGICAL_WIDTH);
  }

  if (points.length === 1) {
    const p = points[0];
    ctx.beginPath();
    ctx.arc(p.x * LOGICAL_WIDTH, p.y * LOGICAL_HEIGHT, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x * LOGICAL_WIDTH, points[0].y * LOGICAL_HEIGHT);

  for (let i = 1; i < points.length - 1; i++) {
    const curr = points[i];
    const next = points[i + 1];
    const midX = ((curr.x + next.x) / 2) * LOGICAL_WIDTH;
    const midY = ((curr.y + next.y) / 2) * LOGICAL_HEIGHT;
    ctx.quadraticCurveTo(curr.x * LOGICAL_WIDTH, curr.y * LOGICAL_HEIGHT, midX, midY);
  }

  const last = points[points.length - 1];
  ctx.lineTo(last.x * LOGICAL_WIDTH, last.y * LOGICAL_HEIGHT);
  ctx.stroke();
  ctx.restore();
}

export const WhiteboardTile: React.FC<WhiteboardTileProps> = ({
  roomId,
  strokes,
  showGrid,
  ownerName,
  isOwner,
  isPinned = false,
  isThumbnail = false,
  onTogglePin,
  onCloseWhiteboard,
  onLiveDraw,
  onCommitStroke,
  onUndo,
  onRedo,
  onUpdateObject,
  onDeleteObject,
  notice,
  onClear,
  onToggleGrid,
  registerLiveHandler,
  className = '',
  style
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [tool, setTool] = useState<WhiteboardTool>('pen');
  const [color, setColor] = useState<string>(PEN_COLORS[0].value);
  const [size, setSize] = useState<number>(STROKE_SIZES[1].value);
  const [fontSize, setFontSize] = useState<number>(FONT_SIZES[1].value);
  const [align, setAlign] = useState<WhiteboardAlign>('left');
  const [noteFill, setNoteFill] = useState<string>(NOTE_COLORS[0].value);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [boardHeight, setBoardHeight] = useState(480);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const strokesRef = useRef(strokes);
  const paintAllRef = useRef<() => void>(() => {});
  strokesRef.current = strokes;

  const activeStrokeRef = useRef<{
    id: string;
    tool: WhiteboardTool;
    color: string;
    size: number;
    points: WhiteboardPoint[];
    unsentPoints: WhiteboardPoint[];
    lastEmitAt: number;
  } | null>(null);

  const remoteLiveStrokesRef = useRef<Map<string, WhiteboardLiveDraw>>(new Map());

  const paintAll = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    for (const s of strokesRef.current) {
      renderStrokeOnContext(ctx, s.tool, s.color, s.size, s.points);
    }

    remoteLiveStrokesRef.current.forEach(live => {
      renderStrokeOnContext(ctx, live.tool, live.color, live.size, live.points);
    });

    if (activeStrokeRef.current) {
      const a = activeStrokeRef.current;
      renderStrokeOnContext(ctx, a.tool, a.color, a.size, a.points);
    }
  }, []);
  paintAllRef.current = paintAll;

  useEffect(() => {
    const committedIds = new Set(strokes.map(s => s.id));
    remoteLiveStrokesRef.current.forEach((_, strokeId) => {
      if (committedIds.has(strokeId)) {
        remoteLiveStrokesRef.current.delete(strokeId);
      }
    });
    if (selectedId && !strokes.some(s => s.id === selectedId)) setSelectedId(null);
    if (editingId && !strokes.some(s => s.id === editingId)) setEditingId(null);
    paintAll();
  }, [strokes, paintAll, selectedId, editingId]);

  useEffect(() => {
    const handleRemoteLive = (draw: WhiteboardLiveDraw) => {
      if (draw.cancel) {
        remoteLiveStrokesRef.current.delete(draw.strokeId);
        paintAllRef.current();
        return;
      }

      if (draw.replace || isShapeTool(draw.tool)) {
        remoteLiveStrokesRef.current.set(draw.strokeId, {
          ...draw,
          points: [...draw.points]
        });
        paintAllRef.current();
        return;
      }

      const existing = remoteLiveStrokesRef.current.get(draw.strokeId);
      if (existing) {
        existing.points.push(...draw.points);
      } else {
        remoteLiveStrokesRef.current.set(draw.strokeId, {
          ...draw,
          points: [...draw.points]
        });
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      const live = remoteLiveStrokesRef.current.get(draw.strokeId);
      if (ctx && live) {
        const tail = live.points.slice(-Math.max(draw.points.length + 2, 3));
        renderStrokeOnContext(ctx, live.tool, live.color, live.size, tail);
      }
    };

    registerLiveHandler(handleRemoteLive);
    return () => registerLiveHandler(null);
  }, [registerLiveHandler]);

  useEffect(() => {
    const board = containerRef.current;
    if (!board) return;
    const observer = new ResizeObserver(() => {
      setBoardHeight(board.clientHeight || 480);
    });
    observer.observe(board);
    setBoardHeight(board.clientHeight || 480);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!localNotice) return;
    const timer = window.setTimeout(() => setLocalNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [localNotice]);

  useEffect(() => {
    if (isThumbnail) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT';
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        if (typing) return;
        event.preventDefault();
        if (event.shiftKey) onRedo();
        else onUndo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        if (typing) return;
        event.preventDefault();
        onRedo();
        return;
      }
      if (!selectedId || typing) return;
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        onDeleteObject(selectedId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isThumbnail, onDeleteObject, onRedo, onUndo, selectedId]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const toggleFullscreen = useCallback((e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(console.warn);
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(console.warn);
    }
  }, []);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): WhiteboardPoint => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) };
  };

  const newId = () => `wb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const placeObject = (kind: 'text' | 'note', pt: WhiteboardPoint) => {
    const id = newId();
    if (kind === 'text') {
      onCommitStroke({
        id,
        tool: 'text',
        color,
        size,
        points: [pt],
        text: '',
        fontSize,
        align,
        width: 0.3
      });
    } else {
      onCommitStroke({
        id,
        tool: 'note',
        color: '#111318',
        size,
        points: [pt],
        text: '',
        fontSize: 22 / LOGICAL_HEIGHT,
        align: 'left',
        fill: noteFill,
        width: 0.2,
        height: 0.26
      });
    }
    setSelectedId(id);
    setEditingId(id);
  };

  const placeImage = async (file: File) => {
    try {
      const prepared = await prepareWhiteboardImage(file);
      const id = newId();
      const count = strokesRef.current.filter(item => item.tool === 'image').length;
      onCommitStroke({
        id,
        tool: 'image',
        color: '#111318',
        size,
        points: [
          {
            x: Number(Math.min(0.62, 0.34 + (count % 5) * 0.04).toFixed(4)),
            y: Number(Math.min(0.58, 0.18 + (count % 4) * 0.04).toFixed(4))
          }
        ],
        width: prepared.width,
        height: prepared.height,
        imageData: prepared.imageData
      });
      setSelectedId(id);
      setTool('image');
    } catch (error) {
      setLocalNotice(error instanceof Error ? error.message : 'Could not insert image');
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isThumbnail || e.button !== 0) return;
    e.stopPropagation();
    setSelectedId(null);

    const pt = getNormalizedPoint(e);
    if (tool === 'text' || tool === 'note') {
      placeObject(tool, pt);
      return;
    }
    if (tool === 'image') return;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (_) {}
    const strokeId = newId();

    activeStrokeRef.current = {
      id: strokeId,
      tool,
      color,
      size,
      points: [pt],
      unsentPoints: [pt],
      lastEmitAt: isShapeTool(tool) ? 0 : performance.now()
    };

    if (isShapeTool(tool)) return;

    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) {
      renderStrokeOnContext(ctx, tool, color, size, [pt]);
    }
    onLiveDraw({ strokeId, tool, color, size, points: [pt] });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isThumbnail || !activeStrokeRef.current) return;
    e.stopPropagation();

    const active = activeStrokeRef.current;
    const pt = getNormalizedPoint(e);

    if (isShapeTool(active.tool)) {
      const end = constrainShapeEnd(active.tool, active.points[0], pt);
      active.points = [active.points[0], end];
      paintAllRef.current();
      const now = performance.now();
      if (now - active.lastEmitAt >= 24) {
        onLiveDraw({
          strokeId: active.id,
          tool: active.tool,
          color: active.color,
          size: active.size,
          points: active.points,
          replace: true
        });
        active.lastEmitAt = now;
      }
      return;
    }

    const prev = active.points[active.points.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.0015) {
      return;
    }

    active.points.push(pt);
    active.unsentPoints.push(pt);

    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) {
      const tail = active.points.slice(-3);
      renderStrokeOnContext(ctx, active.tool, active.color, active.size, tail);
    }

    const now = performance.now();
    if (now - active.lastEmitAt >= 24 && active.unsentPoints.length > 0) {
      onLiveDraw({
        strokeId: active.id,
        tool: active.tool,
        color: active.color,
        size: active.size,
        points: active.unsentPoints
      });
      active.unsentPoints = [];
      active.lastEmitAt = now;
    }
  };

  const finishActiveStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeStrokeRef.current) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch (_) {}

    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;

    if (isShapeTool(finished.tool)) {
      const start = finished.points[0];
      const end = finished.points[finished.points.length - 1] || start;
      const dx = (end.x - start.x) * LOGICAL_WIDTH;
      const dy = (end.y - start.y) * LOGICAL_HEIGHT;
      if (Math.hypot(dx, dy) < 4) {
        onLiveDraw({
          strokeId: finished.id,
          tool: finished.tool,
          color: finished.color,
          size: finished.size,
          points: [],
          cancel: true
        });
        paintAllRef.current();
        return;
      }
      onLiveDraw({
        strokeId: finished.id,
        tool: finished.tool,
        color: finished.color,
        size: finished.size,
        points: [start, end],
        replace: true
      });
      onCommitStroke({
        id: finished.id,
        tool: finished.tool,
        color: finished.color,
        size: finished.size,
        points: [start, end]
      });
      return;
    }

    if (finished.unsentPoints.length > 0) {
      onLiveDraw({
        strokeId: finished.id,
        tool: finished.tool,
        color: finished.color,
        size: finished.size,
        points: finished.unsentPoints
      });
    }

    onCommitStroke({
      id: finished.id,
      tool: finished.tool,
      color: finished.color,
      size: finished.size,
      points: finished.points
    });
  };

  const handleDownloadPng = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const inkCanvas = canvasRef.current;
    if (!inkCanvas) return;

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = LOGICAL_WIDTH;
    exportCanvas.height = LOGICAL_HEIGHT;
    const ctx = exportCanvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    if (showGrid) {
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      const step = 48;
      for (let x = 0; x <= LOGICAL_WIDTH; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, LOGICAL_HEIGHT);
        ctx.stroke();
      }
      for (let y = 0; y <= LOGICAL_HEIGHT; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(LOGICAL_WIDTH, y);
        ctx.stroke();
      }
    }

    ctx.drawImage(inkCanvas, 0, 0);

    const images = new Map<string, CanvasImageSource>();
    await Promise.all(
      strokesRef.current
        .filter(item => item.tool === 'image' && item.imageData)
        .map(
          item =>
            new Promise<void>(resolve => {
              const image = new Image();
              image.onload = () => {
                images.set(item.id, image);
                resolve();
              };
              image.onerror = () => resolve();
              image.src = item.imageData || '';
            })
        )
    );
    paintObjectsForExport(ctx, strokesRef.current, images);

    const link = document.createElement('a');
    link.download = `multiview-whiteboard-${roomId || 'session'}.png`;
    link.href = exportCanvas.toDataURL('image/png');
    link.click();
  };

  const selectedStroke = strokes.find(item => item.id === selectedId) || null;
  const showNotePalette =
    selectedStroke?.tool === 'note' || (tool === 'note' && selectedStroke?.tool !== 'text');
  const showTextControls =
    selectedStroke?.tool === 'text' || (tool === 'text' && selectedStroke?.tool !== 'note');
  const banner = localNotice || notice;

  const chooseTool = (next: WhiteboardTool) => {
    setTool(next);
    if (next !== 'text' && next !== 'note' && next !== 'image') {
      setSelectedId(null);
      setEditingId(null);
    }
  };

  const applyInk = (value: string) => {
    setColor(value);
    if (tool === 'eraser') setTool('pen');
    if (selectedStroke?.tool === 'text') onUpdateObject(selectedStroke.id, { color: value }, 'now');
  };

  const applyFontSize = (value: number) => {
    setFontSize(value);
    if (selectedStroke && (selectedStroke.tool === 'text' || selectedStroke.tool === 'note')) {
      onUpdateObject(selectedStroke.id, { fontSize: value }, 'now');
    }
  };

  const applyAlign = (value: WhiteboardAlign) => {
    setAlign(value);
    if (selectedStroke?.tool === 'text') onUpdateObject(selectedStroke.id, { align: value }, 'now');
  };

  const applyNoteFill = (value: string) => {
    setNoteFill(value);
    if (selectedStroke?.tool === 'note') onUpdateObject(selectedStroke.id, { fill: value }, 'now');
  };

  const cursorClass = isThumbnail
    ? 'pointer-events-none'
    : tool === 'eraser'
      ? 'cursor-cell'
      : tool === 'text'
        ? 'cursor-text'
        : tool === 'note'
          ? 'cursor-copy'
          : tool === 'image'
            ? 'cursor-default'
            : 'cursor-crosshair';

  return (
    <div
      ref={containerRef}
      style={style}
      className={`group relative overflow-hidden rounded-2xl bg-surface border select-none flex items-center justify-center shadow-tile transition-colors duration-150 ${
        isPinned
          ? 'border-accent ring-2 ring-accent ring-offset-2 ring-offset-canvas'
          : 'border-line-subtle hover:border-line-strong'
      } ${className}`}
    >
      {showGrid && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(148,163,184,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.22) 1px, transparent 1px)',
            backgroundSize: isThumbnail ? '12px 12px' : '28px 28px'
          }}
        />
      )}

      <canvas
        ref={canvasRef}
        width={LOGICAL_WIDTH}
        height={LOGICAL_HEIGHT}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishActiveStroke}
        onPointerCancel={finishActiveStroke}
        className={`relative z-10 w-full h-full touch-none ${cursorClass}`}
      />

      <WhiteboardObjects
        strokes={strokes}
        boardHeight={boardHeight}
        interactive={!isThumbnail}
        selectedId={selectedId}
        editingId={editingId}
        onSelect={setSelectedId}
        onEdit={setEditingId}
        onPatch={onUpdateObject}
        onDelete={onDeleteObject}
      />

      {banner && !isThumbnail && (
        <div
          role="status"
          className="absolute top-14 left-1/2 -translate-x-1/2 z-30 max-w-[90%] px-3 py-1.5 rounded-lg bg-surface border border-line-subtle shadow-dock text-xs text-ink-primary"
        >
          {banner}
        </div>
      )}

      {isThumbnail ? (
        <>
          <div className="absolute top-2 left-2 right-2 flex items-center justify-between pointer-events-none z-20 gap-1.5">
            <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-surface/95 border border-line-subtle shadow-control text-[11px] font-medium text-ink-primary pointer-events-auto max-w-[calc(100%-28px)]">
              <PenTool className="w-3 h-3 text-ink-secondary shrink-0" strokeWidth={1.75} />
              <span className="truncate">Whiteboard</span>
            </div>
            {isOwner && onCloseWhiteboard && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseWhiteboard();
                }}
                title="Close whiteboard"
                aria-label="Close whiteboard"
                className="p-1 rounded-lg bg-surface/95 hover:bg-red-50 text-ink-secondary hover:text-red-600 border border-line-subtle shadow-control transition-colors pointer-events-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <X className="w-3 h-3" strokeWidth={1.75} />
              </button>
            )}
          </div>
          <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-lg bg-surface/95 border border-line-subtle shadow-control text-[11px] text-ink-secondary pointer-events-none z-20">
            Click to pin
          </div>
        </>
      ) : (
        <>
          {/* Top Header */}
          <div className="absolute top-3 left-3 right-3 flex items-center justify-between pointer-events-none z-20 gap-2">
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-surface/95 border border-line-subtle shadow-control text-xs font-medium text-ink-primary pointer-events-auto">
              <PenTool className="w-3.5 h-3.5 text-ink-secondary shrink-0" strokeWidth={1.75} />
              <span>Whiteboard</span>
              <span className="text-[11px] text-ink-secondary border-l border-line-subtle pl-2 hidden sm:inline">
                {isOwner ? 'Opened by you' : `Opened by ${ownerName || 'peer'}`}
              </span>
            </div>

            <div className="flex items-center gap-1 pointer-events-auto shrink-0">
              {onTogglePin && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePin('whiteboard');
                  }}
                  title={isPinned ? 'Unpin whiteboard' : 'Pin whiteboard'}
                  aria-label={isPinned ? 'Unpin whiteboard' : 'Pin whiteboard'}
                  className={`p-1.5 rounded-lg border shadow-control transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    isPinned
                      ? 'bg-accent border-accent text-white'
                      : 'bg-surface/95 border-line-subtle text-ink-secondary hover:text-ink-primary hover:bg-surface'
                  }`}
                >
                  {isPinned ? (
                    <PinOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                  ) : (
                    <Pin className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={toggleFullscreen}
                title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                className="p-1.5 rounded-lg bg-surface/95 border border-line-subtle text-ink-secondary hover:text-ink-primary hover:bg-surface shadow-control transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {isFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                )}
              </button>

              {isOwner && onCloseWhiteboard && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseWhiteboard();
                  }}
                  title="Close whiteboard"
                  aria-label="Close whiteboard"
                  className="p-1.5 rounded-lg bg-surface/95 border border-line-subtle text-ink-secondary hover:text-red-600 hover:bg-red-50 hover:border-red-200 shadow-control transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>

          <WhiteboardToolbar
            tool={tool}
            color={color}
            size={size}
            fontSize={fontSize}
            align={align}
            noteFill={noteFill}
            showGrid={showGrid}
            showNotePalette={showNotePalette}
            showTextControls={showTextControls}
            onChooseTool={chooseTool}
            onApplyInk={applyInk}
            onApplyNoteFill={applyNoteFill}
            onChangeSize={setSize}
            onApplyFontSize={applyFontSize}
            onApplyAlign={applyAlign}
            onSelectImageFile={(file) => void placeImage(file)}
            onUndo={onUndo}
            onRedo={onRedo}
            onToggleGrid={onToggleGrid}
            onClear={onClear}
            onDownloadPng={handleDownloadPng}
          />
        </>
      )}
    </div>
  );
};
