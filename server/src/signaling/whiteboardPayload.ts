/**
 * Kiểm tra dữ liệu bảng trắng trước khi lưu hoặc phát cho người còn lại.
 * Ảnh chỉ được nhận một lần, dưới dạng data URL đã nén, không phải luồng live.
 */

import {
  WhiteboardAlign,
  WhiteboardObjectPatch,
  WhiteboardPoint,
  WhiteboardStroke,
  WhiteboardTool
} from '../types';

export const MAX_IMAGE_DATA_URL_LENGTH = 240_000;
export const MAX_IMAGE_DATA_PER_ROOM = 2_400_000;
export const MAX_IMAGES_PER_ROOM = 12;

const PEN_TOOLS = new Set<WhiteboardTool>(['pen', 'eraser']);
const SHAPE_TOOLS = new Set<WhiteboardTool>(['line', 'rect', 'square', 'circle', 'ellipse', 'arrow']);
const OBJECT_TOOLS = new Set<WhiteboardTool>(['text', 'note', 'image']);
const NOTE_FILLS = new Set(['#fef3c7', '#dbeafe', '#dcfce7', '#fce7f3']);
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const IMAGE_DATA = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const STROKE_ID = /^[\w.-]{1,80}$/;

export interface LiveDrawPayload {
  strokeId: string;
  tool: WhiteboardTool;
  color: string;
  size: number;
  points: WhiteboardPoint[];
  replace: boolean;
  cancel: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function sanitizePoint(raw: unknown): WhiteboardPoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const point = raw as { x?: unknown; y?: unknown };
  const x = Number(point.x);
  const y = Number(point.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: round4(clamp(x, 0, 1)), y: round4(clamp(y, 0, 1)) };
}

function sanitizePoints(raw: unknown, limit: number): WhiteboardPoint[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > limit) return null;
  const points: WhiteboardPoint[] = [];
  for (const item of raw) {
    const point = sanitizePoint(item);
    if (!point) return null;
    points.push(point);
  }
  return points;
}

function sanitizeColor(raw: unknown, fallback: string): string {
  return typeof raw === 'string' && HEX_COLOR.test(raw) ? raw : fallback;
}

function sanitizeSize(raw: unknown): number {
  const size = Number(raw);
  if (!Number.isFinite(size)) return 0.0042;
  return round4(clamp(size, 0.001, 0.03));
}

function sanitizeFontSize(raw: unknown): number | undefined {
  const size = Number(raw);
  if (!Number.isFinite(size)) return undefined;
  return round4(clamp(size, 14 / 1080, 96 / 1080));
}

function sanitizeSpan(raw: unknown): number | undefined {
  const value = Number(raw);
  if (!Number.isFinite(value)) return undefined;
  return round4(clamp(value, 0.04, 0.96));
}

function sanitizeAlign(raw: unknown): WhiteboardAlign | undefined {
  if (raw === 'left' || raw === 'center' || raw === 'right') return raw;
  return undefined;
}

export function isAcceptedImageData(imageData: unknown): imageData is string {
  if (typeof imageData !== 'string') return false;
  if (imageData.length < 32 || imageData.length > MAX_IMAGE_DATA_URL_LENGTH) return false;
  return IMAGE_DATA.test(imageData);
}

export function sanitizeLiveDraw(data: unknown): LiveDrawPayload | null {
  if (!data || typeof data !== 'object') return null;
  const body = data as {
    strokeId?: unknown;
    tool?: unknown;
    color?: unknown;
    size?: unknown;
    points?: unknown;
    replace?: unknown;
    cancel?: unknown;
  };
  if (typeof body.strokeId !== 'string' || !STROKE_ID.test(body.strokeId)) return null;
  if (body.cancel === true) {
    return {
      strokeId: body.strokeId,
      tool: 'pen',
      color: '#111318',
      size: 0.0042,
      points: [],
      replace: false,
      cancel: true
    };
  }

  const tool = body.tool as WhiteboardTool;
  if (!PEN_TOOLS.has(tool) && !SHAPE_TOOLS.has(tool)) return null;
  const points = sanitizePoints(body.points, SHAPE_TOOLS.has(tool) ? 8 : 400);
  if (!points) return null;

  return {
    strokeId: body.strokeId,
    tool,
    color: sanitizeColor(body.color, '#111318'),
    size: sanitizeSize(body.size),
    points: SHAPE_TOOLS.has(tool) ? [points[0], points[points.length - 1]] : points,
    replace: SHAPE_TOOLS.has(tool) || body.replace === true,
    cancel: false
  };
}

