/**
 * Lớp chữ, giấy ghi chú và ảnh nằm trên canvas mực.
 * Kéo, sửa và đổi kích thước không tạo nét vẽ tự do.
 */

import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  WhiteboardObjectPatch,
  WhiteboardStroke,
  WhiteboardUpdateMode
} from '../../../types';

interface WhiteboardObjectsProps {
  strokes: WhiteboardStroke[];
  boardHeight: number;
  interactive: boolean;
  selectedId: string | null;
  editingId: string | null;
  onSelect: (id: string | null) => void;
  onEdit: (id: string | null) => void;
  onPatch: (id: string, patch: WhiteboardObjectPatch, mode: WhiteboardUpdateMode) => void;
  onDelete: (id: string) => void;
}

function round4(value: number): number {
  return Math.round(Math.min(0.97, Math.max(0, value)) * 10000) / 10000;
}

function ObjectItem({
  stroke,
  index,
  overlayRef,
  boardHeight,
  interactive,
  selected,
  editing,
  onSelect,
  onEdit,
  onPatch,
  onDelete
}: {
  stroke: WhiteboardStroke;
  index: number;
  overlayRef: React.RefObject<HTMLDivElement | null>;
  boardHeight: number;
  interactive: boolean;
  selected: boolean;
  editing: boolean;
  onSelect: (id: string | null) => void;
  onEdit: (id: string | null) => void;
  onPatch: (id: string, patch: WhiteboardObjectPatch, mode: WhiteboardUpdateMode) => void;
  onDelete: (id: string) => void;
}) {
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(stroke.text || '');
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    if (!editing) setDraft(stroke.text || '');
  }, [stroke.text, editing]);

  useEffect(() => {
    if (!editing || !textRef.current) return;
    textRef.current.focus();
  }, [editing]);

  const origin = stroke.points[0] || { x: 0.1, y: 0.1 };
  const fontPx = Math.max(12, (stroke.fontSize || 32 / 1080) * boardHeight);

  const measure = () => overlayRef.current?.getBoundingClientRect();

  const trackPointer = (
    event: React.PointerEvent,
    onFrame: (dx: number, dy: number, rect: DOMRect) => WhiteboardObjectPatch
  ) => {
    const rect = measure();
    if (!rect || event.button !== 0) return;
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const target = event.currentTarget as HTMLElement;
    const move = (ev: PointerEvent) => {
      onPatch(stroke.id, onFrame(ev.clientX - startX, ev.clientY - startY, rect), 'throttle');
    };
    const up = (ev: PointerEvent) => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      onPatch(stroke.id, onFrame(ev.clientX - startX, ev.clientY - startY, rect), 'now');
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    try {
      target.setPointerCapture(event.pointerId);
    } catch (_) {
      // Fallback to direct pointermove listeners when capture is unavailable
    }
  };

  const startDrag = (event: React.PointerEvent) => {
    const x0 = origin.x;
    const y0 = origin.y;
    trackPointer(event, (dx, dy, rect) => ({
      points: [{ x: round4(x0 + dx / rect.width), y: round4(y0 + dy / rect.height) }]
    }));
  };

  const startResize = (event: React.PointerEvent) => {
    const w0 = stroke.width || 0.28;
    const h0 = stroke.height || 0.22;
    const lockAspect = stroke.tool === 'image';
    trackPointer(event, (dx, dy, rect) => {
      const width = Math.min(0.92, Math.max(0.08, w0 + dx / rect.width));
      if (stroke.tool === 'text') return { width: Math.round(width * 10000) / 10000 };
      const pixelW = w0 * rect.width;
      const pixelH = Math.max(1, h0 * rect.height);
      const height = lockAspect
        ? (width * rect.width) / (pixelW / pixelH) / rect.height
        : Math.min(0.92, Math.max(0.08, h0 + dy / rect.height));
      return {
        width: Math.round(width * 10000) / 10000,
        height: Math.round(Math.min(0.92, Math.max(0.08, height)) * 10000) / 10000
      };
    });
  };

  const commitText = (removeIfEmpty: boolean) => {
    const text = draftRef.current;
    onPatch(stroke.id, { text }, 'now');
    onEdit(null);
    if (!removeIfEmpty || stroke.tool !== 'text') return;
    window.setTimeout(() => {
      if (draftRef.current.trim()) return;
      const active = document.activeElement;
      if (active instanceof Element && active.closest('[data-whiteboard-toolbar]')) return;
      onDelete(stroke.id);
    }, 140);
  };

  const select = (event: React.PointerEvent) => {
    if (!interactive) return;
    event.stopPropagation();
    onSelect(stroke.id);
  };

  return (
    <div
      className={`absolute ${interactive ? 'pointer-events-auto' : 'pointer-events-none'}`}
      style={{
        left: `${origin.x * 100}%`,
        top: `${origin.y * 100}%`,
        width: `${(stroke.width || 0.28) * 100}%`,
        height: stroke.tool === 'text' ? undefined : `${(stroke.height || 0.22) * 100}%`,
        zIndex: selected ? 20 : 12 + Math.min(index, 8),
        minHeight: stroke.tool === 'text' ? Math.max(28, fontPx * 1.45) : undefined,
        touchAction: interactive ? 'none' : undefined
      }}
      onPointerDown={select}
    >
      {stroke.tool === 'note' && (
        <div
          className={`h-full flex flex-col rounded-lg border border-black/10 shadow-tile overflow-hidden ${
            selected ? 'ring-2 ring-accent' : ''
          }`}
          style={{ backgroundColor: stroke.fill || '#fef3c7' }}
        >
          <div
            className={`h-6 shrink-0 flex items-center justify-between px-2 bg-black/5 ${
              interactive ? 'cursor-grab active:cursor-grabbing' : ''
            }`}
            title="Drag to move note"
            onPointerDown={event => {
              select(event);
              if (interactive) startDrag(event);
            }}
          >
            <span className="text-[11px] font-medium text-ink-secondary">Note</span>
          </div>
          {interactive ? (
            <textarea
              ref={textRef}
              value={draft}
              placeholder="Write a note"
              maxLength={4000}
              onChange={event => {
                const next = event.target.value.slice(0, 4000);
                setDraft(next);
                onPatch(stroke.id, { text: next }, 'throttle');
              }}
              onFocus={() => onEdit(stroke.id)}
              onBlur={() => commitText(false)}
              onPointerDown={event => event.stopPropagation()}
              className="flex-1 w-full min-h-0 bg-transparent resize-none outline-none px-2.5 py-1.5 text-ink-primary leading-snug select-text"
              style={{ fontSize: fontPx }}
            />
          ) : (
            <div
              className="flex-1 px-2.5 py-1.5 text-ink-primary whitespace-pre-wrap break-words leading-snug overflow-hidden"
              style={{ fontSize: fontPx }}
            >
              {stroke.text}
            </div>
          )}
        </div>
      )}

      {stroke.tool === 'text' && (
        <div className={`relative ${selected ? 'ring-2 ring-accent rounded-md bg-white/40' : ''}`}>
          {interactive ? (
            <textarea
              ref={textRef}
              value={draft}
              placeholder="Type text"
              maxLength={4000}
              onChange={event => {
                const next = event.target.value.slice(0, 4000);
                setDraft(next);
                onPatch(stroke.id, { text: next }, 'throttle');
              }}
              onFocus={() => {
                onSelect(stroke.id);
                onEdit(stroke.id);
              }}
              onBlur={() => commitText(true)}
              onPointerDown={event => event.stopPropagation()}
              rows={Math.max(1, draft.split('\n').length)}
              className="w-full bg-transparent resize-none outline-none px-1 py-0.5 leading-snug select-text overflow-hidden"
              style={{
                color: stroke.color,
                fontSize: fontPx,
                textAlign: stroke.align || 'left',
                minHeight: Math.max(28, fontPx * 1.4)
              }}
            />
          ) : (
            <div
              className="px-1 py-0.5 whitespace-pre-wrap break-words leading-snug"
              style={{
                color: stroke.color,
                fontSize: fontPx,
                textAlign: stroke.align || 'left'
              }}
            >
              {stroke.text}
            </div>
          )}
        </div>
      )}

      {stroke.tool === 'image' && stroke.imageData && (
        <div
          className={`h-full w-full ${selected ? 'ring-2 ring-accent rounded-md' : ''} ${
            interactive ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
          title="Drag to move image"
          onPointerDown={event => {
            select(event);
            if (interactive) startDrag(event);
          }}
        >
          <img
            src={stroke.imageData}
            alt="Uploaded whiteboard graphic"
            draggable={false}
            className="w-full h-full object-fill pointer-events-none select-none rounded-md"
          />
        </div>
      )}

      {interactive && selected && (
        <>
          <button
            type="button"
            title="Delete item"
            aria-label="Delete item"
            onPointerDown={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation();
              onDelete(stroke.id);
            }}
            className="absolute -top-2 -right-2 z-10 p-0.5 rounded-full bg-surface border border-line-subtle text-ink-secondary hover:text-red-600 shadow-control focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X className="w-3 h-3" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title={stroke.tool === 'text' ? 'Resize width' : 'Resize item'}
            aria-label={stroke.tool === 'text' ? 'Resize width' : 'Resize item'}
            onPointerDown={startResize}
            className={`absolute z-10 bg-surface border border-line-strong shadow-control focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              stroke.tool === 'text'
                ? 'top-1/2 -right-1.5 w-2 h-5 -translate-y-1/2 rounded-sm cursor-ew-resize'
                : '-bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-sm cursor-nwse-resize'
            }`}
          />
          {stroke.tool === 'text' && (
            <button
              type="button"
              title="Drag to move text"
              aria-label="Drag to move text"
              onPointerDown={event => {
                select(event);
                startDrag(event);
              }}
              className="absolute top-1 -left-3 w-2 h-4 rounded-sm bg-line-strong cursor-grab active:cursor-grabbing focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            />
          )}
        </>
      )}
    </div>
  );
}

export const WhiteboardObjects: React.FC<WhiteboardObjectsProps> = ({
  strokes,
  boardHeight,
  interactive,
  selectedId,
  editingId,
  onSelect,
  onEdit,
  onPatch,
  onDelete
}) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const objects = strokes.filter(stroke => stroke.tool === 'text' || stroke.tool === 'note' || stroke.tool === 'image');

  return (
    <div ref={overlayRef} className="absolute inset-0 z-[15] pointer-events-none">
      {objects.map((stroke, index) => (
        <ObjectItem
          key={stroke.id}
          stroke={stroke}
          index={index}
          overlayRef={overlayRef}
          boardHeight={boardHeight}
          interactive={interactive}
          selected={selectedId === stroke.id}
          editing={editingId === stroke.id}
          onSelect={onSelect}
          onEdit={onEdit}
          onPatch={onPatch}
          onDelete={onDelete}
        />
      ))}
    </div>
  );
};
