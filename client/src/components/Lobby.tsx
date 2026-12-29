/**
 * ============================================================================
 * MODULE: CLIENT COMPONENTS - LOBBY VIEW (PHÒNG CHỜ TIỀN CUỘC GỌI)
 * ============================================================================
 * Màn hình chờ kiểm tra thiết bị trước khi bước vào phòng gọi:
 *  - Nhập tên hiển thị và mã phòng họp (hoặc tạo mã phòng ngẫu nhiên tự động).
 *  - Xem trước hình ảnh camera (Local Video Preview) và kiểm tra tín hiệu micro.
 *  - Bật/Tắt camera, micro trước khi tham gia.
 *  - Dọn dẹp toàn bộ luồng preview khi chuyển sang màn hình Room để giải phóng phần cứng.
 */

import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Video,
  VideoOff,
  Mic,
  MicOff,
  RefreshCw,
  AlertCircle
} from 'lucide-react';
import { LanguageSwitcher } from './LanguageSwitcher';

interface LobbyProps {
  initialRoomId: string;
  /** true khi vừa rời phòng quay lại Lobby -> tắt sẵn cam & mic preview để không giữ phần cứng chạy nền */
  startMediaOff?: boolean;
  onJoinRoom: (roomId: string, userName: string, initialAudio: boolean, initialVideo: boolean) => void;
}

const generateRandomRoomCode = () =>
  `meet-${Math.floor(100 + Math.random() * 900)}-${Math.floor(100 + Math.random() * 900)}`;

