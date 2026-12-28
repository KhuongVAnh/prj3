/**
 * ============================================================================
 * MODULE: LOBBY VIEW (PHÒNG CHỜ TIỀN CUỘC GỌI)
 * ============================================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  Video,
  VideoOff,
  Mic,
  MicOff,
  RefreshCw,
  AlertCircle,
  LayoutGrid,
  Loader2
} from 'lucide-react';

interface LobbyProps {
  initialRoomId: string;
  startMediaOff?: boolean;
  onJoinRoom: (
    roomId: string,
    userName: string,
    initialAudio: boolean,
    initialVideo: boolean,
    initialVideoDeviceId?: string
  ) => void;
}

const generateRandomRoomCode = () =>
  `mv-${Math.floor(100 + Math.random() * 900)}-${Math.floor(100 + Math.random() * 900)}`;

export const Lobby: React.FC<LobbyProps> = ({
  initialRoomId,
  startMediaOff = false,
  onJoinRoom
}) => {
  const [roomId, setRoomId] = useState(() => initialRoomId || generateRandomRoomCode());
  const [userName, setUserName] = useState('');
  const [isAudioEnabled, setIsAudioEnabled] = useState(!startMediaOff);
  const [isVideoEnabled, setIsVideoEnabled] = useState(!startMediaOff);
  const [isTabVisible, setIsTabVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [isStartingMedia, setIsStartingMedia] = useState<boolean>(!startMediaOff);
  const [deviceError, setDeviceError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);
  const previewVideoDeviceIdRef = useRef<string | undefined>(undefined);
  const animFrameRef = useRef<number | null>(null);
  const meterBarRef = useRef<HTMLDivElement>(null);
  const meterTextRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const handleVisibility = () => {
      setIsTabVisible(document.visibilityState === 'visible');
    };
    const handlePageHide = () => {
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach(t => t.stop());
        previewStreamRef.current = null;
      }
      setPreviewStream(null);
      setIsTabVisible(false);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, []);

  useEffect(() => {
    const savedName =
      localStorage.getItem('multiview_user_name') || localStorage.getItem('omnicam_user_name');
    if (savedName) {
      setUserName(savedName);
    } else {
      const defaultName = `Guest_${Math.floor(1000 + Math.random() * 9000)}`;
      setUserName(defaultName);
    }
  }, []);

  useEffect(() => {
    if (initialRoomId) {
      setRoomId(initialRoomId);
    }
  }, [initialRoomId]);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;

    const resetMeterDom = () => {
      if (meterBarRef.current) meterBarRef.current.style.transform = 'scaleX(0)';
      if (meterTextRef.current) meterTextRef.current.textContent = '0%';
    };

    if (!isAudioEnabled) {
      resetMeterDom();
    }

    const setupPreview = async () => {
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach(t => t.stop());
        previewStreamRef.current = null;
      }
      setDeviceError(null);

      if (!isTabVisible || (!isVideoEnabled && !isAudioEnabled)) {
        setPreviewStream(null);
        setIsStartingMedia(false);
        resetMeterDom();
        return;
      }

      setIsStartingMedia(isVideoEnabled);

      try {
        let fallbackNotice: string | null = null;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: isVideoEnabled ? { width: { ideal: 1920 }, height: { ideal: 1080 } } : false,
            audio: isAudioEnabled
          });
        } catch (_) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: isVideoEnabled ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
              audio: isAudioEnabled
            });
          } catch (combinedErr: any) {
            const permissionDenied =
              combinedErr?.name === 'NotAllowedError' || combinedErr?.name === 'PermissionDeniedError';
            if (!permissionDenied && isVideoEnabled && isAudioEnabled) {
              try {
                stream = await navigator.mediaDevices.getUserMedia({
                  video: { width: { ideal: 1280 }, height: { ideal: 720 } },
                  audio: false
                });
                fallbackNotice = 'Microphone unavailable — switched to camera only';
                if (!cancelled) setIsAudioEnabled(false);
              } catch (__) {
                stream = await navigator.mediaDevices.getUserMedia({
                  video: false,
                  audio: true
                });
                fallbackNotice = 'Camera unavailable or in use — switched to microphone only';
                if (!cancelled) setIsVideoEnabled(false);
              }
            } else {
              throw combinedErr;
            }
          }
        }

        if (cancelled) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }

        if (fallbackNotice) {
          setDeviceError(fallbackNotice);
        }

        previewStreamRef.current = stream;
        const activeVideoTrack = stream.getVideoTracks()[0];
        const detectedDeviceId = activeVideoTrack?.getSettings?.().deviceId;
        if (detectedDeviceId) {
          previewVideoDeviceIdRef.current = detectedDeviceId;
        }
        setPreviewStream(stream);
        setIsStartingMedia(false);

        if (isAudioEnabled && stream.getAudioTracks().length > 0) {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          audioCtx = new AudioCtx();
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 128;
          source = audioCtx.createMediaStreamSource(stream);
          source.connect(analyser);

          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          const updateMeter = () => {
            if (!analyser || cancelled) return;
            analyser.getByteFrequencyData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
            const avg = sum / dataArray.length;
            const level = Math.min(100, Math.round((avg / 128) * 100));

            // Update DOM directly to avoid 60fps React re-renders and layout thrashing
            if (meterBarRef.current) {
              meterBarRef.current.style.transform = `scaleX(${level / 100})`;
            }
            if (meterTextRef.current) {
              meterTextRef.current.textContent = `${level}%`;
            }

            animFrameRef.current = requestAnimationFrame(updateMeter);
          };
          animFrameRef.current = requestAnimationFrame(updateMeter);
        }
      } catch (e: any) {
        console.warn('[MultiView Lobby] Camera/mic access error:', e);
        if (!cancelled) {
          setIsStartingMedia(false);
          if (e?.name === 'NotAllowedError' || e?.name === 'PermissionDeniedError') {
            setDeviceError('Browser permission for camera or microphone was denied');
          } else if (e?.name === 'NotReadableError') {
            setDeviceError('Camera is currently in use by another application');
          } else {
            setDeviceError('Unable to access camera or microphone hardware');
          }
        }
      }
    };

    setupPreview();

    return () => {
      cancelled = true;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (source) {
        try {
          source.disconnect();
        } catch (_) {}
      }
      if (audioCtx && audioCtx.state !== 'closed') {
        try {
          audioCtx.close();
        } catch (_) {}
      }
      if (stream) {
        stream.getTracks().forEach(t => t.stop());
        if (previewStreamRef.current === stream) {
          previewStreamRef.current = null;
        }
      }
    };
  }, [isVideoEnabled, isAudioEnabled, isTabVisible]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = previewStream;
    }
  }, [previewStream]);

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const finalRoom = roomId.trim().toLowerCase() || generateRandomRoomCode();
    const finalName = userName.trim() || 'Guest';
    localStorage.setItem('multiview_user_name', finalName);

    const activeTrackDeviceId =
      previewStream?.getVideoTracks()[0]?.getSettings?.().deviceId || previewVideoDeviceIdRef.current;

    if (previewStream) {
      previewStream.getTracks().forEach(t => t.stop());
    }

    onJoinRoom(
      finalRoom,
      finalName,
      isAudioEnabled,
      isVideoEnabled,
      isVideoEnabled ? activeTrackDeviceId : undefined
    );
  };

  const handleCreateNewRoom = () => {
    setRoomId(generateRandomRoomCode());
  };

  const hasActiveVideo = isVideoEnabled && Boolean(previewStream?.getVideoTracks().length);

  return (
    <div className="min-h-[100dvh] bg-canvas flex flex-col">
      {/* Top Bar */}
      <header className="h-16 px-4 sm:px-8 border-b border-line-subtle bg-surface shrink-0">
        <div className="max-w-6xl w-full h-full mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-accent flex items-center justify-center text-white">
              <LayoutGrid className="w-4 h-4" strokeWidth={1.75} />
            </div>
            <span className="text-base font-semibold tracking-tight text-ink-primary">
              MultiView
            </span>
          </div>
          <span className="text-xs font-medium text-ink-secondary">
            Peer-to-peer multi-camera workspace
          </span>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Left: Framed Preview Monitor */}
        <div className="lg:col-span-7 flex flex-col">
          <div className="rounded-2xl bg-surface p-2 border border-line-subtle shadow-card">
            <div className="relative w-full aspect-video rounded-lg overflow-hidden bg-surface-subtle">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-contain bg-surface-video -scale-x-100 ${
                  !hasActiveVideo ? 'hidden' : 'block'
                }`}
              />

              {isVideoEnabled && isStartingMedia && !hasActiveVideo && (
                <div className="w-full h-full flex flex-col items-center justify-center px-6 text-center bg-surface-subtle">
                  <Loader2 className="w-5 h-5 text-ink-secondary animate-spin mb-2.5" strokeWidth={1.75} />
                  <p className="text-sm font-medium text-ink-primary">Starting camera preview</p>
                </div>
              )}

              {(!isVideoEnabled || (!isStartingMedia && !hasActiveVideo)) && (
                <div className="w-full h-full flex flex-col items-center justify-center px-6 text-center bg-surface-subtle">
                  <div className="w-12 h-12 rounded-xl bg-surface border border-line-subtle flex items-center justify-center mb-3 text-ink-secondary shadow-control">
                    <VideoOff className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <p className="text-sm font-medium text-ink-primary">Camera is off</p>
                  <p className="text-xs text-ink-secondary mt-1 max-w-xs">
                    Enable it below or join the session with audio only
                  </p>
                </div>
              )}

              <div className="absolute top-3 left-3 flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/95 border border-line-subtle text-xs font-medium text-ink-primary shadow-control">
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    hasActiveVideo ? 'bg-emerald-600' : 'bg-ink-muted'
                  }`}
                />
                <span>Camera preview</span>
              </div>
            </div>
          </div>

          {deviceError && (
            <div
              role="alert"
              className="mt-3 flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" strokeWidth={1.75} />
              <span>{deviceError}</span>
            </div>
          )}

          {/* Device Control Strip */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setIsAudioEnabled(!isAudioEnabled)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium border transition-colors active:translate-y-[1px] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  isAudioEnabled
                    ? 'bg-surface border-line-subtle text-ink-primary hover:bg-surface-muted shadow-control'
                    : 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                }`}
              >
                {isAudioEnabled ? (
                  <Mic className="w-4 h-4 text-ink-secondary" strokeWidth={1.75} />
                ) : (
                  <MicOff className="w-4 h-4 text-red-600" strokeWidth={1.75} />
                )}
                <span>{isAudioEnabled ? 'Mic on' : 'Mic off'}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsVideoEnabled(!isVideoEnabled)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium border transition-colors active:translate-y-[1px] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  isVideoEnabled
                    ? 'bg-surface border-line-subtle text-ink-primary hover:bg-surface-muted shadow-control'
                    : 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                }`}
              >
                {isVideoEnabled ? (
                  <Video className="w-4 h-4 text-ink-secondary" strokeWidth={1.75} />
                ) : (
                  <VideoOff className="w-4 h-4 text-red-600" strokeWidth={1.75} />
                )}
                <span>{isVideoEnabled ? 'Camera on' : 'Camera off'}</span>
              </button>
            </div>

            {isAudioEnabled && (
              <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-surface border border-line-subtle text-xs text-ink-secondary shadow-control">
                <span>Mic level</span>
                <div className="w-24 h-1.5 rounded-full bg-surface-muted overflow-hidden">
                  <div
                    ref={meterBarRef}
                    className="h-full w-full bg-accent rounded-full origin-left will-change-transform"
                    style={{ transform: 'scaleX(0)' }}
                  />
                </div>
                <span
                  ref={meterTextRef}
                  className="font-mono text-[11px] tabular-nums text-ink-muted w-8 text-right"
                >
                  0%
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Right: Clean Join Card */}
        <div className="lg:col-span-5">
          <div className="p-6 sm:p-8 rounded-2xl bg-surface border border-line-subtle shadow-card">
            <h1 className="text-2xl font-semibold tracking-tight text-ink-primary">
              Join a session
            </h1>
            <p className="text-sm text-ink-secondary mt-2 mb-6 leading-relaxed">
              Stream multiple cameras, share your screen, and collaborate on a live whiteboard in a direct 1-on-1 call.
            </p>

            <form onSubmit={handleJoin} className="space-y-4">
              <div>
                <label
                  htmlFor="lobby-user-name"
                  className="block text-xs font-medium text-ink-primary mb-1.5"
                >
                  Display name
                </label>
                <input
                  id="lobby-user-name"
                  type="text"
                  required
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-surface-subtle border border-line-subtle text-sm text-ink-primary placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-accent focus:ring-2 focus:ring-accent/15 transition-colors"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="lobby-room-id"
                    className="block text-xs font-medium text-ink-primary"
                  >
                    Room ID
                  </label>
                  <button
                    type="button"
                    onClick={handleCreateNewRoom}
                    className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                  >
                    <RefreshCw className="w-3 h-3" strokeWidth={1.75} />
                    <span>New code</span>
                  </button>
                </div>
                <input
                  id="lobby-room-id"
                  type="text"
                  required
                  value={roomId}
                  onChange={(e) => setRoomId(e.target.value)}
                  placeholder="mv-418-920"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-surface-subtle border border-line-subtle text-sm font-mono text-ink-primary placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-accent focus:ring-2 focus:ring-accent/15 transition-colors"
                />
              </div>

              <button
                type="submit"
                className="w-full py-3 px-4 rounded-xl bg-accent hover:bg-accent-hover active:translate-y-[1px] text-white font-medium text-sm transition-colors mt-2 shadow-control focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
              >
                Join room
              </button>
            </form>

            <p className="mt-5 pt-4 border-t border-line-subtle text-xs text-ink-muted leading-relaxed">
              Add secondary USB webcams or share your screen anytime once inside
            </p>
          </div>
        </div>
      </main>
    </div>
  );
};
