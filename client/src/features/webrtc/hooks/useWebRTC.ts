/**
 * ============================================================================
 * MODULE: CLIENT HOOKS - TRÁI TIM XỬ LÝ WEBRTC ĐA CAMERA (useWebRTC)
 * ============================================================================
 * Điều phối vòng đời kết nối WebRTC 1-1 chuẩn Unified Plan + W3C Perfect Negotiation.
 * Toàn bộ log chẩn đoán và thống kê mạng được ghi trực tiếp qua console.log (không render UI debug).
 */

import { useEffect, useState, useRef, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  RemoteCameraStream,
  CameraMeta,
  PeerInfo,
  ChatMessage,
  WhiteboardState,
  MultiCamState
} from '../../../types';
import { ICE_SERVERS } from '../../../constants/webrtc';
import {
  RelayStage,
  buildRelayConfig,
  closePeerConnectionCleanly,
  hasUnnegotiatedSender,
  reconcileRemoteCameras,
  collectWebRTCStats,
  sendLeaveRoomBeacon
} from '../utils/webrtcHelpers';
import { useLocalMedia } from './useLocalMedia';
import { useWhiteboard } from '../../whiteboard/hooks/useWhiteboard';
import { useRoomChat } from './useRoomChat';

export function useWebRTC(roomId: string, userName: string, initialAudio: boolean = true) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [isRoomFull, setIsRoomFull] = useState<boolean>(false);
  const [peerInfo, setPeerInfo] = useState<PeerInfo | null>(null);

  const [remoteAudioStream, setRemoteAudioStream] = useState<MediaStream | null>(null);
  const [isAudioPlaybackBlocked, setIsAudioPlaybackBlocked] = useState<boolean>(false);
  const [remoteCameras, setRemoteCameras] = useState<RemoteCameraStream[]>([]);
  const [hasTurnServer, setHasTurnServer] = useState<boolean>(false);
  const [iceConnectionState, setIceConnectionState] = useState<RTCIceConnectionState>('new');
  const [connectionState, setConnectionState] = useState<RTCPeerConnectionState>('new');
  const [multiCamState, setMultiCamState] = useState<MultiCamState>({
    ownerId: null,
    ownerName: null
  });

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const hasTurnServerRef = useRef<boolean>(false);
  const remoteAudioElemRef = useRef<HTMLAudioElement | null>(null);
  const peerInfoRef = useRef<PeerInfo | null>(null);
  const remotePinnedCameraIdRef = useRef<string | null>(null);
  const isMultiCamLockedByOtherRef = useRef<boolean>(false);
  const remoteCameraMetaRef = useRef<CameraMeta[]>([]);

  const clientIdRef = useRef<string>(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `client-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  );
  const isPoliteRef = useRef<boolean>(false);
  const signalingQueueRef = useRef<Promise<void>>(Promise.resolve());
  const ignoreOfferRef = useRef<boolean>(false);
  const iceCandidateQueueRef = useRef<Array<{ epoch: number; candidate: RTCIceCandidateInit }>>([]);
  const pendingOfferRef = useRef<{
    senderId: string;
    offer: RTCSessionDescriptionInit;
    camerasMeta?: CameraMeta[];
    epoch?: number;
  } | null>(null);
  const iceServersConfigRef = useRef<RTCConfiguration>(ICE_SERVERS);
  const iceFetchPromiseRef = useRef<Promise<void> | null>(null);
  const pcSessionIdRef = useRef<number>(0);
  const activeEpochRef = useRef<number>(1);
  const relayStageRef = useRef<RelayStage>('all');
  const reconnectRequestedEpochRef = useRef<number>(0);
  const stallFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const politeGraceUntilRef = useRef<number>(0);
  const politeGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLoggedDtlsStateRef = useRef<string | null>(null);

  useEffect(() => {
    peerInfoRef.current = peerInfo;
  }, [peerInfo]);

  const logEvent = useCallback((level: 'INFO' | 'WARN' | 'ERR', message: string) => {
    const now = new Date();
    const ts = now.toTimeString().slice(0, 8) + '.' + String(now.getMilliseconds()).padStart(3, '0');
    const line = `[MultiView ${ts}] [${level}] ${message}`;
    if (level === 'ERR') console.error(line);
    else if (level === 'WARN') console.warn(line);
    else console.log(line);
  }, []);

  const media = useLocalMedia({
    pcRef,
    socketRef,
    remotePinnedCameraIdRef,
    isMultiCamLockedByOtherRef,
    initialAudio
  });
  const whiteboard = useWhiteboard(socketRef, userName);
  const chat = useRoomChat(socketRef);

  const {
    localCamerasRef,
    localAudioStreamRef,
    localAudioTrackRef,
    audioSenderRef,
    isMutedRef,
    cameraSendersRef,
    getLocalCamerasMeta,
    applyEncodingQuality,
    resolveTargetQuality,
    reapplyAllLocalQualities,
    handleRemotePinUpdate,
    resetLocalQualityModes,
    stopAllLocalMedia,
    removeCamera
  } = media;

  // Keep single-cam sender encoding synced when Multi-Cam ownership changes (240p in right rail vs 720p in grid)
  useEffect(() => {
    const lockedByOther = Boolean(
      multiCamState.ownerId && socket?.id && multiCamState.ownerId !== socket.id
    );
    if (isMultiCamLockedByOtherRef.current !== lockedByOther) {
      isMultiCamLockedByOtherRef.current = lockedByOther;
      reapplyAllLocalQualities();
    }
  }, [multiCamState.ownerId, socket?.id, reapplyAllLocalQualities]);

  const { setWhiteboardState, attachWhiteboardListeners } = whiteboard;
  const { appendChatMessage } = chat;

  const updateRemoteCameraMeta = useCallback((cameras: CameraMeta[]) => {
    remoteCameraMetaRef.current = cameras;
    setRemoteCameras(prev => reconcileRemoteCameras(prev, cameras));
  }, []);

  const sendPinStateUpdate = useCallback((pinnedCameraId: string | null) => {
    if (socketRef.current) {
      console.log(`[MultiView Socket] Emit pin-state-update: ${pinnedCameraId}`);
      socketRef.current.emit('pin-state-update', { pinnedCameraId });
    }
  }, []);

  const resumeRemoteAudio = useCallback(() => {
    const elem = remoteAudioElemRef.current;
    if (!elem || !elem.srcObject) {
      setIsAudioPlaybackBlocked(false);
      return;
    }
    elem
      .play()
      .then(() => {
        setIsAudioPlaybackBlocked(false);
      })
      .catch(err => {
        console.warn('[MultiView Audio] Manual audio resume failed:', err);
      });
  }, []);

  useEffect(() => {
    let hasEmittedJoin = false;
    const socketInstance: Socket = io('/', {
      transports: ['polling', 'websocket']
    });

    socketRef.current = socketInstance;
    setSocket(socketInstance);

    const audioElem = document.createElement('audio');
    audioElem.autoplay = true;
    audioElem.setAttribute('playsinline', 'true');
    audioElem.style.display = 'none';
    if (typeof document !== 'undefined' && document.body) {
      document.body.appendChild(audioElem);
    }
    remoteAudioElemRef.current = audioElem;

    let audioUnlockAttached = false;
    const detachAudioUnlockListeners = () => {
      if (!audioUnlockAttached || typeof window === 'undefined') return;
      audioUnlockAttached = false;
      window.removeEventListener('pointerdown', handleUserGestureAudioUnlock);
      window.removeEventListener('keydown', handleUserGestureAudioUnlock);
    };

    function handleUserGestureAudioUnlock() {
      const elem = remoteAudioElemRef.current;
      if (!elem || !elem.srcObject) {
        detachAudioUnlockListeners();
        setIsAudioPlaybackBlocked(false);
        return;
      }
      elem
        .play()
        .then(() => {
          detachAudioUnlockListeners();
          setIsAudioPlaybackBlocked(false);
        })
        .catch(() => {});
    }

    const playRemoteAudioWithFallback = (stream: MediaStream) => {
      const elem = remoteAudioElemRef.current;
      if (!elem) return;
      elem.srcObject = stream;
      elem
        .play()
        .then(() => {
          detachAudioUnlockListeners();
          setIsAudioPlaybackBlocked(false);
        })
        .catch(e => {
          console.warn('[MultiView Audio] Browser blocked remote audio autoplay; awaiting user gesture:', e);
          setIsAudioPlaybackBlocked(true);
          if (!audioUnlockAttached && typeof window !== 'undefined') {
            audioUnlockAttached = true;
            window.addEventListener('pointerdown', handleUserGestureAudioUnlock, { passive: true });
            window.addEventListener('keydown', handleUserGestureAudioUnlock);
          }
        });
    };

    const enqueueSignalingTask = (task: () => Promise<void>) => {
      signalingQueueRef.current = signalingQueueRef.current
        .then(task)
        .catch((err: any) => {
          logEvent('ERR', `Signaling queue task error: ${err?.message || err}`);
        });
    };

    const isCurrentSession = (sessionId: number, epoch: number): boolean =>
      sessionId === pcSessionIdRef.current && epoch === activeEpochRef.current;

    const clearStallTimer = () => {
      if (stallFallbackTimerRef.current) {
        clearTimeout(stallFallbackTimerRef.current);
        stallFallbackTimerRef.current = null;
      }
    };

    const clearPoliteGraceTimer = () => {
      if (politeGraceTimerRef.current) {
        clearTimeout(politeGraceTimerRef.current);
        politeGraceTimerRef.current = null;
      }
    };

    const clearAllTimers = () => {
      clearStallTimer();
      clearPoliteGraceTimer();
    };

    let resetPendingNegotiation: (() => void) | null = null;
    let triggerNegotiationCheck: (() => void) | null = null;

    const stopRemoteAudioElement = () => {
      detachAudioUnlockListeners();
      setIsAudioPlaybackBlocked(false);
      const elem = remoteAudioElemRef.current;
      if (!elem) return;
      try {
        elem.pause();
        const stream = elem.srcObject as MediaStream | null;
        if (stream) {
          stream.getTracks().forEach(t => {
            try {
              t.stop();
            } catch (_) {}
          });
        }
        elem.srcObject = null;
      } catch (_) {}
    };

    const fetchIceConfig = async () => {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 6000);
        const res = await fetch('/api/ice-servers', { signal: controller.signal });
        clearTimeout(timeoutId);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
            iceServersConfigRef.current = {
              iceServers: data.iceServers,
              iceCandidatePoolSize: 10
            };
            hasTurnServerRef.current = Boolean(data.hasTurn);
            setHasTurnServer(Boolean(data.hasTurn));
            const serverUrls = data.iceServers.flatMap((s: any) =>
              Array.isArray(s.urls) ? s.urls : [s.urls]
            );
            logEvent(
              'INFO',
              `ICE config loaded: provider=${data.provider}, hasTurn=${Boolean(data.hasTurn)}, urls=[${serverUrls.join(', ')}]`
            );
          }
        } else {
          logEvent('WARN', `/api/ice-servers returned HTTP ${res.status}`);
        }
      } catch (err: any) {
        logEvent(
          'WARN',
          `Failed to load /api/ice-servers (${err?.name || 'Error'}: ${err?.message || err}); falling back to default STUN`
        );
      }
    };
    iceFetchPromiseRef.current = fetchIceConfig();

    const requestRelayReconnect = (reason: string) => {
      if (!hasTurnServerRef.current || !peerInfoRef.current) return;
      const currentEpoch = activeEpochRef.current;
      if (reconnectRequestedEpochRef.current >= currentEpoch) return;

      const nextMode: 'relay-tls' | 'relay-all' | null =
        relayStageRef.current === 'all'
          ? 'relay-tls'
          : relayStageRef.current === 'relay-tls'
          ? 'relay-all'
          : null;

      if (!nextMode) {
        logEvent('ERR', `${reason} (all TURN relay stages exhausted, keeping current session)`);
        return;
      }

      reconnectRequestedEpochRef.current = currentEpoch;
      logEvent(
        'WARN',
        `${reason} -> emitting signal-reconnect-relay (mode=${nextMode}, fromEpoch=${currentEpoch})`
      );
      socketInstance.emit('signal-reconnect-relay', {
        mode: nextMode,
        fromEpoch: currentEpoch
      });
    };

    const flushIceCandidateQueue = async (pc: RTCPeerConnection, expectedEpoch: number) => {
      const pending = iceCandidateQueueRef.current;
      iceCandidateQueueRef.current = [];

      for (const item of pending) {
        if (item.epoch !== expectedEpoch) continue;
        if (pc.signalingState === 'closed' || activeEpochRef.current !== expectedEpoch) break;
        try {
          await pc.addIceCandidate(new RTCIceCandidate(item.candidate));
        } catch (e: any) {
          logEvent('WARN', `Failed to add queued ICE candidate: ${e?.message || e}`);
        }
      }
    };

    const createAndSendOffer = async (pc: RTCPeerConnection, sessionId: number, epoch: number) => {
      if (!isCurrentSession(sessionId, epoch) || pc.signalingState !== 'stable') {
        return;
      }
      await pc.setLocalDescription();
      if (!isCurrentSession(sessionId, epoch)) return;

      if (pc.localDescription && pc.localDescription.type === 'offer') {
        const meta = getLocalCamerasMeta();
        logEvent('INFO', `Sending signal-offer (epoch=${epoch}, tracks=${meta.length})`);
        socketRef.current?.emit('signal-offer', {
          offer: pc.localDescription,
          camerasMeta: meta,
          epoch
        });
      }
    };

    const setupPeerConnection = async (
      overrideConfig: RTCConfiguration | undefined,
      epoch: number,
      stage: RelayStage
    ): Promise<void> => {
      if (epoch !== activeEpochRef.current) return;

      const sessionId = ++pcSessionIdRef.current;
      relayStageRef.current = stage;
      clearAllTimers();

      if (pcRef.current) {
        closePeerConnectionCleanly(pcRef.current, false);
        pcRef.current = null;
      }
      cameraSendersRef.current.clear();
      audioSenderRef.current = null;
      ignoreOfferRef.current = false;
      lastLoggedDtlsStateRef.current = null;
      politeGraceUntilRef.current = isPoliteRef.current ? Date.now() + 1500 : 0;
      remotePinnedCameraIdRef.current = null;
      resetPendingNegotiation = null;
      triggerNegotiationCheck = null;

      if (iceFetchPromiseRef.current) {
        await iceFetchPromiseRef.current;
      }
      if (!isCurrentSession(sessionId, epoch)) return;

      const activeConfig = overrideConfig || iceServersConfigRef.current;
      const activeUrls = (activeConfig.iceServers || []).flatMap(s =>
        Array.isArray(s.urls) ? s.urls : [s.urls]
      );
      logEvent(
        'INFO',
        `setupPeerConnection #${sessionId} (epoch=${epoch}, stage=${stage}): policy=${activeConfig.iceTransportPolicy || 'all'}, servers=${activeUrls.length} [${activeUrls.join(', ')}], localCams=${localCamerasRef.current.length}, hasAudio=${Boolean(localAudioTrackRef.current)}`
      );

      const pc = new RTCPeerConnection(activeConfig);
      pcRef.current = pc;
      setIceConnectionState(pc.iceConnectionState);
      setConnectionState(pc.connectionState);

      // Run stall watchdog on both peers (staggered by 1.5s on Polite peer; server deduplicates via fromEpoch)
      // so TURN escalation still triggers promptly even when the Impolite host tab is background-throttled.
      if (hasTurnServerRef.current && stage !== 'relay-all') {
        const initialWatchDelayMs = isPoliteRef.current ? 11500 : 10000;
        const scheduleStallWatch = (delayMs: number) => {
          clearStallTimer();
          stallFallbackTimerRef.current = setTimeout(() => {
            stallFallbackTimerRef.current = null;
            if (
              !isCurrentSession(sessionId, epoch) ||
              pcRef.current !== pc ||
              pc.signalingState === 'closed' ||
              pc.connectionState === 'connected'
            ) {
              return;
            }
            if (
              delayMs <= initialWatchDelayMs &&
              (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') &&
              pc.connectionState === 'connecting'
            ) {
              logEvent('INFO', 'ICE connected while DTLS handshake is in progress; waiting 6s before TURN escalation');
              scheduleStallWatch(6000);
              return;
            }
            requestRelayReconnect(
              `Connection stalled (connectionState=${pc.connectionState}, ice=${pc.iceConnectionState}, stage=${stage})`
            );
          }, delayMs);
        };
        scheduleStallWatch(initialWatchDelayMs);
      }

      pc.onicecandidate = event => {
        if (!isCurrentSession(sessionId, epoch)) return;
        if (event.candidate && socketRef.current) {
          const raw = event.candidate.candidate || '';
          const typeMatch = raw.match(/\btyp\s+(\w+)/);
          const protoMatch = raw.match(/\bcandidate:\S+\s+\d+\s+(\w+)/i);
          const relayProto = (event.candidate as any).relayProtocol;
          const protoLabel = relayProto
            ? `${protoMatch?.[1]?.toLowerCase() || '?'} via ${String(relayProto).toLowerCase()}`
            : protoMatch?.[1]?.toLowerCase() || '?';
          logEvent('INFO', `Local ICE candidate: ${typeMatch?.[1] || '?'} (${protoLabel})`);
          socketRef.current.emit('signal-ice-candidate', {
            candidate: event.candidate,
            epoch
          });
        } else if (!event.candidate) {
          logEvent('INFO', `ICE gathering complete (epoch=${epoch})`);
        }
      };

      pc.onicecandidateerror = (event: any) => {
        if (sessionId !== pcSessionIdRef.current) return;
        logEvent(
          'ERR',
          `ICE candidate error: code=${event?.errorCode}, text=${event?.errorText || ''}, url=${event?.url || ''}`
        );
      };

      let needsNegotiation = false;
      let negotiationQueued = false;

      const scheduleNegotiation = (markNeeded: boolean) => {
        if (!isCurrentSession(sessionId, epoch)) return;
        if (markNeeded) needsNegotiation = true;
        if (negotiationQueued) return;
        negotiationQueued = true;

        enqueueSignalingTask(async () => {
          negotiationQueued = false;
          if (!isCurrentSession(sessionId, epoch)) return;

          const shouldNegotiate = needsNegotiation || hasUnnegotiatedSender(pc);
          if (!shouldNegotiate) return;

          if (pc.signalingState !== 'stable') {
            return;
          }

          if (isPoliteRef.current && !pc.remoteDescription) {
            const remaining = politeGraceUntilRef.current - Date.now();
            if (remaining > 0) {
              if (!politeGraceTimerRef.current) {
                politeGraceTimerRef.current = setTimeout(() => {
                  politeGraceTimerRef.current = null;
                  scheduleNegotiation(false);
                }, remaining + 20);
              }
              return;
            }
          }

          needsNegotiation = false;
          await createAndSendOffer(pc, sessionId, epoch);
        });
      };

      resetPendingNegotiation = () => {
        needsNegotiation = false;
      };
      triggerNegotiationCheck = () => {
        scheduleNegotiation(false);
      };

      pc.onnegotiationneeded = () => {
        scheduleNegotiation(true);
      };

      pc.onsignalingstatechange = () => {
        if (!isCurrentSession(sessionId, epoch)) return;
        if (pc.signalingState === 'stable') {
          scheduleNegotiation(false);
        }
      };

      pc.ontrack = event => {
        if (!isCurrentSession(sessionId, epoch)) return;
        logEvent(
          'INFO',
          `ontrack: kind=${event.track.kind}, muted=${event.track.muted}, state=${event.track.readyState}`
        );

        if (event.track.kind === 'audio') {
          const audioStream = event.streams[0] || new MediaStream([event.track]);
          setRemoteAudioStream(audioStream);
          playRemoteAudioWithFallback(audioStream);
          return;
        }

        if (event.track.kind === 'video') {
          const remoteStream = event.streams[0] || new MediaStream([event.track]);
          const trackId = event.track.id;
          const meta = remoteCameraMetaRef.current.find(
            m => (m.trackId && m.trackId === trackId) || (m.streamId && m.streamId === remoteStream.id)
          );

          const newRemoteCam: RemoteCameraStream = {
            id: trackId,
            cameraId: meta?.cameraId || `remote-cam-${trackId}`,
            peerId: peerInfoRef.current?.peerId || 'peer',
            peerName: peerInfoRef.current?.peerName || 'Remote Peer',
            label: meta?.label || `Remote Camera (${event.track.label || 'Stream'})`,
            type: meta?.type || 'physical',
            stream: remoteStream,
            isMuted: peerInfoRef.current?.isMuted || false
          };

          setRemoteCameras(prev => [
            ...prev.filter(
              c =>
                c.id !== trackId &&
                c.stream.id !== remoteStream.id &&
                (!meta?.cameraId || c.cameraId !== meta.cameraId)
            ),
            newRemoteCam
          ]);

          event.track.onended = () => {
            if (sessionId !== pcSessionIdRef.current) return;
            console.log(`[MultiView WebRTC] Remote track ${trackId} ended`);
            setRemoteCameras(prev => prev.filter(c => c.id !== trackId));
          };
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (!isCurrentSession(sessionId, epoch)) return;
        setIceConnectionState(pc.iceConnectionState);
        logEvent('INFO', `ICE connection state -> ${pc.iceConnectionState} (epoch=${epoch})`);

        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          reapplyAllLocalQualities();
        } else if (pc.iceConnectionState === 'failed') {
          if (hasTurnServerRef.current && stage !== 'relay-all') {
            requestRelayReconnect(`ICE failed (stage=${stage})`);
          } else if (!isPoliteRef.current && typeof pc.restartIce === 'function') {
            logEvent('WARN', 'ICE failed with no fallback stages left; attempting restartIce()');
            pc.restartIce();
          }
        }
      };

      pc.onconnectionstatechange = () => {
        if (!isCurrentSession(sessionId, epoch)) return;
        setConnectionState(pc.connectionState);
        logEvent(
          pc.connectionState === 'failed' ? 'ERR' : 'INFO',
          `Peer connectionState -> ${pc.connectionState} (epoch=${epoch}, stage=${stage})`
        );
        if (pc.connectionState === 'connected') {
          clearStallTimer();
        } else if (pc.connectionState === 'failed') {
          requestRelayReconnect(`DTLS/Peer failed (stage=${stage})`);
        }
      };

      let attachedTrackCount = 0;
      const audioStream = localAudioStreamRef.current;
      const audioTrack = localAudioTrackRef.current;
      if (audioTrack && audioTrack.readyState === 'live') {
        audioTrack.enabled = !isMutedRef.current;
        const stream = audioStream || new MediaStream([audioTrack]);
        audioSenderRef.current = pc.addTrack(audioTrack, stream);
        attachedTrackCount += 1;
      }

      localCamerasRef.current.forEach(cam => {
        const track = cam.stream.getVideoTracks()[0];
        if (track && track.readyState === 'live') {
          const sender = pc.addTrack(track, cam.stream);
          cameraSendersRef.current.set(cam.id, sender);
          applyEncodingQuality(cam.id, resolveTargetQuality(cam));
          attachedTrackCount += 1;
        }
      });

      if (!isPoliteRef.current && attachedTrackCount === 0) {
        try {
          pc.createDataChannel('multiview-ctrl');
        } catch (_) {}
      }

      if (pendingOfferRef.current) {
        const queued = pendingOfferRef.current;
        pendingOfferRef.current = null;
        if (queued.epoch === undefined || queued.epoch === epoch) {
          handleIncomingOffer(queued.senderId, queued.offer, queued.camerasMeta, queued.epoch);
        }
      }
    };

    socketInstance.on('connect', () => {
      const transport = socketInstance.io?.engine?.transport?.name || 'unknown';
      logEvent('INFO', `Socket connected id=${socketInstance.id} (${transport}) -> join ${roomId}`);
      setIsConnected(true);
      hasEmittedJoin = true;
      socketInstance.emit('join-room', {
        roomId,
        userName,
        clientId: clientIdRef.current
      });
    });

    socketInstance.on('connect_error', (err: any) => {
      logEvent('ERR', `Socket connect_error: ${err?.message || err}`);
    });

    socketInstance.on('disconnect', (reason: string) => {
      logEvent('WARN', `Socket disconnected: reason=${reason}`);
      setIsConnected(false);
    });

    socketInstance.on('room-full', ({ roomId: fullRoomId, max }: { roomId: string; max: number }) => {
      logEvent('ERR', `Room ${fullRoomId} reached capacity (${max} participants)`);
      setIsRoomFull(true);
    });

    socketInstance.on(
      'room-joined',
      ({
        yourId,
        isPolite: politeRole,
        epoch,
        peers,
        whiteboard: initialWhiteboard,
        multiCam: initialMultiCam
      }: {
        roomId: string;
        yourId: string;
        isPolite: boolean;
        epoch?: number;
        peers: any[];
        whiteboard?: WhiteboardState;
        multiCam?: MultiCamState;
      }) => {
        isPoliteRef.current = politeRole;
        const nextEpoch = typeof epoch === 'number' ? epoch : activeEpochRef.current + 1;
        activeEpochRef.current = nextEpoch;
        reconnectRequestedEpochRef.current = 0;
        logEvent(
          'INFO',
          `room-joined: yourId=${yourId}, role=${politeRole ? 'Polite' : 'Impolite'}, epoch=${nextEpoch}, peers=${peers.length}`
        );

        if (initialWhiteboard) {
          setWhiteboardState(initialWhiteboard);
        }
        if (initialMultiCam) {
          setMultiCamState(initialMultiCam);
        }

        if (peers.length > 0) {
          const peer = peers[0];
          const pInfo: PeerInfo = {
            peerId: peer.peerId,
            peerName: peer.peerName,
            isPolite: peer.isPolite,
            isMuted: peer.isMuted,
            cameras: peer.cameras || []
          };
          peerInfoRef.current = pInfo;
          setPeerInfo(pInfo);
          remoteCameraMetaRef.current = peer.cameras || [];
          iceCandidateQueueRef.current = [];
          pendingOfferRef.current = null;
          setRemoteCameras([]);
          enqueueSignalingTask(() => setupPeerConnection(undefined, nextEpoch, 'all'));
        }

        socketInstance.emit('mic-state-update', { isMuted: isMutedRef.current });
        const existingMeta = getLocalCamerasMeta();
        if (existingMeta.length > 0) {
          socketInstance.emit('camera-state-update', { cameras: existingMeta });
        }
      }
    );

    socketInstance.on(
      'peer-joined',
      ({
        peerId,
        peerName,
        isPolite: remoteIsPolite,
        epoch
      }: {
        peerId: string;
        peerName: string;
        isPolite: boolean;
        epoch?: number;
      }) => {
        const nextEpoch = typeof epoch === 'number' ? epoch : activeEpochRef.current + 1;
        activeEpochRef.current = nextEpoch;
        reconnectRequestedEpochRef.current = 0;
        logEvent(
          'INFO',
          `peer-joined: ${peerName} (${peerId}), remoteRole=${remoteIsPolite ? 'Polite' : 'Impolite'}, epoch=${nextEpoch}`
        );
        const pInfo: PeerInfo = {
          peerId,
          peerName,
          isPolite: remoteIsPolite,
          isMuted: false,
          cameras: []
        };
        peerInfoRef.current = pInfo;
        setPeerInfo(pInfo);
        iceCandidateQueueRef.current = [];
        pendingOfferRef.current = null;
        setRemoteCameras([]);

        enqueueSignalingTask(() => setupPeerConnection(undefined, nextEpoch, 'all'));
        socketInstance.emit('mic-state-update', { isMuted: isMutedRef.current });
        const existingMeta = getLocalCamerasMeta();
        if (existingMeta.length > 0) {
          socketInstance.emit('camera-state-update', { cameras: existingMeta });
        }
      }
    );

    const handleIncomingOffer = (
      senderId: string,
      offer: RTCSessionDescriptionInit,
      camerasMeta?: CameraMeta[],
      epoch?: number
    ) => {
      enqueueSignalingTask(async () => {
        if (typeof epoch === 'number' && epoch !== activeEpochRef.current) {
          logEvent('WARN', `Ignored stale signal-offer (got=${epoch}, active=${activeEpochRef.current})`);
          return;
        }

        const pc = pcRef.current;
        if (!pc || pc.signalingState === 'closed') {
          pendingOfferRef.current = { senderId, offer, camerasMeta, epoch };
          return;
        }
        const sessionId = pcSessionIdRef.current;
        const currentEpoch = activeEpochRef.current;

        const offerCollision = pc.signalingState !== 'stable';
        ignoreOfferRef.current = !isPoliteRef.current && offerCollision;
        if (ignoreOfferRef.current) {
          logEvent('WARN', `Glare collision: Impolite peer ignored offer from ${senderId}`);
          return;
        }

        if (camerasMeta) {
          updateRemoteCameraMeta(camerasMeta);
        }

        logEvent(
          'INFO',
          `Received signal-offer from ${senderId} (epoch=${currentEpoch}, collision=${offerCollision}, metas=${camerasMeta?.length ?? 0})`
        );

        politeGraceUntilRef.current = 0;
        clearPoliteGraceTimer();
        resetPendingNegotiation?.();

        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        if (!isCurrentSession(sessionId, currentEpoch)) return;

        await flushIceCandidateQueue(pc, currentEpoch);

        if (offer.type === 'offer') {
          await pc.setLocalDescription();
          if (!isCurrentSession(sessionId, currentEpoch)) return;
          logEvent('INFO', `Sending signal-answer to ${senderId} (epoch=${currentEpoch})`);
          socketInstance.emit('signal-answer', {
            targetId: senderId,
            answer: pc.localDescription,
            camerasMeta: getLocalCamerasMeta(),
            epoch: currentEpoch
          });
        }

        if (isCurrentSession(sessionId, currentEpoch)) {
          triggerNegotiationCheck?.();
        }
      });
    };

    socketInstance.on('signal-offer', ({ senderId, offer, camerasMeta, epoch }) => {
      handleIncomingOffer(senderId, offer, camerasMeta, epoch);
    });

    socketInstance.on('signal-answer', ({ answer, camerasMeta, epoch }) => {
      enqueueSignalingTask(async () => {
        if (typeof epoch === 'number' && epoch !== activeEpochRef.current) {
          logEvent('WARN', `Ignored stale signal-answer (got=${epoch}, active=${activeEpochRef.current})`);
          return;
        }

        const pc = pcRef.current;
        if (!pc || pc.signalingState === 'closed') return;
        const sessionId = pcSessionIdRef.current;
        const currentEpoch = activeEpochRef.current;

        if (camerasMeta) updateRemoteCameraMeta(camerasMeta);
        if (pc.signalingState !== 'have-local-offer') {
          logEvent('WARN', `Ignored signal-answer in signalingState=${pc.signalingState}`);
          return;
        }

        ignoreOfferRef.current = false;
        await pc.setRemoteDescription(new RTCSessionDescription(answer));
        if (!isCurrentSession(sessionId, currentEpoch)) return;

        logEvent('INFO', `Applied signal-answer (epoch=${currentEpoch})`);
        await flushIceCandidateQueue(pc, currentEpoch);

        if (isCurrentSession(sessionId, currentEpoch)) {
          triggerNegotiationCheck?.();
        }
      });
    });

    socketInstance.on('signal-ice-candidate', ({ candidate, epoch }) => {
      if (!candidate) return;
      enqueueSignalingTask(async () => {
        if (typeof epoch === 'number' && epoch !== activeEpochRef.current) return;

        const currentEpoch = activeEpochRef.current;
        const pc = pcRef.current;
        if (!pc || pc.signalingState === 'closed' || !pc.remoteDescription) {
          if (!ignoreOfferRef.current) {
            iceCandidateQueueRef.current.push({ epoch: currentEpoch, candidate });
          }
          return;
        }
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (err: any) {
          if (!ignoreOfferRef.current && currentEpoch === activeEpochRef.current) {
            logEvent('WARN', `Failed to add ICE candidate: ${err?.message || err}`);
          }
        }
      });
    });

    socketInstance.on(
      'signal-reconnect-relay',
      ({ mode, epoch }: { senderId?: string; mode?: string; epoch?: number }) => {
        if (!peerInfoRef.current) return;
        if (typeof epoch === 'number' && epoch <= activeEpochRef.current) return;

        const nextEpoch = typeof epoch === 'number' ? epoch : activeEpochRef.current + 1;
        const nextStage: 'relay-tls' | 'relay-all' = mode === 'relay-all' ? 'relay-all' : 'relay-tls';

        activeEpochRef.current = nextEpoch;
        ignoreOfferRef.current = false;
        iceCandidateQueueRef.current = iceCandidateQueueRef.current.filter(c => c.epoch === nextEpoch);
        pendingOfferRef.current = null;

        enqueueSignalingTask(async () => {
          if (!peerInfoRef.current || activeEpochRef.current !== nextEpoch) return;
          setRemoteCameras([]);
          const relayConfig = buildRelayConfig(iceServersConfigRef.current.iceServers || [], nextStage);
          logEvent(
            'WARN',
            `signal-reconnect-relay -> recreating RTCPeerConnection (epoch=${nextEpoch}, stage=${nextStage})`
          );
          await setupPeerConnection(relayConfig, nextEpoch, nextStage);
        });
      }
    );

    socketInstance.on('peer-camera-updated', ({ cameras }: { peerId: string; cameras: CameraMeta[] }) => {
      console.log('[MultiView Socket] Peer updated cameras:', cameras);
      updateRemoteCameraMeta(cameras);
    });

    socketInstance.on('peer-mic-updated', ({ isMuted: remoteMuted }: { peerId: string; isMuted: boolean }) => {
      setPeerInfo(prev => (prev ? { ...prev, isMuted: remoteMuted } : null));
      if (peerInfoRef.current) peerInfoRef.current.isMuted = remoteMuted;
      setRemoteCameras(prev => prev.map(rc => ({ ...rc, isMuted: remoteMuted })));
    });

    socketInstance.on('peer-pin-updated', ({ pinnedCameraId }: { pinnedCameraId: string | null }) => {
      handleRemotePinUpdate(pinnedCameraId);
    });

    socketInstance.on('multicam-state-updated', (nextMultiCam: MultiCamState) => {
      logEvent(
        'INFO',
        `Multi-cam owner updated: ${nextMultiCam.ownerId ? `${nextMultiCam.ownerName} (${nextMultiCam.ownerId})` : 'none'}`
      );
      setMultiCamState(nextMultiCam);
    });

    socketInstance.on(
      'multicam-lock-rejected',
      ({ reason, multiCam }: { reason?: string; multiCam?: MultiCamState }) => {
        logEvent('WARN', `Multi-cam lock rejected: ${reason || 'already owned by peer'}`);
        if (multiCam) setMultiCamState(multiCam);
        const physicals = localCamerasRef.current.filter(c => c.type === 'physical');
        if (physicals.length > 1) {
          physicals.slice(1).forEach(extra => removeCamera(extra.id));
        }
      }
    );

    socketInstance.on('chat-message', (msg: ChatMessage) => {
      appendChatMessage(msg);
    });

    attachWhiteboardListeners(socketInstance);

    socketInstance.on('peer-left', ({ peerId, peerName }: { peerId: string; peerName: string }) => {
      if (peerInfoRef.current && peerId && peerInfoRef.current.peerId !== peerId) {
        logEvent('WARN', `Ignored stale peer-left (${peerId}), active=${peerInfoRef.current.peerId}`);
        return;
      }
      logEvent('WARN', `peer-left: ${peerName} (${peerId})`);
      pcSessionIdRef.current++;
      activeEpochRef.current += 1;
      clearAllTimers();
      resetPendingNegotiation = null;
      triggerNegotiationCheck = null;
      if (pcRef.current) {
        closePeerConnectionCleanly(pcRef.current, false);
        pcRef.current = null;
      }
      cameraSendersRef.current.clear();
      audioSenderRef.current = null;
      iceCandidateQueueRef.current = [];
      pendingOfferRef.current = null;
      remotePinnedCameraIdRef.current = null;
      peerInfoRef.current = null;
      setPeerInfo(null);
      setRemoteCameras([]);
      remoteCameraMetaRef.current = [];
      setRemoteAudioStream(null);
      setIceConnectionState('new');
      setConnectionState('new');
      setMultiCamState(prev => (prev.ownerId === peerId ? { ownerId: null, ownerName: null } : prev));
      resetLocalQualityModes();
      stopRemoteAudioElement();
    });

    // Periodic console-only diagnostics (no UI debug panel / no React re-renders)
    let statsTick = 0;
    const statsInterval = setInterval(async () => {
      const pc = pcRef.current;
      if (!pc || pc.connectionState === 'closed' || pc.connectionState === 'new') {
        return;
      }
      try {
        const nextStats = await collectWebRTCStats(pc);
        statsTick += 1;
        if (nextStats.dtlsState && nextStats.dtlsState !== lastLoggedDtlsStateRef.current) {
          lastLoggedDtlsStateRef.current = nextStats.dtlsState;
          logEvent(
            nextStats.dtlsState === 'failed' ? 'ERR' : 'INFO',
            `DTLS state -> ${nextStats.dtlsState} (route=${nextStats.candidateType || '?'}/${nextStats.candidateProtocol || '?'}, rtt=${nextStats.rtt}ms)`
          );
        } else if (statsTick % 5 === 0) {
          logEvent(
            'INFO',
            `Stats | role=${isPoliteRef.current ? 'Polite' : 'Impolite'} | state=${nextStats.connectionState || pc.connectionState} | route=${nextStats.candidateType || '?'}/${nextStats.candidateProtocol || '?'} | rtt=${nextStats.rtt}ms | fps=${nextStats.fps ?? '-'} | res=${nextStats.resolution ?? '-'} | loss=${nextStats.packetsLost}`
          );
        }
      } catch (_) {}
    }, 2000);

    let tornDown = false;

    const teardownSession = (isPageExit: boolean) => {
      if (tornDown) return;
      tornDown = true;

      pcSessionIdRef.current++;
      activeEpochRef.current += 1;
      clearInterval(statsInterval);
      clearAllTimers();
      resetPendingNegotiation = null;
      triggerNegotiationCheck = null;

      const activeSocketId = socketInstance.id;
      try {
        if (hasEmittedJoin && socketInstance.connected) {
          socketInstance.emit('leave-room');
        }
      } catch (_) {}

      // Only fire out-of-band HTTP beacon on actual tab/page exit (not SPA unmount or StrictMode remount,
      // where an async beacon without socketId could race and kick the newly mounted socket).
      if (isPageExit && hasEmittedJoin) {
        sendLeaveRoomBeacon({
          socketId: activeSocketId,
          roomId,
          clientId: clientIdRef.current
        });
      }

      try {
        socketInstance.removeAllListeners();
        socketInstance.disconnect();
      } catch (_) {}
      socketRef.current = null;

      if (pcRef.current) {
        closePeerConnectionCleanly(pcRef.current, true);
        pcRef.current = null;
      }
      iceCandidateQueueRef.current = [];
      pendingOfferRef.current = null;
      peerInfoRef.current = null;

      stopAllLocalMedia();
      stopRemoteAudioElement();
      try {
        audioElem.remove();
      } catch (_) {}
      remoteAudioElemRef.current = null;
    };

    const handlePageExit = () => teardownSession(true);
    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);

    return () => {
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
      teardownSession(false);
    };
  }, [
    roomId,
    userName,
    logEvent,
    applyEncodingQuality,
    resolveTargetQuality,
    reapplyAllLocalQualities,
    getLocalCamerasMeta,
    updateRemoteCameraMeta,
    handleRemotePinUpdate,
    resetLocalQualityModes,
    stopAllLocalMedia,
    removeCamera,
    setWhiteboardState,
    attachWhiteboardListeners,
    appendChatMessage,
    localCamerasRef,
    localAudioStreamRef,
    localAudioTrackRef,
    audioSenderRef,
    isMutedRef,
    cameraSendersRef
  ]);

  return {
    socket,
    isConnected,
    isRoomFull,
    peerInfo,
    localAudioStream: media.localAudioStream,
    remoteAudioStream,
    isAudioPlaybackBlocked,
    resumeRemoteAudio,
    isMuted: media.isMuted,
    toggleMute: media.toggleMute,
    initAudio: media.initAudio,
    localCameras: media.localCameras,
    remoteCameras,
    availableVideoDevices: media.availableVideoDevices,
    refreshDevices: media.refreshDevices,
    addPhysicalCamera: media.addPhysicalCamera,
    addScreenShare: media.addScreenShare,
    removeCamera: media.removeCamera,
    toggleCamera: media.toggleCamera,
    chatMessages: chat.chatMessages,
    sendMessage: chat.sendMessage,
    hasTurnServer,
    iceConnectionState,
    connectionState,
    multiCamState,
    localQualityModes: media.localQualityModes,
    sendPinStateUpdate,
    setCameraQuality: media.applyEncodingQuality,
    whiteboardState: whiteboard.whiteboardState,
    toggleWhiteboard: whiteboard.toggleWhiteboard,
    emitWhiteboardLive: whiteboard.emitWhiteboardLive,
    commitWhiteboardStroke: whiteboard.commitWhiteboardStroke,
    undoWhiteboard: whiteboard.undoWhiteboard,
    redoWhiteboard: whiteboard.redoWhiteboard,
    updateWhiteboardObject: whiteboard.updateWhiteboardObject,
    deleteWhiteboardObject: whiteboard.deleteWhiteboardObject,
    whiteboardNotice: whiteboard.whiteboardNotice,
    clearWhiteboard: whiteboard.clearWhiteboard,
    toggleWhiteboardGrid: whiteboard.toggleWhiteboardGrid,
    registerWhiteboardLiveHandler: whiteboard.registerWhiteboardLiveHandler
  };
}