export const Lobby: React.FC<LobbyProps> = ({
  initialRoomId,
  startMediaOff = false,
  onJoinRoom
}) => {
  const [roomId, setRoomId] = useState(() => initialRoomId || generateRandomRoomCode());
  const [userName, setUserName] = useState('');
  // Nếu vừa thoát phòng (startMediaOff=true) thì để sẵn tắt mic/cam, tránh bật lại webcam ngay lập tức
  const [isAudioEnabled, setIsAudioEnabled] = useState(!startMediaOff);
  const [isVideoEnabled, setIsVideoEnabled] = useState(!startMediaOff);
  // Theo dõi tab Lobby có đang hiển thị hay bị ẩn/thoát Chrome để tự nhả camera/micro
  const [isTabVisible, setIsTabVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );
  const [previewStream, setPreviewStream] = useState<MediaStream | null>(null);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [deviceError, setDeviceError] = useState<'permission' | 'busy' | 'generic' | null>(null);
  const { t } = useTranslation();

  const videoRef = useRef<HTMLVideoElement>(null);
  // Ref giữ stream preview mới nhất để dọn sạch track kể cả bên trong event listener pagehide
  const previewStreamRef = useRef<MediaStream | null>(null);
  const animFrameRef = useRef<number | null>(null);

  /**
   * Khi người dùng ẩn tab Lobby hoặc đóng trình duyệt:
   * lập tức tắt toàn bộ track preview để giải phóng camera/micro (đặc biệt trên điện thoại).
   */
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
    const savedName = localStorage.getItem('omnicam_user_name');
    if (savedName) {
      setUserName(savedName);
    } else {
      const defaultName = `${t('lobby.guestPrefix')}_${Math.floor(1000 + Math.random() * 9000)}`;
      setUserName(defaultName);
    }
  }, []);

  useEffect(() => {
    setUserName(prev => {
      const match = prev.match(/^(Khách|Guest)_(\d+)$/);
      return match ? `${t('lobby.guestPrefix')}_${match[2]}` : prev;
    });
  }, [t]);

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

    if (!isAudioEnabled) {
      setAudioLevel(0);
    }

    const setupPreview = async () => {
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach(t => t.stop());
        previewStreamRef.current = null;
      }
      setDeviceError(null);

      // Khi tab Lobby bị ẩn hoặc thoát Chrome -> giải phóng 100% camera/micro ngay
      if (!isTabVisible) {
        setPreviewStream(null);
        setAudioLevel(0);
        return;
      }

      if (isVideoEnabled || isAudioEnabled) {
        try {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: isVideoEnabled ? { width: { ideal: 1920 }, height: { ideal: 1080 } } : false,
              audio: isAudioEnabled
            });
          } catch (_) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: isVideoEnabled ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
              audio: isAudioEnabled
            });
          }

          if (cancelled) {
            stream.getTracks().forEach(t => t.stop());
            return;
          }

          previewStreamRef.current = stream;
          setPreviewStream(stream);

          if (isAudioEnabled && stream.getAudioTracks().length > 0) {
            const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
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
              setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));
              animFrameRef.current = requestAnimationFrame(updateMeter);
            };
            animFrameRef.current = requestAnimationFrame(updateMeter);
          }
        } catch (e: any) {
          console.warn('[Lobby] Camera/mic access error:', e);
          if (!cancelled) {
            if (e?.name === 'NotAllowedError' || e?.name === 'PermissionDeniedError') {
              setDeviceError('permission');
            } else if (e?.name === 'NotReadableError') {
              setDeviceError('busy');
            } else {
              setDeviceError('generic');
            }
          }
        }
      } else {
        setPreviewStream(null);
      }
    };

    setupPreview();

    return () => {
      cancelled = true;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (source) {
        try { source.disconnect(); } catch (_) {}
      }
      if (audioCtx && audioCtx.state !== 'closed') {
        try { audioCtx.close(); } catch (_) {}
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
    const finalName = userName.trim() || t('lobby.guestFallback');
    localStorage.setItem('omnicam_user_name', finalName);

    if (previewStream) {
      previewStream.getTracks().forEach(t => t.stop());
    }

    onJoinRoom(finalRoom, finalName, isAudioEnabled, isVideoEnabled);
  };

  const handleCreateNewRoom = () => {
    setRoomId(generateRandomRoomCode());
  };

  return (
    <div className="min-h-[100dvh] bg-canvas flex flex-col">
      {/* Top Bar */}
      <header className="h-16 px-4 sm:px-8 border-b border-line-subtle bg-surface shrink-0">
        <div className="max-w-6xl w-full h-full mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-accent flex items-center justify-center text-white">
              <Video className="w-4 h-4" strokeWidth={2} />
            </div>
            <span className="text-base font-semibold tracking-tight text-ink-primary">
              OmniCam
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="hidden sm:inline text-xs font-medium text-ink-secondary">
              {t('lobby.tagline')}
            </span>
            <LanguageSwitcher />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Left: Framed Preview Monitor */}
        <div className="lg:col-span-7 flex flex-col">
          <div className="rounded-2xl bg-surface p-2 border border-line-subtle shadow-card">
            <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-surface-subtle">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-contain bg-surface-video -scale-x-100 ${
                  !isVideoEnabled ? 'hidden' : 'block'
                }`}
              />

              {!isVideoEnabled && (
                <div className="w-full h-full flex flex-col items-center justify-center px-6 text-center bg-surface-subtle">
                  <div className="w-12 h-12 rounded-xl bg-surface border border-line-subtle flex items-center justify-center mb-3 text-ink-secondary">
                    <VideoOff className="w-5 h-5" strokeWidth={1.75} />
                  </div>
                  <p className="text-sm font-medium text-ink-primary">{t('lobby.cameraOff')}</p>
                  <p className="text-xs text-ink-secondary mt-1 max-w-xs">
                    {t('lobby.cameraOffHint')}
                  </p>
                </div>
              )}

              <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-white/90 border border-line-subtle text-xs font-medium text-ink-primary shadow-sm">
                {t('lobby.preview')}
              </div>
            </div>
          </div>

          {deviceError && (
            <div className="mt-3 flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>
                {deviceError === 'permission'
                  ? t('lobby.errorPermission')
                  : deviceError === 'busy'
                  ? t('lobby.errorBusy')
                  : t('lobby.errorGeneric')}
              </span>
            </div>
          )}

          {/* Device Control Strip */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setIsAudioEnabled(!isAudioEnabled)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium border transition-colors active:translate-y-[1px] ${
                  isAudioEnabled
                    ? 'bg-surface border-line-subtle text-ink-primary hover:bg-surface-muted shadow-sm'
                    : 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                }`}
              >
                {isAudioEnabled ? (
                  <Mic className="w-4 h-4 text-ink-secondary" strokeWidth={1.75} />
                ) : (
                  <MicOff className="w-4 h-4 text-red-600" strokeWidth={1.75} />
                )}
                <span>{isAudioEnabled ? t('lobby.micOn') : t('lobby.micOff')}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsVideoEnabled(!isVideoEnabled)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-medium border transition-colors active:translate-y-[1px] ${
                  isVideoEnabled
                    ? 'bg-surface border-line-subtle text-ink-primary hover:bg-surface-muted shadow-sm'
                    : 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                }`}
              >
                {isVideoEnabled ? (
                  <Video className="w-4 h-4 text-ink-secondary" strokeWidth={1.75} />
                ) : (
                  <VideoOff className="w-4 h-4 text-red-600" strokeWidth={1.75} />
                )}
                <span>{isVideoEnabled ? t('lobby.cameraOn') : t('lobby.cameraOff')}</span>
              </button>
            </div>

            {isAudioEnabled && (
              <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-surface border border-line-subtle text-xs text-ink-secondary shadow-sm">
                <span>{t('lobby.micLevel')}</span>
                <div className="w-24 h-1.5 rounded-full bg-surface-muted overflow-hidden">
                  <div
                    className="h-full bg-accent transition-all duration-75 rounded-full"
                    style={{ width: `${audioLevel}%` }}
                  />
                </div>
                <span className="font-mono text-[11px] tabular-nums text-ink-muted w-8 text-right">
                  {audioLevel}%
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Right: Clean White Join Card */}
        <div className="lg:col-span-5">
          <div className="p-7 sm:p-8 rounded-2xl bg-surface border border-line-subtle shadow-card">
            <h1 className="text-xl font-semibold tracking-tight text-ink-primary">
              {t('lobby.joinTitle')}
            </h1>
            <p className="text-sm text-ink-secondary mt-1.5 mb-6 leading-relaxed">
              {t('lobby.joinSubtitle')}
            </p>

            <form onSubmit={handleJoin} className="space-y-4">
              <div>
                <label
                  htmlFor="lobby-user-name"
                  className="block text-xs font-medium text-ink-primary mb-1.5"
                >
                  {t('lobby.displayName')}
                </label>
                <input
                  id="lobby-user-name"
                  type="text"
                  required
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder={t('lobby.displayNamePlaceholder')}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-surface-subtle border border-line-subtle text-sm text-ink-primary placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-accent focus:ring-2 focus:ring-accent/15 transition-colors"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="lobby-room-id"
                    className="block text-xs font-medium text-ink-primary"
                  >
                    {t('lobby.roomCode')}
                  </label>
                  <button
                    type="button"
                    onClick={handleCreateNewRoom}
                    className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors"
                  >
                    <RefreshCw className="w-3 h-3" strokeWidth={1.75} />
                    <span>{t('lobby.newRoomCode')}</span>
                  </button>
                </div>
                <input
                  id="lobby-room-id"
                  type="text"
                  required
                  value={roomId}
                  onChange={(e) => setRoomId(e.target.value)}
                  placeholder="meet-123-456"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-surface-subtle border border-line-subtle text-sm font-mono text-ink-primary placeholder:text-ink-muted focus:outline-none focus:bg-surface focus:border-accent focus:ring-2 focus:ring-accent/15 transition-colors"
                />
              </div>

              <button
                type="submit"
                className="w-full py-3 px-4 rounded-xl bg-accent hover:bg-accent-hover active:translate-y-[1px] text-white font-medium text-sm transition-colors mt-2 shadow-sm"
              >
                {t('lobby.joinRoom')}
              </button>
            </form>

            <p className="mt-5 pt-4 border-t border-line-subtle text-xs text-ink-muted leading-relaxed">
              {t('lobby.afterJoinHint')}
            </p>
          </div>
        </div>
      </main>
    </div>
  );
};
