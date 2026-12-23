/**
 * Hình học và xuất ảnh của bảng trắng trên mặt phẳng logic 1920×1080.
 * Tọa độ lưu trên server vẫn là 0..1 để không phụ thuộc kích thước màn hình.
 */

import { WhiteboardPoint, WhiteboardStroke, WhiteboardTool } from '../../../types';

export const LOGICAL_WIDTH = 1920;
export const LOGICAL_HEIGHT = 1080;

export const SHAPE_TOOLS: readonly WhiteboardTool[] = [
  'line',
  'rect',
  'square',
  'circle',
  'ellipse',
  'arrow'
];

export const FONT_SIZES = [
  { label: 'Small', short: 'S', value: 22 / LOGICAL_HEIGHT },
  { label: 'Medium', short: 'M', value: 32 / LOGICAL_HEIGHT },
  { label: 'Large', short: 'L', value: 48 / LOGICAL_HEIGHT }
];

export const NOTE_COLORS = [
  { name: 'Yellow', value: '#fef3c7' },
  { name: 'Blue', value: '#dbeafe' },
  { name: 'Green', value: '#dcfce7' },
  { name: 'Pink', value: '#fce7f3' }
];

export function isShapeTool(tool: string): boolean {
  return (SHAPE_TOOLS as readonly string[]).includes(tool);
}

export function isObjectTool(tool: string): boolean {
  return tool === 'text' || tool === 'note' || tool === 'image';
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Hình vuông và hình tròn giữ cạnh bằng nhau theo pixel logic, không theo tọa độ chuẩn hóa.
 */
export function constrainShapeEnd(
  tool: WhiteboardTool,
  start: WhiteboardPoint,
  end: WhiteboardPoint
): WhiteboardPoint {
  if (tool !== 'square' && tool !== 'circle') return end;
  const dx = (end.x - start.x) * LOGICAL_WIDTH;
  const dy = (end.y - start.y) * LOGICAL_HEIGHT;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  const signX = dx < 0 ? -1 : 1;
  const signY = dy < 0 ? -1 : 1;
  return {
    x: round4(clamp01(start.x + (signX * side) / LOGICAL_WIDTH)),
    y: round4(clamp01(start.y + (signY * side) / LOGICAL_HEIGHT))
  };
}

function strokeWidth(size: number): number {
  return Math.max(2, size * LOGICAL_WIDTH);
}

function traceArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number
) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const head = Math.max(16, ctx.lineWidth * 4);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 7), y2 - head * Math.sin(angle - Math.PI / 7));
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 7), y2 - head * Math.sin(angle + Math.PI / 7));
  ctx.stroke();
}

export function renderShape(
  ctx: CanvasRenderingContext2D,
  tool: WhiteboardTool,
  color: string,
  size: number,
  start: WhiteboardPoint,
  end: WhiteboardPoint
) {
  const x1 = start.x * LOGICAL_WIDTH;
  const y1 = start.y * LOGICAL_HEIGHT;
  const x2 = end.x * LOGICAL_WIDTH;
  const y2 = end.y * LOGICAL_HEIGHT;
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokeWidth(size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (tool === 'line') {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  } else if (tool === 'arrow') {
    traceArrow(ctx, x1, y1, x2, y2);
  } else if (tool === 'rect' || tool === 'square') {
    if (width < 1 && height < 1) {
      ctx.restore();
      return;
    }
    ctx.strokeRect(left, top, Math.max(width, 1), Math.max(height, 1));
  } else if (tool === 'circle' || tool === 'ellipse') {
    const rx = Math.max(width / 2, 0.5);
    const ry = Math.max(height / 2, 0.5);
    ctx.beginPath();
    ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  const paragraphs = text.split('\n');
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
  }
  return lines;
}

/**
 * Vẽ chữ, ghi chú và ảnh lên canvas xuất PNG. Nét bút và hình đã có trên lớp mực.
 */
export function paintObjectsForExport(
  ctx: CanvasRenderingContext2D,
  strokes: WhiteboardStroke[],
  images: Map<string, CanvasImageSource>
) {
  for (const stroke of strokes) {
    const origin = stroke.points[0];
    if (!origin) continue;
    const x = origin.x * LOGICAL_WIDTH;
    const y = origin.y * LOGICAL_HEIGHT;

    if (stroke.tool === 'image') {
      const image = images.get(stroke.id);
      if (!image) continue;
      const width = (stroke.width || 0.3) * LOGICAL_WIDTH;
      const height = (stroke.height || 0.2) * LOGICAL_HEIGHT;
      ctx.drawImage(image, x, y, width, height);
      continue;
    }

    if (stroke.tool !== 'text' && stroke.tool !== 'note') continue;

    const width = (stroke.width || 0.28) * LOGICAL_WIDTH;
    const fontPx = Math.max(14, (stroke.fontSize || 32 / LOGICAL_HEIGHT) * LOGICAL_HEIGHT);
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.font = `${fontPx}px "Plus Jakarta Sans", "Segoe UI", sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillStyle = stroke.tool === 'note' ? '#111318' : stroke.color || '#111318';

    if (stroke.tool === 'note') {
      const height = (stroke.height || 0.26) * LOGICAL_HEIGHT;
      ctx.fillStyle = stroke.fill || '#fef3c7';
      roundedRect(ctx, x, y, width, height, 14);
      ctx.fill();
      ctx.fillStyle = 'rgba(17,19,24,0.06)';
      ctx.fillRect(x, y, width, 28);
      ctx.fillStyle = '#111318';
      ctx.beginPath();
      ctx.rect(x + 12, y + 36, Math.max(8, width - 24), Math.max(8, height - 48));
      ctx.clip();
      const lines = wrapLines(ctx, stroke.text || '', Math.max(8, width - 24));
      lines.forEach((line, index) => {
        ctx.fillText(line, x + 12, y + 40 + index * fontPx * 1.35);
      });
      ctx.restore();
      continue;
    }

    const align = stroke.align || 'left';
    ctx.textAlign = align;
    const textX = align === 'center' ? x + width / 2 : align === 'right' ? x + width - 6 : x + 4;
    ctx.beginPath();
    ctx.rect(x, y, width, LOGICAL_HEIGHT);
    ctx.clip();
    const lines = wrapLines(ctx, stroke.text || '', Math.max(8, width - 10));
    lines.forEach((line, index) => {
      ctx.fillText(line, textX, y + index * fontPx * 1.35);
    });
    ctx.restore();
  }
}
