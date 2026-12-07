/**
 * ============================================================================
 * MODULE: NESTJS ICE/TURN - CLOUDFLARE TURN PROVISIONING SERVICE
 * ============================================================================
 * Cung cấp danh sách máy chủ STUN & Cloudflare TURN động cho WebRTC clients:
 *  - Sử dụng Cloudflare Calls TURN API thông qua 2 biến môi trường trên Railway:
 *      CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_API_TOKEN
 *  - Tự động cache kết quả trong 5 phút để giảm độ trễ và tránh gọi lặp API Cloudflare.
 *  - Nếu chưa cấu hình (khi dev local): trả về danh sách máy chủ STUN công cộng mặc định.
 */

import { Injectable } from '@nestjs/common';

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IceServersResponse {
  iceServers: IceServerEntry[];
  hasTurn: boolean;
  provider: 'cloudflare' | 'stun-only';
}

const DEFAULT_STUN_SERVERS: IceServerEntry[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }
];

@Injectable()
export class IceService {
  private cachedResult: { data: IceServersResponse; expiresAt: number } | null = null;
  private readonly cacheTtlMs = 5 * 60 * 1000; // Cache 5 phút cho credentials từ Cloudflare API

  /**
   * Lấy danh sách ICE servers (STUN + Cloudflare TURN nếu được cấu hình)
   */
  public async getIceServers(): Promise<IceServersResponse> {
    const cfKeyId = process.env.CLOUDFLARE_TURN_KEY_ID?.trim();
    const cfToken = process.env.CLOUDFLARE_TURN_API_TOKEN?.trim();

    if (!cfKeyId || !cfToken) {
      return {
        iceServers: DEFAULT_STUN_SERVERS,
        hasTurn: false,
        provider: 'stun-only'
      };
    }

    const now = Date.now();
    if (this.cachedResult && now < this.cachedResult.expiresAt) {
      return this.cachedResult.data;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfKeyId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ ttl: 86400 }),
          signal: controller.signal
        }
      );
      clearTimeout(timer);

      if (res.ok) {
        const json = (await res.json()) as { iceServers?: IceServerEntry[] };
        if (Array.isArray(json?.iceServers) && json.iceServers.length > 0) {
          const merged = [...DEFAULT_STUN_SERVERS, ...json.iceServers];
          const result: IceServersResponse = {
            iceServers: merged,
            hasTurn: this.containsTurnServer(merged),
            provider: 'cloudflare'
          };
          this.cachedResult = { data: result, expiresAt: now + this.cacheTtlMs };
          return result;
        }
      } else {
        console.warn(`[IceService] Cloudflare TURN API trả về HTTP ${res.status}`);
      }
    } catch (err) {
      console.warn('[IceService] Không thể lấy TURN credentials từ Cloudflare:', err);
    }

    // Fallback an toàn về STUN nếu API Cloudflare tạm thời lỗi mạng
    return {
      iceServers: DEFAULT_STUN_SERVERS,
      hasTurn: false,
      provider: 'stun-only'
    };
  }

  private containsTurnServer(servers: IceServerEntry[]): boolean {
    return servers.some(entry => {
      const urls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
      return urls.some(u => typeof u === 'string' && /^turns?:/i.test(u.trim()));
    });
  }
}
