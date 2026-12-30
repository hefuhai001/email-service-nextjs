# 邮件服务（Email Service）

基于 **Next.js 16 + Prisma + MySQL + RabbitMQ** 的自托管邮件发送系统：对外提供发信 API，通过独立 Worker 进程异步投递，支持模板、定时发送、附件、幂等提交、失败重试、死信重放、退信抑制与管理后台。

## 功能特性

- **发信 API**：`POST /api/v1/emails`，API Key 鉴权，支持模板 + 变量、原始 HTML/文本、附件（Base64，单文件 ≤ 5MB、总数 ≤ 5 个、合计 ≤ 15MB）、定时发送、优先级、业务元数据、幂等键。
- **异步投递**：邮件先落库再进入 RabbitMQ，Worker 独立消费并通过 SMTP（Nodemailer）发送；失败按 5s → 30s → 5m 退避重试，默认最多 5 次，耗尽或永久失败进入死信队列。
- **定时发送**：`scheduledAt` 存 MySQL，Worker 定时扫描到期任务入队；支持取消。
- **发送记录**：完整状态机（定时待发 / 待入队 / 队列中 / 发送中 / 已发送 / 已送达 / 已退信 / 发送失败 / 已取消）、事件时间线、失败原因、重发、重新入队。
- **模板系统**：后台维护模板（HTML + 纯文本 + `{{变量}}` 定义），支持预览（sandbox iframe）、测试发送、发布/草稿、版本快照。
- **回执追踪**：`POST /api/webhooks/provider` 接收送达/退信/投诉回执，自动更新状态并将退信/投诉地址加入抑制名单。
- **SMTP 可配置**：后台「SMTP 设置」页面可修改服务器、端口、SSL/TLS 模式（465 SSL/TLS、587 STARTTLS、无加密）、邮箱账号、密码/授权码（AES-256-GCM 加密存库）、发件人名称/邮箱与 Reply-To；环境变量作为初始默认值。
- **管理后台**：登录认证（JWT Cookie + `proxy.ts` 守卫 + 登录失败限流）、概览统计、队列状态、发送记录、模板、死信队列、抑制名单、API Key（创建/吊销）、SMTP 设置。

## 技术栈

| 层 | 选型 |
| --- | --- |
| Web | Next.js 16.5（App Router、Cache Components）、React 19、Tailwind CSS 4 |
| 数据库 | MySQL 8 + Prisma 7（`prisma-client` 生成器 + `@prisma/adapter-mariadb`） |
| 消息队列 | RabbitMQ（`amqplib` 2.x） |
| 发信 | Nodemailer（SMTP 连接池） |
| 校验/认证 | zod 4、jose（HS256 JWT）、bcryptjs |
| 日志 | pino（JSON 结构化日志） |
| 测试 | vitest（单元）、Mailpit / 本地 SMTP Sink（端到端） |

## 架构

```mermaid
flowchart LR
    C[调用方系统] -->|POST /api/v1/emails| API[Next.js API]
    U[后台用户] --> UI[管理后台页面 / Server Actions]
    API --> DB[(MySQL)]
    API -->|publish| MQ[[RabbitMQ]]
    UI --> DB
    MQ --> W[Worker 进程]
    W -->|SMTP| SMTP[SMTP 服务器]
    W --> DB
    W -->|回执 Webhook| API
```

