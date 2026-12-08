/**
 * ============================================================================
 * MODULE: CLIENT UTILS - CÁC HÀM TIỆN ÍCH THUẦN TÚY CHO WEBRTC & MEDIA
 * ============================================================================
 * Tập hợp các hàm xử lý logic không phụ thuộc trực tiếp vào React state:
 *  1. buildRelayConfig            : Lọc máy chủ TURN theo tầng vượt tường lửa (TLS -> All).
 *  2. closePeerConnectionCleanly  : Đóng RTCPeerConnection an toàn, tránh rò rỉ track/callback.
 *  3. hasUnnegotiatedSender       : Kiểm tra còn track mới chưa được gửi trong SDP hay không.
 *  4. reconcileRemoteCameras      : Ghép metadata tên/loại camera đối phương với video stream.
 *  5. collectWebRTCStats          : Trích xuất RTT, packet loss, FPS, độ phân giải, ICE/DTLS.
 *  6. acquirePhysicalCameraStream : Mở webcam với fallback 6 tầng chống nghẽn USB 2.0.
 *  7. sendLeaveRoomBeacon         : Gửi tín hiệu rời phòng tin cậy khi đóng tab/app mobile.
 */

import { CameraMeta, CameraSource, RemoteCameraStream, WebRTCStats } from '../types';

/**
 * 3 tầng đường truyền ICE/TURN của hệ thống:
 * - 'all'      : Thử P2P trực tiếp (Host/STUN) song song với TURN (tối ưu độ trễ & băng thông).
 * - 'relay-tls': Ép đi qua TURN Relay ưu tiên tuyệt đối TURNS (TLS cổng 5349/443) để xuyên tường lửa gắt.
 * - 'relay-all': Ép đi qua TURN Relay với toàn bộ giao thức (TLS + TCP + UDP) làm phương án dự phòng cuối.
 */
export type RelayStage = 'all' | 'relay-tls' | 'relay-all';

/**
 * Lọc danh sách ICE server theo từng tầng vượt tường lửa và ép iceTransportPolicy = 'relay'.
 *
 * Logic ưu tiên:
 * - Ở tầng 'relay-tls': lọc URL bắt đầu bằng `turns:` -> nếu không có thì lùi sang `turn:...transport=tcp`
 *   -> nếu vẫn không có thì lấy mọi URL TURN.
 * - Ở tầng 'relay-all': giữ lại tất cả URL `turn:` và `turns:` (UDP + TCP + TLS).
 */
export function buildRelayConfig(
  allServers: RTCIceServer[],
  stage: 'relay-tls' | 'relay-all'
): RTCConfiguration {
  // Hàm phụ: lọc từng entry RTCIceServer, chỉ giữ lại các URL thỏa điều kiện predicate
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

/**
 * Đóng một RTCPeerConnection sạch sẽ, tránh rò rỉ tài nguyên và callback bắn muộn:
 *  1. Gỡ sạch toàn bộ event handler để PC cũ không kích hoạt state của phiên mới.
 *  2. Dừng tất cả track nhận (receivers) từ đối phương.
 *  3. Chỉ dừng track gửi cục bộ (senders) khi người dùng thực sự rời phòng (`stopLocalSenderTracks = true`);
 *     còn khi chỉ tạo lại PC (đổi tầng TURN hoặc peer mới vào) thì giữ nguyên webcam cục bộ để gắn lại.
 */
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

/**
 * Kiểm tra xem trong RTCPeerConnection còn transceiver nào có track đang sống (`live`)
 * nhưng chưa được đàm phán trong SDP (`mid === null` hoặc `currentDirection` chưa phản ánh chiều gửi) hay không.
 * Dùng sau khi signalingState trở về 'stable' để không bỏ sót camera bật đúng lúc đang đàm phán dở.
 */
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

/**
 * Đối chiếu (Reconcile) danh sách metadata camera đối phương gửi qua Socket.IO
 * với danh sách RemoteCameraStream đang hiển thị trên giao diện:
 *  - Nếu đối phương báo đã tắt hết camera (`cameras.length === 0`) -> làm rỗng danh sách.
 *  - Luôn loại bỏ các track đã kết thúc (`readyState === 'ended'`).
 *  - Khi trình duyệt đổi `trackId`/`streamId` sau rollback hoặc tái sử dụng transceiver,
 *    tuyệt đối KHÔNG xóa nhầm track đang `live` nếu số track sống <= số camera đối phương đang bật;
 *    thay vào đó ghép tuần tự với metadata chưa được dùng để bảo toàn khung hình video.
 */
export function reconcileRemoteCameras(
  prev: RemoteCameraStream[],
  cameras: CameraMeta[]
): RemoteCameraStream[] {
  // Nếu đối phương đã tắt hết camera -> làm rỗng danh sách hiển thị
  if (cameras.length === 0) return [];

  const activeStreamIds = new Set(cameras.map(c => c.streamId).filter(Boolean));
  const activeTrackIds = new Set(cameras.map(c => c.trackId).filter(Boolean));
  const activeCameraIds = new Set(cameras.map(c => c.cameraId).filter(Boolean));

  // Bước 1: Loại bỏ các track đã thực sự kết thúc (`ended`)
  const liveTracks = prev.filter(rc => {
    const track = rc.stream.getVideoTracks()[0];
    return !track || track.readyState !== 'ended';
  });

  // Bước 2: Nếu số track đang sống nhiều hơn số camera đối phương báo bật (đối phương vừa tắt bớt 1 cam)
  // thì ưu tiên giữ lại các track khớp metadata (fallback giữ tối đa cameras.length track sống nếu ID không khớp)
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

  // Bước 3: Gắn đúng cameraId, label và type (ưu tiên khớp định danh thật -> fallback ghép theo thứ tự chưa dùng)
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

/**
 * Đọc bảng thống kê chuẩn W3C từ `pc.getStats()` để trích xuất thông số chẩn đoán mạng:
 *  - `rtt`: Độ trễ khứ hồi (ms) của cặp ICE candidate đang hoạt động.
 *  - `packetsLost`, `fps`, `resolution`: Thông số luồng video nhận vào (`inbound-rtp`).
 *  - `candidateType`, `candidateProtocol`: Đường truyền thực tế (`host` LAN / `srflx` STUN / `relay` TURN; `udp`/`tcp`).
 *  - `dtlsState`, `connectionState`: Trạng thái mã hóa DTLS-SRTP và trạng thái kết nối tổng thể.
 */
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
    // Lấy ID của cặp ICE đang được chọn và trạng thái mã hóa DTLS
    if (report.type === 'transport') {
      if (report.selectedCandidatePairId) {
        selectedPairId = report.selectedCandidatePairId;
      }
      if (report.dtlsState) {
        dtlsState = report.dtlsState;
      }
    }
    // Lưu danh sách local-candidate để tra cứu loại kết nối (host / srflx / relay)
    if (report.type === 'local-candidate' && report.candidateType) {
      localCandidates.set(report.id, {
        type: report.candidateType,
        protocol: report.protocol,
        relayProtocol: report.relayProtocol
      });
    }
    // Lưu các cặp candidate để lấy RTT chính xác của cặp đang truyền
    if (report.type === 'candidate-pair') {
      candidatePairs.set(report.id, report);
      if (report.currentRoundTripTime && (report.nominated || report.state === 'succeeded')) {
        rtt = Math.round(report.currentRoundTripTime * 1000);
      }
    }
    // Đo số gói video bị rụng (packets lost), FPS và độ phân giải thực tế phía nhận
    if (report.type === 'inbound-rtp' && report.kind === 'video') {
      packetsLost += report.packetsLost || 0;
      if (report.framesPerSecond) fps = Math.round(report.framesPerSecond);
      if (report.frameWidth && report.frameHeight) {
        resolution = `${report.frameWidth}x${report.frameHeight}`;
      }
    }
  });

  // Ưu tiên lấy cặp được transport chọn -> cặp đã nominated/succeeded -> cặp đang in-progress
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