export function sanitizeCommittedStroke(
  data: unknown,
  authorId: string,
  authorName: string
): { ok: true; stroke: WhiteboardStroke } | { ok: false; reason: string } {
  if (!data || typeof data !== 'object') return { ok: false, reason: 'Dữ liệu không hợp lệ.' };
  const body = data as Record<string, unknown>;
  if (typeof body.id !== 'string' || !STROKE_ID.test(body.id)) {
    return { ok: false, reason: 'Không lưu được nét vẽ.' };
  }

  const tool = body.tool as WhiteboardTool;
  const color = sanitizeColor(body.color, '#111318');
  const size = sanitizeSize(body.size);
  const base = {
    id: body.id,
    authorId,
    authorName,
    color,
    size
  };

  if (PEN_TOOLS.has(tool)) {
    const points = sanitizePoints(body.points, 8000);
    if (!points) return { ok: false, reason: 'Nét vẽ không hợp lệ.' };
    return { ok: true, stroke: { ...base, tool, points } };
  }

  if (SHAPE_TOOLS.has(tool)) {
    const points = sanitizePoints(body.points, 8);
    if (!points || points.length < 2) return { ok: false, reason: 'Hình cần hai điểm.' };
    return {
      ok: true,
      stroke: { ...base, tool, points: [points[0], points[points.length - 1]] }
    };
  }

  if (!OBJECT_TOOLS.has(tool)) return { ok: false, reason: 'Công cụ không được hỗ trợ.' };

  const points = sanitizePoints(body.points, 4);
  if (!points) return { ok: false, reason: 'Thiếu vị trí đối tượng.' };
  const fontSize = sanitizeFontSize(body.fontSize) ?? round4(32 / 1080);
  const width = sanitizeSpan(body.width) ?? (tool === 'note' ? 0.2 : 0.3);

  if (tool === 'text') {
    const text = typeof body.text === 'string' ? body.text.slice(0, 4000) : '';
    return {
      ok: true,
      stroke: {
        ...base,
        tool,
        points: [points[0]],
        text,
        fontSize,
        align: sanitizeAlign(body.align) ?? 'left',
        width
      }
    };
  }

  if (tool === 'note') {
    const text = typeof body.text === 'string' ? body.text.slice(0, 4000) : '';
    const fill = typeof body.fill === 'string' && NOTE_FILLS.has(body.fill) ? body.fill : '#fef3c7';
    return {
      ok: true,
      stroke: {
        ...base,
        tool,
        color: '#111318',
        points: [points[0]],
        text,
        fontSize: sanitizeFontSize(body.fontSize) ?? round4(22 / 1080),
        align: 'left',
        fill,
        width,
        height: sanitizeSpan(body.height) ?? 0.26
      }
    };
  }

  if (!isAcceptedImageData(body.imageData)) {
    return { ok: false, reason: 'Ảnh không đúng định dạng hoặc vượt quá dung lượng cho phép.' };
  }
  const height = sanitizeSpan(body.height);
  if (!height) return { ok: false, reason: 'Ảnh thiếu kích thước.' };
  return {
    ok: true,
    stroke: {
      ...base,
      tool: 'image',
      points: [points[0]],
      width,
      height,
      imageData: body.imageData
    }
  };
}

export function sanitizeObjectPatch(data: unknown): WhiteboardObjectPatch | null {
  if (!data || typeof data !== 'object') return null;
  const body = data as Record<string, unknown>;
  const patch: WhiteboardObjectPatch = {};

  if (Array.isArray(body.points) && body.points.length > 0) {
    const point = sanitizePoint(body.points[0]);
    if (!point) return null;
    patch.points = [point];
  }
  if (typeof body.text === 'string') patch.text = body.text.slice(0, 4000);
  const fontSize = sanitizeFontSize(body.fontSize);
  if (fontSize) patch.fontSize = fontSize;
  const align = sanitizeAlign(body.align);
  if (align) patch.align = align;
  if (typeof body.color === 'string' && HEX_COLOR.test(body.color)) patch.color = body.color;
  if (typeof body.fill === 'string' && NOTE_FILLS.has(body.fill)) patch.fill = body.fill;
  const width = sanitizeSpan(body.width);
  if (width) patch.width = width;
  const height = sanitizeSpan(body.height);
  if (height) patch.height = height;

  return Object.keys(patch).length > 0 ? patch : null;
}

export function applyObjectPatch(stroke: WhiteboardStroke, patch: WhiteboardObjectPatch): void {
  if (stroke.tool === 'image') {
    if (patch.points) stroke.points = patch.points;
    if (typeof patch.width === 'number') stroke.width = patch.width;
    if (typeof patch.height === 'number') stroke.height = patch.height;
    return;
  }
  if (stroke.tool === 'text') {
    if (patch.points) stroke.points = patch.points;
    if (typeof patch.text === 'string') stroke.text = patch.text;
    if (typeof patch.fontSize === 'number') stroke.fontSize = patch.fontSize;
    if (patch.align) stroke.align = patch.align;
    if (patch.color) stroke.color = patch.color;
    if (typeof patch.width === 'number') stroke.width = patch.width;
    return;
  }
  if (stroke.tool === 'note') {
    if (patch.points) stroke.points = patch.points;
    if (typeof patch.text === 'string') stroke.text = patch.text;
    if (typeof patch.fontSize === 'number') stroke.fontSize = patch.fontSize;
    if (patch.fill) stroke.fill = patch.fill;
    if (patch.color) stroke.color = patch.color;
    if (typeof patch.width === 'number') stroke.width = patch.width;
    if (typeof patch.height === 'number') stroke.height = patch.height;
  }
}
