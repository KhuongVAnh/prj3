/**
 * ============================================================================
 * MODULE: CLIENT HOOKS - QUẢN LÝ MEDIA CỤC BỘ ĐA CAMERA (useLocalMedia)
 * ============================================================================
 * Quản lý toàn bộ thiết bị phần cứng và luồng media phát đi từ máy cục bộ:
 *  1. Micro (Audio)      : Xin quyền mic lọc tạp âm, mute/unmute tức thời, đồng bộ lên PC & server.
 *  2. Đa Camera (Video)  : Quét webcam, bật nhiều camera vật lý (fallback 6 tầng USB 2.0),
 *                          bật chia sẻ màn hình, gỡ track sạch sẽ khi tắt.
 *  3. Chất lượng động    : Tự động điều chỉnh độ phân giải/FPS/bitrate từng camera theo tín hiệu
 *                          Ghim tiêu điểm (Spotlight Pin) từ phía người xem:
 *                          - 'high': 1080p @ 30fps, 3.5 Mbps (camera đang được ghim)
 *                          - 'grid': 720p  @ 24fps, 1.2 Mbps (chế độ lưới mặc định, chống nóng máy)
 *                          - 'low' : 360p  @ 15fps, 300 kbps (camera phụ khi ô khác đang ghim)
 */

import { useState, useRef, useCallback, MutableRefObject } from 'react';
import { Socket } from 'socket.io-client';
import { CameraMeta, CameraSource, VideoQualityMode } from '../types';
import { acquirePhysicalCameraStream } from '../utils/webrtcHelpers';

interface UseLocalMediaParams {
  pcRef: MutableRefObject<RTCPeerConnection | null>;
  socketRef: MutableRefObject<Socket | null>;
  remotePinnedCameraIdRef: MutableRefObject<string | null>;
  initialAudio: boolean;
}

