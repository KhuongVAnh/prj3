/**
 * ============================================================================
 * MODULE: CLIENT HOOKS - QUẢN LÝ MEDIA CỤC BỘ ĐA CAMERA (useLocalMedia)
 * ============================================================================
 */

import { useState, useRef, useCallback, MutableRefObject } from 'react';
import { Socket } from 'socket.io-client';
import { CameraMeta, CameraSource, VideoQualityMode } from '../../../types';
import { acquirePhysicalCameraStream } from '../utils/webrtcHelpers';

interface UseLocalMediaParams {
  pcRef: MutableRefObject<RTCPeerConnection | null>;
  socketRef: MutableRefObject<Socket | null>;
  remotePinnedCameraIdRef: MutableRefObject<string | null>;
  isMultiCamLockedByOtherRef: MutableRefObject<boolean>;
  initialAudio: boolean;
}

export function useLocalMedia({
  pcRef,
  socketRef,
  remotePinnedCameraIdRef,
  isMultiCamLockedByOtherRef,
  initialAudio
}: UseLocalMediaParams) {
  const [localAudioStream, setLocalAudioStream] = useState<MediaStream | null>(null);
  const [isMuted, setIsMuted] = useState<boolean>(!initialAudio);
  const [localCameras, setLocalCameras] = useState<CameraSource[]>([]);
  const [availableVideoDevices, setAvailableVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [localQualityModes, setLocalQualityModes] = useState<Record<string, VideoQualityMode>>({});

  const localCamerasRef = useRef<CameraSource[]>([]);
  const localAudioStreamRef = useRef<MediaStream | null>(null);
  const localAudioTrackRef = useRef<MediaStreamTrack | null>(null);
  const audioSenderRef = useRef<RTCRtpSender | null>(null);
  const isMutedRef = useRef<boolean>(!initialAudio);
  const audioInitPromiseRef = useRef<Promise<MediaStream | null> | null>(null);
  const cameraSendersRef = useRef<Map<string, RTCRtpSender>>(new Map());

  const refreshDevices = useCallback(async () => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter(d => d.kind === 'videoinput');
      setAvailableVideoDevices(videoDevices);
      return videoDevices;
    } catch (err) {
      console.warn('[MultiView Devices] Failed to enumerate video devices:', err);
      return [];
    }
  }, []);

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

  const broadcastCameraState = useCallback(() => {
    if (!socketRef.current) return;
    socketRef.current.emit('camera-state-update', { cameras: getLocalCamerasMeta() });
  }, [getLocalCamerasMeta, socketRef]);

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

        if (!socketRef.current) {
          audioStream.getTracks().forEach(t => t.stop());
          return null;
        }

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
        console.warn('[MultiView Audio] Failed to acquire microphone access:', err);
        if (!localAudioTrackRef.current) {
          isMutedRef.current = true;
          setIsMuted(true);
          socketRef.current?.emit('mic-state-update', { isMuted: true });
        }
        return null;
      } finally {
        audioInitPromiseRef.current = null;
      }
    })();

    audioInitPromiseRef.current = promise;
    return promise;
  }, [pcRef, socketRef]);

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

  const toggleMute = useCallback(async () => {
    const nextMuted = !isMutedRef.current;
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);

    syncAudioTracksEnabled(!nextMuted);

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
   * Tính chất lượng mã hóa mục tiêu cho từng camera cục bộ theo trạng thái hiển thị phía đối phương:
   * - 'high' (1080p @ 30fps, 3.5 Mbps): khi luồng này đang được đối phương ghim tiêu điểm.
   * - 'grid' (720p  @ 24fps, 1.2 Mbps): khi ở lưới chính (vd 2x2 hoặc 1-1 không ghim).
   * - 'low'  (240p  @ 15fps, 220 kbps): khi nằm trong cột scroll phải (hoặc cột đơn góc phải của người 1-Cam).
   */
  const resolveTargetQuality = useCallback(
    (cam: CameraSource): VideoQualityMode => {
      const remotePinned = remotePinnedCameraIdRef.current;
      if (remotePinned) {
        return cam.id === remotePinned ? 'high' : 'low';
      }
      if (isMultiCamLockedByOtherRef.current && cam.type === 'physical') {
        return 'low';
      }
      return 'grid';
    },
    [isMultiCamLockedByOtherRef, remotePinnedCameraIdRef]
  );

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
        // Right scroll / thumbnail column: 240p @ 15fps, 220 kbps
        const lowScale = trackHeight > 240 ? Math.max(1.0, trackHeight / 240) : trackHeight === 0 ? 3.0 : 1.0;
        params.encodings[0].scaleResolutionDownBy = Number(lowScale.toFixed(2));
        params.encodings[0].maxBitrate = 220_000;
        params.encodings[0].maxFramerate = 15;
        params.degradationPreference = 'maintain-framerate';
      }

      await sender.setParameters(params);
      setLocalQualityModes(prev => ({ ...prev, [cameraId]: mode }));
      console.log(
        `[MultiView Quality] Applied [${mode.toUpperCase()}] (scale=${params.encodings[0].scaleResolutionDownBy}x, maxBitrate=${params.encodings[0].maxBitrate}) to ${cameraId}`
      );
    } catch (err) {
      console.warn(`[MultiView Quality] Failed to update encoding for ${cameraId}:`, err);
    }
  }, []);

  const reapplyAllLocalQualities = useCallback(() => {
    localCamerasRef.current.forEach(cam => {
      applyEncodingQuality(cam.id, resolveTargetQuality(cam));
    });
  }, [applyEncodingQuality, resolveTargetQuality]);

  const addPhysicalCamera = useCallback(
    async (deviceId?: string, customLabel?: string) => {
      try {
        const stream = await acquirePhysicalCameraStream(deviceId, localCamerasRef.current);

        if (!socketRef.current) {
          stream.getTracks().forEach(t => t.stop());
          return null;
        }

        const track = stream.getVideoTracks()[0];
        const settingsDeviceId = track.getSettings().deviceId;
        const targetDeviceId = deviceId || settingsDeviceId || `cam-${Date.now()}`;
        const cameraId = `physical-${targetDeviceId}`;

        const exists = localCamerasRef.current.find(
          c =>
            c.id === cameraId ||
            (deviceId && c.deviceId === deviceId) ||
            (settingsDeviceId && c.deviceId === settingsDeviceId)
        );

        if (exists) {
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

        track.onended = () => {
          removeCamera(cameraId);
        };

        localCamerasRef.current = [...localCamerasRef.current, newCam];
        setLocalCameras(localCamerasRef.current);

        if (pcRef.current && pcRef.current.signalingState !== 'closed') {
          const sender = pcRef.current.addTrack(track, stream);
          cameraSendersRef.current.set(cameraId, sender);
          applyEncodingQuality(cameraId, resolveTargetQuality(newCam));
        }

        refreshDevices();
        broadcastCameraState();
        return newCam;
      } catch (err) {
        console.error('[MultiView Camera] Failed to add physical camera:', err);
        throw err;
      }
    },
    [applyEncodingQuality, broadcastCameraState, pcRef, refreshDevices, resolveTargetQuality, socketRef]
  );

  const removeCamera = useCallback(
    (cameraId: string) => {
      const target = localCamerasRef.current.find(c => c.id === cameraId);
      const hasSender = cameraSendersRef.current.has(cameraId);
      if (!target && !hasSender) {
        return;
      }

      if (target) {
        target.stream.getTracks().forEach(t => {
          t.onended = null;
          t.stop();
        });
      }

      localCamerasRef.current = localCamerasRef.current.filter(c => c.id !== cameraId);
      setLocalCameras(localCamerasRef.current);

      if (pcRef.current) {
        const sender = cameraSendersRef.current.get(cameraId);
        if (sender) {
          try {
            pcRef.current.removeTrack(sender);
          } catch (e) {
            console.warn('[MultiView WebRTC] Failed to remove track sender:', e);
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

      track.onended = () => {
        removeCamera(cameraId);
      };

      localCamerasRef.current = [...localCamerasRef.current, newCam];
      setLocalCameras(localCamerasRef.current);

      if (pcRef.current && pcRef.current.signalingState !== 'closed') {
        const sender = pcRef.current.addTrack(track, stream);
        cameraSendersRef.current.set(cameraId, sender);
        applyEncodingQuality(cameraId, resolveTargetQuality(newCam));
      }

      broadcastCameraState();
      return newCam;
    } catch (err) {
      console.warn('[MultiView ScreenShare] Cancelled or failed:', err);
      return null;
    }
  }, [applyEncodingQuality, broadcastCameraState, pcRef, removeCamera, resolveTargetQuality, socketRef]);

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

  const handleRemotePinUpdate = useCallback(
    (pinnedCameraId: string | null) => {
      remotePinnedCameraIdRef.current = pinnedCameraId;
      console.log(`[MultiView Quality] Peer pin updated: ${pinnedCameraId}`);
      reapplyAllLocalQualities();
    },
    [reapplyAllLocalQualities, remotePinnedCameraIdRef]
  );

  const resetLocalQualityModes = useCallback(() => {
    setLocalQualityModes({});
  }, []);

  const stopAllLocalMedia = useCallback(() => {
    localCamerasRef.current.forEach(cam =>
      cam.stream.getTracks().forEach(t => {
        t.onended = null;
        t.stop();
      })
    );
    localCamerasRef.current = [];
    setLocalCameras([]);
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
    resolveTargetQuality,
    reapplyAllLocalQualities,
    addPhysicalCamera,
    addScreenShare,
    removeCamera,
    toggleCamera,
    handleRemotePinUpdate,
    resetLocalQualityModes,
    stopAllLocalMedia
  };
}
