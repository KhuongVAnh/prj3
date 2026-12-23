/**
 * ============================================================================
 * MODULE: ROOM COMPONENTS - AVATAR TILE (HIỂN THỊ KHI TẮT CAMERA)
 * ============================================================================
 * Hiển thị ô đại diện người tham gia kiểu Google Meet khi họ không bật webcam vật lý.
 * Không thể ghim (pin) ô Avatar.
 */

import React from 'react';
import { MicOff, VideoOff } from 'lucide-react';

export interface AvatarTileProps {
  name: string;
  isLocal: boolean;
  isMuted?: boolean;
  isSpeaking?: boolean;
  isThumbnail?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

function getInitial(name: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return '?';
  return trimmed.charAt(0).toUpperCase();
}

export const AvatarTile: React.FC<AvatarTileProps> = ({
  name,
  isLocal,
  isMuted = false,
  isSpeaking = false,
  isThumbnail = false,
  className = '',
  style
}) => {
  const initial = getInitial(name);
  const displayLabel = isLocal ? `${name} (You)` : name;
  const speakingActive = isSpeaking && !isMuted;

  return (
    <div
      style={style}
      data-testid={isLocal ? 'avatar-tile-local' : 'avatar-tile-remote'}
      className={`relative overflow-hidden rounded-2xl border bg-surface select-none flex flex-col items-center justify-center shadow-tile transition-[border-color,box-shadow] duration-150 ${
        speakingActive
          ? 'border-accent ring-2 ring-accent ring-offset-2 ring-offset-canvas'
          : 'border-line-subtle'
      } ${className}`}
    >
      {/* Top-Left Participant Badge */}
      <div
        className={`absolute ${
          isThumbnail ? 'top-2 left-2 right-2' : 'top-3 left-3 right-3'
        } flex items-center justify-between pointer-events-none z-10 gap-1.5`}
      >
        <div
          className={`flex items-center gap-1.5 ${
            isThumbnail ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
          } rounded-lg bg-surface-subtle/95 border border-line-subtle font-medium text-ink-primary shadow-control max-w-full`}
        >
          <VideoOff
            className={`${isThumbnail ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-ink-muted shrink-0`}
            strokeWidth={1.75}
          />
          <span className="truncate">{displayLabel}</span>
        </div>
      </div>

      {/* Center Square Avatar Initial */}
      <div className="flex flex-col items-center justify-center px-4 text-center">
        <div
          className={`flex items-center justify-center font-semibold tracking-tight select-none border ${
            isThumbnail
              ? 'w-11 h-11 rounded-xl text-base'
              : 'w-20 h-20 sm:w-24 sm:h-24 rounded-2xl text-2xl sm:text-3xl'
          } ${
            isLocal
              ? 'bg-accent-soft text-accent border-accent-border'
              : 'bg-surface-muted text-ink-primary border-line-strong'
          }`}
        >
          {initial}
        </div>

        {!isThumbnail && (
          <div className="mt-3 flex flex-col items-center">
            <span className="text-sm font-medium text-ink-primary truncate max-w-[220px]">
              {displayLabel}
            </span>
            <span className="text-xs text-ink-muted mt-0.5">Camera off</span>
          </div>
        )}
      </div>

      {/* Bottom-Left Muted Indicator */}
      {isMuted && (
        <div className={`absolute ${isThumbnail ? 'bottom-2 left-2' : 'bottom-3 left-3'} z-10 pointer-events-none`}>
          {isThumbnail ? (
            <div className="px-1.5 py-0.5 rounded-lg bg-red-50 border border-red-200 text-red-600 shadow-control">
              <MicOff className="w-3 h-3" strokeWidth={1.75} />
            </div>
          ) : (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-red-50/95 border border-red-200 text-red-700 text-xs font-medium shadow-control">
              <MicOff className="w-3 h-3" strokeWidth={1.75} />
              <span>Muted</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
