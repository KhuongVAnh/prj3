/**
 * ============================================================================
 * MODULE: NESTJS SIGNALING - WEBSOCKET GATEWAY (SignalingGateway)
 * ============================================================================
 * Gateway quản lý toàn bộ luồng tín hiệu WebRTC qua Socket.io trong NestJS:
 *  - Chuyển tiếp SDP Offer/Answer và ICE Candidate.
 *  - Đồng bộ Metadata camera đa luồng (Multi-Camera state synchronization).
 *  - Chuyển phát tin nhắn văn bản tức thời (In-Call chat).
 *  - Quản lý sự kiện kết nối/ngắt kết nối người dùng.
 */

import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayConnection,
  OnGatewayDisconnect,
  MessageBody,
  ConnectedSocket
} from '@nestjs/websockets';
import { Inject } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { RoomService } from './room.service';
import {
  CameraMetaPayload,
  ChatMessagePayload
} from '../types';
import { sanitizeCommittedStroke, sanitizeLiveDraw, sanitizeObjectPatch } from './whiteboardPayload';

@WebSocketGateway({
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  },
  // Heartbeat 10s + timeout 10s => phát hiện rớt mạng 4G tối đa ~20s để cắt sớm luồng TURN phía đối diện
  pingInterval: 10000,
  pingTimeout: 10000,
  // Ảnh bảng trắng gửi một lần (data URL đã nén). Nới bộ đệm để đồng bộ khi vào phòng.
  maxHttpBufferSize: 5_000_000
})
export class SignalingGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  constructor(@Inject(RoomService) private readonly roomService: RoomService) {}

  /**
   * Xử lý khi có client kết nối mới
   */
  handleConnection(client: Socket) {
    const transport = client.conn?.transport?.name || 'unknown';
    console.log(`[SignalingGateway] Client đã kết nối: ${client.id} (transport=${transport})`);
    client.on('disconnect', (reason: string) => {
      console.log(`[SignalingGateway] Socket ${client.id} disconnect reason: ${reason}`);
    });
  }

  /**
   * Xử lý khi client ngắt kết nối đột ngột
   */
  handleDisconnect(client: Socket) {
    console.log(`[SignalingGateway] Client ngắt kết nối: ${client.id}`);
    this.processLeave(client);
  }

  /**
   * SỰ KIỆN: 'join-room'
   * Client yêu cầu tham gia phòng 1-1
   */
  @SubscribeMessage('join-room')
  handleJoinRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { roomId: string; userName: string; clientId?: string }
  ) {
    const cleanRoomId = this.roomService.sanitizeRoomId(data?.roomId);
    const userName = (data?.userName || 'Guest').trim();
    const clientId = typeof data?.clientId === 'string' && data.clientId.trim() ? data.clientId.trim() : undefined;

    // Lưu username vào socket data để truy xuất khi chat/ngắt kết nối
    client.data.userName = userName;

    const result = this.roomService.joinRoom(cleanRoomId, client.id, userName, clientId);

    // Xử lý khi phòng đã đủ 2 người
    if (!result.success && result.isFull) {
      client.emit('room-full', { roomId: cleanRoomId, max: 2 });
      console.log(`[SignalingGateway] Phòng [${cleanRoomId}] đã đủ 2 người. Từ chối: ${client.id}`);
      return;
    }

    // Nếu cùng tab vừa reconnect -> đóng gọn socket cũ đang treo để tránh bắn peer-left muộn
    if (result.replacedSocketId) {
      const staleSocket = this.server.sockets.sockets.get(result.replacedSocketId);
      if (staleSocket) {
        staleSocket.leave(cleanRoomId);
        staleSocket.disconnect(true);
      }
      console.log(
        `[SignalingGateway] Thay thế socket treo ${result.replacedSocketId} bằng ${client.id} trong phòng [${cleanRoomId}]`
      );
    }

    const participant = result.participant!;
    const room = result.room!;

    client.join(cleanRoomId);
    console.log(
      `[SignalingGateway] ${client.id} (${userName}) vào phòng [${cleanRoomId}]. isPolite=${participant.isPolite}, epoch=${room.negotiationEpoch}. Sĩ số: ${room.participants.size}/2`
    );

    // Cung cấp danh sách các peer có sẵn cho người mới TRƯỚC khi báo cho peer cũ biết,
    // đảm bảo người vào sau kịp khởi tạo RTCPeerConnection trước khi nhận Offer đầu tiên.
    const existingPeers = Array.from(room.participants.values())
      .filter(p => p.id !== client.id)
      .map(p => ({
        peerId: p.id,
        peerName: p.name,
        isPolite: p.isPolite,
        cameras: p.cameras,
        isMuted: p.isMuted
      }));

    client.emit('room-joined', {
      roomId: cleanRoomId,
      yourId: client.id,
      isPolite: participant.isPolite,
      epoch: room.negotiationEpoch,
      peers: existingPeers,
      whiteboard: room.whiteboard,
      multiCam: room.multiCam
    });

    // Thông báo cho người đang có trong phòng biết có người mới vào
    client.to(cleanRoomId).emit('peer-joined', {
      peerId: client.id,
      peerName: userName,
      isPolite: participant.isPolite,
      epoch: room.negotiationEpoch
    });

    // Nếu tab vừa reconnect đang giữ quyền Multi-Cam -> đồng bộ lại ownerId mới cho đối phương
    if (result.replacedSocketId && room.multiCam.ownerId === client.id) {
      this.server.to(cleanRoomId).emit('multicam-state-updated', room.multiCam);
    }
  }

  /**
   * SỰ KIỆN: 'signal-offer'
   * Chuyển tiếp SDP Offer
   */
  @SubscribeMessage('signal-offer')
  handleOffer(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    data: {
      targetId?: string;
      offer: any;
      camerasMeta?: CameraMetaPayload[];
      epoch?: number;
    }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const payload = {
      senderId: client.id,
      senderName: client.data.userName || 'Khách',
      offer: data.offer,
      camerasMeta: data.camerasMeta,
      epoch: data.epoch
    };

    if (data.targetId) {
      this.server.to(data.targetId).emit('signal-offer', payload);
    } else {
      client.to(roomId).emit('signal-offer', payload);
    }
  }

  /**
   * SỰ KIỆN: 'signal-answer'
   * Chuyển tiếp SDP Answer
   */
  @SubscribeMessage('signal-answer')
  handleAnswer(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    data: {
      targetId?: string;
      answer: any;
      camerasMeta?: CameraMetaPayload[];
      epoch?: number;
    }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const payload = {
      senderId: client.id,
      senderName: client.data.userName || 'Khách',
      answer: data.answer,
      camerasMeta: data.camerasMeta,
      epoch: data.epoch
    };

    if (data.targetId) {
      this.server.to(data.targetId).emit('signal-answer', payload);
    } else {
      client.to(roomId).emit('signal-answer', payload);
    }
  }

  /**
   * SỰ KIỆN: 'signal-ice-candidate'
   * Chuyển tiếp ICE Candidate
   */
  @SubscribeMessage('signal-ice-candidate')
  handleIceCandidate(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { targetId?: string; candidate: any; epoch?: number }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const payload = {
      senderId: client.id,
      candidate: data.candidate,
      epoch: data.epoch
    };

    if (data.targetId) {
      this.server.to(data.targetId).emit('signal-ice-candidate', payload);
    } else {
      client.to(roomId).emit('signal-ice-candidate', payload);
    }
  }

  /**
   * SỰ KIỆN: 'signal-reconnect-relay'
   * Đồng bộ cả 2 peer tạo lại RTCPeerConnection mới với epoch tăng nguyên tử
   * (tránh hoàn toàn xung đột gói Offer/Answer/DTLS giữa phiên cũ và mới).
   */
  @SubscribeMessage('signal-reconnect-relay')
  handleReconnectRelay(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { mode?: string; fromEpoch?: number }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const bumped = this.roomService.bumpNegotiationEpoch(roomId, data?.fromEpoch);
    if (!bumped || !bumped.bumped) {
      return;
    }

    const mode = data?.mode || 'relay-tls';
    console.log(
      `[SignalingGateway] Room [${roomId}] signal-reconnect-relay: mode=${mode}, epoch=${bumped.epoch} (by ${client.id})`
    );

    this.server.to(roomId).emit('signal-reconnect-relay', {
      senderId: client.id,
      mode,
      epoch: bumped.epoch
    });
  }

  /**
   * SỰ KIỆN: 'camera-state-update'
   * Đồng bộ danh sách camera đang ON AIR
   */
  @SubscribeMessage('camera-state-update')
  handleCameraUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { cameras: any[] }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const result = this.roomService.updateCameras(roomId, client.id, data.cameras);
    if (!result.ok) {
      client.emit('multicam-lock-rejected', {
        reason: result.reason,
        multiCam: result.multiCam
      });
      return;
    }

    client.to(roomId).emit('peer-camera-updated', {
      peerId: client.id,
      cameras: data.cameras
    });

    if (result.multiCamChanged) {
      this.server.to(roomId).emit('multicam-state-updated', result.multiCam);
    }
  }

  /**
   * SỰ KIỆN: 'mic-state-update'
   * Đồng bộ trạng thái micro
   */
  @SubscribeMessage('mic-state-update')
  handleMicUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { isMuted: boolean }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    this.roomService.updateMicState(roomId, client.id, data.isMuted);
    client.to(roomId).emit('peer-mic-updated', {
      peerId: client.id,
      isMuted: data.isMuted
    });
  }

  /**
   * SỰ KIỆN: 'pin-state-update'
   * Đồng bộ ID camera đang được người xem ghim tiêu điểm (Spotlight Pin)
   * để bên gửi tự động nâng/hạ chất lượng luồng video phát đi
   */
  @SubscribeMessage('pin-state-update')
  handlePinUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { pinnedCameraId: string | null }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    client.to(roomId).emit('peer-pin-updated', {
      peerId: client.id,
      pinnedCameraId: data?.pinnedCameraId ?? null
    });
  }

  /**
   * SỰ KIỆN: 'whiteboard-toggle'
   * Chỉ 1 trong 2 người được bật bảng trắng tại một thời điểm; chỉ người bật mới tắt được.
   */
  @SubscribeMessage('whiteboard-toggle')
  handleWhiteboardToggle(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { isOpen: boolean }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const userName = client.data.userName || 'Khách';
    const result = this.roomService.toggleWhiteboard(roomId, client.id, userName, Boolean(data?.isOpen));

    if (!result.ok) {
      client.emit('whiteboard-toggle-rejected', {
        reason: result.reason,
        whiteboard: result.whiteboard
      });
      return;
    }

    const wb = result.whiteboard!;
    this.server.to(roomId).emit('whiteboard-state-updated', {
      isOpen: wb.isOpen,
      ownerId: wb.ownerId,
      ownerName: wb.ownerName,
      showGrid: wb.showGrid,
      strokes: wb.strokes
    });
  }

  /**
   * SỰ KIỆN: 'whiteboard-draw-live'
   * Truyền trực tiếp các đoạn nét đang vẽ dở sang đối phương để thấy chữ viết theo thời gian thực
   */
  @SubscribeMessage('whiteboard-draw-live')
  handleWhiteboardDrawLive(@ConnectedSocket() client: Socket, @MessageBody() data: unknown) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const live = sanitizeLiveDraw(data);
    if (!live) return;

    client.to(roomId).emit('whiteboard-draw-live', {
      strokeId: live.strokeId,
      authorId: client.id,
      tool: live.tool,
      color: live.color,
      size: live.size,
      points: live.points,
      replace: live.replace,
      cancel: live.cancel
    });
  }

  /**
   * SỰ KIỆN: 'whiteboard-stroke-commit'
   * Lưu nét vẽ hoàn chỉnh vào phòng và đồng bộ sang đối phương
   */
  @SubscribeMessage('whiteboard-stroke-commit')
  handleWhiteboardStrokeCommit(@ConnectedSocket() client: Socket, @MessageBody() data: { id?: string }) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const built = sanitizeCommittedStroke(data, client.id, client.data.userName || 'Khách');
    if (!built.ok) {
      client.emit('whiteboard-stroke-rejected', { id: data?.id, reason: built.reason });
      return;
    }

    const added = this.roomService.addWhiteboardStroke(roomId, built.stroke);
    if (!added.ok) {
      client.emit('whiteboard-stroke-rejected', { id: built.stroke.id, reason: added.reason });
      return;
    }

    client.to(roomId).emit('whiteboard-stroke-added', { stroke: built.stroke });
  }

  /**
   * SỰ KIỆN: 'whiteboard-undo'
   * Hoàn tác nét vẽ gần nhất của chính người yêu cầu
   */
  @SubscribeMessage('whiteboard-undo')
  handleWhiteboardUndo(@ConnectedSocket() client: Socket) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const removedId = this.roomService.undoWhiteboardStroke(roomId, client.id);
    if (removedId) {
      this.server.to(roomId).emit('whiteboard-stroke-removed', { strokeId: removedId });
    }
  }

  /**
   * SỰ KIỆN: 'whiteboard-redo'
   * Khôi phục nét hoặc đối tượng vừa hoàn tác / vừa xóa của chính người yêu cầu
   */
  @SubscribeMessage('whiteboard-redo')
  handleWhiteboardRedo(@ConnectedSocket() client: Socket) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const restored = this.roomService.redoWhiteboardStroke(roomId, client.id);
    if (restored) {
      this.server.to(roomId).emit('whiteboard-stroke-added', {
        stroke: restored.stroke,
        index: restored.index
      });
    }
  }

  /**
   * SỰ KIỆN: 'whiteboard-object-update'
   * Đồng bộ di chuyển, sửa chữ, đổi màu hoặc đổi kích thước. Không gửi lại ảnh.
   */
  @SubscribeMessage('whiteboard-object-update')
  handleWhiteboardObjectUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { id?: string; patch?: unknown }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId || !data?.id) return;

    const patch = sanitizeObjectPatch(data.patch);
    if (!patch) return;

    if (this.roomService.updateWhiteboardObject(roomId, data.id, patch)) {
      client.to(roomId).emit('whiteboard-object-updated', { id: data.id, patch });
    }
  }

  /**
   * SỰ KIỆN: 'whiteboard-object-delete'
   * Xóa chữ, ghi chú hoặc ảnh và cho phép Redo khôi phục
   */
  @SubscribeMessage('whiteboard-object-delete')
  handleWhiteboardObjectDelete(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { id?: string }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId || !data?.id) return;

    if (this.roomService.removeWhiteboardObject(roomId, client.id, data.id)) {
      this.server.to(roomId).emit('whiteboard-stroke-removed', { strokeId: data.id });
    }
  }

  /**
   * SỰ KIỆN: 'whiteboard-clear'
   * Xóa sạch toàn bộ nét vẽ trên bảng trắng chung
   */
  @SubscribeMessage('whiteboard-clear')
  handleWhiteboardClear(@ConnectedSocket() client: Socket) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    if (this.roomService.clearWhiteboard(roomId)) {
      this.server.to(roomId).emit('whiteboard-cleared');
    }
  }

  /**
   * SỰ KIỆN: 'whiteboard-grid-toggle'
   * Đồng bộ chế độ nền trắng / nền kẻ ô ly
   */
  @SubscribeMessage('whiteboard-grid-toggle')
  handleWhiteboardGridToggle(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { showGrid: boolean }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const nextGrid = Boolean(data?.showGrid);
    if (this.roomService.setWhiteboardGrid(roomId, nextGrid)) {
      this.server.to(roomId).emit('whiteboard-grid-updated', { showGrid: nextGrid });
    }
  }

  /**
   * SỰ KIỆN: 'send-chat'
   * Chuyển phát tin nhắn văn bản tức thời
   */
  @SubscribeMessage('send-chat')
  handleChat(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { text: string }
  ) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId || !data?.text?.trim()) return;

    const message: ChatMessagePayload = {
      id: `${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      senderId: client.id,
      senderName: client.data.userName || 'Khách',
      text: data.text.trim().slice(0, 1000),
      timestamp: Date.now()
    };

    this.server.to(roomId).emit('chat-message', message);
  }

  /**
   * SỰ KIỆN: 'leave-room'
   */
  @SubscribeMessage('leave-room')
  handleLeaveRoom(@ConnectedSocket() client: Socket) {
    this.processLeave(client);
  }

  /**
   * Dọn dẹp cưỡng bức khi client đóng tab/app và bắn HTTP Beacon (/api/leave-room).
   * Luồng xử lý:
   *  1. Xác định socketId cần xóa (ưu tiên socketId gửi lên; nếu thiếu thì dò theo clientId trong phòng).
   *  2. Nếu socket vẫn đang sống trên server -> gọi processLeave() và disconnect(true) ngay lập tức.
   *  3. Nếu socket đã rơi khỏi danh sách live nhưng vẫn còn trong RoomService -> xóa khỏi phòng
   *     và phát thẳng 'peer-left' (cùng trạng thái whiteboard nếu cần) để máy đối diện cắt video TURN.
   * Hàm có tính idempotent (gọi lặp lại sẽ trả về false và bỏ qua an toàn).
   */
  public forceLeaveByBeacon(params: {
    socketId?: string;
    roomId?: string;
    clientId?: string;
  }): boolean {
    // Bước 1: Tìm socketId mục tiêu (hỗ trợ fallback theo clientId nếu socket chưa kịp có id)
    let targetSocketId = params.socketId?.trim() || '';
    if (!targetSocketId && params.roomId && params.clientId) {
      targetSocketId =
        this.roomService.findSocketIdByClientId(params.roomId, params.clientId.trim()) || '';
    }
    if (!targetSocketId) return false;

    // Bước 2: Nếu socket vẫn đang giữ kết nối trên server -> ngắt sạch theo luồng chuẩn
    const liveSocket = this.server?.sockets?.sockets?.get(targetSocketId);
    if (liveSocket) {
      this.processLeave(liveSocket);
      liveSocket.disconnect(true);
      return true;
    }

    // Bước 3: Fallback nếu socket đã biến mất nhưng dữ liệu thành viên vẫn còn lưu trong phòng
    const roomId =
      this.roomService.getRoomIdBySocketId(targetSocketId) ||
      (params.roomId ? this.roomService.sanitizeRoomId(params.roomId) : null);
    if (!roomId) return false;

    const { removed, remainingCount, peerName, whiteboardClosed, multiCamReleased } = this.roomService.leaveRoom(
      roomId,
      targetSocketId
    );
    if (!removed) return false;

    console.log(
      `[SignalingGateway] Beacon rời phòng: ${targetSocketId} (${peerName}) khỏi [${roomId}]. Còn lại: ${remainingCount}`
    );

    // Giải phóng quyền bảng trắng nếu người rời phòng đang giữ quyền mở bảng
    if (whiteboardClosed) {
      const room = this.roomService.getRoom(roomId);
      if (room) {
        this.server.to(roomId).emit('whiteboard-state-updated', {
          isOpen: false,
          ownerId: null,
          ownerName: null,
          showGrid: room.whiteboard.showGrid,
          strokes: room.whiteboard.strokes
        });
      }
    }

    if (multiCamReleased) {
      this.server.to(roomId).emit('multicam-state-updated', {
        ownerId: null,
        ownerName: null
      });
    }

    // Báo ngay cho người còn lại trong phòng để đóng RTCPeerConnection & ngừng gửi video
    this.server.to(roomId).emit('peer-left', {
      peerId: targetSocketId,
      peerName: peerName || 'Guest'
    });
    return true;
  }

  /**
   * Xử lý dọn dẹp khi người dùng rời phòng
   */
  private processLeave(client: Socket) {
    const roomId = this.roomService.getRoomIdBySocketId(client.id);
    if (!roomId) return;

    const { removed, remainingCount, peerName, whiteboardClosed, multiCamReleased } = this.roomService.leaveRoom(
      roomId,
      client.id
    );

    if (removed) {
      console.log(
        `[SignalingGateway] ${client.id} (${peerName}) đã rời phòng [${roomId}]. Còn lại: ${remainingCount}`
      );

      if (whiteboardClosed) {
        const room = this.roomService.getRoom(roomId);
        if (room) {
          client.to(roomId).emit('whiteboard-state-updated', {
            isOpen: false,
            ownerId: null,
            ownerName: null,
            showGrid: room.whiteboard.showGrid,
            strokes: room.whiteboard.strokes
          });
        }
      }

      if (multiCamReleased) {
        client.to(roomId).emit('multicam-state-updated', {
          ownerId: null,
          ownerName: null
        });
      }

      client.to(roomId).emit('peer-left', {
        peerId: client.id,
        peerName: peerName || client.data.userName || 'Guest'
      });
    }

    client.leave(roomId);
  }
}