- Web 进程只负责接收请求、校验、落库、入队；发送、重试、定时扫描、Outbox 补偿全部在独立 Worker 进程。
- **先落库后入队**：`POST /api/v1/emails` 写入 `EmailMessage(status=PENDING)` 后发布到 RabbitMQ（发布确认）；发布失败时 Worker 的 Outbox 补偿任务（每 30s 扫描超过 30s 仍为 `PENDING` 的记录）会重新发布。
- **幂等**：API 支持 `Idempotency-Key`（相同键 + 相同请求返回同一消息，不同请求返回 409）；Worker 通过条件更新 `PENDING/QUEUED → SENDING` 抢占任务，重复投递不会重复发送；SMTP `Message-ID` 固定为 `<{messageId}@{domain}>`。
- **队列拓扑**：
  - `email.exchange`（direct）→ `email.send.q`（主队列，`x-max-priority: 5`）、`email.webhook.q`
  - `email.retry.exchange` → `email.retry.5s.q` / `email.retry.30s.q` / `email.retry.5m.q`（TTL + 死信回投主队列）
  - `email.dead.exchange` → `email.dlq`（死信队列）
  - 主队列拒绝的消息通过 DLX 进入 `email.dlq`。

## 快速开始

### 前置要求

- Node.js ≥ 22、pnpm 11
- MySQL 8（本地已安装或用 `docker compose up -d mysql`）
- RabbitMQ（本地已安装或用 `docker compose up -d rabbitmq`）
- 本地测试收信：Mailpit（`docker compose up -d mailpit`）或项目内置 SMTP Sink（`pnpm smtp:sink`，监听 `127.0.0.1:1025`，邮件保存为 JSON/EML 到 `storage/dev-sink/`）

### 1. 安装依赖

```bash
pnpm install
```

`postinstall` 会自动执行 `prisma generate`，生成客户端到 `lib/generated/prisma`（已 gitignore）。

### 2. 配置环境变量

复制 `.env.example` 为 `.env` 并填写：

```bash
cp .env.example .env
```

```env
APP_URL=http://localhost:3000
SESSION_SECRET=<openssl rand -hex 32>
ENCRYPTION_KEY=<openssl rand -hex 32>          # 用于加密 SMTP 密码，必须 64 位十六进制
DATABASE_URL="mysql://root:12345678@localhost:3306/email_service"
RABBITMQ_URL="amqp://guest:12345678@localhost:5672"
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
MAIL_FROM_EMAIL=noreply@example.com
MAIL_FROM_NAME="Email Service"
WEBHOOK_SECRET=<随机字符串，回执接口校验用>
STORAGE_DIR=./storage
WORKER_PREFETCH=10
WORKER_MAX_ATTEMPTS=5
SCHEDULER_INTERVAL_MS=30000
OUTBOX_SWEEP_INTERVAL_MS=30000
```

> 数据库 `email_service` 会在首次执行 `prisma migrate` 时自动创建（需要账号有建库权限）。

### 3. 初始化数据库与种子数据

```bash
pnpm db:migrate     # 开发环境：应用迁移（首次会创建数据库）
# 或生产环境：pnpm db:deploy
pnpm db:seed        # 创建管理员、默认 SMTP 配置、示例模板、默认 API Key
```

种子脚本输出：

- 管理员账号：`admin@example.com` / `admin123`（可用 `ADMIN_EMAIL` / `ADMIN_PASSWORD` 覆盖后重新执行 seed）
- 默认 API Key：仅在首次创建时打印一次（`API_KEY=esk_...`），请妥善保存；也可在后台「API Key」页面创建新的 Key。

### 4. 启动服务

```bash
# 本地开发（三个终端，或使用进程管理器）
pnpm dev            # Next.js 管理后台 + API：http://localhost:3000
pnpm worker:dev     # Worker（tsx watch，自动重启）
pnpm smtp:sink      # 本地 SMTP 测试收信（若没有 Mailpit）
```

打开 http://localhost:3000 ，使用管理员账号登录。

