/**
 * ============================================================================
 * MODULE: CLIENT TYPES - SHARED WHITEBOARD TYPES
 * ============================================================================
 */

export interface WhiteboardPoint {
  x: number;
  y: number;
}

export type WhiteboardAlign = 'left' | 'center' | 'right';

export type WhiteboardTool =
  | 'pen'
  | 'eraser'
  | 'line'
  | 'rect'
  | 'square'
  | 'circle'
  | 'ellipse'
  | 'arrow'
  | 'text'
  | 'note'
  | 'image';

export interface WhiteboardStroke {
  id: string;
  authorId: string;
  authorName: string;
  tool: WhiteboardTool;
  color: string;
  size: number;
  points: WhiteboardPoint[];
  text?: string;
  fontSize?: number;
  align?: WhiteboardAlign;
  fill?: string;
  width?: number;
  height?: number;
  imageData?: string;
}

export interface WhiteboardObjectPatch {
  points?: WhiteboardPoint[];
  text?: string;
  fontSize?: number;
  align?: WhiteboardAlign;
  color?: string;
  fill?: string;
  width?: number;
  height?: number;
}

export type WhiteboardUpdateMode = 'throttle' | 'now';

export interface WhiteboardLiveDraw {
  strokeId: string;
  authorId: string;
  tool: WhiteboardTool;
  color: string;
  size: number;
  points: WhiteboardPoint[];
  replace?: boolean;
  cancel?: boolean;
}

export interface WhiteboardState {
  isOpen: boolean;
  ownerId: string | null;
  ownerName: string | null;
  showGrid: boolean;
  strokes: WhiteboardStroke[];
}
