/**
 * ============================================================================
 * MODULE: CLIENT UTILS - CÁC HÀM TIỆN ÍCH THUẦN TÚY CHO WEBRTC & MEDIA
 * ============================================================================
 */

import { CameraMeta, CameraSource, RemoteCameraStream, WebRTCStats } from '../../../types';

export type RelayStage = 'all' | 'relay-tls' | 'relay-all';

export function buildRelayConfig(
  allServers: RTCIceServer[],
  stage: 'relay-tls' | 'relay-all'
): RTCConfiguration {
  const filterByRegex = (predicate: (url: string) => boolean): RTCIceServer[] =>
    allServers
      .map(entry => {
        const urls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
        const matched = urls.filter(u => typeof u === 'string' && predicate(u.trim()));
        if (matched.length === 0) return null;
        return { ...entry, urls: matched.length === 1 ? matched[0] : matched };
      })
      .filter(Boolean) as RTCIceServer[];

  let selectedServers: RTCIceServer[];
  if (stage === 'relay-tls') {
    const tlsTurn = filterByRegex(u => /^turns:/i.test(u));
    const tcpTurn = filterByRegex(u => /^turn:/i.test(u) && /transport=tcp/i.test(u));
    const anyTurn = filterByRegex(u => /^turns?:/i.test(u));
    selectedServers =
      tlsTurn.length > 0
        ? tlsTurn
        : tcpTurn.length > 0
        ? tcpTurn
        : anyTurn.length > 0
        ? anyTurn
        : allServers;
  } else {
    const anyTurn = filterByRegex(u => /^turns?:/i.test(u));
    selectedServers = anyTurn.length > 0 ? anyTurn : allServers;
  }

  return {
    iceServers: selectedServers,
    iceCandidatePoolSize: 4,
    iceTransportPolicy: 'relay'
  };
}

export function closePeerConnectionCleanly(
  pc: RTCPeerConnection | null,
  stopLocalSenderTracks: boolean = false
): void {
  if (!pc) return;
  try {
    pc.onicecandidate = null;
    pc.onicecandidateerror = null;
    pc.onnegotiationneeded = null;
    pc.onsignalingstatechange = null;
    pc.ontrack = null;
    pc.oniceconnectionstatechange = null;
    pc.onconnectionstatechange = null;

    pc.getReceivers().forEach(receiver => {
      try {
        receiver.track?.stop();
      } catch (_) {}
    });
    if (stopLocalSenderTracks) {
      pc.getSenders().forEach(sender => {
        try {
          sender.track?.stop();
        } catch (_) {}
      });
    }
    pc.close();
  } catch (_) {}
}

export function hasUnnegotiatedSender(pc: RTCPeerConnection): boolean {
  return pc.getTransceivers().some(t => {
    if (!t.sender.track || t.sender.track.readyState !== 'live') return false;
    if (t.mid === null) return true;
    return (
      (t.direction === 'sendrecv' || t.direction === 'sendonly') &&
      t.currentDirection !== 'sendrecv' &&
      t.currentDirection !== 'sendonly'
    );
  });
}

export function reconcileRemoteCameras(
  prev: RemoteCameraStream[],
  cameras: CameraMeta[]
): RemoteCameraStream[] {
  if (cameras.length === 0) return [];

  const activeStreamIds = new Set(cameras.map(c => c.streamId).filter(Boolean));
  const activeTrackIds = new Set(cameras.map(c => c.trackId).filter(Boolean));
  const activeCameraIds = new Set(cameras.map(c => c.cameraId).filter(Boolean));

  const liveTracks = prev.filter(rc => {
    const track = rc.stream.getVideoTracks()[0];
    return !track || track.readyState !== 'ended';
  });

  const kept =
    liveTracks.length > cameras.length
      ? (() => {
          const matched = liveTracks.filter(
            rc =>
              activeTrackIds.has(rc.id) ||
              activeStreamIds.has(rc.stream.id) ||
              activeCameraIds.has(rc.cameraId)
          );
          return matched.length > 0 ? matched.slice(0, cameras.length) : liveTracks.slice(0, cameras.length);
        })()
      : liveTracks;

  const usedMetaIndices = new Set<number>();
  const matchedMetaByIndex: Array<CameraMeta | undefined> = kept.map(rc => {
    const idx = cameras.findIndex(
      (m, i) =>
        !usedMetaIndices.has(i) &&
        ((m.trackId && m.trackId === rc.id) ||
          (m.streamId && m.streamId === rc.stream.id) ||
          (m.cameraId && m.cameraId === rc.cameraId))
    );
    if (idx !== -1) {
      usedMetaIndices.add(idx);
      return cameras[idx];
    }
    return undefined;
  });

  return kept.map((rc, i) => {
    let matched = matchedMetaByIndex[i];
    if (!matched) {
      const fallbackIdx = cameras.findIndex((_, idx) => !usedMetaIndices.has(idx));
      if (fallbackIdx !== -1) {
        usedMetaIndices.add(fallbackIdx);
        matched = cameras[fallbackIdx];
      }
    }

    if (matched) {
      return {
        ...rc,
        cameraId: matched.cameraId,
        label: matched.label,
        type: matched.type
      };
    }
    return rc;
  });
}

