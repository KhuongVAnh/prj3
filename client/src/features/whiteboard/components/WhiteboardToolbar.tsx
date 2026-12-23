/**
 * ============================================================================
 * MODULE: WHITEBOARD TOOLBAR (THANH CÔNG CỤ BẢNG TRẮNG)
 * ============================================================================
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Pencil,
  Eraser,
  Undo2,
  Redo2,
  Trash2,
  Grid3X3,
  Download,
  Minus,
  RectangleHorizontal,
  Square,
  Circle,
  ArrowUpRight,
  Type,
  StickyNote,
  ImagePlus,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Check,
  X
} from 'lucide-react';
import { WhiteboardAlign, WhiteboardTool } from '../../../types';
import { FONT_SIZES, NOTE_COLORS } from '../utils/whiteboardGeometry';

export const PEN_COLORS = [
  { name: 'Ink', value: '#111318' },
  { name: 'Red', value: '#dc2626' },
  { name: 'Cobalt', value: '#1d4ed8' },
  { name: 'Green', value: '#16a34a' }
];

export const STROKE_SIZES = [
  { label: 'Fine', value: 0.0022, dotClass: 'w-1.5 h-1.5' },
  { label: 'Medium', value: 0.0042, dotClass: 'w-2.5 h-2.5' },
  { label: 'Bold', value: 0.0082, dotClass: 'w-3.5 h-3.5' }
];

interface WhiteboardToolbarProps {
  tool: WhiteboardTool;
  color: string;
  size: number;
  fontSize: number;
  align: WhiteboardAlign;
  noteFill: string;
  showGrid: boolean;
  showNotePalette: boolean;
  showTextControls: boolean;
  onChooseTool: (tool: WhiteboardTool) => void;
  onApplyInk: (color: string) => void;
  onApplyNoteFill: (fill: string) => void;
  onChangeSize: (size: number) => void;
  onApplyFontSize: (fontSize: number) => void;
  onApplyAlign: (align: WhiteboardAlign) => void;
  onSelectImageFile: (file: File) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleGrid: () => void;
  onClear: () => void;
  onDownloadPng: (e: React.MouseEvent) => void;
}

export const WhiteboardToolbar: React.FC<WhiteboardToolbarProps> = ({
  tool,
  color,
  size,
  fontSize,
  align,
  noteFill,
  showGrid,
  showNotePalette,
  showTextControls,
  onChooseTool,
  onApplyInk,
  onApplyNoteFill,
  onChangeSize,
  onApplyFontSize,
  onApplyAlign,
  onSelectImageFile,
  onUndo,
  onRedo,
  onToggleGrid,
  onClear,
  onDownloadPng
}) => {
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);

  useEffect(() => {
    if (!confirmingClear) return;
    const timer = window.setTimeout(() => setConfirmingClear(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmingClear]);

  const toolButtonClass = (active: boolean) =>
    `p-1.5 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
      active
        ? 'bg-accent text-white'
        : 'text-ink-secondary hover:text-ink-primary hover:bg-surface-muted'
    }`;

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      data-whiteboard-toolbar
      className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center justify-center gap-1 sm:gap-1.5 px-2 py-1.5 rounded-xl bg-surface/95 border border-line-subtle shadow-dock max-w-[min(96%,780px)] max-h-[46%] overflow-y-auto"
    >
      {/* Freehand */}
      <div className="flex items-center gap-0.5 pr-1.5 border-r border-line-subtle">
        <button
          type="button"
          title="Pen"
          aria-label="Pen"
          aria-pressed={tool === 'pen'}
          onClick={() => onChooseTool('pen')}
          className={toolButtonClass(tool === 'pen')}
        >
          <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title="Eraser"
          aria-label="Eraser"
          aria-pressed={tool === 'eraser'}
          onClick={() => onChooseTool('eraser')}
          className={toolButtonClass(tool === 'eraser')}
        >
          <Eraser className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      </div>

      {/* Shapes */}
      <div className="flex items-center gap-0.5 px-1 border-r border-line-subtle">
        <button
          type="button"
          title="Line"
          aria-label="Line"
          aria-pressed={tool === 'line'}
          onClick={() => onChooseTool('line')}
          className={toolButtonClass(tool === 'line')}
        >
          <Minus className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title="Rectangle"
          aria-label="Rectangle"
          aria-pressed={tool === 'rect'}
          onClick={() => onChooseTool('rect')}
          className={toolButtonClass(tool === 'rect')}
        >
          <RectangleHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title="Square"
          aria-label="Square"
          aria-pressed={tool === 'square'}
          onClick={() => onChooseTool('square')}
          className={toolButtonClass(tool === 'square')}
        >
          <Square className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title="Circle"
          aria-label="Circle"
          aria-pressed={tool === 'circle'}
          onClick={() => onChooseTool('circle')}
          className={toolButtonClass(tool === 'circle')}
        >
          <Circle className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title="Ellipse"
          aria-label="Ellipse"
          aria-pressed={tool === 'ellipse'}
          onClick={() => onChooseTool('ellipse')}
          className={toolButtonClass(tool === 'ellipse')}
        >
          <Circle className="w-3.5 h-3.5 scale-x-125 scale-y-75" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title="Arrow"
          aria-label="Arrow"
          aria-pressed={tool === 'arrow'}
          onClick={() => onChooseTool('arrow')}
          className={toolButtonClass(tool === 'arrow')}
        >
          <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      </div>

      {/* Objects */}
      <div className="flex items-center gap-0.5 px-1 border-r border-line-subtle">
        <button
          type="button"
          title="Text"
          aria-label="Text"
          aria-pressed={tool === 'text'}
          onClick={() => onChooseTool('text')}
          className={toolButtonClass(tool === 'text')}
        >
          <Type className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title="Sticky note"
          aria-label="Sticky note"
          aria-pressed={tool === 'note'}
          onClick={() => onChooseTool('note')}
          className={toolButtonClass(tool === 'note')}
        >
          <StickyNote className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          title="Insert image"
          aria-label="Insert image"
          aria-pressed={tool === 'image'}
          onClick={() => {
            onChooseTool('image');
            imageInputRef.current?.click();
          }}
          className={toolButtonClass(tool === 'image')}
        >
          <ImagePlus className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
          className="hidden"
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) onSelectImageFile(file);
          }}
        />
      </div>

      {/* Color Swatches */}
      <div className="flex items-center gap-1.5 px-1.5 border-r border-line-subtle">
        {(showNotePalette ? NOTE_COLORS : PEN_COLORS).map(c => {
          const active = (showNotePalette ? noteFill : color) === c.value;
          return (
            <button
              key={c.value}
              type="button"
              title={showNotePalette ? `Note color: ${c.name}` : `Ink color: ${c.name}`}
              aria-label={showNotePalette ? `Note color ${c.name}` : `Ink color ${c.name}`}
              aria-pressed={active}
              onClick={() => (showNotePalette ? onApplyNoteFill(c.value) : onApplyInk(c.value))}
              className={`w-4 h-4 rounded-full border transition-shadow focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                active ? 'border-white ring-2 ring-accent' : 'border-black/15 hover:ring-2 hover:ring-line-strong'
              }`}
              style={{ backgroundColor: c.value }}
            />
          );
        })}
      </div>

      {/* Size / Text formatting */}
      <div className="flex items-center gap-0.5 px-1 border-r border-line-subtle">
        {showTextControls || showNotePalette ? (
          <>
            {FONT_SIZES.map(item => (
              <button
                key={item.label}
                type="button"
                title={`Font size: ${item.label}`}
                aria-label={`Font size ${item.label}`}
                onClick={() => onApplyFontSize(item.value)}
                className={`px-1.5 h-6 rounded-lg text-[11px] font-mono font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  Math.abs(fontSize - item.value) < 0.002
                    ? 'bg-accent-soft text-accent ring-1 ring-accent'
                    : 'text-ink-secondary hover:bg-surface-muted'
                }`}
              >
                {item.short}
              </button>
            ))}
            {showTextControls && (
              <>
                <button
                  type="button"
                  title="Align left"
                  aria-label="Align left"
                  onClick={() => onApplyAlign('left')}
                  className={toolButtonClass(align === 'left')}
                >
                  <AlignLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  title="Align center"
                  aria-label="Align center"
                  onClick={() => onApplyAlign('center')}
                  className={toolButtonClass(align === 'center')}
                >
                  <AlignCenter className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  title="Align right"
                  aria-label="Align right"
                  onClick={() => onApplyAlign('right')}
                  className={toolButtonClass(align === 'right')}
                >
                  <AlignRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </>
            )}
          </>
        ) : (
          STROKE_SIZES.map(s => (
            <button
              key={s.label}
              type="button"
              title={`Stroke width: ${s.label}`}
              aria-label={`Stroke width ${s.label}`}
              aria-pressed={size === s.value}
              onClick={() => onChangeSize(s.value)}
              className={`w-6 h-6 rounded-lg flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                size === s.value
                  ? 'bg-accent-soft text-accent ring-1 ring-accent'
                  : 'text-ink-secondary hover:bg-surface-muted'
              }`}
            >
              <span className={`rounded-full bg-current ${s.dotClass}`} />
            </button>
          ))
        )}
      </div>

      {/* History & Actions */}
      <button
        type="button"
        title="Undo (Ctrl+Z)"
        aria-label="Undo"
        onClick={onUndo}
        className={toolButtonClass(false)}
      >
        <Undo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
      </button>
      <button
        type="button"
        title="Redo (Ctrl+Shift+Z)"
        aria-label="Redo"
        onClick={onRedo}
        className={toolButtonClass(false)}
      >
        <Redo2 className="w-3.5 h-3.5" strokeWidth={1.75} />
      </button>

      <button
        type="button"
        title={showGrid ? 'Hide grid' : 'Show grid'}
        aria-label={showGrid ? 'Hide grid' : 'Show grid'}
        aria-pressed={showGrid}
        onClick={onToggleGrid}
        className={toolButtonClass(showGrid)}
      >
        <Grid3X3 className="w-3.5 h-3.5" strokeWidth={1.75} />
      </button>

      {confirmingClear ? (
        <div className="flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-red-50 border border-red-200">
          <span className="text-[11px] font-medium text-red-700">Clear board?</span>
          <button
            type="button"
            title="Confirm clear board"
            aria-label="Confirm clear board"
            onClick={() => {
              onClear();
              setConfirmingClear(false);
            }}
            className="p-1 rounded-md bg-red-600 text-white hover:bg-red-700 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
          >
            <Check className="w-3 h-3" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            title="Cancel clear"
            aria-label="Cancel clear"
            onClick={() => setConfirmingClear(false)}
            className="p-1 rounded-md text-red-700 hover:bg-red-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X className="w-3 h-3" strokeWidth={1.75} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          title="Clear whiteboard"
          aria-label="Clear whiteboard"
          onClick={() => setConfirmingClear(true)}
          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      )}

      <button
        type="button"
        title="Export PNG"
        aria-label="Export PNG"
        onClick={onDownloadPng}
        className={toolButtonClass(false)}
      >
        <Download className="w-3.5 h-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
};
