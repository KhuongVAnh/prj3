/**
 * ============================================================================
 * MODULE: CLIENT ROOT - APP COMPONENT & ROUTING
 * ============================================================================
 */

import { useState, useEffect } from 'react';
import { Lobby } from './features/lobby/Lobby';
import { Room } from './features/room/components/Room';

interface JoinConfig {
  roomId: string;
  userName: string;
  initialAudio: boolean;
  initialVideo: boolean;
  initialVideoDeviceId?: string;
}

function getRoomFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  const roomParam = params.get('room');
  return roomParam ? roomParam.trim().toLowerCase() : '';
}

export function App() {
  const [initialRoomId, setInitialRoomId] = useState<string>(() => getRoomFromUrl());
  const [currentConfig, setCurrentConfig] = useState<JoinConfig | null>(null);
  const [justLeftRoom, setJustLeftRoom] = useState<boolean>(false);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const roomFromUrl = getRoomFromUrl();
      setInitialRoomId(roomFromUrl);
      if (!event.state?.inRoom) {
        setJustLeftRoom(true);
        setCurrentConfig(null);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleJoinRoom = (
    roomId: string,
    userName: string,
    initialAudio: boolean,
    initialVideo: boolean,
    initialVideoDeviceId?: string
  ) => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    window.history.pushState({ inRoom: true, roomId }, '', url.toString());

    setInitialRoomId(roomId);
    setJustLeftRoom(false);
    setCurrentConfig({
      roomId,
      userName,
      initialAudio,
      initialVideo,
      initialVideoDeviceId
    });
  };

  const handleLeaveRoom = () => {
    if (window.history.state?.inRoom) {
      window.history.replaceState({ inRoom: false }, '', window.location.href);
    }
    setJustLeftRoom(true);
    setCurrentConfig(null);
  };

  return (
    <div className="min-h-[100dvh] bg-canvas text-ink-primary font-sans selection:bg-accent/15 selection:text-accent">
      {currentConfig ? (
        <Room
          roomId={currentConfig.roomId}
          userName={currentConfig.userName}
          initialAudio={currentConfig.initialAudio}
          initialVideo={currentConfig.initialVideo}
          initialVideoDeviceId={currentConfig.initialVideoDeviceId}
          onLeaveRoom={handleLeaveRoom}
        />
      ) : (
        <Lobby
          initialRoomId={initialRoomId}
          startMediaOff={justLeftRoom}
          onJoinRoom={handleJoinRoom}
        />
      )}
    </div>
  );
}

export default App;
