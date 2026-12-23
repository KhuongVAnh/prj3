/**
 * ============================================================================
 * MODULE: ROOM COMPONENTS - CONTROL BAR (THANH ĐIỀU KHIỂN CUỘC GỌI)
 * ============================================================================
 */

import React from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Layers,
  MessageSquare,
  PhoneOff,
  PenTool,
  MonitorUp
} from 'lucide-react';
import { CameraSource } from '../../../types';

interface ControlBarProps {
  isMuted: boolean;
  onToggleMute: () => void;
  localCameras: CameraSource[];
  onTogglePrimaryCamera: () => void;
  onOpenCamManager: () => void;
  onToggleScreenShare: () => void;
  isScreenSharing: boolean;
  isWhiteboardOpen: boolean;
  isWhiteboardOwner: boolean;
  whiteboardOwnerName: string | null;
  onToggleWhiteboard: () => void;
  onToggleChat: () => void;
  isChatOpen: boolean;
  unreadCount?: number;
  onLeaveCall: () => void;
  isSpeaking: boolean;
}

export const ControlBar: React.FC<ControlBarProps> = ({
  isMuted,
  onToggleMute,
  localCameras,
  onTogglePrimaryCamera,
  onOpenCamManager,
  onToggleScreenShare,
  isScreenSharing,
  isWhiteboardOpen,
  isWhiteboardOwner,
  whiteboardOwnerName,
  onToggleWhiteboard,
  onToggleChat,
  isChatOpen,
  unreadCount = 0,
  onLeaveCall,
  isSpeaking
}) => {
  const hasActiveCamera = localCameras.some(c => c.type === 'physical');
  const activeCameraCount = localCameras.length;
  const isWhiteboardLockedByOther = isWhiteboardOpen && !isWhiteboardOwner;

  const baseBtn =
    'relative h-10 rounded-lg border text-xs font-medium transition-colors duration-150 flex items-center justify-center gap-2 active:translate-y-[1px] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent';

  const keycapClass =
    'hidden xl:inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded bg-surface border border-line-subtle font-mono text-[10px] text-ink-muted leading-none';

  return (
    <footer className="w-full px-3 sm:px-5 pb-3 pt-1 shrink-0 z-20 flex justify-center bg-canvas">
      <div className="inline-flex items-center gap-1.5 sm:gap-2 p-2 rounded-2xl bg-surface border border-line-subtle shadow-dock max-w-full overflow-x-auto">
        {/* Mic */}
        <button
          type="button"
          onClick={onToggleMute}
          title={isMuted ? 'Unmute microphone (M)' : 'Mute microphone (M)'}
          aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
          aria-pressed={!isMuted}
          className={`${baseBtn} px-3 ${
            isMuted
              ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
              : 'bg-surface-subtle border-line-subtle text-ink-primary hover:bg-surface-muted'
          } ${isSpeaking && !isMuted ? 'ring-2 ring-accent/40 border-accent' : ''}`}
        >
          {isMuted ? (
            <MicOff className="w-4 h-4 text-red-600" strokeWidth={1.75} />
          ) : (
            <Mic className="w-4 h-4 text-ink-secondary" strokeWidth={1.75} />
          )}
          <span className="hidden md:inline">{isMuted ? 'Muted' : 'Mic'}</span>
          <kbd className={keycapClass}>M</kbd>
        </button>

        {/* Primary Camera */}
        <button
          type="button"
          onClick={onTogglePrimaryCamera}
          title={hasActiveCamera ? 'Turn off primary camera (V)' : 'Turn on primary camera (V)'}
          aria-label={hasActiveCamera ? 'Turn off primary camera' : 'Turn on primary camera'}
          aria-pressed={hasActiveCamera}
          className={`${baseBtn} px-3 ${
            !hasActiveCamera
              ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
              : 'bg-surface-subtle border-line-subtle text-ink-primary hover:bg-surface-muted'
          }`}
        >
          {hasActiveCamera ? (
            <Video className="w-4 h-4 text-ink-secondary" strokeWidth={1.75} />
          ) : (
            <VideoOff className="w-4 h-4 text-red-600" strokeWidth={1.75} />
          )}
          <span className="hidden md:inline">Camera</span>
          <kbd className={keycapClass}>V</kbd>
        </button>

        {/* Multi-Camera Manager */}
        <button
          type="button"
          onClick={onOpenCamManager}
          title="Manage cameras and video sources"
          aria-label="Manage cameras and video sources"
          className={`${baseBtn} px-3 bg-surface-subtle border-line-subtle text-ink-primary hover:bg-surface-muted`}
        >
          <Layers className="w-4 h-4 text-ink-secondary" strokeWidth={1.75} />
          <span className="hidden sm:inline">Cameras</span>
          <span className="px-1.5 py-0.5 rounded bg-surface border border-line-subtle font-mono text-[11px] tabular-nums text-ink-secondary leading-none">
            {activeCameraCount}
          </span>
        </button>

        <div className="w-px h-5 bg-line-subtle mx-0.5 shrink-0" />

        {/* Screen Share */}
        <button
          type="button"
          onClick={onToggleScreenShare}
          title={isScreenSharing ? 'Stop sharing screen' : 'Share screen'}
          aria-label={isScreenSharing ? 'Stop sharing screen' : 'Share screen'}
          aria-pressed={isScreenSharing}
          className={`${baseBtn} px-3 hidden sm:flex ${
            isScreenSharing
              ? 'bg-accent border-accent text-white hover:bg-accent-hover'
              : 'bg-surface-subtle border-line-subtle text-ink-primary hover:bg-surface-muted'
          }`}
        >
          <MonitorUp className="w-4 h-4" strokeWidth={1.75} />
          <span className="hidden lg:inline">{isScreenSharing ? 'Sharing' : 'Screen'}</span>
        </button>

        {/* Shared Whiteboard */}
        <button
          type="button"
          onClick={onToggleWhiteboard}
          disabled={isWhiteboardLockedByOther}
          title={
            isWhiteboardLockedByOther
              ? `Whiteboard opened by ${whiteboardOwnerName || 'peer'}`
              : isWhiteboardOpen
              ? 'Close whiteboard (W)'
              : 'Open shared whiteboard (W)'
          }
          aria-label={isWhiteboardOpen ? 'Close whiteboard' : 'Open whiteboard'}
          aria-pressed={isWhiteboardOpen}
          className={`${baseBtn} px-3 ${
            isWhiteboardLockedByOther
              ? 'bg-surface-subtle border-line-subtle text-ink-muted cursor-not-allowed opacity-60'
              : isWhiteboardOpen && isWhiteboardOwner
              ? 'bg-accent border-accent text-white hover:bg-accent-hover'
              : 'bg-surface-subtle border-line-subtle text-ink-primary hover:bg-surface-muted'
          }`}
        >
          <PenTool className="w-4 h-4" strokeWidth={1.75} />
          <span className="hidden lg:inline">Whiteboard</span>
          {isWhiteboardLockedByOther ? (
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
          ) : (
            <kbd
              className={
                isWhiteboardOpen && isWhiteboardOwner
                  ? 'hidden xl:inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded bg-white/15 border border-white/25 font-mono text-[10px] text-white leading-none'
                  : keycapClass
              }
            >
              W
            </kbd>
          )}
        </button>

        {/* Chat Drawer */}
        <button
          type="button"
          onClick={onToggleChat}
          title="Session chat (C)"
          aria-label="Toggle session chat"
          aria-pressed={isChatOpen}
          className={`${baseBtn} px-3 ${
            isChatOpen
              ? 'bg-accent border-accent text-white hover:bg-accent-hover'
              : 'bg-surface-subtle border-line-subtle text-ink-primary hover:bg-surface-muted'
          }`}
        >
          <MessageSquare className="w-4 h-4" strokeWidth={1.75} />
          <span className="hidden lg:inline">Chat</span>
          {unreadCount > 0 && !isChatOpen ? (
            <span className="px-1.5 py-0.5 rounded bg-accent text-[10px] font-mono font-semibold tabular-nums text-white leading-none">
              {unreadCount}
            </span>
          ) : (
            <kbd
              className={
                isChatOpen
                  ? 'hidden xl:inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded bg-white/15 border border-white/25 font-mono text-[10px] text-white leading-none'
                  : keycapClass
              }
            >
              C
            </kbd>
          )}
        </button>

        <div className="w-px h-5 bg-line-subtle mx-0.5 shrink-0" />

        {/* Leave Call */}
        <button
          type="button"
          onClick={onLeaveCall}
          title="Leave room"
          aria-label="Leave room"
          className={`${baseBtn} px-3.5 bg-red-600 hover:bg-red-700 border-red-600 text-white`}
        >
          <PhoneOff className="w-4 h-4" strokeWidth={1.75} />
          <span className="hidden sm:inline">Leave</span>
        </button>
      </div>
    </footer>
  );
};
