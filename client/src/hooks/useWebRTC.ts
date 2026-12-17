/**
 * ============================================================================
 * MODULE: CLIENT HOOKS - TRÁI TIM XỬ LÝ WEBRTC ĐA CAMERA (useWebRTC)
 * ============================================================================
 * Hook điều phối vòng đời kết nối WebRTC 1-1 chuẩn Unified Plan + W3C Perfect Negotiation:
 *  1. Hàng đợi tuần tự duy nhất (`signalingQueueRef`):
 *     Mọi thao tác tạo RTCPeerConnection, tạo Offer, nhận Offer và nhận Answer đều xếp hàng
 *     chạy nối tiếp nhau -> loại bỏ hoàn toàn race condition mà không cần hàng chục biến cờ khóa chéo.
 *  2. W3C Perfect Negotiation gọn chuẩn:
 *     - Impolite (người vào trước): giữ nguyên Offer của mình khi va chạm Glare.
 *     - Polite   (người vào sau)  : tự động rollback qua `setRemoteDescription(offer)` và phản hồi Answer.
 *  3. Đồng bộ nâng tầng TURN theo `epoch` (`all` -> `relay-tls` -> `relay-all`) để xuyên Wifi công ty/4G.
 *  4. Kết nối các hook chuyên biệt đã tách riêng:
 *     - `useLocalMedia` : Camera vật lý, chia sẻ màn hình, micro & chất lượng video động.
 *     - `useWhiteboard` : Bảng trắng chung thời gian thực.
 *     - `useRoomChat`   : Tin nhắn văn bản trong phòng.
 *     - `webrtcHelpers` : Tiện ích ICE/TURN, getStats, đóng PC và HTTP Beacon rời phòng.
 */

import { useEffect, useState, useRef, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  RemoteCameraStream,
  CameraMeta,
  PeerInfo,
  ChatMessage,
  WebRTCStats,
  VideoQualityMode,
  WhiteboardState
} from '../types';
import { ICE_SERVERS } from '../constants/webrtc';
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
import { useWhiteboard } from './useWhiteboard';
import { useRoomChat } from './useRoomChat';

