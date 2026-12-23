/**
 * ============================================================================
 * MODULE: CLIENT HOOKS - TIN NHẮN TRONG PHÒNG (useRoomChat)
 * ============================================================================
 */

import { useState, useCallback, MutableRefObject } from 'react';
import { Socket } from 'socket.io-client';
import { ChatMessage } from '../../../types';

export function useRoomChat(socketRef: MutableRefObject<Socket | null>) {
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);

  const sendMessage = useCallback(
    (text: string) => {
      if (!socketRef.current || !text.trim()) return;
      socketRef.current.emit('send-chat', { text: text.trim() });
    },
    [socketRef]
  );

  const appendChatMessage = useCallback((msg: ChatMessage) => {
    setChatMessages(prev => [...prev, msg]);
  }, []);

  return {
    chatMessages,
    sendMessage,
    appendChatMessage
  };
}
