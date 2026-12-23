/**
 * ============================================================================
 * MODULE: CLIENT HOOKS - BẢNG TRẮNG CHUNG THỜI GIAN THỰC (useWhiteboard)
 * ============================================================================
 */

import { useState, useRef, useEffect, useCallback, MutableRefObject } from 'react';
import { Socket } from 'socket.io-client';
import {
  WhiteboardState,
  WhiteboardStroke,
  WhiteboardLiveDraw,
  WhiteboardPoint,
  WhiteboardTool,
  WhiteboardObjectPatch,
  WhiteboardUpdateMode
} from '../../../types';

const INITIAL_WHITEBOARD_STATE: WhiteboardState = {
  isOpen: false,
  ownerId: null,
  ownerName: null,
  showGrid: false,
  strokes: []
};

export function useWhiteboard(
  socketRef: MutableRefObject<Socket | null>,
  userName: string
) {
  const [whiteboardState, setWhiteboardState] = useState<WhiteboardState>(INITIAL_WHITEBOARD_STATE);

  const whiteboardLiveHandlerRef = useRef<((draw: WhiteboardLiveDraw) => void) | null>(null);
  const pendingPatchRef = useRef<Map<string, WhiteboardObjectPatch>>(new Map());
  const patchTimerRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const queuedRemotePatchRef = useRef<Map<string, WhiteboardObjectPatch>>(new Map());
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [whiteboardNotice, setWhiteboardNotice] = useState<string | null>(null);

  const whiteboardStateRef = useRef<WhiteboardState>(whiteboardState);

  useEffect(() => {
    whiteboardStateRef.current = whiteboardState;
  }, [whiteboardState]);

  const toggleWhiteboard = useCallback(() => {
    const sock = socketRef.current;
    if (!sock) return;

    const current = whiteboardStateRef.current;
    if (current.isOpen) {
      if (current.ownerId && current.ownerId !== sock.id) {
        return;
      }
      sock.emit('whiteboard-toggle', { isOpen: false });
    } else {
      sock.emit('whiteboard-toggle', { isOpen: true });
    }
  }, [socketRef]);

  const emitWhiteboardLive = useCallback(
    (payload: {
      strokeId: string;
      tool: WhiteboardTool;
      color: string;
      size: number;
      points: WhiteboardPoint[];
      replace?: boolean;
      cancel?: boolean;
    }) => {
      socketRef.current?.emit('whiteboard-draw-live', payload);
    },
    [socketRef]
  );

  const mergeStroke = (stroke: WhiteboardStroke, patch: WhiteboardObjectPatch): WhiteboardStroke => ({
    ...stroke,
    ...patch,
    id: stroke.id,
    tool: stroke.tool,
    authorId: stroke.authorId,
    authorName: stroke.authorName,
    imageData: stroke.imageData
  });

  const commitWhiteboardStroke = useCallback(
    (stroke: Omit<WhiteboardStroke, 'authorId' | 'authorName'>) => {
      const sock = socketRef.current;
      const fullStroke: WhiteboardStroke = {
        ...stroke,
        authorId: sock?.id || 'local',
        authorName: userName
      };

      setWhiteboardState(prev => ({
        ...prev,
        strokes: [...prev.strokes, fullStroke]
      }));

      sock?.emit('whiteboard-stroke-commit', stroke);
    },
    [socketRef, userName]
  );

  const undoWhiteboard = useCallback(() => {
    socketRef.current?.emit('whiteboard-undo');
  }, [socketRef]);

  const redoWhiteboard = useCallback(() => {
    socketRef.current?.emit('whiteboard-redo');
  }, [socketRef]);

  const updateWhiteboardObject = useCallback(
    (id: string, patch: WhiteboardObjectPatch, mode: WhiteboardUpdateMode) => {
      setWhiteboardState(prev => ({
        ...prev,
        strokes: prev.strokes.map(stroke => (stroke.id === id ? mergeStroke(stroke, patch) : stroke))
      }));

      const merged = { ...(pendingPatchRef.current.get(id) || {}), ...patch };
      if (mode === 'now') {
        const timer = patchTimerRef.current.get(id);
        if (timer) clearTimeout(timer);
        patchTimerRef.current.delete(id);
        pendingPatchRef.current.delete(id);
        socketRef.current?.emit('whiteboard-object-update', { id, patch: merged });
        return;
      }

      pendingPatchRef.current.set(id, merged);
      if (patchTimerRef.current.has(id)) return;
      const timer = setTimeout(() => {
        patchTimerRef.current.delete(id);
        const queued = pendingPatchRef.current.get(id);
        pendingPatchRef.current.delete(id);
        if (queued) socketRef.current?.emit('whiteboard-object-update', { id, patch: queued });
      }, 48);
      patchTimerRef.current.set(id, timer);
    },
    [socketRef]
  );

  const deleteWhiteboardObject = useCallback(
    (id: string) => {
      const timer = patchTimerRef.current.get(id);
      if (timer) clearTimeout(timer);
      patchTimerRef.current.delete(id);
      pendingPatchRef.current.delete(id);
      setWhiteboardState(prev => ({
        ...prev,
        strokes: prev.strokes.filter(stroke => stroke.id !== id)
      }));
      socketRef.current?.emit('whiteboard-object-delete', { id });
    },
    [socketRef]
  );

  const clearWhiteboard = useCallback(() => {
    socketRef.current?.emit('whiteboard-clear');
  }, [socketRef]);

  const toggleWhiteboardGrid = useCallback(() => {
    const nextGrid = !whiteboardStateRef.current.showGrid;
    setWhiteboardState(prev => ({ ...prev, showGrid: nextGrid }));
    socketRef.current?.emit('whiteboard-grid-toggle', { showGrid: nextGrid });
  }, [socketRef]);

  const registerWhiteboardLiveHandler = useCallback(
    (handler: ((draw: WhiteboardLiveDraw) => void) | null) => {
      whiteboardLiveHandlerRef.current = handler;
    },
    []
  );

  const attachWhiteboardListeners = useCallback((socket: Socket) => {
    const showNotice = (message: string) => {
      setWhiteboardNotice(message);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = setTimeout(() => setWhiteboardNotice(null), 4200);
    };

    socket.on('whiteboard-state-updated', (wb: WhiteboardState) => {
      setWhiteboardState(wb);
    });

    socket.on(
      'whiteboard-toggle-rejected',
      ({ whiteboard }: { reason: string; whiteboard?: WhiteboardState }) => {
        if (whiteboard) {
          setWhiteboardState(whiteboard);
        }
      }
    );

    socket.on('whiteboard-draw-live', (draw: WhiteboardLiveDraw) => {
      whiteboardLiveHandlerRef.current?.(draw);
    });

    socket.on(
      'whiteboard-stroke-added',
      ({ stroke, index }: { stroke: WhiteboardStroke; index?: number }) => {
        setWhiteboardState(prev => {
          if (prev.strokes.some(item => item.id === stroke.id)) return prev;
          const queued = queuedRemotePatchRef.current.get(stroke.id);
          if (queued) queuedRemotePatchRef.current.delete(stroke.id);
          const nextStroke = queued ? mergeStroke(stroke, queued) : stroke;
          const strokes = prev.strokes.slice();
          const at =
            typeof index === 'number' && index >= 0 ? Math.min(index, strokes.length) : strokes.length;
          strokes.splice(at, 0, nextStroke);
          return { ...prev, strokes };
        });
      }
    );

    socket.on(
      'whiteboard-object-updated',
      ({ id, patch }: { id: string; patch: WhiteboardObjectPatch }) => {
        setWhiteboardState(prev => {
          if (!prev.strokes.some(item => item.id === id)) {
            queuedRemotePatchRef.current.set(id, {
              ...(queuedRemotePatchRef.current.get(id) || {}),
              ...patch
            });
            return prev;
          }
          return {
            ...prev,
            strokes: prev.strokes.map(item => (item.id === id ? mergeStroke(item, patch) : item))
          };
        });
      }
    );

    socket.on('whiteboard-stroke-rejected', ({ id, reason }: { id?: string; reason?: string }) => {
      if (id) {
        setWhiteboardState(prev => ({
          ...prev,
          strokes: prev.strokes.filter(item => item.id !== id)
        }));
      }
      if (reason) showNotice(reason);
    });

    socket.on('whiteboard-stroke-removed', ({ strokeId }: { strokeId: string }) => {
      setWhiteboardState(prev => ({
        ...prev,
        strokes: prev.strokes.filter(s => s.id !== strokeId)
      }));
    });

    socket.on('whiteboard-cleared', () => {
      queuedRemotePatchRef.current.clear();
      setWhiteboardState(prev => ({ ...prev, strokes: [] }));
    });

    socket.on('whiteboard-grid-updated', ({ showGrid }: { showGrid: boolean }) => {
      setWhiteboardState(prev => ({ ...prev, showGrid }));
    });
  }, []);

  return {
    whiteboardState,
    setWhiteboardState,
    toggleWhiteboard,
    emitWhiteboardLive,
    commitWhiteboardStroke,
    undoWhiteboard,
    redoWhiteboard,
    updateWhiteboardObject,
    deleteWhiteboardObject,
    whiteboardNotice,
    clearWhiteboard,
    toggleWhiteboardGrid,
    registerWhiteboardLiveHandler,
    attachWhiteboardListeners
  };
}