### 常用脚本

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 启动 Next.js 开发服务器 |
| `pnpm build` / `pnpm start` | 生产构建 / 启动 Web |
| `pnpm worker:dev` / `pnpm worker:start` | 启动 Worker（开发 watch / 生产） |
| `pnpm db:generate` | 生成 Prisma Client |
| `pnpm db:migrate` | 创建并应用开发迁移 |
| `pnpm db:deploy` | 应用已有迁移（生产） |
| `pnpm db:seed` | 初始化种子数据 |
| `pnpm db:studio` | Prisma Studio |
| `pnpm test` | 运行 vitest 单元测试 |
| `pnpm typecheck` | `next typegen && tsc --noEmit` |
| `pnpm lint` | ESLint |
| `pnpm smoke:queue` | RabbitMQ 拓扑 / 重试 / 死信冒烟测试 |
| `pnpm smtp:sink` | 启动本地 SMTP Sink（1025 端口，保存到 `storage/dev-sink/`） |
| `pnpm e2e:send` | 端到端测试：模板发信、幂等、附件、定时、取消、鉴权、回执 |
| `pnpm e2e:retry` | 端到端测试：失败重试、死信队列、死信重放、抑制名单 |

## SMTP 配置

两种方式（数据库配置优先于环境变量）：

1. **后台「SMTP 设置」页面**（推荐）：填写 SMTP 服务器、端口、SSL/TLS 加密方式（启用 SSL/TLS / STARTTLS / 不加密）、邮箱账号、密码/授权码、发件人名称/邮箱、Reply-To。页面顶部展示当前生效配置及来源（数据库 / 环境变量），可点击「测试 SMTP 连接」校验认证，也可填写测试收件人点击「发送测试邮件」立即真实发送一封并返回 SMTP 结果。密码使用 `ENCRYPTION_KEY` 进行 AES-256-GCM 加密存储，页面不会回显。
2. **环境变量**：`SMTP_HOST`、`SMTP_PORT`、`SMTP_SECURE`（`true` → SSL/TLS，`false` 且端口 587 → STARTTLS，其余 → 不加密）、`SMTP_USER`、`SMTP_PASS`、`MAIL_FROM_EMAIL`、`MAIL_FROM_NAME`。仅当数据库中还没有 SMTP 配置时作为默认值 / 回退值。

常见配置：

| 服务商类型 | 端口 | 加密方式 |
| --- | --- | --- |
| SSL/TLS | 465 | 启用 SSL/TLS（`SSL_TLS`） |
| STARTTLS | 587 | 关闭 SSL/TLS，使用 STARTTLS（`STARTTLS`） |
| 本地 Mailpit / Sink | 1025 | 不加密（`NONE`） |

> 提示：发件邮箱通常需要与 SMTP 登录账号一致，否则服务商可能拒信（如 553 / 501 错误）。真实发信建议配置域名的 SPF、DKIM、DMARC。

## API 文档

所有对外接口使用 API Key 鉴权：

```http
Authorization: Bearer esk_xxxxxxxxxxxxxxxx
```

### 1. 提交发送邮件

`POST /api/v1/emails`

请求头：

| 请求头 | 必填 | 说明 |
| --- | --- | --- |
| `Authorization` | 是 | `Bearer <API Key>` |
| `Idempotency-Key` | 否 | 幂等键（≤ 200 字符）；相同键 + 相同请求返回同一消息（200），不同请求返回 409 |
| `Content-Type` | 是 | `application/json` |

请求体字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `to` | string \| string[] | 收件人，必填（1–50 个） |
| `cc` / `bcc` | string[] | 抄送 / 密送（各 ≤ 50） |
| `from` | string | 可选；若提供必须与当前配置的发件邮箱一致 |
| `replyTo` | string | 回复地址；默认使用 SMTP 设置中的 Reply-To |
| `subject` | string | 邮件主题；使用模板时可选（默认取模板主题，可覆盖） |
| `html` / `text` | string | 原始正文（二选一或同时提供）；与 `template` 互斥 |
| `template` | string | 模板标识（slug），必须为已发布状态 |
| `variables` | object | 模板变量，必填变量缺失返回 422 |
| `attachments` | array | 附件：`[{ filename, contentType?, contentBase64 }]`；单文件 ≤ 5MB，最多 5 个，合计 ≤ 15MB |
| `scheduledAt` | string \| null | ISO 8601 时间（带时区偏移）；晚于当前时间则进入定时发送，否则立即发送；最多一年内 |
| `priority` | number | 0–5，默认 0（数值越大越优先） |
| `metadata` | object | 业务元数据，原样保存并返回 |