export async function collectWebRTCStats(pc: RTCPeerConnection): Promise<WebRTCStats> {
  const statsReport = await pc.getStats();
  let rtt = 0;
  let packetsLost = 0;
  const videoBitrate = 0;
  let fps = 0;
  let resolution = '';
  const audioBitrate = 0;
  let selectedPairId: string | undefined;
  let candidateType: string | undefined;
  let candidateProtocol: string | undefined;
  let dtlsState: string | undefined;

  const localCandidates = new Map<
    string,
    { type: string; protocol?: string; relayProtocol?: string }
  >();
  const candidatePairs = new Map<string, any>();

  statsReport.forEach(report => {
    if (report.type === 'transport') {
      if (report.selectedCandidatePairId) {
        selectedPairId = report.selectedCandidatePairId;
      }
      if (report.dtlsState) {
        dtlsState = report.dtlsState;
      }
    }
    if (report.type === 'local-candidate' && report.candidateType) {
      localCandidates.set(report.id, {
        type: report.candidateType,
        protocol: report.protocol,
        relayProtocol: report.relayProtocol
      });
    }
    if (report.type === 'candidate-pair') {
      candidatePairs.set(report.id, report);
      if (report.currentRoundTripTime && (report.nominated || report.state === 'succeeded')) {
        rtt = Math.round(report.currentRoundTripTime * 1000);
      }
    }
    if (report.type === 'inbound-rtp' && report.kind === 'video') {
      packetsLost += report.packetsLost || 0;
      if (report.framesPerSecond) fps = Math.round(report.framesPerSecond);
      if (report.frameWidth && report.frameHeight) {
        resolution = `${report.frameWidth}x${report.frameHeight}`;
      }
    }
  });

  const activePair =
    (selectedPairId && candidatePairs.get(selectedPairId)) ||
    Array.from(candidatePairs.values()).find(p => p.nominated && p.state === 'succeeded') ||
    Array.from(candidatePairs.values()).find(p => p.state === 'in-progress');

  if (activePair) {
    if (activePair.currentRoundTripTime) {
      rtt = Math.round(activePair.currentRoundTripTime * 1000);
    }
    if (activePair.localCandidateId) {
      const lc = localCandidates.get(activePair.localCandidateId);
      candidateType = lc?.type;
      candidateProtocol = lc?.relayProtocol || lc?.protocol;
    }
  }

  return {
    rtt,
    packetsLost,
    videoBitrate,
    resolution: resolution || undefined,
    fps: fps || undefined,
    audioBitrate,
    candidateType,
    candidateProtocol,
    dtlsState,
    connectionState: pc.connectionState
  };
}

export async function acquirePhysicalCameraStream(
  deviceId: string | undefined,
  existingCameras: CameraSource[]
): Promise<MediaStream> {
  let stream: MediaStream | null = null;
  let lastError: any = null;

  if (deviceId) {
    const attempts: MediaStreamConstraints[] = [
      { video: { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
      { video: { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
      { video: { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 480 } }, audio: false },
      { video: { deviceId: { exact: deviceId }, width: { ideal: 480 }, height: { ideal: 360 } }, audio: false },
      { video: { deviceId: { exact: deviceId } }, audio: false }
    ];

    for (const candidate of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(candidate);
        if (stream) {
          console.log('[MultiView Camera] Opened physical camera with constraints:', candidate);
          break;
        }
      } catch (err: any) {
        lastError = err;
        console.warn('[MultiView Camera] Constraint attempt failed for device', deviceId, err.name, err.message);
      }
    }

    if (!stream) {
      try {
        const fallbackStream = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: { ideal: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false
        });
        const fallbackTrack = fallbackStream.getVideoTracks()[0];
        const fallbackDeviceId = fallbackTrack.getSettings().deviceId;

        const alreadyRunning = existingCameras.some(
          c =>
            (fallbackDeviceId && c.deviceId === fallbackDeviceId) ||
            (fallbackDeviceId && c.id === `physical-${fallbackDeviceId}`)
        );

        if (alreadyRunning) {
          fallbackStream.getTracks().forEach(t => t.stop());
          const conflictErr = new Error(
            'Unable to activate this camera simultaneously (USB hardware conflict or camera in use by another application).'
          );
          conflictErr.name = 'NotReadableError';
          throw conflictErr;
        }
        stream = fallbackStream;
      } catch (err: any) {
        console.error('[MultiView Camera] All attempts to open camera failed:', err);
        throw lastError || err;
      }
    }
  } else {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });
    } catch (_) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        });
      } catch (__) {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
    }
  }

  if (!stream) {
    throw lastError || new Error('Could not capture video stream from camera.');
  }

  return stream;
}

export function sendLeaveRoomBeacon(params: {
  socketId?: string;
  roomId: string;
  clientId: string;
}): void {
  const payload = JSON.stringify({
    socketId: params.socketId || undefined,
    roomId: params.roomId,
    clientId: params.clientId
  });

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([payload], { type: 'application/json' });
      if (navigator.sendBeacon('/api/leave-room', blob)) {
        return;
      }
    }
  } catch (_) {}

  try {
    fetch('/api/leave-room', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true
    }).catch(() => {});
  } catch (_) {}
}
