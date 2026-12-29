/**
 * ============================================================================
 * MODULE: CLIENT HOOKS - BẢNG TRẮNG CHUNG THỜI GIAN THỰC (useWhiteboard)
 * ============================================================================
 * Quản lý toàn bộ trạng thái và sự kiện Socket.IO của Bảng trắng chung:
 *  - Chỉ 1 trong 2 người được bật bảng tại một thời điểm; chỉ người bật mới được tắt.
 *  - Cả 2 người đều có thể vẽ đồng thời:
 *      * Live draw (`whiteboard-draw-live`): truyền nét đang vẽ dở trực tiếp lên Canvas
 *        qua callback ref để không kích hoạt re-render React liên tục (giữ 60fps mượt mà).
 *      * Stroke commit (`whiteboard-stroke-commit`): lưu nét hoàn chỉnh vào state & server.
 *  - Hỗ trợ hoàn tác (undo), làm lại (redo), xóa sạch bảng (clear) và bật/tắt nền kẻ ô ly (grid).
 *  - Hình, chữ, ghi chú và ảnh đi cùng danh sách nét vẽ. Ảnh chỉ gửi một lần khi tạo.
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
} from '../types';
import { translateWhiteboardNotice } from '../i18n/displayLabels';
import i18n from '../i18n';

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
  // Trạng thái đồng bộ của bảng trắng (đóng/mở, chủ bảng, chế độ lưới, danh sách nét đã lưu)
  const [whiteboardState, setWhiteboardState] = useState<WhiteboardState>(INITIAL_WHITEBOARD_STATE);

  // Callback trực tiếp do WhiteboardTile đăng ký để vẽ nét live lên HTML Canvas không qua React state
  const whiteboardLiveHandlerRef = useRef<((draw: WhiteboardLiveDraw) => void) | null>(null);
  const pendingPatchRef = useRef<Map<string, WhiteboardObjectPatch>>(new Map());
  const patchTimerRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const queuedRemotePatchRef = useRef<Map<string, WhiteboardObjectPatch>>(new Map());
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [whiteboardNotice, setWhiteboardNotice] = useState<string | null>(null);

  // Ref lưu bản sao mới nhất của whiteboardState để các callback (toggleWhiteboard, toggleGrid) đọc không bị stale
  const whiteboardStateRef = useRef<WhiteboardState>(whiteboardState);

  /**
   * EFFECT ĐỒNG BỘ REF:
   * Luôn giữ whiteboardStateRef trùng khớp với state mới nhất sau mỗi lần cập nhật,
   * giúp các hàm useCallback không cần đưa `whiteboardState` vào dependency array.
   */
  useEffect(() => {
    whiteboardStateRef.current = whiteboardState;
  }, [whiteboardState]);

  /**
   * Bật hoặc tắt Bảng trắng chung:
   * - Nếu bảng đang mở: chỉ người đã mở (`ownerId === socket.id`) mới có quyền tắt.
   * - Nếu bảng đang đóng: gửi yêu cầu mở bảng lên server (server kiểm tra chống tranh chấp).
   */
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

  /**
   * Phát đoạn nét đang vẽ dở sang đối phương theo thời gian thực (không lưu lịch sử)
   */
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

  /**
   * Chốt một nét vẽ hoàn chỉnh khi người dùng nhấc chuột/tay:
   * Cập nhật lạc quan (optimistic update) vào state cục bộ ngay lập tức rồi gửi lên server lưu & phát cho đối phương.
   */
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

  /**
   * Yêu cầu server hoàn tác nét vẽ gần nhất của chính mình
   */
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

  /**
   * Yêu cầu server xóa sạch toàn bộ nét vẽ trên bảng trắng của phòng
   */
  const clearWhiteboard = useCallback(() => {
    socketRef.current?.emit('whiteboard-clear');
  }, [socketRef]);

  /**
   * Bật/tắt chế độ nền kẻ ô ly và đồng bộ ngay sang máy đối phương
   */
  const toggleWhiteboardGrid = useCallback(() => {
    const nextGrid = !whiteboardStateRef.current.showGrid;
    setWhiteboardState(prev => ({ ...prev, showGrid: nextGrid }));
    socketRef.current?.emit('whiteboard-grid-toggle', { showGrid: nextGrid });
  }, [socketRef]);

  /**
   * Cho phép component WhiteboardTile đăng ký hàm nhận nét vẽ live từ đối phương
   */
  const registerWhiteboardLiveHandler = useCallback(
    (handler: ((draw: WhiteboardLiveDraw) => void) | null) => {
      whiteboardLiveHandlerRef.current = handler;
    },
    []
  );

  /**
   * Gắn toàn bộ listener Socket.IO liên quan tới bảng trắng vào socket vừa khởi tạo.
   * Được gọi 1 lần duy nhất trong useEffect khởi tạo kết nối của useWebRTC.
   */
  const attachWhiteboardListeners = useCallback((socket: Socket) => {
    const showNotice = (message: string) => {
      setWhiteboardNotice(translateWhiteboardNotice(message, i18n.t.bind(i18n)));
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = setTimeout(() => setWhiteboardNotice(null), 4200);
    };

    // Nhận trạng thái tổng thể của bảng (khi bật/tắt hoặc khi chủ bảng rời phòng)
    socket.on('whiteboard-state-updated', (wb: WhiteboardState) => {
      setWhiteboardState(wb);
    });

    // Server từ chối yêu cầu bật/tắt bảng (vd: người kia đang giữ quyền mở bảng)
    socket.on(
      'whiteboard-toggle-rejected',
      ({ whiteboard }: { reason: string; whiteboard?: WhiteboardState }) => {
        if (whiteboard) {
          setWhiteboardState(whiteboard);
        }
      }
    );

    // Nhận đoạn nét đang vẽ dở từ đối phương -> đẩy thẳng ra Canvas
    socket.on('whiteboard-draw-live', (draw: WhiteboardLiveDraw) => {
      whiteboardLiveHandlerRef.current?.(draw);
    });

    // Nhận nét vẽ đã hoàn tất từ đối phương (chống trùng theo stroke.id)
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

    // Xóa 1 nét vẽ sau khi một trong hai bên bấm Undo
    socket.on('whiteboard-stroke-removed', ({ strokeId }: { strokeId: string }) => {
      setWhiteboardState(prev => ({
        ...prev,
        strokes: prev.strokes.filter(s => s.id !== strokeId)
      }));
    });

    // Xóa toàn bộ nét vẽ trên bảng
    socket.on('whiteboard-cleared', () => {
      queuedRemotePatchRef.current.clear();
      setWhiteboardState(prev => ({ ...prev, strokes: [] }));
    });

    // Cập nhật chế độ nền trắng / kẻ ô ly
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
