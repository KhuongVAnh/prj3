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
 *  - Hỗ trợ hoàn tác (undo), xóa sạch bảng (clear) và bật/tắt nền kẻ ô ly (grid).
 */

import { useState, useRef, useEffect, useCallback, MutableRefObject } from 'react';
import { Socket } from 'socket.io-client';
import {
  WhiteboardState,
  WhiteboardStroke,
  WhiteboardLiveDraw,
  WhiteboardPoint,
  WhiteboardTool
} from '../types';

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
    }) => {
      socketRef.current?.emit('whiteboard-draw-live', payload);
    },
    [socketRef]
  );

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
    socket.on('whiteboard-stroke-added', ({ stroke }: { stroke: WhiteboardStroke }) => {
      setWhiteboardState(prev => {
        if (prev.strokes.some(s => s.id === stroke.id)) return prev;
        return { ...prev, strokes: [...prev.strokes, stroke] };
      });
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
    clearWhiteboard,
    toggleWhiteboardGrid,
    registerWhiteboardLiveHandler,
    attachWhiteboardListeners
  };
}