响应：`202 Accepted`（幂等重放返回 `200`）

```json
{
  "id": "3f0c1c9e-...",
  "status": "QUEUED",
  "to": ["user@example.com"],
  "subject": "欢迎加入，张三！",
  "scheduledAt": null,
  "createdAt": "...",
  "updatedAt": "..."
}
```

示例：模板邮件

```bash
curl -X POST http://localhost:3000/api/v1/emails \
  -H "Authorization: Bearer $API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-12345-welcome" \
  -d '{
    "to": ["user@example.com"],
    "template": "welcome",
    "variables": { "name": "张三", "actionUrl": "https://example.com/verify" },
    "metadata": { "orderId": "12345" }
  }'
```

示例：原始 HTML + 附件 + 定时发送

```bash
curl -X POST http://localhost:3000/api/v1/emails \
  -H "Authorization: Bearer $API_KEY" \
  -H "Content-Type: application/json" \
  -d "{
    \"to\": \"user@example.com\",
    \"subject\": \"月度账单\",
    \"html\": \"<p>详见附件</p>\",
    \"scheduledAt\": \"2026-12-31T09:00:00+08:00\",
    \"attachments\": [{
      \"filename\": \"invoice.txt\",
      \"contentType\": \"text/plain\",
      \"contentBase64\": \"$(printf 'hello' | base64)\"
    }]
  }"
```

### 2. 查询发送状态

`GET /api/v1/emails/:id`

返回消息详情与事件时间线（`events`：created / scheduled / queued / retry / sent / delivered / bounced / failed / cancelled / replayed 等）。

### 3. 取消发送

`POST /api/v1/emails/:id/cancel`

仅 `SCHEDULED` / `PENDING` / `QUEUED` 状态可取消；已开始发送或已终态返回 409。

### 4. 回执 Webhook

`POST /api/webhooks/provider`

请求头：`X-Webhook-Secret: <WEBHOOK_SECRET>`

```json
{
  "messageId": "<消息 ID>",
  "event": "delivered | bounced | complained",
  "email": "user@example.com",
  "detail": { "smtpCode": 250 }
}
```

- `delivered`：`SENT → DELIVERED` 并记录事件
- `bounced`：`SENT/DELIVERED → BOUNCED`，记录事件，并将 `email` 加入抑制名单
- `complained`：记录事件，并将 `email` 加入抑制名单

### 5. 健康检查

`GET /api/health` → `200 {"status":"ok","checks":{"database":true,"rabbitmq":true}}`，任一依赖不可用返回 503。

### 错误约定

| 状态码 | 说明 |
| --- | --- |
| 400 | 参数校验失败 / 非法 Base64 / 附件超限 |
| 401 | API Key 缺失、无效、已吊销或已过期 |
| 404 | 消息不存在 |
| 409 | 幂等键冲突 / 当前状态不可取消 |
| 413 | 请求体过大（> 20MB） |
| 422 | 模板不存在/未发布、变量缺失、收件人在抑制名单 |
| 503 | 队列或依赖暂不可用 |

## 管理后台

访问 http://localhost:3000 ，未登录会重定向到 `/login`。