export function useLocalMedia({
  pcRef,
  socketRef,
  remotePinnedCameraIdRef,
  initialAudio
}: UseLocalMediaParams) {
  // State giao diện cho micro, danh sách camera đang phát, webcam quét được và chất lượng từng cam
  const [localAudioStream, setLocalAudioStream] = useState<MediaStream | null>(null);
  const [isMuted, setIsMuted] = useState<boolean>(!initialAudio);
  const [localCameras, setLocalCameras] = useState<CameraSource[]>([]);
  const [availableVideoDevices, setAvailableVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [localQualityModes, setLocalQualityModes] = useState<Record<string, VideoQualityMode>>({});

  // Refs đồng bộ giúp các callback bất đồng bộ (WebRTC/Socket) luôn đọc được dữ liệu mới nhất
  // mà không gây re-render React không cần thiết
  const localCamerasRef = useRef<CameraSource[]>([]);
  const localAudioStreamRef = useRef<MediaStream | null>(null);
  const localAudioTrackRef = useRef<MediaStreamTrack | null>(null);
  const audioSenderRef = useRef<RTCRtpSender | null>(null); // Bộ phát audio hiện tại trong RTCPeerConnection
  const isMutedRef = useRef<boolean>(!initialAudio);
  const audioInitPromiseRef = useRef<Promise<MediaStream | null> | null>(null); // Chống gọi getUserMedia audio trùng lặp
  const cameraSendersRef = useRef<Map<string, RTCRtpSender>>(new Map()); // Map cameraId -> RTCRtpSender video

  /**
   * Quét toàn bộ thiết bị đầu vào video (webcam tích hợp + webcam USB cắm ngoài)
   */
  const refreshDevices = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter(d => d.kind === 'videoinput');
      setAvailableVideoDevices(videoDevices);
      return videoDevices;
    } catch (err) {
      console.warn('[Devices] Lỗi khi quét danh sách thiết bị camera:', err);
      return [];
    }
  }, []);

  /**
   * Đóng gói metadata (cameraId, trackId, streamId, nhãn tên, loại camera) của các camera đang bật
   * để gửi kèm trong SDP Offer/Answer và sự kiện `camera-state-update`.
   */
  const getLocalCamerasMeta = useCallback((): CameraMeta[] => {
    return localCamerasRef.current.map(cam => {
      const track = cam.stream.getVideoTracks()[0];
      return {
        cameraId: cam.id,
        trackId: track ? track.id : '',
        streamId: cam.stream.id,
        label: cam.label,
        type: cam.type
      };
    });
  }, []);

  /**
   * Phát danh sách metadata camera cục bộ sang đối phương qua Socket.IO
   */
  const broadcastCameraState = useCallback(() => {
    if (!socketRef.current) return;
    socketRef.current.emit('camera-state-update', { cameras: getLocalCamerasMeta() });
  }, [getLocalCamerasMeta, socketRef]);

  /**
   * Khởi tạo luồng Microphone với chống vọng (echoCancellation), lọc ồn (noiseSuppression)
   * và tự động cân bằng âm lượng (autoGainControl).
   * - Nếu đang có lời gọi initAudio dở dang -> dùng chung Promise để tránh mở 2 stream mic cùng lúc.
   * - Nếu RTCPeerConnection đã sẵn sàng -> thay thế (replaceTrack) hoặc gắn mới (addTrack) ngay lập tức.
   */
  const initAudio = useCallback(async () => {
    if (audioInitPromiseRef.current) {
      return audioInitPromiseRef.current;
    }

    const promise = (async () => {
      try {
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          },
          video: false
        });

        // Nếu người dùng đã rời phòng trong lúc chờ cấp quyền micro -> dừng ngay tránh rò rỉ mic
        if (!socketRef.current) {
          audioStream.getTracks().forEach(t => t.stop());
          return null;
        }

        // Giải phóng stream/track micro cũ trước khi gán luồng mới
        if (localAudioStreamRef.current) {
          localAudioStreamRef.current.getAudioTracks().forEach(t => t.stop());
        }
        if (localAudioTrackRef.current && localAudioTrackRef.current.readyState !== 'ended') {
          localAudioTrackRef.current.stop();
        }

        const track = audioStream.getAudioTracks()[0] || null;
        if (track) {
          track.enabled = !isMutedRef.current;
        }

        localAudioStreamRef.current = audioStream;
        localAudioTrackRef.current = track;
        setLocalAudioStream(audioStream);

        // Nạp hoặc thay thế track audio trên RTCPeerConnection hiện tại
        const pc = pcRef.current;
        if (pc && pc.signalingState !== 'closed' && track) {
          const existingSender =
            audioSenderRef.current && pc.getSenders().includes(audioSenderRef.current)
              ? audioSenderRef.current
              : pc.getSenders().find(s => s.track?.kind === 'audio') || null;

          if (existingSender) {
            await existingSender.replaceTrack(track);
            audioSenderRef.current = existingSender;
          } else {
            audioSenderRef.current = pc.addTrack(track, audioStream);
          }
        }
        return audioStream;
      } catch (err) {
        console.warn('[Audio] Không thể lấy quyền truy cập micro:', err);
        if (!localAudioTrackRef.current) {
          isMutedRef.current = true;
          setIsMuted(true);
        }
        return null;
      } finally {
        audioInitPromiseRef.current = null;
      }
    })();

    audioInitPromiseRef.current = promise;
    return promise;
  }, [pcRef, socketRef]);

  /**
   * Đồng bộ thuộc tính `track.enabled` cho toàn bộ audio track cục bộ và RTCRtpSender đang gắn trong PC
   */
  const syncAudioTracksEnabled = useCallback(
    (enabled: boolean) => {
      if (localAudioTrackRef.current) {
        localAudioTrackRef.current.enabled = enabled;
      }
      if (localAudioStreamRef.current) {
        localAudioStreamRef.current.getAudioTracks().forEach(t => {
          t.enabled = enabled;
        });
      }
      if (audioSenderRef.current?.track) {
        audioSenderRef.current.track.enabled = enabled;
      }
      if (pcRef.current && pcRef.current.signalingState !== 'closed') {
        pcRef.current.getSenders().forEach(sender => {
          if (sender.track && sender.track.kind === 'audio') {
            sender.track.enabled = enabled;
          }
        });
      }
    },
    [pcRef]
  );

  /**
   * Bật/Tắt Micro (Mute/Unmute) và phát tín hiệu trạng thái mic sang đối phương.
   * Hỗ trợ cả trường hợp người dùng vào phòng với mic tắt từ Lobby (chưa xin quyền mic),
   * sau đó bấm bật mic lần đầu -> tự động gọi `initAudio()`.
   */
  const toggleMute = useCallback(async () => {
    const nextMuted = !isMutedRef.current;
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);

    syncAudioTracksEnabled(!nextMuted);

    // Bấm BẬT mic nhưng chưa có track sống -> xin lại quyền micro
    if (!nextMuted && (!localAudioTrackRef.current || localAudioTrackRef.current.readyState === 'ended')) {
      const stream = await initAudio();
      if (!stream || !localAudioTrackRef.current) {
        isMutedRef.current = true;
        setIsMuted(true);
        socketRef.current?.emit('mic-state-update', { isMuted: true });
        return;
      }
      syncAudioTracksEnabled(!isMutedRef.current);
    }

    if (socketRef.current) {
      socketRef.current.emit('mic-state-update', { isMuted: isMutedRef.current });
    }
  }, [initAudio, socketRef, syncAudioTracksEnabled]);

  /**
   * Áp dụng cấu hình mã hóa (scaleResolutionDownBy, maxBitrate, maxFramerate) cho 1 RTCRtpSender video:
   *  - 'high': giữ nguyên 1080p, 30fps, 3.5 Mbps (ưu tiên độ nét khi được ghim tiêu điểm).
   *  - 'grid': hạ về ~720p, 24fps, 1.2 Mbps (chế độ lưới cân bằng, chống nóng CPU/GPU).
   *  - 'low' : hạ về ~360p, 15fps, 300 kbps (ô nhỏ phụ khi một camera khác đang được ghim).
   */
  const applyEncodingQuality = useCallback(async (cameraId: string, mode: VideoQualityMode) => {
    const sender = cameraSendersRef.current.get(cameraId);
    if (!sender) return;

    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }

      const trackHeight = sender.track?.getSettings?.().height || 0;

      if (mode === 'high') {
        params.encodings[0].scaleResolutionDownBy = 1.0;
        params.encodings[0].maxBitrate = 3_500_000;
        params.encodings[0].maxFramerate = 30;
        params.degradationPreference = 'maintain-resolution';
      } else if (mode === 'grid') {
        const gridScale = trackHeight > 720 ? Math.max(1.0, trackHeight / 720) : 1.0;
        params.encodings[0].scaleResolutionDownBy = Number(gridScale.toFixed(2));
        params.encodings[0].maxBitrate = 1_200_000;
        params.encodings[0].maxFramerate = 24;
        params.degradationPreference = 'balanced';
      } else {
        const lowScale = trackHeight > 360 ? Math.max(2.0, trackHeight / 360) : 2.0;
        params.encodings[0].scaleResolutionDownBy = Number(lowScale.toFixed(2));
        params.encodings[0].maxBitrate = 300_000;
        params.encodings[0].maxFramerate = 15;
        params.degradationPreference = 'maintain-framerate';
      }

      await sender.setParameters(params);
      setLocalQualityModes(prev => ({ ...prev, [cameraId]: mode }));
      console.log(`[WebRTC Quality] Đã áp dụng chất lượng [${mode.toUpperCase()}] cho camera ${cameraId}`);
    } catch (err) {
      console.warn(`[WebRTC Quality] Lỗi khi đổi thông số chất lượng camera ${cameraId}:`, err);
    }
  }, []);

  /**
   * Bật một camera vật lý mới (webcam tích hợp hoặc webcam USB):
   *  1. Gọi `acquirePhysicalCameraStream` (fallback 6 tầng chống nghẽn USB 2.0).
   *  2. Kiểm tra chống trùng camera đã bật để tránh khóa phần cứng.
   *  3. Lưu vào `localCamerasRef` TRƯỚC khi `pc.addTrack` để `onnegotiationneeded` có sẵn metadata.
   *  4. Áp dụng chất lượng phát phù hợp với trạng thái ghim hiện tại của đối phương.
   */
  const addPhysicalCamera = useCallback(
    async (deviceId?: string, customLabel?: string) => {
      try {
        const stream = await acquirePhysicalCameraStream(deviceId, localCamerasRef.current);

        // Nếu đã rời phòng trong lúc chờ getUserMedia trả về -> tắt camera ngay
        if (!socketRef.current) {
          stream.getTracks().forEach(t => t.stop());
          return null;
        }

        const track = stream.getVideoTracks()[0];
        const settingsDeviceId = track.getSettings().deviceId;
        const targetDeviceId = deviceId || settingsDeviceId || `cam-${Date.now()}`;
        const cameraId = `physical-${targetDeviceId}`;

        // Tránh mở trùng 1 camera đã đang chạy
        const exists = localCamerasRef.current.find(
          c =>
            c.id === cameraId ||
            (deviceId && c.deviceId === deviceId) ||
            (settingsDeviceId && c.deviceId === settingsDeviceId)
        );

        if (exists) {
          console.log(`[Camera] Camera ${cameraId} đã đang hoạt động.`);
          stream.getTracks().forEach(t => t.stop());
          return exists;
        }

        const label = customLabel || track.label || `Camera ${localCamerasRef.current.length + 1}`;
        const newCam: CameraSource = {
          id: cameraId,
          deviceId: targetDeviceId,
          label,
          type: 'physical',
          stream,
          active: true
        };

        // Cập nhật ref TRƯỚC khi addTrack để Offer phát sinh mang theo đúng metadata camera mới
        localCamerasRef.current = [...localCamerasRef.current, newCam];
        setLocalCameras(localCamerasRef.current);

        if (pcRef.current && pcRef.current.signalingState !== 'closed') {
          const sender = pcRef.current.addTrack(track, stream);
          cameraSendersRef.current.set(cameraId, sender);
          const initialQuality: VideoQualityMode = !remotePinnedCameraIdRef.current
            ? 'grid'
            : remotePinnedCameraIdRef.current === cameraId
            ? 'high'
            : 'low';
          applyEncodingQuality(cameraId, initialQuality);
        }

        refreshDevices();
        broadcastCameraState();
        return newCam;
      } catch (err) {
        console.error('[Camera] Không thể thêm camera vật lý:', err);
        throw err;
      }
    },
    [applyEncodingQuality, broadcastCameraState, pcRef, refreshDevices, remotePinnedCameraIdRef, socketRef]
  );

  /**
   * Tắt một camera (vật lý hoặc chia sẻ màn hình):
   *  1. Dừng track phần cứng để tắt đèn báo webcam.
   *  2. Xóa khỏi danh sách hiển thị cục bộ.
   *  3. Gỡ RTCRtpSender khỏi RTCPeerConnection (kích hoạt tái đàm phán để đối phương ẩn ô video).
   *  4. Phát cập nhật danh sách camera mới sang đối phương.
   */
  const removeCamera = useCallback(
    (cameraId: string) => {
      const target = localCamerasRef.current.find(c => c.id === cameraId);
      if (target) {
        target.stream.getTracks().forEach(t => t.stop());
      }

      localCamerasRef.current = localCamerasRef.current.filter(c => c.id !== cameraId);
      setLocalCameras(localCamerasRef.current);

      if (pcRef.current) {
        const sender = cameraSendersRef.current.get(cameraId);
        if (sender) {
          try {
            pcRef.current.removeTrack(sender);
          } catch (e) {
            console.warn('[WebRTC] Lỗi khi gỡ track sender:', e);
          }
          cameraSendersRef.current.delete(cameraId);
          setLocalQualityModes(prev => {
            const next = { ...prev };
            delete next[cameraId];
            return next;
          });
        }
      }

      broadcastCameraState();
    },
    [broadcastCameraState, pcRef]
  );

  /**
   * Bật chia sẻ màn hình (`getDisplayMedia`) như một luồng camera phụ trong phòng.
   * Tự động lắng nghe `track.onended` để gỡ camera khi người dùng bấm "Stop sharing" trên trình duyệt.
   */
  const addScreenShare = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });

      if (!socketRef.current) {
        stream.getTracks().forEach(t => t.stop());
        return null;
      }

      const track = stream.getVideoTracks()[0];
      const cameraId = `screen-${Date.now()}`;

      const newCam: CameraSource = {
        id: cameraId,
        label: 'Shared Screen',
        type: 'screen',
        stream,
        active: true
      };

      // Tự động dọn dẹp khi người dùng nhấn "Dừng chia sẻ" trên thanh hệ điều hành
      track.onended = () => {
        removeCamera(cameraId);
      };

      localCamerasRef.current = [...localCamerasRef.current, newCam];
      setLocalCameras(localCamerasRef.current);

      if (pcRef.current && pcRef.current.signalingState !== 'closed') {
        const sender = pcRef.current.addTrack(track, stream);
        cameraSendersRef.current.set(cameraId, sender);
        const initialQuality: VideoQualityMode = !remotePinnedCameraIdRef.current
          ? 'grid'
          : remotePinnedCameraIdRef.current === cameraId
          ? 'high'
          : 'low';
        applyEncodingQuality(cameraId, initialQuality);
      }

      broadcastCameraState();
      return newCam;
    } catch (err) {
      console.warn('[ScreenShare] Người dùng hủy hoặc chia sẻ màn hình thất bại:', err);
      return null;
    }
  }, [applyEncodingQuality, broadcastCameraState, pcRef, remotePinnedCameraIdRef, removeCamera, socketRef]);

  /**
   * Bật/Tắt nhanh một camera theo `cameraId` (nếu đang bật thì gỡ, chưa bật thì mở lại)
   */
  const toggleCamera = useCallback(
    async (cameraId: string) => {
      const exists = localCamerasRef.current.find(c => c.id === cameraId);
      if (exists) {
        removeCamera(cameraId);
      } else if (cameraId.startsWith('physical-')) {
        const devId = cameraId.replace('physical-', '');
        await addPhysicalCamera(devId);
      }
    },
    [addPhysicalCamera, removeCamera]
  );

  /**
   * Xử lý tín hiệu Ghim tiêu điểm từ phía đối phương (`peer-pin-updated`):
   *  - Đối phương bỏ ghim (`null`)   : Tất cả camera cục bộ về 'grid' (720p).
   *  - Đối phương ghim 1 cam của mình: Cam đó lên 'high' (1080p), các cam còn lại xuống 'low' (360p).
   *  - Đối phương ghim cam của chính họ: Tất cả cam của mình hạ xuống 'low' (360p) để tiết kiệm băng thông.
   */
  const handleRemotePinUpdate = useCallback(
    (pinnedCameraId: string | null) => {
      remotePinnedCameraIdRef.current = pinnedCameraId;
      console.log(`[WebRTC Quality] Đối phương cập nhật ghim camera: ${pinnedCameraId}`);

      localCamerasRef.current.forEach(cam => {
        if (!pinnedCameraId) {
          applyEncodingQuality(cam.id, 'grid');
        } else if (cam.id === pinnedCameraId) {
          applyEncodingQuality(cam.id, 'high');
        } else {
          applyEncodingQuality(cam.id, 'low');
        }
      });
    },
    [applyEncodingQuality, remotePinnedCameraIdRef]
  );

  /**
   * Xóa trạng thái hiển thị chất lượng khi đối phương rời phòng
   */
  const resetLocalQualityModes = useCallback(() => {
    setLocalQualityModes({});
  }, []);

  /**
   * Dừng toàn bộ webcam, chia sẻ màn hình và micro cục bộ khi rời phòng / đóng tab
   * để tắt hoàn toàn đèn báo phần cứng và giải phóng tài nguyên hệ điều hành.
   */
  const stopAllLocalMedia = useCallback(() => {
    localCamerasRef.current.forEach(cam => cam.stream.getTracks().forEach(t => t.stop()));
    localCamerasRef.current = [];
    cameraSendersRef.current.clear();
    audioSenderRef.current = null;
    audioInitPromiseRef.current = null;

    if (localAudioStreamRef.current) {
      localAudioStreamRef.current.getTracks().forEach(t => t.stop());
      localAudioStreamRef.current = null;
    }
    if (localAudioTrackRef.current) {
      try {
        localAudioTrackRef.current.stop();
      } catch (_) {}
      localAudioTrackRef.current = null;
    }
  }, []);

  return {
    localAudioStream,
    isMuted,
    localCameras,
    availableVideoDevices,
    localQualityModes,
    localCamerasRef,
    localAudioStreamRef,
    localAudioTrackRef,
    audioSenderRef,
    isMutedRef,
    cameraSendersRef,
    refreshDevices,
    getLocalCamerasMeta,
    broadcastCameraState,
    initAudio,
    toggleMute,
    applyEncodingQuality,
    addPhysicalCamera,
    addScreenShare,
    removeCamera,
    toggleCamera,
    handleRemotePinUpdate,
    resetLocalQualityModes,
    stopAllLocalMedia
  };
}
