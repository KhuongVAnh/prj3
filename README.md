# MultiView

Ứng dụng gọi video 1-1 qua WebRTC (P2P) hỗ trợ phát nhiều camera vật lý đồng thời, chia sẻ màn hình, chat trong phòng và bảng trắng cộng tác thời gian thực.

Frontend (React + Vite) được đóng gói cùng backend (NestJS + Socket.IO) thành một tiến trình duy nhất phục vụ trên cùng một cổng.

## Tính năng chính

- **Gọi video 1-1 P2P**: giới hạn tối đa 2 người/phòng, tham gia bằng mã phòng hoặc đường dẫn `/?room=<room-id>`. Hỗ trợ phòng chờ (Lobby) để kiểm tra camera và micro trước khi vào phòng.
- **Đa camera & chia sẻ màn hình**: bật đồng thời nhiều webcam vật lý và chia sẻ màn hình như các luồng video độc lập mà không gián đoạn cuộc gọi (WebRTC Unified Plan + W3C Perfect Negotiation).
- **Ổn định phần cứng & băng thông**:
  - Hạ bậc độ phân giải tự động (`720p -> 480p -> 360p -> mặc định driver`) khi nhiều webcam dùng chung bus USB 2.0.
  - Điều chỉnh chất lượng mã hóa theo trạng thái ghim của đối phương: luồng đang ghim (`1080p @ 30fps`), lưới chính (`720p @ 24fps`), khung thu nhỏ (`240p @ 15fps`).
  - Giới hạn chế độ đa camera cho 1 người tại một thời điểm để kiểm soát băng thông; người còn lại có thể đổi webcam bằng 1 lượt bấm.
- **Bảng trắng cộng tác**: vẽ tự do, tẩy, hình khối (đường thẳng, chữ nhật, hình vuông, hình tròn, elip, mũi tên), văn bản, ghi chú (sticky note), chèn ảnh (PNG/JPEG/WebP), bật/tắt lưới ô ly, undo/redo theo từng người, xuất ảnh PNG.
- **Chat & tiện ích phòng gọi**: nhắn tin thời gian thực trong phòng, phát hiện người đang nói (Web Audio API), phím tắt (`M`: mic, `V`: camera, `W`: bảng trắng, `C`: chat), tự động báo rời phòng tức thì qua HTTP Beacon khi đóng tab.
- **Vượt NAT/tường lửa**: hỗ trợ cấu hình máy chủ TURN/TURNS (Coturn) sinh token tạm thời theo HMAC-SHA1 và tự động chuyển sang chế độ relay khi kết nối trực tiếp gặp sự cố.

## Công nghệ sử dụng

- **Client**: React 18, TypeScript, Vite, Tailwind CSS, Socket.IO Client
- **Server**: NestJS 10, Socket.IO (`@nestjs/platform-socket.io`), `@nestjs/serve-static`
- **Triển khai**: Docker multi-stage build, Caddy (HTTPS tự động), Coturn (STUN/TURN/TURNS)

## Yêu cầu môi trường

- Node.js >= 20 và npm
- Docker & Docker Compose (chỉ cần khi triển khai production kèm Caddy và Coturn)

## Cài đặt và chạy local

### 1. Cài đặt dependencies

```bash
npm run install:all
```

### 2. Chạy môi trường phát triển

```bash
npm run dev
```

Lệnh này khởi chạy song song:
- Frontend (Vite HMR): `http://localhost:5173` (tự proxy `/socket.io`, `/api`, `/health` sang backend)
- Backend (NestJS + Socket.IO): `http://localhost:3001`

### 3. Build và chạy bản production (Single Artifact)

```bash
npm run build
npm run start:prod
```

Quá trình build sẽ xuất frontend vào `server/frontend/` và biên dịch backend vào `server/dist/`. Sau khi chạy `start:prod`, toàn bộ giao diện web, REST API và WebSocket đều phục vụ tại `http://localhost:3001`.

### 4. Chạy kiểm thử

```bash
npm test
```

Bộ kiểm thử tự động (`server/src/test-signaling.ts`) gồm 13 kịch bản: vào phòng và phân vai Polite/Impolite, chặn phòng đầy 1-1, đồng bộ đa camera, trao đổi SDP Offer/Answer và ICE, chat, ngắt kết nối, đồng bộ trạng thái ghim cho người vào sau, API `/api/ice-servers` (STUN/custom/Coturn HMAC), cơ chế khóa và cộng tác bảng trắng, đồng bộ epoch khi reconnect-relay, thu hồi slot theo `clientId`, và HTTP Beacon `/api/leave-room`.

## Biến môi trường

### Backend (`server/`)

Nếu không cấu hình biến TURN, server mặc định trả về Google STUN công cộng (phù hợp khi phát triển trên mạng nội bộ).

| Biến | Mặc định | Mô tả |
| --- | --- | --- |
| `PORT` | `3001` | Cổng HTTP và WebSocket của NestJS |
| `TURN_HOST` (hoặc `DOMAIN`) | — | Tên miền máy chủ Coturn (dùng cùng `TURN_STATIC_AUTH_SECRET`) |
| `TURN_STATIC_AUTH_SECRET` (hoặc `COTURN_SECRET`) | — | Chuỗi bí mật dùng chung để sinh credential TURN tạm thời (HMAC-SHA1) |
| `TURN_CREDENTIAL_TTL` | `43200` | Thời hạn credential TURN tính bằng giây |
| `TURN_URLS` (hoặc `TURN_URL`) | — | Danh sách URL TURN phân tách bằng dấu phẩy (khi dùng TURN ngoài hoặc tài khoản tĩnh) |
| `TURN_USERNAME` | — | Tài khoản TURN tĩnh (tùy chọn, đi kèm `TURN_URLS`) |
| `TURN_CREDENTIAL` | — | Mật khẩu TURN tĩnh (tùy chọn, đi kèm `TURN_URLS`) |

