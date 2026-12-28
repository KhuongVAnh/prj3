/**
 * ============================================================================
 * MODULE: ROOM VIEW (GIAO DIỆN PHÒNG GỌI CHÍNH)
 * ============================================================================
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useWebRTC } from '../../webrtc/hooks/useWebRTC';
import { useAudioLevel } from '../../webrtc/hooks/useAudioLevel';
import { WhiteboardTile } from '../../whiteboard/components/WhiteboardTile';
import { VideoGrid, TileRenderOptions } from './VideoGrid';
import { ControlBar } from './ControlBar';
import { CameraManagerModal } from './CameraManagerModal';
import { ChatDrawer } from './ChatDrawer';
import {
  Copy,
  Check,
  Users,
  AlertTriangle,
  LayoutGrid,
  Volume2,
  X
} from 'lucide-react';

interface RoomProps {
  roomId: string;
  userName: string;
  initialAudio: boolean;
  initialVideo: boolean;
  initialVideoDeviceId?: string;
  onLeaveRoom: () => void;
}

export const Room: React.FC<RoomProps> = ({
  roomId,
  userName,
  initialAudio,
  initialVideo,
  initialVideoDeviceId,
  onLeaveRoom
}) => {
  const {
    socket,
    isConnected,
    isRoomFull,
    peerInfo,
    localAudioStream,
    remoteAudioStream,
    isAudioPlaybackBlocked,
    resumeRemoteAudio,
    isMuted,
    toggleMute,
    initAudio,
    localCameras,
    remoteCameras,
    availableVideoDevices,
    refreshDevices,
    addPhysicalCamera,
    addScreenShare,
    removeCamera,
    chatMessages,
    sendMessage,
    hasTurnServer,
    iceConnectionState,
    connectionState,
    multiCamState,
    localQualityModes,
    sendPinStateUpdate,
    whiteboardState,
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
    registerWhiteboardLiveHandler
  } = useWebRTC(roomId, userName, initialAudio);

  const { isSpeaking: isLocalSpeaking } = useAudioLevel(localAudioStream, !isMuted);
  const { isSpeaking: isRemoteSpeaking } = useAudioLevel(remoteAudioStream, !peerInfo?.isMuted);

  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [isCamManagerOpen, setIsCamManagerOpen] = useState(false);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [callDuration, setCallDuration] = useState(0);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [isIceStalled, setIsIceStalled] = useState(false);
  const [cameraNotice, setCameraNotice] = useState<string | null>(null);
  const isTogglingPrimaryCamRef = useRef(false);

  const prevMessagesLength = useRef(chatMessages.length);
  useEffect(() => {
    if (!isChatOpen && chatMessages.length > prevMessagesLength.current) {
      setUnreadChatCount(prev => prev + (chatMessages.length - prevMessagesLength.current));
    } else if (isChatOpen) {
      setUnreadChatCount(0);
    }
    prevMessagesLength.current = chatMessages.length;
  }, [chatMessages, isChatOpen]);

  // Auto-unpin if the pinned target disappears (remote camera closed or whiteboard closed)
  useEffect(() => {
    if (!pinnedId) return;
    if (pinnedId === 'whiteboard') {
      if (!whiteboardState.isOpen) {
        setPinnedId(null);
        sendPinStateUpdate(null);
      }
      return;
    }
    const stillExists =
      localCameras.some(c => c.id === pinnedId && c.type === 'screen') ||
      remoteCameras.some(c => c.id === pinnedId);
    if (!stillExists) {
      setPinnedId(null);
      sendPinStateUpdate(null);
    }
  }, [pinnedId, whiteboardState.isOpen, localCameras, remoteCameras, sendPinStateUpdate]);

  useEffect(() => {
    const timer = setInterval(() => {
      setCallDuration(prev => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!peerInfo || connectionState === 'connected') {
      setIsIceStalled(false);
      return;
    }
    if (iceConnectionState === 'failed' || connectionState === 'failed') {
      setIsIceStalled(true);
      return;
    }
    const timer = setTimeout(() => {
      setIsIceStalled(true);
    }, 8000);
    return () => clearTimeout(timer);
  }, [peerInfo, iceConnectionState, connectionState]);

  useEffect(() => {
    let cancelled = false;

    const describeCameraError = (err: any): string => {
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        return 'Camera permission was denied. Allow camera access in your browser settings.';
      }
      if (err?.name === 'NotReadableError') {
        return 'Camera is currently in use by another application or tab.';
      }
      return 'Unable to activate camera hardware.';
    };

    const setupInitialMedia = async () => {
      await refreshDevices();
      if (cancelled) return;

      if (initialAudio) {
        await initAudio();
        if (cancelled) return;
      }

      if (initialVideo) {
        try {
          // Prefer the exact webcam previewed in Lobby; otherwise let the browser pick the OS default camera
          // rather than forcing devices[0] (which may be an inactive Virtual or IR camera).
          await addPhysicalCamera(initialVideoDeviceId || undefined);
          if (!cancelled) setCameraNotice(null);
        } catch (err) {
          console.warn('[MultiView Room] Failed to open initial webcam:', err);
          if (!cancelled) setCameraNotice(describeCameraError(err));
        }
      }
    };

    void setupInitialMedia();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const handleCopyLink = () => {
    const shareUrl = `${window.location.origin}/?room=${roomId}`;
    navigator.clipboard
      .writeText(shareUrl)
      .then(() => {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2000);
      })
      .catch(console.warn);
  };

  const handleTogglePin = useCallback(
    (id: string) => {
      // Disallow pinning avatar tiles or local physical webcams
      if (id.startsWith('avatar-')) return;
      if (localCameras.some(c => c.id === id && c.type === 'physical')) return;

      const nextPinnedId = pinnedId === id ? null : id;
      setPinnedId(nextPinnedId);

      if (!nextPinnedId) {
        sendPinStateUpdate(null);
      } else {
        const remoteCam = remoteCameras.find(rc => rc.id === nextPinnedId);
        if (remoteCam) {
          sendPinStateUpdate(remoteCam.cameraId);
        } else {
          sendPinStateUpdate(nextPinnedId);
        }
      }
    },
    [localCameras, pinnedId, remoteCameras, sendPinStateUpdate]
  );

  const handleRemoveLocalCamera = useCallback(
    (id: string) => {
      if (pinnedId === id) {
        setPinnedId(null);
        sendPinStateUpdate(null);
      }
      removeCamera(id);
    },
    [pinnedId, removeCamera, sendPinStateUpdate]
  );

  const handleTogglePrimaryCamera = useCallback(async () => {
    if (isTogglingPrimaryCamRef.current) return;
    const primaryPhysical = localCameras.find(c => c.type === 'physical');
    if (primaryPhysical) {
      setCameraNotice(null);
      handleRemoveLocalCamera(primaryPhysical.id);
    } else {
      isTogglingPrimaryCamRef.current = true;
      try {
        await addPhysicalCamera(initialVideoDeviceId || undefined);
        setCameraNotice(null);
      } catch (err: any) {
        console.warn('[MultiView Room] Failed to re-enable primary camera:', err);
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          setCameraNotice('Camera permission was denied. Allow camera access in your browser settings.');
        } else if (err?.name === 'NotReadableError') {
          setCameraNotice('Camera is currently in use by another application or tab.');
        } else {
          setCameraNotice('Unable to activate camera hardware.');
        }
      } finally {
        isTogglingPrimaryCamRef.current = false;
      }
    }
  }, [addPhysicalCamera, handleRemoveLocalCamera, initialVideoDeviceId, localCameras]);

  const isMultiCamLockedByOther = Boolean(
    multiCamState.ownerId && socket?.id && multiCamState.ownerId !== socket.id
  );

  const handleTogglePhysicalCameraInModal = async (deviceId: string) => {
    const cameraId = `physical-${deviceId}`;
    const exists = localCameras.some(c => c.deviceId === deviceId || c.id === cameraId);
    if (exists) {
      const target = localCameras.find(c => c.deviceId === deviceId || c.id === cameraId);
      if (target) handleRemoveLocalCamera(target.id);
      return;
    }

    // Single-cam participant: 1-click swap stops active webcam before opening the newly selected one
    if (isMultiCamLockedByOther) {
      const existingPhysicals = localCameras.filter(c => c.type === 'physical');
      existingPhysicals.forEach(cam => handleRemoveLocalCamera(cam.id));
    }

    await addPhysicalCamera(deviceId);
  };

  const handleToggleScreenShareInModal = async () => {
    const screenCam = localCameras.find(c => c.type === 'screen');
    if (screenCam) {
      handleRemoveLocalCamera(screenCam.id);
    } else {
      await addScreenShare();
    }
  };

  const isPeerConnected = Boolean(peerInfo);
  const isWhiteboardOwner = Boolean(
    whiteboardState.isOpen && whiteboardState.ownerId && socket?.id && whiteboardState.ownerId === socket.id
  );
  const isWhiteboardLockedByOther = whiteboardState.isOpen && !isWhiteboardOwner;

  // Room keyboard shortcuts (M: Mic, V: Camera, W: Whiteboard, C: Chat)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === 'm') {
        event.preventDefault();
        toggleMute();
      } else if (key === 'v') {
        event.preventDefault();
        void handleTogglePrimaryCamera();
      } else if (key === 'w' && !isWhiteboardLockedByOther) {
        event.preventDefault();
        toggleWhiteboard();
      } else if (key === 'c') {
        event.preventDefault();
        setIsChatOpen(prev => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePrimaryCamera, isWhiteboardLockedByOther, toggleMute, toggleWhiteboard]);

  const renderWhiteboard = useCallback(
    (opts: TileRenderOptions) => (
      <WhiteboardTile
        roomId={roomId}
        strokes={whiteboardState.strokes}
        showGrid={whiteboardState.showGrid}
        ownerName={whiteboardState.ownerName}
        isOwner={isWhiteboardOwner}
        isPinned={opts.isPinned}
        isThumbnail={opts.isThumbnail}
        onTogglePin={handleTogglePin}
        onCloseWhiteboard={toggleWhiteboard}
        onLiveDraw={emitWhiteboardLive}
        onCommitStroke={commitWhiteboardStroke}
        onUndo={undoWhiteboard}
        onRedo={redoWhiteboard}
        onUpdateObject={updateWhiteboardObject}
        onDeleteObject={deleteWhiteboardObject}
        notice={whiteboardNotice}
        onClear={clearWhiteboard}
        onToggleGrid={toggleWhiteboardGrid}
        registerLiveHandler={registerWhiteboardLiveHandler}
        className={opts.className}
        style={opts.style}
      />
    ),
    [
      clearWhiteboard,
      commitWhiteboardStroke,
      deleteWhiteboardObject,
      emitWhiteboardLive,
      handleTogglePin,
      isWhiteboardOwner,
      redoWhiteboard,
      registerWhiteboardLiveHandler,
      roomId,
      toggleWhiteboard,
      toggleWhiteboardGrid,
      undoWhiteboard,
      updateWhiteboardObject,
      whiteboardNotice,
      whiteboardState.ownerName,
      whiteboardState.showGrid,
      whiteboardState.strokes
    ]
  );

  if (isRoomFull) {
    return (
      <div className="min-h-[100dvh] bg-canvas flex items-center justify-center p-6">
        <div className="max-w-md w-full p-7 rounded-2xl bg-surface border border-line-subtle shadow-card">
          <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center mb-4">
            <AlertTriangle className="w-5 h-5" strokeWidth={1.75} />
          </div>
          <h2 className="text-lg font-semibold text-ink-primary mb-1.5">Room is full</h2>
          <p className="text-sm text-ink-secondary mb-6 leading-relaxed">
            This 1-on-1 session already has 2 participants. Create a new room code or return to the lobby.
          </p>
          <button
            type="button"
            onClick={onLeaveRoom}
            className="w-full py-2.5 px-4 rounded-xl bg-accent hover:bg-accent-hover text-white font-medium text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
          >
            Back to lobby
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] w-screen bg-canvas flex flex-col overflow-hidden select-none">
      {/* Top Light Header */}
      <header className="h-14 px-4 sm:px-5 border-b border-line-subtle bg-surface flex items-center justify-between shrink-0 z-20 gap-3">
        {/* Left: Wordmark & Room ID */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="hidden md:flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 rounded-lg bg-accent flex items-center justify-center text-white">
              <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} />
            </div>
            <span className="text-sm font-semibold tracking-tight text-ink-primary">MultiView</span>
          </div>

          <div className="hidden md:block w-px h-4 bg-line-subtle shrink-0" />

          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-surface-subtle border border-line-subtle min-w-0">
            <span className="text-xs font-mono font-medium text-ink-primary truncate">{roomId}</span>
            <button
              type="button"
              onClick={handleCopyLink}
              title="Copy invite link"
              aria-label="Copy invite link"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-xs text-ink-secondary hover:text-ink-primary hover:bg-surface-muted transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" strokeWidth={1.75} />
                  <span className="hidden sm:inline text-emerald-700 font-medium">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span className="hidden sm:inline">Copy link</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Center: Peer Status & Timer */}
        <div className="hidden sm:flex items-center gap-3 text-xs">
          <div className="flex items-center gap-2 px-2.5 py-1 rounded-xl bg-surface-subtle border border-line-subtle text-ink-secondary">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isPeerConnected ? 'bg-emerald-600' : 'bg-amber-500'
              }`}
            />
            <span className="truncate max-w-[220px] font-medium text-ink-primary">
              {isPeerConnected ? `In call with ${peerInfo?.peerName}` : 'Waiting for peer'}
            </span>
          </div>

          <span className="font-mono tabular-nums text-ink-secondary">
            {formatDuration(callDuration)}
          </span>
        </div>

        {/* Right: Participant Count */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-subtle border border-line-subtle text-xs font-mono tabular-nums text-ink-secondary">
            <Users className="w-3.5 h-3.5 text-ink-muted" strokeWidth={1.75} />
            <span>{isPeerConnected ? '2/2' : '1/2'}</span>
          </div>
        </div>
      </header>

      {/* Signaling Disconnect Banner */}
      {!isConnected && (
        <div
          role="status"
          className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-amber-800 text-xs flex items-center justify-center gap-2 shrink-0 z-10"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" strokeWidth={1.75} />
          <span>Signaling server disconnected. Attempting to reconnect</span>
        </div>
      )}

      {/* ICE Failure / Stalled Banner */}
      {isPeerConnected && (iceConnectionState === 'failed' || isIceStalled) && (
        <div
          role="alert"
          className="px-4 py-2 bg-red-50 border-b border-red-200 text-red-700 text-xs flex items-center justify-center gap-2 shrink-0 z-10 text-center"
        >
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" strokeWidth={1.75} />
          <span>
            {hasTurnServer
              ? 'Peer media connection interrupted. Retrying automatically'
              : 'Direct peer media could not connect across networks because no TURN relay server is configured'}
          </span>
        </div>
      )}

      {/* Blocked Remote Audio Autoplay Banner */}
      {isPeerConnected && isAudioPlaybackBlocked && (
        <div
          role="status"
          className="px-4 py-2 bg-amber-50 border-b border-amber-200 text-amber-800 text-xs flex items-center justify-center gap-2.5 shrink-0 z-10"
        >
          <Volume2 className="w-4 h-4 text-amber-600 shrink-0" strokeWidth={1.75} />
          <span>Browser paused incoming peer audio.</span>
          <button
            type="button"
            onClick={resumeRemoteAudio}
            className="px-2.5 py-0.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-medium transition-colors"
          >
            Enable audio
          </button>
        </div>
      )}

      {/* Camera Hardware / Permission Notice Banner */}
      {cameraNotice && (
        <div
          role="alert"
          className="px-4 py-2 bg-red-50 border-b border-red-200 text-red-700 text-xs flex items-center justify-center gap-2 shrink-0 z-10"
        >
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" strokeWidth={1.75} />
          <span>{cameraNotice}</span>
          <button
            type="button"
            onClick={() => setCameraNotice(null)}
            aria-label="Dismiss camera warning"
            className="p-0.5 rounded hover:bg-red-100 text-red-600 transition-colors"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        <VideoGrid
          currentUserId={socket?.id}
          localUserName={userName}
          localCameras={localCameras}
          remoteCameras={remoteCameras}
          isLocalSpeaking={isLocalSpeaking}
          isRemoteSpeaking={isRemoteSpeaking}
          isLocalMuted={isMuted}
          isRemoteMuted={Boolean(peerInfo?.isMuted)}
          pinnedId={pinnedId}
          localQualityModes={localQualityModes}
          multiCamState={multiCamState}
          onTogglePin={handleTogglePin}
          onRemoveLocalCamera={handleRemoveLocalCamera}
          peerConnected={isPeerConnected}
          peerName={peerInfo?.peerName}
          hasWhiteboard={whiteboardState.isOpen}
          renderWhiteboard={renderWhiteboard}
        />

        <ChatDrawer
          isOpen={isChatOpen}
          onClose={() => setIsChatOpen(false)}
          messages={chatMessages}
          currentUserId={socket?.id}
          onSendMessage={sendMessage}
        />
      </div>

      {/* Control Dock */}
      <ControlBar
        isMuted={isMuted}
        onToggleMute={toggleMute}
        localCameras={localCameras}
        onTogglePrimaryCamera={handleTogglePrimaryCamera}
        onOpenCamManager={() => setIsCamManagerOpen(true)}
        onToggleScreenShare={handleToggleScreenShareInModal}
        isScreenSharing={localCameras.some(c => c.type === 'screen')}
        isWhiteboardOpen={whiteboardState.isOpen}
        isWhiteboardOwner={isWhiteboardOwner}
        whiteboardOwnerName={whiteboardState.ownerName}
        onToggleWhiteboard={toggleWhiteboard}
        onToggleChat={() => setIsChatOpen(!isChatOpen)}
        isChatOpen={isChatOpen}
        unreadCount={unreadChatCount}
        onLeaveCall={onLeaveRoom}
        isSpeaking={isLocalSpeaking}
      />

      {/* Camera Manager Modal */}
      <CameraManagerModal
        isOpen={isCamManagerOpen}
        onClose={() => setIsCamManagerOpen(false)}
        availableDevices={availableVideoDevices}
        activeCameras={localCameras}
        isMultiCamLockedByOther={isMultiCamLockedByOther}
        multiCamOwnerName={multiCamState.ownerName}
        onTogglePhysicalCamera={handleTogglePhysicalCameraInModal}
        onToggleScreenShare={handleToggleScreenShareInModal}
        onRefreshDevices={refreshDevices}
      />
    </div>
  );
};