/**
 * Mở camera vật lý với thuật toán Fallback 5 tầng exact + 1 tầng cứu cánh ideal:
 * Giải quyết lỗi nghẽn băng thông Bus USB 2.0 (`NotReadableError`) khi bật đồng thời
 * 2 webcam cắm chung một USB Host Controller:
 *  - Tầng 1 -> 4: Thử đúng `deviceId` (exact) giảm dần từ 1080p -> 720p -> 480p -> 360p.
 *  - Tầng 5     : Giữ `exact: deviceId` nhưng bỏ ràng buộc độ phân giải để driver tự nén phần cứng.
 *  - Cứu cánh cuối: Dùng `deviceId: { ideal }` kèm kiểm tra chống tráo thiết bị (đảm bảo
 *    trình duyệt không âm thầm trả về webcam ĐÃ đang chạy).
 */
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
          console.log('[Camera] Mở thành công camera vật lý với cấu hình:', candidate);
          break;
        }
      } catch (err: any) {
        lastError = err;
        console.warn('[Camera] Thử cấu hình thất bại với device', deviceId, err.name, err.message);
      }
    }

    // Phương án cứu cánh nếu cả 6 tầng exact đều thất bại: dùng ideal + kiểm tra chống trùng camera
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
            'Trình duyệt không thể kích hoạt đồng thời camera này (xung đột phần cứng USB hoặc camera đang bị ứng dụng khác chiếm dụng).'
          );
          conflictErr.name = 'NotReadableError';
          throw conflictErr;
        }
        stream = fallbackStream;
      } catch (err: any) {
        console.error('[Camera] Mọi nỗ lực mở camera đều thất bại:', err);
        throw lastError || err;
      }
    }
  } else {
    // Không chỉ định deviceId -> mở camera mặc định với thứ tự ưu tiên 1080p -> 720p -> bất kỳ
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
    throw lastError || new Error('Không thể thu nhận luồng video từ camera.');
  }

  return stream;
}

/**
 * Gửi gói HTTP POST nhẹ tới `/api/leave-room` bằng `navigator.sendBeacon` (fallback `fetch keepalive`).
 *
 * Tại sao cần hàm này bên cạnh `socket.emit('leave-room')`?
 * Khi người dùng đóng tab hoặc vuốt tắt trình duyệt trên điện thoại 4G, WebSocket có thể bị hệ điều hành
 * cắt đột ngột trước khi kịp gửi gói `leave-room`. `sendBeacon` được trình duyệt ưu tiên đẩy nốt ra mạng
 * để server lập tức phát `peer-left`, giúp máy đối diện cắt luồng video TURN ngay thay vì chờ timeout 20s.
 */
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

  // Dự phòng khi trình duyệt không hỗ trợ sendBeacon hoặc hàng đợi beacon đã đầy
  try {
    fetch('/api/leave-room', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true
    }).catch(() => {});
  } catch (_) {}
}