export function useWebRTC(roomId: string, userName: string, initialAudio: boolean = true) {
  // --- STATE KẾT NỐI SIGNALING & PHÒNG HỌP ---
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(false);         // Trạng thái WebSocket tới server
  const [isRoomFull, setIsRoomFull] = useState<boolean>(false);           // Báo khi phòng 1-1 đã đủ 2 người
  const [peerInfo, setPeerInfo] = useState<PeerInfo | null>(null);        // Thông tin người đối diện
  const [isPolite, setIsPolite] = useState<boolean>(false);               // true = vào sau (Polite), false = vào trước (Impolite)

  // --- STATE MEDIA TỪ XA & CHẨN ĐOÁN MẠNG ---
  const [remoteAudioStream, setRemoteAudioStream] = useState<MediaStream | null>(null);
  const [remoteCameras, setRemoteCameras] = useState<RemoteCameraStream[]>([]);
  const [stats, setStats] = useState<WebRTCStats | null>(null);
  const [hasTurnServer, setHasTurnServer] = useState<boolean>(false);
  const [iceConnectionState, setIceConnectionState] = useState<RTCIceConnectionState>('new');
  const [connectionState, setConnectionState] = useState<RTCPeerConnectionState>('new');
  const [debugLogs, setDebugLogs] = useState<string[]>([]);

  // --- REFS TÀI NGUYÊN CỐT LÕI ---
  const pcRef = useRef<RTCPeerConnection | null>(null);                   // Kết nối WebRTC duy nhất cho mọi camera + mic
  const socketRef = useRef<Socket | null>(null);
  const hasTurnServerRef = useRef<boolean>(false);
  const remoteAudioElemRef = useRef<HTMLAudioElement | null>(null);       // Thẻ <audio> ẩn phát giọng đối phương
  const peerInfoRef = useRef<PeerInfo | null>(null);
  const remotePinnedCameraIdRef = useRef<string | null>(null);            // Camera máy mình đang được đối phương ghim
  const remoteCameraMetaRef = useRef<CameraMeta[]>([]);                   // Metadata tên/loại camera của đối phương

  // --- REFS TỐI GIẢN CHO PERFECT NEGOTIATION & FALLBACK TURN ---
  const clientIdRef = useRef<string>(
    // Định danh cố định theo tab: giúp server nhận ra cùng một người khi F5 / Socket reconnect nhanh
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `client-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  );
  const isPoliteRef = useRef<boolean>(false);
  const signalingQueueRef = useRef<Promise<void>>(Promise.resolve());     // Hàng đợi FIFO duy nhất cho PC / Offer / Answer / ICE
  const ignoreOfferRef = useRef<boolean>(false);                          // Cờ Impolite đang bỏ qua Offer va chạm Glare
  const iceCandidateQueueRef = useRef<Array<{ epoch: number; candidate: RTCIceCandidateInit }>>([]); // ICE đến sớm trước Remote SDP
  const pendingOfferRef = useRef<{
    senderId: string;
    offer: RTCSessionDescriptionInit;
    camerasMeta?: CameraMeta[];
    epoch?: number;
  } | null>(null);                                                        // Giữ Offer đến sớm trước khi PC kịp khởi tạo
  const iceServersConfigRef = useRef<RTCConfiguration>(ICE_SERVERS);      // Cấu hình STUN/TURN từ /api/ice-servers
  const iceFetchPromiseRef = useRef<Promise<void> | null>(null);
  const pcSessionIdRef = useRef<number>(0);                               // Số thứ tự PC cục bộ (vô hiệu hóa callback từ PC đã đóng)
  const activeEpochRef = useRef<number>(1);                               // Số phiên đồng bộ từ server (lọc bỏ gói signaling phiên cũ)
  const relayStageRef = useRef<RelayStage>('all');                        // Tầng kết nối hiện tại: all -> relay-tls -> relay-all
  const reconnectRequestedEpochRef = useRef<number>(0);                   // Chống gửi lặp yêu cầu nâng tầng trong cùng 1 epoch
  const stallFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const politeGraceUntilRef = useRef<number>(0);                          // Polite nhường 1.5s cho Offer đầu tiên để tránh Glare
  const politeGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLoggedDtlsStateRef = useRef<string | null>(null);

  /**
   * EFFECT ĐỒNG BỘ peerInfoRef:
   * Giữ peerInfoRef luôn khớp với state `peerInfo` mới nhất để đọc trong listener Socket/WebRTC.
   */
  useEffect(() => {
    peerInfoRef.current = peerInfo;
  }, [peerInfo]);

  /**
   * Ghi log chẩn đoán có mốc thời gian vào Console và mảng `debugLogs` (tối đa 120 dòng cho StatsModal)
   */
  const addDebugLog = useCallback((level: 'INFO' | 'WARN' | 'ERR', message: string) => {
    const now = new Date();
    const ts = now.toTimeString().slice(0, 8) + '.' + String(now.getMilliseconds()).padStart(3, '0');
    const line = `[${ts}] [${level}] ${message}`;
    if (level === 'ERR') console.error(line);
    else if (level === 'WARN') console.warn(line);
    else console.log(line);

    setDebugLogs(prev => {
      const next = [...prev, line];
      return next.length > 120 ? next.slice(next.length - 120) : next;
    });
  }, []);

  // Khởi tạo 3 hook con chuyên biệt
  const media = useLocalMedia({ pcRef, socketRef, remotePinnedCameraIdRef, initialAudio });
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
    handleRemotePinUpdate,
    resetLocalQualityModes,
    stopAllLocalMedia
  } = media;

  const { setWhiteboardState, attachWhiteboardListeners } = whiteboard;
  const { appendChatMessage } = chat;

  /**
   * Cập nhật bảng metadata camera đối phương và đối chiếu lại các ô video từ xa đang hiển thị
   */
  const updateRemoteCameraMeta = useCallback((cameras: CameraMeta[]) => {
    remoteCameraMetaRef.current = cameras;
    setRemoteCameras(prev => reconcileRemoteCameras(prev, cameras));
  }, []);

  /**
   * Báo cho đối phương biết camera nào đang được ghim tiêu điểm (hoặc null khi bỏ ghim)
   * để bên gửi tự động nâng/hạ chất lượng mã hóa (1080p / 720p / 360p).
   */
  const sendPinStateUpdate = useCallback((pinnedCameraId: string | null) => {
    if (socketRef.current) {
      console.log(`[Socket] Bắn tín hiệu ghim camera: ${pinnedCameraId}`);
      socketRef.current.emit('pin-state-update', { pinnedCameraId });
    }
  }, []);

  /**
   * ==========================================================================
   * EFFECT CHÍNH: VÒNG ĐỜI PHIÊN HỌP (SOCKET.IO + WEBRTC + STATS + CLEANUP)
   * ==========================================================================
   */
  useEffect(() => {
    const socketInstance: Socket = io('/', {
      transports: ['polling', 'websocket']
    });

    socketRef.current = socketInstance;
    setSocket(socketInstance);

    const audioElem = new Audio();
    audioElem.autoplay = true;
    remoteAudioElemRef.current = audioElem;

    // ------------------------------------------------------------------------
    // PHẦN 1: HÀNG ĐỢI TUẦN TỰ & CÁC HÀM LÕI ĐIỀU PHỐI RTCPeerConnection
    // ------------------------------------------------------------------------

    /**
     * Đẩy một tác vụ bất đồng bộ (tạo PC, tạo Offer, áp Offer/Answer) vào hàng đợi FIFO duy nhất.
     * Nhờ chạy tuần tự 100%, không bao giờ xảy ra chuyện `setRemoteDescription` chạy cắt ngang
     * giữa lúc `setLocalDescription` đang chạy dở.
     */
    const enqueueSignalingTask = (task: () => Promise<void>) => {
      signalingQueueRef.current = signalingQueueRef.current
        .then(task)
        .catch((err: any) => {
          addDebugLog('ERR', `Signaling queue task error: ${err?.message || err}`);
        });
    };

    /**
     * Kiểm tra một callback/tác vụ có còn thuộc đúng phiên RTCPeerConnection hiện hành hay không
     */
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

    // Tham chiếu tới bộ điều phối tái đàm phán của RTCPeerConnection hiện tại
    let resetPendingNegotiation: (() => void) | null = null;
    let triggerNegotiationCheck: (() => void) | null = null;

    const stopRemoteAudioElement = () => {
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

    /**
     * Tải danh sách STUN + Coturn (kèm token HMAC-SHA1 tạm thời) từ `/api/ice-servers`
     */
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
            addDebugLog(
              'INFO',
              `ICE config loaded: provider=${data.provider}, hasTurn=${Boolean(data.hasTurn)}, urls=[${serverUrls.join(', ')}]`
            );
          }
        } else {
          addDebugLog('WARN', `/api/ice-servers HTTP ${res.status}`);
        }
      } catch (err: any) {
        addDebugLog(
          'WARN',
          `Lỗi tải /api/ice-servers (${err?.name || 'Error'}: ${err?.message || err}), dùng STUN mặc định`
        );
      }
    };
    iceFetchPromiseRef.current = fetchIceConfig();

    /**
     * Yêu cầu server đồng bộ tăng `epoch` và chuyển cả 2 máy sang tầng TURN kế tiếp:
     * `all` -> `relay-tls` (ưu tiên TURNS TLS) -> `relay-all` (mọi giao thức TURN).
     * Trình duyệt không cho phép đổi `iceTransportPolicy` từ 'all' sang 'relay' trên PC đang sống,
     * nên cả 2 máy cần tạo lại PC mới theo cùng `epoch`.
     */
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
        addDebugLog('ERR', `${reason} (đã thử hết các tầng TURN Relay, giữ phiên hiện tại)`);
        return;
      }

      reconnectRequestedEpochRef.current = currentEpoch;
      addDebugLog(
        'WARN',
        `${reason} -> phát signal-reconnect-relay (mode=${nextMode}, fromEpoch=${currentEpoch})`
      );
      socketInstance.emit('signal-reconnect-relay', {
        mode: nextMode,
        fromEpoch: currentEpoch
      });
    };

    /**
     * Nạp toàn bộ ICE candidate đến sớm (đúng `expectedEpoch`) vào PC sau khi đã có Remote SDP
     */
    const flushIceCandidateQueue = async (pc: RTCPeerConnection, expectedEpoch: number) => {
      const pending = iceCandidateQueueRef.current;
      iceCandidateQueueRef.current = [];

      for (const item of pending) {
        if (item.epoch !== expectedEpoch) continue;
        if (pc.signalingState === 'closed' || activeEpochRef.current !== expectedEpoch) break;
        try {
          await pc.addIceCandidate(new RTCIceCandidate(item.candidate));
        } catch (e: any) {
          addDebugLog('WARN', `Lỗi thêm ICE candidate từ hàng đợi: ${e?.message || e}`);
        }
      }
    };

    /**
     * Tạo và gửi SDP Offer cục bộ (luôn được gọi bên trong `enqueueSignalingTask`):
     * Nếu kết nối không ở trạng thái `'stable'` (ví dụ đang chờ Answer của Offer trước), bỏ qua an toàn;
     * các track mới thêm trong lúc chờ sẽ tự động được gửi nối tiếp ngay sau khi nhận Answer/Offer xong.
     */
    const createAndSendOffer = async (pc: RTCPeerConnection, sessionId: number, epoch: number) => {
      if (!isCurrentSession(sessionId, epoch) || pc.signalingState !== 'stable') {
        return;
      }
      await pc.setLocalDescription();
      if (!isCurrentSession(sessionId, epoch)) return;

      if (pc.localDescription && pc.localDescription.type === 'offer') {
        const meta = getLocalCamerasMeta();
        addDebugLog('INFO', `Gửi signal-offer (epoch=${epoch}, tracks=${meta.length})`);
        socketRef.current?.emit('signal-offer', {
          offer: pc.localDescription,
          camerasMeta: meta,
          epoch
        });
      }
    };

    /**
     * Khởi tạo (hoặc tái tạo) kết nối `RTCPeerConnection` duy nhất (chạy trong `enqueueSignalingTask`):
     *  1. Đóng sạch PC cũ (giữ nguyên webcam cục bộ) và chờ cấu hình ICE/TURN sẵn sàng.
     *  2. Gắn toàn bộ sự kiện WebRTC TRƯỚC khi `addTrack`.
     *  3. Gắn lại micro + toàn bộ camera đang bật vào PC.
     */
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
      addDebugLog(
        'INFO',
        `setupPeerConnection #${sessionId} (epoch=${epoch}, stage=${stage}): policy=${activeConfig.iceTransportPolicy || 'all'}, servers=${activeUrls.length} [${activeUrls.join(', ')}], localCams=${localCamerasRef.current.length}, hasAudio=${Boolean(localAudioTrackRef.current)}`
      );

      const pc = new RTCPeerConnection(activeConfig);
      pcRef.current = pc;
      setIceConnectionState(pc.iceConnectionState);
      setConnectionState(pc.connectionState);

      // Bộ giám sát kẹt ICE/DTLS (chỉ chạy phía Impolite để điều phối nâng tầng TURN đồng bộ)
      if (!isPoliteRef.current && hasTurnServerRef.current && stage !== 'relay-all') {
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
              delayMs <= 10000 &&
              (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') &&
              pc.connectionState === 'connecting'
            ) {
              addDebugLog('INFO', 'ICE đã connected, DTLS đang bắt tay -> chờ thêm 6s trước khi nâng tầng TURN');
              scheduleStallWatch(6000);
              return;
            }
            requestRelayReconnect(
              `Kẹt ở connectionState=${pc.connectionState}, ice=${pc.iceConnectionState} (stage=${stage})`
            );
          }, delayMs);
        };
        scheduleStallWatch(10000);
      }

      // Chuyển tiếp ứng viên mạng ICE cục bộ sang đối phương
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
          addDebugLog('INFO', `ICE local candidate: ${typeMatch?.[1] || '?'} (${protoLabel})`);
          socketRef.current.emit('signal-ice-candidate', {
            candidate: event.candidate,
            epoch
          });
        } else if (!event.candidate) {
          addDebugLog('INFO', `ICE gathering complete (epoch=${epoch})`);
        }
      };

      pc.onicecandidateerror = (event: any) => {
        if (sessionId !== pcSessionIdRef.current) return;
        addDebugLog(
          'ERR',
          `ICE candidate error: code=${event?.errorCode}, text=${event?.errorText || ''}, url=${event?.url || ''}`
        );
      };

      // Cờ ghi nhớ nhu cầu tái đàm phán (addTrack/removeTrack/restartIce) nếu phát sinh lúc chưa 'stable'
      let needsNegotiation = false;
      let negotiationQueued = false;

      /**
       * Lên lịch gửi Offer nối tiếp vào hàng đợi FIFO duy nhất:
       * - Nếu `markNeeded = true` (từ onnegotiationneeded): ghi nhớ chắc chắn cần gửi Offer kể cả lúc đang bận.
       * - Nếu là Polite và chưa nhận Offer đầu từ Impolite: nhường tối đa 1.5s để tránh Glare 2 đầu.
       * - Khi signalingState trở lại 'stable', tự động gửi nốt Offer nếu còn `needsNegotiation` hoặc track chưa đàm phán.
       */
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
            // Giữ nguyên needsNegotiation để chạy tiếp ngay khi signalingState quay về 'stable'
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

      // Dự phòng chắc chắn khi signalingState về 'stable' (sau Offer/Answer hoặc rollback)
      pc.onsignalingstatechange = () => {
        if (!isCurrentSession(sessionId, epoch)) return;
        if (pc.signalingState === 'stable') {
          scheduleNegotiation(false);
        }
      };

      // Đón nhận luồng audio & từng luồng video camera đối phương gửi tới
      pc.ontrack = event => {
        if (!isCurrentSession(sessionId, epoch)) return;
        addDebugLog(
          'INFO',
          `ontrack: kind=${event.track.kind}, muted=${event.track.muted}, state=${event.track.readyState}`
        );

        if (event.track.kind === 'audio') {
          const audioStream = event.streams[0] || new MediaStream([event.track]);
          setRemoteAudioStream(audioStream);
          if (remoteAudioElemRef.current) {
            remoteAudioElemRef.current.srcObject = audioStream;
            remoteAudioElemRef.current.play().catch(e => console.warn('Trình duyệt chặn auto-play âm thanh:', e));
          }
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

          setRemoteCameras(prev => [...prev.filter(c => c.id !== trackId), newRemoteCam]);

          event.track.onended = () => {
            if (sessionId !== pcSessionIdRef.current) return;
            console.log(`[WebRTC] Remote track ${trackId} đã kết thúc`);
            setRemoteCameras(prev => prev.filter(c => c.id !== trackId));
          };
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (!isCurrentSession(sessionId, epoch)) return;
        setIceConnectionState(pc.iceConnectionState);
        addDebugLog('INFO', `ICE connection state -> ${pc.iceConnectionState} (epoch=${epoch})`);

        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          localCamerasRef.current.forEach(cam => {
            const targetMode: VideoQualityMode = !remotePinnedCameraIdRef.current
              ? 'grid'
              : remotePinnedCameraIdRef.current === cam.id
              ? 'high'
              : 'low';
            applyEncodingQuality(cam.id, targetMode);
          });
        } else if (pc.iceConnectionState === 'failed') {
          if (hasTurnServerRef.current && stage !== 'relay-all') {
            requestRelayReconnect(`ICE failed (stage=${stage})`);
          } else if (!isPoliteRef.current && typeof pc.restartIce === 'function') {
            addDebugLog('WARN', 'ICE failed (không còn tầng fallback) -> thử restartIce()');
            pc.restartIce();
          }
        }
      };

      pc.onconnectionstatechange = () => {
        if (!isCurrentSession(sessionId, epoch)) return;
        setConnectionState(pc.connectionState);
        addDebugLog(
          pc.connectionState === 'failed' ? 'ERR' : 'INFO',
          `Peer connectionState -> ${pc.connectionState} (epoch=${epoch}, stage=${stage})`
        );
        if (pc.connectionState === 'connected') {
          clearStallTimer();
        } else if (pc.connectionState === 'failed') {
          requestRelayReconnect(`DTLS/Peer failed (stage=${stage})`);
        }
      };

      // Gắn lại micro & toàn bộ camera cục bộ đang bật vào PC mới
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
          applyEncodingQuality(cam.id, 'grid');
          attachedTrackCount += 1;
        }
      });

      // Nếu Impolite chưa bật cam/mic nào -> tạo DataChannel nhẹ để chủ động gửi Offer mở màn ngay
      if (!isPoliteRef.current && attachedTrackCount === 0) {
        try {
          pc.createDataChannel('omnicam-ctrl');
        } catch (_) {}
      }

      // Nếu có Offer đến sớm trước khi PC kịp khởi tạo xong (và đúng epoch) -> xử lý nối tiếp ngay
      if (pendingOfferRef.current) {
        const queued = pendingOfferRef.current;
        pendingOfferRef.current = null;
        if (queued.epoch === undefined || queued.epoch === epoch) {
          handleIncomingOffer(queued.senderId, queued.offer, queued.camerasMeta, queued.epoch);
        }
      }
    };

    // ------------------------------------------------------------------------
    // PHẦN 2: ĐĂNG KÝ CÁC SỰ KIỆN SOCKET.IO SIGNALING
    // ------------------------------------------------------------------------

    socketInstance.on('connect', () => {
      const transport = socketInstance.io?.engine?.transport?.name || 'unknown';
      addDebugLog('INFO', `Socket connected id=${socketInstance.id} (${transport}) -> join ${roomId}`);
      setIsConnected(true);
      socketInstance.emit('join-room', {
        roomId,
        userName,
        clientId: clientIdRef.current
      });
    });

    socketInstance.on('connect_error', (err: any) => {
      addDebugLog('ERR', `Socket connect_error: ${err?.message || err}`);
    });

    socketInstance.on('disconnect', (reason: string) => {
      addDebugLog('WARN', `Socket disconnected: reason=${reason}`);
      setIsConnected(false);
    });

    socketInstance.on('room-full', ({ roomId: fullRoomId, max }: { roomId: string; max: number }) => {
      addDebugLog('ERR', `Phòng ${fullRoomId} đã đủ ${max} người (room-full)`);
      setIsRoomFull(true);
    });

    // Tham gia phòng thành công -> cập nhật vai trò Polite/Impolite và khởi tạo PC nếu đã có peer chờ sẵn
    socketInstance.on(
      'room-joined',
      ({
        yourId,
        isPolite: politeRole,
        epoch,
        peers,
        whiteboard: initialWhiteboard
      }: {
        roomId: string;
        yourId: string;
        isPolite: boolean;
        epoch?: number;
        peers: any[];
        whiteboard?: WhiteboardState;
      }) => {
        isPoliteRef.current = politeRole;
        setIsPolite(politeRole);
        const nextEpoch = typeof epoch === 'number' ? epoch : activeEpochRef.current + 1;
        activeEpochRef.current = nextEpoch;
        reconnectRequestedEpochRef.current = 0;
        addDebugLog(
          'INFO',
          `room-joined: yourId=${yourId}, isPolite=${politeRole}, epoch=${nextEpoch}, peers=${peers.length}`
        );

        if (initialWhiteboard) {
          setWhiteboardState(initialWhiteboard);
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

    // Có người thứ 2 vừa vào phòng -> người vào trước tạo PC trong hàng đợi và chủ động gửi Offer đầu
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
        addDebugLog(
          'INFO',
          `peer-joined: ${peerName} (${peerId}), remoteIsPolite=${remoteIsPolite}, epoch=${nextEpoch}`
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

    /**
     * Xử lý SDP Offer đến từ đối phương (chạy tuần tự sau setupPeerConnection trong `enqueueSignalingTask`):
     * Vì mọi bước `setLocalDescription` trước đó đã kết thúc trước khi task này chạy,
     * va chạm Glare đơn giản là `pc.signalingState !== 'stable'`.
     */
    const handleIncomingOffer = (
      senderId: string,
      offer: RTCSessionDescriptionInit,
      camerasMeta?: CameraMeta[],
      epoch?: number
    ) => {
      enqueueSignalingTask(async () => {
        if (typeof epoch === 'number' && epoch !== activeEpochRef.current) {
          addDebugLog('WARN', `Bỏ qua signal-offer lệch epoch (got=${epoch}, active=${activeEpochRef.current})`);
          return;
        }

        const pc = pcRef.current;
        if (!pc || pc.signalingState === 'closed') {
          pendingOfferRef.current = { senderId, offer, camerasMeta, epoch };
          return;
        }
        const sessionId = pcSessionIdRef.current;
        const currentEpoch = activeEpochRef.current;

        if (camerasMeta) {
          updateRemoteCameraMeta(camerasMeta);
        }

        const offerCollision = pc.signalingState !== 'stable';
        ignoreOfferRef.current = !isPoliteRef.current && offerCollision;
        if (ignoreOfferRef.current) {
          addDebugLog('WARN', `Glare collision: Impolite bỏ qua Offer từ ${senderId}`);
          return;
        }

        addDebugLog(
          'INFO',
          `Nhận signal-offer từ ${senderId} (epoch=${currentEpoch}, collision=${offerCollision}, metas=${camerasMeta?.length ?? 0})`
        );

        // Đã nhận được Offer từ đối phương -> hủy thời gian nhường Polite
        politeGraceUntilRef.current = 0;
        clearPoliteGraceTimer();
        // Xóa cờ needsNegotiation cũ (track chưa khớp trong Answer sẽ được hasUnnegotiatedSender bắt lại ngay sau đó)
        resetPendingNegotiation?.();

        // Nếu Polite đang ở 'have-local-offer', setRemoteDescription(offer) tự động implicit rollback về stable
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        if (!isCurrentSession(sessionId, currentEpoch)) return;

        await flushIceCandidateQueue(pc, currentEpoch);

        if (offer.type === 'offer') {
          await pc.setLocalDescription();
          if (!isCurrentSession(sessionId, currentEpoch)) return;
          addDebugLog('INFO', `Gửi signal-answer phản hồi về ${senderId} (epoch=${currentEpoch})`);
          socketInstance.emit('signal-answer', {
            targetId: senderId,
            answer: pc.localDescription,
            camerasMeta: getLocalCamerasMeta(),
            epoch: currentEpoch
          });
        }

        // Nếu máy này còn camera/mic chưa được đàm phán trong Answer vừa rồi -> gửi Offer nối tiếp ngay
        if (isCurrentSession(sessionId, currentEpoch)) {
          triggerNegotiationCheck?.();
        }
      });
    };

    socketInstance.on('signal-offer', ({ senderId, offer, camerasMeta, epoch }) => {
      handleIncomingOffer(senderId, offer, camerasMeta, epoch);
    });

    /**
     * Xử lý SDP Answer phản hồi cho Offer máy mình vừa gửi (chạy tuần tự trong `enqueueSignalingTask`)
     */
    socketInstance.on('signal-answer', ({ answer, camerasMeta, epoch }) => {
      enqueueSignalingTask(async () => {
        if (typeof epoch === 'number' && epoch !== activeEpochRef.current) {
          addDebugLog('WARN', `Bỏ qua signal-answer lệch epoch (got=${epoch}, active=${activeEpochRef.current})`);
          return;
        }

        const pc = pcRef.current;
        if (!pc || pc.signalingState === 'closed') return;
        const sessionId = pcSessionIdRef.current;
        const currentEpoch = activeEpochRef.current;

        if (camerasMeta) updateRemoteCameraMeta(camerasMeta);
        if (pc.signalingState !== 'have-local-offer') {
          addDebugLog('WARN', `Bỏ qua signal-answer vì signalingState=${pc.signalingState}`);
          return;
        }

        ignoreOfferRef.current = false;
        await pc.setRemoteDescription(new RTCSessionDescription(answer));
        if (!isCurrentSession(sessionId, currentEpoch)) return;

        addDebugLog('INFO', `Đã nhận và áp dụng signal-answer (epoch=${currentEpoch})`);
        await flushIceCandidateQueue(pc, currentEpoch);

        // Nếu người dùng vừa bật/tắt camera trong lúc đang chờ Answer -> gửi Offer nối tiếp ngay
        if (isCurrentSession(sessionId, currentEpoch)) {
          triggerNegotiationCheck?.();
        }
      });
    });

    // Nhận ứng viên mạng ICE từ đối phương (xếp chung hàng đợi FIFO với Offer/Answer để không bị race hay rơi gói)
    socketInstance.on('signal-ice-candidate', ({ candidate, epoch }) => {
      if (!candidate) return;
      enqueueSignalingTask(async () => {
        if (typeof epoch === 'number' && epoch !== activeEpochRef.current) return;
        if (ignoreOfferRef.current) return;

        const currentEpoch = activeEpochRef.current;
        const pc = pcRef.current;
        if (!pc || pc.signalingState === 'closed' || !pc.remoteDescription) {
          iceCandidateQueueRef.current.push({ epoch: currentEpoch, candidate });
          return;
        }
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (err: any) {
          if (!ignoreOfferRef.current && currentEpoch === activeEpochRef.current) {
            addDebugLog('WARN', `Lỗi nạp ICE candidate: ${err?.message || err}`);
          }
        }
      });
    });

    // Nhận lệnh đồng bộ nâng tầng TURN Relay theo epoch từ server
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
          addDebugLog(
            'WARN',
            `signal-reconnect-relay -> tạo lại RTCPeerConnection (epoch=${nextEpoch}, stage=${nextStage})`
          );
          await setupPeerConnection(relayConfig, nextEpoch, nextStage);
        });
      }
    );

    socketInstance.on('peer-camera-updated', ({ cameras }: { peerId: string; cameras: CameraMeta[] }) => {
      console.log('[Socket] Đối phương cập nhật camera:', cameras);
      updateRemoteCameraMeta(cameras);
    });

    socketInstance.on('peer-mic-updated', ({ isMuted: remoteMuted }: { peerId: string; isMuted: boolean }) => {
      setPeerInfo(prev => (prev ? { ...prev, isMuted: remoteMuted } : null));
      if (peerInfoRef.current) peerInfoRef.current.isMuted = remoteMuted;
      setRemoteCameras(prev => prev.map(rc => ({ ...rc, isMuted: remoteMuted })));
    });

    socketInstance.on('peer-pin-updated', ({ pinnedCameraId }: { pinnedCameraId: string | null }) => {
      console.log('[Socket] Nhận sự kiện peer-pin-updated:', pinnedCameraId);
      handleRemotePinUpdate(pinnedCameraId);
    });

    socketInstance.on('chat-message', (msg: ChatMessage) => {
      appendChatMessage(msg);
    });

    attachWhiteboardListeners(socketInstance);

    // Đối phương rời phòng -> đóng PC hiện tại (giữ lại webcam cục bộ) và dọn trạng thái phía remote
    socketInstance.on('peer-left', ({ peerId, peerName }: { peerId: string; peerName: string }) => {
      if (peerInfoRef.current && peerId && peerInfoRef.current.peerId !== peerId) {
        addDebugLog('WARN', `Bỏ qua peer-left cũ (${peerId}), hiện tại=${peerInfoRef.current.peerId}`);
        return;
      }
      addDebugLog('WARN', `peer-left: ${peerName} (${peerId})`);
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
      setStats(null);
      resetLocalQualityModes();
      stopRemoteAudioElement();
    });

    // ------------------------------------------------------------------------
    // PHẦN 3: POLLING THỐNG KÊ MẠNG WEBRTC ĐỊNH KỲ (2 GIÂY / LẦN)
    // ------------------------------------------------------------------------
    const statsInterval = setInterval(async () => {
      const pc = pcRef.current;
      if (!pc || pc.connectionState === 'closed' || pc.connectionState === 'new') {
        setStats(null);
        return;
      }
      try {
        const nextStats = await collectWebRTCStats(pc);
        if (nextStats.dtlsState && nextStats.dtlsState !== lastLoggedDtlsStateRef.current) {
          lastLoggedDtlsStateRef.current = nextStats.dtlsState;
          addDebugLog(
            nextStats.dtlsState === 'failed' ? 'ERR' : 'INFO',
            `DTLS state -> ${nextStats.dtlsState} (route=${nextStats.candidateType || '?'}/${nextStats.candidateProtocol || '?'}, rtt=${nextStats.rtt}ms)`
          );
        }
        setStats(nextStats);
      } catch (_) {}
    }, 2000);

    // ------------------------------------------------------------------------
    // PHẦN 4: DỌN DẸP PHIÊN CỨNG (IDEMPOTENT) KHI RỜI PHÒNG / ĐÓNG TAB / MOBILE BACK
    // ------------------------------------------------------------------------
    let tornDown = false;

    const teardownSession = () => {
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
        if (socketInstance.connected) socketInstance.emit('leave-room');
      } catch (_) {}
      sendLeaveRoomBeacon({
        socketId: activeSocketId,
        roomId,
        clientId: clientIdRef.current
      });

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
      remoteAudioElemRef.current = null;
    };

    const handlePageExit = () => teardownSession();
    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);

    return () => {
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
      teardownSession();
    };
  }, [
    roomId,
    userName,
    addDebugLog,
    applyEncodingQuality,
    getLocalCamerasMeta,
    updateRemoteCameraMeta,
    handleRemotePinUpdate,
    resetLocalQualityModes,
    stopAllLocalMedia,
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
    isPolite,
    localAudioStream: media.localAudioStream,
    remoteAudioStream,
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
    stats,
    hasTurnServer,
    iceConnectionState,
    connectionState,
    debugLogs,
    // Pin-adaptive quality
    localQualityModes: media.localQualityModes,
    sendPinStateUpdate,
    setCameraQuality: media.applyEncodingQuality,
    // Whiteboard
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