| 页面 | 路径 | 功能 |
| --- | --- | --- |
| 概览 | `/` | 发送记录总数、近 24 小时发送量、已送达、失败数、处理中/定时数量、最近 8 条记录、RabbitMQ 各队列积压与消费者数 |
| 发送记录 | `/messages` | 按状态/主题/ID 筛选、分页、状态徽章 |
| 发送详情 | `/messages/[id]` | 完整字段、状态时间线、HTML 预览（sandbox）、纯文本、附件列表、错误信息、重发/取消/重新入队 |
| 模板 | `/templates` | 列表、新建、编辑、变量定义、预览、测试发送（同步调用 SMTP 并返回真实结果）、发布（生成版本快照）/转为草稿/删除 |
| 死信队列 | `/dead-letters` | 失败记录列表与原因、重新入队、清空 RabbitMQ 死信队列、队列统计 |
| 抑制名单 | `/suppressions` | 手动添加/移除，自动接收退信与投诉地址 |
| API Key | `/api-keys` | 创建（明文仅展示一次，可复制）、设置有效期、吊销、最近使用时间 |
| SMTP 设置 | `/settings` | 当前生效配置概览，配置 SMTP 服务器/端口/SSL-TLS 加密方式/账号/密码/发件人/Reply-To，测试连接、发送测试邮件并保存 |

角色：`ADMIN`（全部权限）、`OPERATOR`（可读写）、`VIEWER`（只读，写操作会被拒绝）。

## 测试

```bash
pnpm test          # 单元测试：模板渲染与转义、重试分级、SMTP 错误分类、密钥加解密、API Key、请求校验
```

端到端测试需要先启动依赖与服务（MySQL、RabbitMQ、`pnpm smtp:sink`、`pnpm dev`、`pnpm worker:dev`）：

```bash
pnpm e2e:send      # 模板发信、幂等、原始 HTML + 附件、定时发送、取消、API Key 鉴权、回执 Webhook
pnpm e2e:retry     # 451 临时失败 → 重试 → 耗尽进入死信队列 → 恢复 SMTP 后重放成功；抑制名单拦截
```

`pnpm e2e:send` 与 `pnpm e2e:retry` 会临时修改数据库中的 SMTP 设置指向本地测试收信（`127.0.0.1:1025`）或内置失败 SMTP 服务（端口 2526），结束时自动恢复原配置，不会影响你已保存的真实 SMTP 设置。

## 生产部署

### 方式一：直接部署（Node 进程）

```bash
pnpm install --frozen-lockfile
pnpm prisma generate
pnpm db:deploy                 # 应用迁移（不会执行 seed，首次部署可再执行 pnpm db:seed）
pnpm build
pnpm start                     # Web：默认 3000 端口
pnpm worker:start              # Worker：独立进程（建议使用 systemd / pm2 / supervisor 守护）
```

- 生产环境必须配置 `NODE_ENV=production`、强随机 `SESSION_SECRET`、`ENCRYPTION_KEY`、`WEBHOOK_SECRET`，并通过 HTTPS 反向代理访问（Cookie 在 production 下带 `Secure`）。
- Web 与 Worker 共享同一个 MySQL 与 RabbitMQ；Worker 可水平扩展多个实例（幂等抢占保证不会重复发送）。
- 上传的附件保存在 `STORAGE_DIR`（默认 `./storage`），多实例部署前请改用共享存储（NFS / 对象存储）或为 Web 与 Worker 挂载同一卷。

### 方式二：Docker

```bash
# 1. 启动基础设施（MySQL、RabbitMQ、Mailpit）
docker compose up -d mysql rabbitmq mailpit

# 2. 构建应用镜像
docker compose --profile app build web worker

# 3. 首次部署：执行迁移与种子数据
docker compose --profile app run --rm web pnpm db:deploy
docker compose --profile app run --rm web pnpm db:seed

# 4. 启动 Web 与 Worker
docker compose --profile app up -d web worker
```

> 首次部署前请确保根目录存在 `.env`（`SESSION_SECRET`、`ENCRYPTION_KEY`、`WEBHOOK_SECRET` 必须为有效值）；compose 中的 `DATABASE_URL`、`RABBITMQ_URL`、`SMTP_HOST` 会自动覆盖为容器内地址。

或单独构建镜像：

```bash
docker build --target web -t email-service-web .
docker build --target worker -t email-service-worker .
```

