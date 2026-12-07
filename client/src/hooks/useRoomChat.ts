/**
 * ============================================================================
 * MODULE: CLIENT HOOKS - TIN NHẮN TRONG PHÒNG (useRoomChat)
 * ============================================================================
 * Quản lý trạng thái tin nhắn văn bản tức thời (In-Call Chat) qua Socket.IO.
 * Tách riêng khỏi lõi WebRTC để tránh trộn lẫn logic giao diện chat với media P2P.
 */

import { useState, useCallback, MutableRefObject } from 'react';
import { Socket } from 'socket.io-client';
import { ChatMessage } from '../types';

export function useRoomChat(socketRef: MutableRefObject<Socket | null>) {
  // Danh sách lịch sử tin nhắn trong phiên gọi hiện tại
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);

  /**
   * Gửi tin nhắn văn bản mới lên Signaling Server để phát cho cả phòng
   */
  const sendMessage = useCallback(
    (text: string) => {
      if (!socketRef.current || !text.trim()) return;
      socketRef.current.emit('send-chat', { text: text.trim() });
    },
    [socketRef]
  );

  /**
   * Nạp tin nhắn nhận từ sự kiện `chat-message` của server vào danh sách hiển thị
   */
  const appendChatMessage = useCallback((msg: ChatMessage) => {
    setChatMessages(prev => [...prev, msg]);
  }, []);

  return {
    chatMessages,
    sendMessage,
    appendChatMessage
  };
}
