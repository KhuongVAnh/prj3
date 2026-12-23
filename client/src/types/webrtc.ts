/**
 * ============================================================================
 * MODULE: CLIENT TYPES - WEBRTC, CAMERA, PEER & CHAT TYPES
 * ============================================================================
 */

export type CameraType = 'physical' | 'screen';

export type VideoQualityMode = 'high' | 'grid' | 'low';

export interface MultiCamState {
  ownerId: string | null;
  ownerName: string | null;
}

export interface CameraSource {
  id: string;
  deviceId?: string;
  label: string;
  type: CameraType;
  stream: MediaStream;
  active: boolean;
}

export interface RemoteCameraStream {
  id: string;
  cameraId: string;
  peerId: string;
  peerName: string;
  label: string;
  type: CameraType;
  stream: MediaStream;
  isMuted?: boolean;
}

export interface CameraMeta {
  cameraId: string;
  trackId: string;
  streamId: string;
  label: string;
  type: CameraType;
}

export interface PeerInfo {
  peerId: string;
  peerName: string;
  isPolite: boolean;
  isMuted: boolean;
  cameras: CameraMeta[];
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
}

export interface WebRTCStats {
  rtt: number;
  packetsLost: number;
  fps?: number;
  resolution?: string;
  bitrateKbps?: number;
  videoBitrate?: number;
  audioBitrate?: number;
  candidateType?: string;
  candidateProtocol?: string;
  dtlsState?: string;
  connectionState?: RTCPeerConnectionState;
}