> Docker 相关文件在无 Docker 环境下编写，首次使用请按实际环境核对网络与卷配置。

### 数据库迁移

修改 `prisma/schema.prisma` 后：

```bash
pnpm prisma migrate dev --name <change_name>   # 开发环境生成迁移
pnpm db:deploy                                 # 部署环境应用迁移
```

### 运维排查

| 现象 | 排查方向 |
| --- | --- |
| 后台打不开 / API 500 | 查看 Web 日志；`GET /api/health` 检查 MySQL 与 RabbitMQ |
| 邮件一直 `PENDING` | RabbitMQ 是否可达、Worker 是否运行、队列是否有消费者 |
| 邮件 `FAILED` | 详情页查看 `lastError`；常见为 SMTP 认证失败、发件邮箱与账号不一致、被收件方拒收（5xx 不重试） |
| 邮件长时间 `QUEUED` | 检查 Worker 日志与 RabbitMQ 队列积压；重试消息会停留在 `email.retry.*` 延迟队列 |
| 定时邮件未发送 | Worker 定时扫描默认每 30s 一次（`SCHEDULER_INTERVAL_MS`）；确认 Worker 正常运行 |
| 收件人报 422 suppressed | 收件人在抑制名单中，可在后台「抑制名单」移除 |
| 附件丢失 | 确认 Web 与 Worker 的 `STORAGE_DIR` 指向同一目录且可读写 |

## 目录结构

```
app/
  (dashboard)/          # 管理后台页面与 Server Actions
  api/v1/emails/        # 对外发信 API
  api/webhooks/provider # 回执 Webhook
  api/health            # 健康检查
  login/                # 登录页与认证 Action
worker/                 # 独立 Worker：发送消费、回执消费、定时扫描、Outbox 补偿
lib/
  auth/                 # 会话 JWT、API Key 鉴权
  email/                # 邮件业务服务（提交、取消、重发、重放、事件记录）
  mailer/               # 模板渲染、SMTP 配置、Nodemailer Provider
  queue/                # RabbitMQ 拓扑、连接管理、发布者
  validation/           # zod 校验
  db.ts / env.ts / crypto.ts / storage.ts / display.ts / logger.ts
prisma/                 # schema、迁移、seed
scripts/                # 冒烟测试、本地 SMTP Sink、端到端测试
tests/                  # vitest 单元测试
docs/development-plan.md
```

## 环境变量一览

| 变量 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- |
| `APP_URL` | 否 | `http://localhost:3000` | 应用地址 |
| `SESSION_SECRET` | 是 | — | 会话 JWT 签名密钥（≥ 16 字符） |
| `ENCRYPTION_KEY` | 是 | — | SMTP 密码加密密钥（64 位 hex） |
| `DATABASE_URL` | 是 | — | MySQL 连接串 |
| `RABBITMQ_URL` | 是 | — | RabbitMQ 连接串 |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` | 否 | localhost / 1025 / false / 空 | 初始 SMTP 默认配置（后台可覆盖） |
| `MAIL_FROM_EMAIL` / `MAIL_FROM_NAME` | 否 | noreply@example.com / Email Service | 初始发件人 |
| `WEBHOOK_SECRET` | 否 | 空 | 回执 Webhook 共享密钥；为空时回执接口返回 503 |
| `STORAGE_DIR` | 否 | `./storage` | 附件存储目录 |
| `WORKER_PREFETCH` | 否 | `10` | Worker 消费预取数 |
| `WORKER_MAX_ATTEMPTS` | 否 | `5` | 单封邮件最大尝试次数（含首次） |
| `SCHEDULER_INTERVAL_MS` | 否 | `30000` | 定时邮件扫描间隔 |
| `OUTBOX_SWEEP_INTERVAL_MS` | 否 | `30000` | Outbox 补偿扫描间隔 |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | 否 | admin@example.com / admin123 | seed 管理员账号 |
