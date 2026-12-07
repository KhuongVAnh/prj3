/**
 * ============================================================================
 * MODULE: NESTJS ICE/TURN - SELF-HOSTED COTURN PROVISIONING SERVICE
 * ============================================================================
 * Cung cấp danh sách máy chủ STUN & TURN tự dựng (Coturn trên VPS) cho WebRTC clients:
 *  - Luôn bao gồm các máy chủ STUN công cộng dự phòng để hoạt động tốt khi dev local.
 *  - Hỗ trợ 2 chế độ cấu hình Coturn qua biến môi trường:
 *      1. Coturn dùng shared secret (khuyên dùng - sinh token tạm thời HMAC-SHA1):
 *         TURN_STATIC_AUTH_SECRET + TURN_HOST (hoặc TURN_URLS)
 *      2. Coturn dùng tài khoản tĩnh (tùy chọn):
 *         TURN_URLS (phân tách dấu phẩy), TURN_USERNAME, TURN_CREDENTIAL
 */

import { Injectable } from '@nestjs/common';
import { createHmac } from 'crypto';

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IceServersResponse {
  iceServers: IceServerEntry[];
  hasTurn: boolean;
  provider: 'coturn' | 'custom' | 'stun-only';
}

const DEFAULT_STUN_SERVERS: IceServerEntry[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];

@Injectable()
export class IceService {
  /**
   * Lấy danh sách ICE servers (STUN + Coturn tự dựng nếu được cấu hình)
   */
  public async getIceServers(): Promise<IceServersResponse> {
    const coturnSecret = (process.env.TURN_STATIC_AUTH_SECRET || process.env.COTURN_SECRET || '').trim();
    const turnUrlsRaw = (process.env.TURN_URLS || process.env.TURN_URL || '').trim();
    const turnHost = (process.env.TURN_HOST || process.env.DOMAIN || '').trim();

    // 1. Coturn tự dựng dùng shared secret (HMAC-SHA1 time-limited credentials)
    if (coturnSecret) {
      let urls: string[] = [];
      if (turnUrlsRaw) {
        urls = turnUrlsRaw
          .split(',')
          .map(u => u.trim())
          .filter(Boolean);
      } else if (turnHost) {
        const cleanHost = turnHost.replace(/^https?:\/\//, '').replace(/\/+$/, '');
        urls = [
          `stun:${cleanHost}:3478`,
          `turn:${cleanHost}:3478?transport=udp`,
          `turn:${cleanHost}:3478?transport=tcp`,
          `turns:${cleanHost}:5349?transport=tcp`
        ];
      }

      if (urls.length > 0) {
        const ttlRaw = parseInt(process.env.TURN_CREDENTIAL_TTL || '43200', 10);
        const ttlSeconds = Number.isFinite(ttlRaw) && ttlRaw >= 60 ? ttlRaw : 43200;
        const expiresAtUnix = Math.floor(Date.now() / 1000) + ttlSeconds;
        const username = `${expiresAtUnix}:omnicam`;
        const credential = createHmac('sha1', coturnSecret).update(username).digest('base64');

        const turnEntries: IceServerEntry[] = urls.map(url =>
          /^turns?:/i.test(url)
            ? { urls: url, username, credential }
            : { urls: url }
        );
        const merged = this.mergeWithStun(turnEntries);
        return {
          iceServers: merged,
          hasTurn: this.containsTurnServer(merged),
          provider: 'coturn'
        };
      }
    }

    // 2. Coturn dùng tài khoản tĩnh: TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL
    const turnUsername = process.env.TURN_USERNAME?.trim();
    const turnCredential = process.env.TURN_CREDENTIAL?.trim();

    if (turnUrlsRaw) {
      const urls = turnUrlsRaw
        .split(',')
        .map(u => u.trim())
        .filter(Boolean);

      if (urls.length > 0) {
        const turnEntries: IceServerEntry[] = urls.map(url =>
          /^turns?:/i.test(url)
            ? {
                urls: url,
                ...(turnUsername ? { username: turnUsername } : {}),
                ...(turnCredential ? { credential: turnCredential } : {})
              }
            : { urls: url }
        );
        const merged = this.mergeWithStun(turnEntries);
        return {
          iceServers: merged,
          hasTurn: this.containsTurnServer(merged),
          provider: 'custom'
        };
      }
    }

    // Fallback mặc định khi dev local: chỉ có STUN
    return {
      iceServers: DEFAULT_STUN_SERVERS,
      hasTurn: false,
      provider: 'stun-only'
    };
  }

  private mergeWithStun(customServers: IceServerEntry[]): IceServerEntry[] {
    return [...customServers, ...DEFAULT_STUN_SERVERS];
  }

  private containsTurnServer(servers: IceServerEntry[]): boolean {
    return servers.some(entry => {
      const urls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
      return urls.some(u => typeof u === 'string' && /^turns?:/i.test(u.trim()));
    });
  }
}
