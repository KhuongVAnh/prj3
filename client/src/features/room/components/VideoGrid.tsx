/**
 * ============================================================================
 * MODULE: ROOM COMPONENTS - VIDEO GRID (LƯỚI HIỂN THỊ ĐA LUỒNG VIDEO)
 * ============================================================================
 * Bố cục 2 vùng cho phòng họp đa góc quay:
 *  - Luôn hiện AvatarTile cho người tham gia đã vào phòng nhưng tắt hết webcam vật lý.
 *  - Khi Multi-Cam đang bật và có đối phương:
 *      * Không ghim: Lưới chính bên trái (các cam Multi-Cam + Screen Share + Whiteboard),
 *        ô của người 1-Cam nằm cố định góc trên bên phải.
 *      * Đang ghim: Khung lớn bên trái + cột cuộn bên phải (ô người 1-Cam sticky trên cùng,
 *        có đường phân tách rõ ràng với danh sách cuộn dọc các ô còn lại bên dưới).
 *  - Không cho ghim webcam vật lý của chính mình và không cho ghim AvatarTile.
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  CameraSource,
  MultiCamState,
  RemoteCameraStream,
  VideoQualityMode
} from '../../../types';
import { VideoTile } from './VideoTile';
import { AvatarTile } from './AvatarTile';

export interface TileRenderOptions {
  isPinned: boolean;
  isThumbnail: boolean;
  className?: string;
  style?: React.CSSProperties;
}

export interface VideoGridProps {
  currentUserId?: string;
  localUserName: string;
  localCameras: CameraSource[];
  remoteCameras: RemoteCameraStream[];
  isLocalSpeaking: boolean;
  isRemoteSpeaking?: boolean;
  isLocalMuted: boolean;
  isRemoteMuted?: boolean;
  pinnedId: string | null;
  localQualityModes?: Record<string, VideoQualityMode>;
  multiCamState: MultiCamState;
  onTogglePin: (id: string) => void;
  onRemoveLocalCamera: (id: string) => void;
  peerConnected: boolean;
  peerName?: string;
  hasWhiteboard?: boolean;
  renderWhiteboard?: (opts: TileRenderOptions) => React.ReactNode;
}

type GridItem =
  | {
      kind: 'video';
      id: string;
      stream: MediaStream;
      label: string;
      isLocal: boolean;
      type: CameraSource['type'];
      isMuted?: boolean;
      isSpeaking: boolean;
      canPin: boolean;
      onRemove?: () => void;
    }
  | {
      kind: 'avatar';
      id: string;
      name: string;
      isLocal: boolean;
      isMuted: boolean;
      isSpeaking: boolean;
      canPin: false;
    }
  | {
      kind: 'whiteboard';
      id: 'whiteboard';
      canPin: true;
    };

export function fitBox(availW: number, availH: number, ratio: number = 16 / 9): { width: number; height: number } {
  const safeW = Math.max(10, availW);
  const safeH = Math.max(10, availH);
  const r = ratio > 0 && isFinite(ratio) ? ratio : 16 / 9;

  let w = safeW;
  let h = safeW / r;
  if (h > safeH) {
    h = safeH;
    w = safeH * r;
  }
  return { width: Math.floor(w), height: Math.floor(h) };
}

function getTrackAspectRatio(stream?: MediaStream | null): number | null {
  if (!stream) return null;
  const track = stream.getVideoTracks()[0];
  if (!track || !track.getSettings) return null;
  const s = track.getSettings();
  if (s.aspectRatio && s.aspectRatio > 0) return s.aspectRatio;
  if (s.width && s.height && s.width > 0 && s.height > 0) return s.width / s.height;
  return null;
}

export const VideoGrid: React.FC<VideoGridProps> = ({
  currentUserId,
  localUserName,
  localCameras,
  remoteCameras,
  isLocalSpeaking,
  isRemoteSpeaking = false,
  isLocalMuted,
  isRemoteMuted = false,
  pinnedId,
  localQualityModes,
  multiCamState,
  onTogglePin,
  onRemoveLocalCamera,
  peerConnected,
  peerName = 'Peer',
  hasWhiteboard = false,
  renderWhiteboard
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [streamRatios, setStreamRatios] = useState<Record<string, number>>({});

  const getQuality = useCallback(
    (id: string, isPinnedTile: boolean, isThumbTile: boolean): VideoQualityMode => {
      if (isPinnedTile) return 'high';
      if (isThumbTile) return 'low';
      if (pinnedId && id !== pinnedId) return 'low';
      if (localQualityModes && localQualityModes[id]) return localQualityModes[id];
      return 'grid';
    },
    [pinnedId, localQualityModes]
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setDimensions({ width: Math.floor(width), height: Math.floor(height) });
        }
      }
    });

    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleAspectRatioChange = useCallback((id: string, ratio: number) => {
    if (!ratio || !isFinite(ratio) || ratio <= 0) return;
    setStreamRatios(prev => {
      if (prev[id] && Math.abs(prev[id] - ratio) < 0.02) return prev;
      return { ...prev, [id]: ratio };
    });
  }, []);

  const {
    allItems,
    singleCamTile,
    stickySectionTitle,
    otherSectionTitle
  } = useMemo(() => {
    const localPhysical = localCameras.filter(c => c.type === 'physical');
    const localScreens = localCameras.filter(c => c.type === 'screen');
    const remotePhysical = remoteCameras.filter(c => c.type === 'physical');
    const remoteScreens = remoteCameras.filter(c => c.type === 'screen');

    // Local presence: physical webcams OR local avatar tile when 0 physical webcams are active
    const localPresence: GridItem[] =
      localPhysical.length > 0
        ? localPhysical.map(cam => ({
            kind: 'video' as const,
            id: cam.id,
            stream: cam.stream,
            label: cam.label,
            isLocal: true,
            type: cam.type,
            isMuted: isLocalMuted,
            isSpeaking: isLocalSpeaking,
            canPin: false,
            onRemove: () => onRemoveLocalCamera(cam.id)
          }))
        : [
            {
              kind: 'avatar' as const,
              id: 'avatar-local',
              name: localUserName,
              isLocal: true,
              isMuted: isLocalMuted,
              isSpeaking: isLocalSpeaking,
              canPin: false as const
            }
          ];

    // Remote presence (only when peer is in the room): remote physical webcams OR remote avatar tile
    const remotePresence: GridItem[] = peerConnected
      ? remotePhysical.length > 0
        ? remotePhysical.map(cam => ({
            kind: 'video' as const,
            id: cam.id,
            stream: cam.stream,
            label: `${peerName}: ${cam.label}`,
            isLocal: false,
            type: cam.type,
            isMuted: cam.isMuted ?? isRemoteMuted,
            isSpeaking: isRemoteSpeaking && !(cam.isMuted ?? isRemoteMuted),
            canPin: true,
            onRemove: undefined
          }))
        : [
            {
              kind: 'avatar' as const,
              id: 'avatar-remote',
              name: peerName,
              isLocal: false,
              isMuted: isRemoteMuted,
              isSpeaking: isRemoteSpeaking && !isRemoteMuted,
              canPin: false as const
            }
          ]
      : [];

    // Collaboration feeds: screen shares (both sides) + shared whiteboard
    const sharedFeeds: GridItem[] = [
      ...localScreens.map(cam => ({
        kind: 'video' as const,
        id: cam.id,
        stream: cam.stream,
        label: cam.label,
        isLocal: true,
        type: cam.type,
        isMuted: isLocalMuted,
        isSpeaking: isLocalSpeaking,
        canPin: true,
        onRemove: () => onRemoveLocalCamera(cam.id)
      })),
      ...remoteScreens.map(cam => ({
        kind: 'video' as const,
        id: cam.id,
        stream: cam.stream,
        label: `${peerName}: ${cam.label}`,
        isLocal: false,
        type: cam.type,
        isMuted: cam.isMuted ?? isRemoteMuted,
        isSpeaking: isRemoteSpeaking && !(cam.isMuted ?? isRemoteMuted),
        canPin: true,
        onRemove: undefined
      }))
    ];

    if (hasWhiteboard && renderWhiteboard) {
      sharedFeeds.push({ kind: 'whiteboard', id: 'whiteboard', canPin: true });
    }

    // Determine who owns Multi-Cam mode (only splits 2 regions when peer is connected & one side has >1 physical cam)
    let multiCamRole: 'local' | 'remote' | null = null;
    if (localPhysical.length > 1 || (multiCamState.ownerId && currentUserId && multiCamState.ownerId === currentUserId)) {
      multiCamRole = 'local';
    } else if (remotePhysical.length > 1 || (multiCamState.ownerId && (!currentUserId || multiCamState.ownerId !== currentUserId))) {
      multiCamRole = 'remote';
    }

    const singleTile: GridItem | null =
      peerConnected && multiCamRole === 'local'
        ? remotePresence[0] || null
        : peerConnected && multiCamRole === 'remote'
        ? localPresence[0] || null
        : null;

    const stickyTitle =
      multiCamRole === 'local' ? peerName : multiCamRole === 'remote' ? `${localUserName} (You)` : '';

    const otherTitle =
      multiCamRole === 'local'
        ? 'Your views & shared'
        : multiCamRole === 'remote'
        ? `${peerName}'s views & shared`
        : 'Other views';

    const items: GridItem[] = [...localPresence, ...remotePresence, ...sharedFeeds];

    return {
      allItems: items,
      singleCamTile: singleTile,
      stickySectionTitle: stickyTitle,
      otherSectionTitle: otherTitle
    };
  }, [
    currentUserId,
    hasWhiteboard,
    isLocalMuted,
    isLocalSpeaking,
    isRemoteMuted,
    isRemoteSpeaking,
    localCameras,
    localUserName,
    multiCamState.ownerId,
    onRemoveLocalCamera,
    peerConnected,
    peerName,
    remoteCameras,
    renderWhiteboard
  ]);

  const getItemRatio = useCallback(
    (item: GridItem): number => {
      if (item.kind === 'whiteboard' || item.kind === 'avatar') return 16 / 9;
      if (streamRatios[item.id]) return streamRatios[item.id];
      const fromTrack = getTrackAspectRatio(item.stream);
      if (fromTrack) return fromTrack;
      return 16 / 9;
    },
    [streamRatios]
  );

  const pinnedItem = pinnedId ? allItems.find(item => item.id === pinnedId && item.canPin) || null : null;

  const renderTile = (item: GridItem, opts: TileRenderOptions) => {
    if (item.kind === 'whiteboard') {
      return renderWhiteboard ? <React.Fragment key={item.id}>{renderWhiteboard(opts)}</React.Fragment> : null;
    }

    if (item.kind === 'avatar') {
      return (
        <AvatarTile
          key={item.id}
          name={item.name}
          isLocal={item.isLocal}
          isMuted={item.isMuted}
          isSpeaking={item.isSpeaking}
          isThumbnail={opts.isThumbnail}
          className={opts.className}
          style={opts.style}
        />
      );
    }

    return (
      <VideoTile
        key={item.id}
        id={item.id}
        stream={item.stream}
        label={item.label}
        isLocal={item.isLocal}
        type={item.type}
        isMuted={item.isMuted}
        isSpeaking={item.isSpeaking}
        isPinned={opts.isPinned}
        isThumbnail={opts.isThumbnail}
        canPin={item.canPin}
        qualityMode={getQuality(item.id, opts.isPinned, opts.isThumbnail)}
        onTogglePin={item.canPin ? onTogglePin : undefined}
        onRemove={item.onRemove}
        onAspectRatioChange={handleAspectRatioChange}
        className={opts.className}
        style={opts.style}
      />
    );
  };

  const renderThumbnailCard = (item: GridItem, sizeClass: string) => {
    const clickable = item.canPin;
    return (
      <div
        key={item.id}
        onClick={clickable ? () => onTogglePin(item.id) : undefined}
        title={clickable ? 'Click to pin to main view' : undefined}
        className={`${sizeClass} shrink-0 rounded-2xl overflow-hidden ${
          clickable ? 'cursor-pointer transition-shadow hover:ring-2 hover:ring-accent' : 'cursor-default'
        }`}
      >
        {renderTile(item, { isPinned: false, isThumbnail: true, className: 'w-full h-full' })}
      </div>
    );
  };

  const { width: availW, height: availH } = dimensions;
  const gap = 16;
  const isLandscape = availW >= availH;
  const hasDimensions = availW > 0 && availH > 0;
  const isDesktopTwoRegion = availW >= 800 && isLandscape;
  const sidebarW = Math.min(284, Math.max(216, Math.floor(availW * 0.23)));

  const renderFittedGrid = (items: GridItem[], boxW: number, boxH: number) => {
    const count = items.length;
    const landscapeBox = boxW >= boxH;

    const renderSizedSlot = (item: GridItem, target: { width: number; height: number }, fallbackAspect = '16/9') => (
      <div
        key={item.id}
        style={
          hasDimensions
            ? { width: `${target.width}px`, height: `${target.height}px` }
            : { aspectRatio: fallbackAspect, maxWidth: '100%', maxHeight: '100%' }
        }
        className="shrink-0 flex items-center justify-center"
      >
        {renderTile(item, { isPinned: false, isThumbnail: false, className: 'w-full h-full' })}
      </div>
    );

    if (count === 0) return null;

    if (count === 1) {
      const single = items[0];
      const singleRatio = getItemRatio(single);
      const target = fitBox(boxW, boxH, singleRatio);
      return (
        <div className="flex-1 w-full h-full min-h-0 flex items-center justify-center overflow-hidden">
          {renderTile(single, {
            isPinned: false,
            isThumbnail: false,
            style: hasDimensions
              ? { width: `${target.width}px`, height: `${target.height}px` }
              : { aspectRatio: `${singleRatio}`, maxWidth: '100%', maxHeight: '100%' }
          })}
        </div>
      );
    }

    if (count === 2) {
      const target = landscapeBox
        ? fitBox((boxW - gap) / 2, boxH, 16 / 9)
        : fitBox(boxW, (boxH - gap) / 2, 16 / 9);
      return (
        <div
          className={`flex-1 w-full h-full min-h-0 flex items-center justify-center gap-4 overflow-hidden ${
            landscapeBox ? 'flex-row' : 'flex-col'
          }`}
        >
          {items.map(item => renderSizedSlot(item, target))}
        </div>
      );
    }

    if (count === 3 || count === 4) {
      const isPortrait3 = !landscapeBox && count === 3;
      const stack3Target = isPortrait3 ? fitBox(boxW, (boxH - gap * 2) / 3, 16 / 9) : null;
      const grid2x2Target = fitBox((boxW - gap) / 2, (boxH - gap) / 2, 16 / 9);
      const useStack3 =
        isPortrait3 &&
        stack3Target &&
        stack3Target.width * stack3Target.height > grid2x2Target.width * grid2x2Target.height;

      if (useStack3 && stack3Target) {
        return (
          <div className="flex-1 w-full h-full min-h-0 flex flex-col items-center justify-center gap-3 overflow-hidden">
            {items.map(item => renderSizedSlot(item, stack3Target))}
          </div>
        );
      }

      const row1 = items.slice(0, 2);
      const row2 = items.slice(2, count);
      return (
        <div className="flex-1 w-full h-full min-h-0 flex flex-col items-center justify-center gap-4 overflow-hidden">
          <div className="flex flex-row items-center justify-center gap-4 w-full">
            {row1.map(item => renderSizedSlot(item, grid2x2Target))}
          </div>
          <div className="flex flex-row items-center justify-center gap-4 w-full">
            {row2.map(item => renderSizedSlot(item, grid2x2Target))}
          </div>
        </div>
      );
    }

    if (count === 5 || count === 6) {
      if (landscapeBox) {
        const target = fitBox((boxW - gap * 2) / 3, (boxH - gap) / 2, 16 / 9);
        const row1 = items.slice(0, 3);
        const row2 = items.slice(3, count);
        return (
          <div className="flex-1 w-full h-full min-h-0 flex flex-col items-center justify-center gap-4 overflow-hidden">
            <div className="flex flex-row items-center justify-center gap-4 w-full">
              {row1.map(item => renderSizedSlot(item, target))}
            </div>
            <div className="flex flex-row items-center justify-center gap-4 w-full">
              {row2.map(item => renderSizedSlot(item, target))}
            </div>
          </div>
        );
      } else {
        const target = fitBox((boxW - gap) / 2, (boxH - gap * 2) / 3, 16 / 9);
        return (
          <div className="flex-1 w-full h-full min-h-0 flex flex-col items-center justify-center gap-3 overflow-hidden">
            {[0, 2, 4].map(startIdx => {
              const rowItems = items.slice(startIdx, Math.min(startIdx + 2, count));
              if (rowItems.length === 0) return null;
              return (
                <div key={startIdx} className="flex flex-row items-center justify-center gap-3 w-full">
                  {rowItems.map(item => renderSizedSlot(item, target))}
                </div>
              );
            })}
          </div>
        );
      }
    }

    // 7+ tiles: clean scrollable multi-column grid
    return (
      <div className="flex-1 w-full h-full min-h-0 overflow-y-auto pr-1 py-1">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 w-full">
          {items.map(item => (
            <div key={item.id} className="w-full aspect-video rounded-2xl overflow-hidden">
              {renderTile(item, { isPinned: false, isThumbnail: false, className: 'w-full h-full' })}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const renderContent = () => {
    // ------------------------------------------------------------------------
    // MODE 1: PINNED (SPOTLIGHT + STICKY SINGLE-CAM + SCROLLABLE RAIL)
    // ------------------------------------------------------------------------
    if (pinnedItem) {
      const pinnedRatio = getItemRatio(pinnedItem);
      const stickyTopItem =
        singleCamTile && singleCamTile.id !== pinnedItem.id ? singleCamTile : null;
      const scrollItems = allItems.filter(
        item => item.id !== pinnedItem.id && item.id !== stickyTopItem?.id
      );
      const hasRightRail = Boolean(stickyTopItem) || scrollItems.length > 0;

      if (!hasRightRail) {
        const target = fitBox(availW, availH, pinnedRatio);
        return (
          <div className="flex-1 w-full h-full min-h-0 flex items-center justify-center overflow-hidden">
            {renderTile(pinnedItem, {
              isPinned: true,
              isThumbnail: false,
              style: hasDimensions
                ? { width: `${target.width}px`, height: `${target.height}px` }
                : { aspectRatio: `${pinnedRatio}`, maxWidth: '100%', maxHeight: '100%' }
            })}
          </div>
        );
      }

      if (isDesktopTwoRegion) {
        const mainSize = fitBox(availW - sidebarW - gap, availH, pinnedRatio);

        return (
          <div className="flex-1 w-full h-full min-h-0 flex flex-row items-stretch gap-4 overflow-hidden">
            {/* Left Pinned Stage */}
            <div className="flex-1 h-full min-h-0 flex items-center justify-center overflow-hidden">
              {renderTile(pinnedItem, {
                isPinned: true,
                isThumbnail: false,
                style: hasDimensions
                  ? { width: `${mainSize.width}px`, height: `${mainSize.height}px` }
                  : { aspectRatio: `${pinnedRatio}`, maxWidth: '100%', maxHeight: '100%' }
              })}
            </div>

            {/* Right Rail: Sticky Single-Cam + Divider + Vertical Scrollable Feeds */}
            <aside
              style={{ width: `${sidebarW}px` }}
              aria-label="Other views"
              className="h-full min-h-0 shrink-0 flex flex-col border-l border-line-subtle pl-3.5"
            >
              {stickyTopItem && (
                <div
                  data-testid="right-rail-sticky-single"
                  className="shrink-0 pb-3 mb-3 border-b border-line-strong"
                >
                  <div className="flex items-center justify-between gap-2 mb-2 px-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
                      <span className="text-xs font-semibold text-ink-primary truncate">
                        {stickySectionTitle}
                      </span>
                    </div>
                    <span className="text-[10px] font-medium text-ink-muted bg-surface px-1.5 py-0.5 rounded border border-line-subtle shrink-0">
                      Single cam
                    </span>
                  </div>
                  {renderThumbnailCard(stickyTopItem, 'w-full aspect-video')}
                </div>
              )}

              {scrollItems.length > 0 && (
                <div className="flex-1 min-h-0 flex flex-col">
                  {stickyTopItem && (
                    <div className="flex items-center justify-between gap-2 mb-2 px-0.5 shrink-0">
                      <span className="text-xs font-medium text-ink-secondary truncate">
                        {otherSectionTitle}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-ink-muted shrink-0">
                        {scrollItems.length}
                      </span>
                    </div>
                  )}

                  <div
                    data-testid="right-rail-scroll"
                    className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2.5 pr-1.5 py-0.5"
                  >
                    {scrollItems.map(item =>
                      renderThumbnailCard(item, 'w-full aspect-video')
                    )}
                  </div>
                </div>
              )}
            </aside>
          </div>
        );
      }

      // Narrow / Mobile Portrait: Bottom Horizontal Strip with Sticky Left Single-Cam + Vertical Divider
      const stripH = Math.min(120, Math.max(88, Math.floor(availH * 0.2)));
      const mainSize = fitBox(availW, availH - stripH - gap, pinnedRatio);

      return (
        <div className="flex-1 w-full h-full min-h-0 flex flex-col items-center justify-between gap-3 overflow-hidden">
          <div className="flex-1 w-full min-h-0 flex items-center justify-center overflow-hidden">
            {renderTile(pinnedItem, {
              isPinned: true,
              isThumbnail: false,
              style: hasDimensions
                ? { width: `${mainSize.width}px`, height: `${mainSize.height}px` }
                : { aspectRatio: `${pinnedRatio}`, maxWidth: '100%', maxHeight: '100%' }
            })}
          </div>

          <div
            style={{ height: `${stripH}px` }}
            className="w-full shrink-0 flex flex-row items-stretch gap-2.5 overflow-hidden py-1"
          >
            {stickyTopItem && (
              <>
                {renderThumbnailCard(stickyTopItem, 'h-full aspect-video')}
                {scrollItems.length > 0 && (
                  <div className="w-px bg-line-strong my-1 shrink-0" />
                )}
              </>
            )}

            {scrollItems.length > 0 && (
              <div
                data-testid="right-rail-scroll"
                className="flex-1 min-w-0 h-full flex flex-row items-center gap-2.5 overflow-x-auto"
              >
                {scrollItems.map(item =>
                  renderThumbnailCard(item, 'h-full aspect-video')
                )}
              </div>
            )}
          </div>
        </div>
      );
    }

    // ------------------------------------------------------------------------
    // MODE 2: UNPINNED + MULTI-CAM ACTIVE + PEER CONNECTED (2-REGION LAYOUT)
    // ------------------------------------------------------------------------
    if (singleCamTile) {
      const mainGridItems = allItems.filter(item => item.id !== singleCamTile.id);

      if (isDesktopTwoRegion) {
        const leftW = Math.max(200, availW - sidebarW - gap);
        return (
          <div className="flex-1 w-full h-full min-h-0 flex flex-row items-stretch gap-4 overflow-hidden">
            {/* Left Main Multi-Cam Grid */}
            <div className="flex-1 h-full min-h-0 flex items-center justify-center overflow-hidden">
              {renderFittedGrid(mainGridItems, leftW, availH)}
            </div>

            {/* Right Top-Corner Dedicated Single-Cam Column */}
            <aside
              style={{ width: `${sidebarW}px` }}
              data-testid="unpinned-single-cam-column"
              aria-label={stickySectionTitle}
              className="h-full min-h-0 shrink-0 flex flex-col justify-start border-l border-line-subtle pl-3.5"
            >
              <div className="flex items-center justify-between gap-2 mb-2 px-0.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
                  <span className="text-xs font-semibold text-ink-primary truncate">
                    {stickySectionTitle}
                  </span>
                </div>
                <span className="text-[10px] font-medium text-ink-muted bg-surface px-1.5 py-0.5 rounded border border-line-subtle shrink-0">
                  Single cam
                </span>
              </div>
              {renderThumbnailCard(singleCamTile, 'w-full aspect-video')}
            </aside>
          </div>
        );
      }

      // Narrow / Mobile Portrait Unpinned Multi-Cam: Main Grid on top + Single-Cam docked bottom-left
      const stripH = Math.min(116, Math.max(88, Math.floor(availH * 0.2)));
      return (
        <div className="flex-1 w-full h-full min-h-0 flex flex-col items-center justify-between gap-3 overflow-hidden">
          <div className="flex-1 w-full min-h-0 flex items-center justify-center overflow-hidden">
            {renderFittedGrid(mainGridItems, availW, Math.max(160, availH - stripH - gap))}
          </div>
          <div
            style={{ height: `${stripH}px` }}
            data-testid="unpinned-single-cam-column"
            className="w-full shrink-0 flex flex-row items-center justify-start gap-3 border-t border-line-subtle pt-2"
          >
            {renderThumbnailCard(singleCamTile, 'h-full aspect-video')}
          </div>
        </div>
      );
    }

    // ------------------------------------------------------------------------
    // MODE 3: UNPINNED NORMAL (ALONE OR NEITHER SIDE IN MULTI-CAM MODE)
    // ------------------------------------------------------------------------
    return renderFittedGrid(allItems, availW, availH);
  };

  return (
    <main
      ref={containerRef}
      className="flex-1 w-full h-full min-h-0 relative overflow-hidden flex flex-col items-center justify-center p-3 sm:p-4 select-none bg-canvas"
    >
      {renderContent()}
    </main>
  );
};
