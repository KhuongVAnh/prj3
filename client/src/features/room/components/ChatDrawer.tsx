/**
 * ============================================================================
 * MODULE: ROOM COMPONENTS - IN-CALL CHAT DRAWER (NGĂN KÉO TIN NHẮN)
 * ============================================================================
 */

import React, { useState, useRef, useEffect } from 'react';
import { X, Send, MessageSquare } from 'lucide-react';
import { ChatMessage } from '../../../types';

interface ChatDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  messages: ChatMessage[];
  currentUserId?: string;
  onSendMessage: (text: string) => void;
}

export const ChatDrawer: React.FC<ChatDrawerProps> = ({
  isOpen,
  onClose,
  messages,
  currentUserId,
  onSendMessage
}) => {
  const [inputText, setInputText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;
    onSendMessage(inputText.trim());
    setInputText('');
  };

  return (
    <aside
      aria-label="Session chat"
      className="fixed sm:static inset-y-0 right-0 z-30 w-full sm:w-80 md:w-96 flex flex-col bg-surface border-l border-line-subtle animate-fade-in"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-line-subtle bg-surface">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-ink-secondary" strokeWidth={1.75} />
          <h3 className="text-sm font-semibold text-ink-primary">Session chat</h3>
          <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-surface-subtle border border-line-subtle text-ink-secondary font-mono tabular-nums">
            {messages.length}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close chat (Esc)"
          aria-label="Close chat"
          className="p-1.5 rounded-lg text-ink-secondary hover:text-ink-primary hover:bg-surface-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <X className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-surface-subtle">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 text-ink-muted">
            <MessageSquare className="w-7 h-7 mb-2.5 text-ink-muted" strokeWidth={1.75} />
            <p className="text-xs text-ink-secondary">
              No messages yet. Say hello to start the conversation.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMe = msg.senderId === currentUserId;
            const timeStr = new Date(msg.timestamp).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit'
            });

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-2 text-[11px] text-ink-muted mb-1 px-0.5">
                  <span className="font-medium text-ink-secondary">{isMe ? 'You' : msg.senderName}</span>
                  <span className="font-mono tabular-nums">{timeStr}</span>
                </div>
                <div
                  className={`max-w-[85%] px-3.5 py-2 rounded-2xl text-xs leading-relaxed break-words select-text ${
                    isMe
                      ? 'bg-accent text-white rounded-tr-sm shadow-control'
                      : 'bg-surface text-ink-primary border border-line-subtle rounded-tl-sm shadow-control'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input Field */}
      <form onSubmit={handleSubmit} className="p-3 border-t border-line-subtle bg-surface flex items-center gap-2">
        <input
          id="chat-message-input"
          name="message"
          type="text"
          autoComplete="off"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Write a message"
          aria-label="Message text"
          className="flex-1 px-3.5 py-2.5 rounded-xl bg-surface-subtle border border-line-subtle text-xs text-ink-primary placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-accent focus:ring-2 focus:ring-accent/15 transition-colors"
        />
        <button
          type="submit"
          disabled={!inputText.trim()}
          title="Send message"
          aria-label="Send message"
          className="p-2.5 rounded-xl bg-accent hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed text-white transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Send className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </form>
    </aside>
  );
};
