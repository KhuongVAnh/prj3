/**
 * ============================================================================
 * MODULE: SIGNALING SERVER - TYPES & INTERFACES DEFINITION
 * ============================================================================
 * Định nghĩa toàn bộ cấu trúc dữ liệu và các kiểu đối tượng dùng cho
 * hệ thống WebRTC Signaling Server:
 *  - Thông tin người tham gia (Participant)
 *  - Dữ liệu phòng họp 1-1 (Room)
 *  - Metadata camera đa luồng (Multi-Camera Meta)
 *  - Các gói tin trao đổi tín hiệu (SDP Offer, Answer, ICE Candidates, Chat)
 */

/**
 * Phân loại nguồn camera:
 * - 'physical': Camera vật lý phần cứng (Webcam laptop, camera USB ngoài, DroidCam/Iriun)
 * - 'screen': Luồng chia sẻ màn hình máy tính (Screen Share)
 */
export type CameraType = 'physical' | 'screen';

/**
 * Tọa độ chuẩn hóa (0..1) trên khung Bảng trắng tỉ lệ 16:9
 */
export interface WhiteboardPoint {
  x: number;
  y: number;
}

export type WhiteboardAlign = 'left' | 'center' | 'right';

export type WhiteboardTool =
  | 'pen'
  | 'eraser'
  | 'line'
  | 'rect'
  | 'square'
  | 'circle'
  | 'ellipse'
  | 'arrow'
  | 'text'
  | 'note'
  | 'image';

/**
 * Một nét vẽ hoặc đối tượng đã hoàn thành trên Bảng trắng chung.
 * Hình học dùng 2 điểm. Chữ, ghi chú và ảnh dùng điểm gốc cùng width/height.
 * imageData chỉ có trên ảnh và chỉ gửi một lần khi tạo.
 */
export interface WhiteboardStroke {
  id: string;
  authorId: string;
  authorName: string;
  tool: WhiteboardTool;
  color: string;
  size: number;
  points: WhiteboardPoint[];
  text?: string;
  fontSize?: number;
  align?: WhiteboardAlign;
  fill?: string;
  width?: number;
  height?: number;
  imageData?: string;
}

export interface WhiteboardObjectPatch {
  points?: WhiteboardPoint[];
  text?: string;
  fontSize?: number;
  align?: WhiteboardAlign;
  color?: string;
  fill?: string;
  width?: number;
  height?: number;
}

/**
 * Trạng thái Bảng trắng của mỗi phòng họp:
 * - Chỉ 1 người được giữ quyền bật/tắt tại một thời điểm (ownerId)
 * - Cả 2 người đều có thể vẽ, đồng bộ thời gian thực và lưu suốt phiên phòng họp
 */
export interface WhiteboardState {
  isOpen: boolean;
  ownerId: string | null;
  ownerName: string | null;
  showGrid: boolean;
  strokes: WhiteboardStroke[];
}

export interface MultiCamState {
  ownerId: string | null;
  ownerName: string | null;
}

/**
 * Thông tin chi tiết của một luồng camera được phát từ phía client:
 */
export interface CameraInfo {
  id: string;                      // Định danh duy nhất của camera trên client (vd: physical-xxx)
  label: string;                   // Tên hiển thị của camera (vd: "Integrated Webcam")
  type: CameraType;                // Loại camera ('physical' | 'screen')
  trackId?: string;                // ID của MediaStreamTrack truyền qua WebRTC
  streamId?: string;               // ID của MediaStream truyền qua WebRTC
}

/**
 * Thông tin của một người tham gia (Peer) trong phòng họp:
 */
export interface RoomParticipant {
  id: string;                      // Socket ID duy nhất của kết nối
  clientId?: string;               // Định danh ổn định theo tab để tái sử dụng slot khi Socket.IO reconnect
  name: string;                    // Tên hiển thị người dùng (nhập từ Lobby)
  joinedAt: number;                // Thời điểm tham gia phòng (Unix timestamp)
  isPolite: boolean;               // Vai trò trong Perfect Negotiation (true: nhường, false: khởi tạo)
  cameras: CameraInfo[];           // Danh sách tất cả các camera mà người này đang bật đồng thời
  isMuted: boolean;                // Trạng thái micro (true: tắt tiếng, false: bật tiếng)
}

/**
 * Cấu trúc dữ liệu của một phòng họp (Room):
 */
export interface RoomData {
  id: string;                                   // Mã phòng (vd: "meet-123-456")
  participants: Map<string, RoomParticipant>;   // Danh sách thành viên (lưu dưới dạng Map socketId -> Participant)
  createdAt: number;                            // Thời điểm tạo phòng (Unix timestamp)
  negotiationEpoch: number;                     // Bộ đếm phiên đàm phán WebRTC đồng bộ giữa 2 peer (chống lẫn gói cũ/mới)
  whiteboard: WhiteboardState;                  // Trạng thái Bảng trắng chung của phòng
  multiCam: MultiCamState;                      // Khóa độc quyền người được phép bật >1 webcam vật lý
}

/**
 * Metadata camera gửi kèm theo SDP Offer / Answer:
 * Giúp bên nhận (Remote Peer) gắn đúng nhãn tên ("Webcam chính", "Camera góc 2")
 * vào từng track video nhận được từ WebRTC RTCPeerConnection.
 */
export interface CameraMetaPayload {
  cameraId: string;
  trackId: string;
  streamId: string;
  label: string;
  type: CameraType;
}

/**
 * Cấu trúc gói tin tin nhắn Chat trong phòng gọi:
 */
export interface ChatMessagePayload {
  id: string;                      // ID tin nhắn
  senderId: string;                // Socket ID người gửi
  senderName: string;              // Tên người gửi
  text: string;                    // Nội dung tin nhắn
  timestamp: number;               // Thời gian gửi
}