### Docker Compose (`.env`)

Tham khảo mẫu tại [.env.docker.example](.env.docker.example):

| Biến | Bắt buộc | Mô tả |
| --- | --- | --- |
| `DOMAIN` | Có | Tên miền đã trỏ bản ghi A về IP VPS (không gồm `https://`) |
| `PUBLIC_IP` | Có | IP public của VPS |
| `PRIVATE_IP` | Không | IP nội bộ của VPS nếu máy chủ nằm sau NAT (AWS EC2, GCP, Oracle Cloud...) |
| `TURN_SECRET` | Có | Chuỗi bí mật dùng chung giữa NestJS và Coturn (`openssl rand -hex 32`) |
| `TURN_CREDENTIAL_TTL` | Không | Thời hạn token TURN, mặc định `43200` giây |
| `TURN_MIN_PORT` / `TURN_MAX_PORT` | Không | Dải cổng UDP relay của Coturn, mặc định `49152`–`50500` |

## Triển khai với Docker (VPS)

Stack Docker gồm 3 service trong `docker-compose.yml`:
- `app`: container Node.js chạy bản build NestJS + React ở cổng nội bộ `3001`.
- `caddy`: reverse proxy, tự động cấp chứng chỉ Let's Encrypt và phục vụ sơ đồ kiến trúc tại `/architecture`.
- `coturn`: máy chủ STUN/TURN/TURNS (`network_mode: host`), tự đọc chứng chỉ SSL từ volume của Caddy để bật TURNS trên cổng `5349`.

Các bước triển khai trên VPS:

1. Mở các cổng firewall cần thiết:
   - `80/tcp`, `443/tcp`, `443/udp` (HTTP/HTTPS)
   - `3478/tcp`, `3478/udp` (STUN/TURN)
   - `5349/tcp` (TURNS qua TLS)
   - `49152-50500/udp` (dải cổng media relay của Coturn)
2. Tạo file `.env` từ mẫu và điền thông số:
   ```bash
   cp .env.docker.example .env
   ```
3. Build và khởi chạy:
   ```bash
   docker compose up -d --build
   ```
4. Nếu lần chạy đầu `coturn` khởi động trước khi Caddy kịp lấy chứng chỉ SSL, khởi động lại `coturn` sau vài chục giây để kích hoạt TURNS:
   ```bash
   docker compose restart coturn
   ```

## Endpoints

| Endpoint | Giao thức | Mô tả |
| --- | --- | --- |
| `/` | HTTP | Giao diện web (SPA phục vụ từ `server/frontend/`) |
| `/health` | GET | Trạng thái server, thời gian chạy và số phòng đang mở |
| `/api/ice-servers` | GET | Danh sách STUN/TURN và credential cho `RTCPeerConnection` |
| `/api/leave-room` | POST | Nhận beacon rời phòng khi người dùng đóng tab hoặc thoát trình duyệt |
| `/socket.io/` | WebSocket | Kênh signaling WebRTC, đồng bộ camera, bảng trắng và chat |
| `/architecture` | GET | Sơ đồ kiến trúc hệ thống (chỉ có khi chạy qua Caddy trong Docker) |

## Cấu trúc thư mục

```text
.
├── client/                     # Frontend (React + TypeScript + Vite + Tailwind)
│   └── src/
│       ├── constants/          # Cấu hình STUN mặc định, bậc độ phân giải, ngưỡng VAD
│       ├── features/
│       │   ├── lobby/          # Phòng chờ kiểm tra thiết bị và nhập mã phòng
│       │   ├── room/           # Giao diện phòng gọi, lưới video, quản lý camera, chat
│       │   ├── webrtc/         # Hooks quản lý RTCPeerConnection, media, audio level
│       │   └── whiteboard/     # Bảng trắng cộng tác và công cụ vẽ
│       └── types/              # Kiểu dữ liệu phía client
├── server/                     # Backend (NestJS + Socket.IO + ServeStatic)
│   └── src/
│       ├── config/             # Cấu hình cổng, giới hạn phòng, heartbeat
│       ├── health/             # Endpoint GET /health
│       ├── ice/                # Endpoint GET /api/ice-servers và sinh token Coturn
│       ├── signaling/          # WebSocket Gateway, RoomService, HTTP leave beacon
│       ├── types/              # Kiểu dữ liệu signaling và whiteboard
│       └── test-signaling.ts   # Bộ kiểm thử tự động (13 kịch bản)
├── deploy/                     # Caddyfile và entrypoint khởi chạy Coturn
├── docs/                       # Tài liệu kỹ thuật và sơ đồ kiến trúc
├── Dockerfile                  # Multi-stage build (client -> server -> runtime)
├── docker-compose.yml          # Triển khai app + Caddy + Coturn
└── .env.docker.example         # Mẫu biến môi trường cho Docker Compose
```

## Tài liệu liên quan

- [docs/technical_challenges.md](docs/technical_challenges.md): Phân tích các vấn đề kỹ thuật (băng thông USB, Glare/Perfect Negotiation, phân tách đa luồng RTP, kiểm soát tắc nghẽn).
- [docs/system-architecture.html](docs/system-architecture.html): Sơ đồ kiến trúc tổng thể hệ thống.
