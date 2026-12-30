# 邮件系统开发计划（Next.js + Prisma + MySQL + RabbitMQ）

> 目标：在 `email-service-nextjs` 中从零搭建一个可自托管的邮件发送服务 + 管理后台。
> 技术基线：Next.js 16（App Router、`cacheComponents`）、React 19、Tailwind 4、pnpm、Prisma + MySQL、RabbitMQ（amqplib）、Nodemailer。
> 预计工作量：**MVP 约 9–11 人日**，按里程碑分 3 次交付。

---

## 1. 目标与范围

### MVP 必须包含

1. **对外发信 API**：通过 API Key 提交邮件（收件人、主题、HTML/文本、模板 + 变量、附件、定时发送、幂等键），返回 202 + 消息 ID，可查询状态。
2. **模板系统**：后台维护模板（slug、主题、HTML、变量定义），支持预览与测试发送；发送时按模板 + 变量渲染。
3. **异步投递**：邮件先落库再进入 RabbitMQ，独立 Worker 进程消费并通过 SMTP 发送；失败按退避策略重试，超过次数进入死信队列。
4. **状态追踪**：完整状态机与事件日志（`PENDING → QUEUED → SENDING → SENT → DELIVERED / FAILED / BOUNCED`），后台可查看、重发、取消、重放死信。
5. **管理后台**：登录、概览、消息列表/详情、模板管理、API Key 管理、发件身份管理、死信队列视图。
6. **基础可靠性**：幂等提交、幂等消费（防重复发送）、发布确认、优雅停机、健康检查。

### 明确不做（后续迭代）

- 收信（Inbound）/ IMAP 邮箱抓取
- 可视化拖拽模板编辑器、A/B 测试、营销自动化流程
- 多租户计费、配额账单
- 打开/点击追踪与链接重写（留接口，Phase 6 之后可选）
- 复杂权限体系（MVP 仅 ADMIN / OPERATOR / VIEWER 三角色）

### 默认假设（如与预期不符请指出，计划可调整）

| 决策点 | 默认选择 | 理由 |
| --- | --- | --- |
| 发信通道 | SMTP（Nodemailer），开发用 Mailpit | 自托管、无厂商绑定；通过 Provider 接口为 SES/Resend 预留扩展位 |
| 模板存储 | 数据库存 HTML + `{{变量}}`，zod 校验变量 schema | 后台可直接维护，无需重新部署；内置系统邮件用 React Email 渲染成 HTML 种子导入 |
| 后台认证 | 邮箱 + 密码 + 签名 Cookie（`jose`），种子管理员账号 | 不引入外部依赖，满足单团队使用 |
| 定时发送 | MySQL 存 `scheduledAt`，Worker 轮询扫描到期任务后入队 | 不依赖 RabbitMQ 延迟插件，任务可查询、可取消 |
| 附件 | 本地磁盘/对象存储存文件，DB 存元数据（MVP 限制 5MB/封） | 先跑通链路，存储可替换 |
| 部署形态 | Docker Compose：`web`、`worker`、`mysql`、`rabbitmq` | 本地开发与生产一致 |

---

## 2. 总体架构

```mermaid
flowchart LR
    subgraph Client
        C[调用方系统]
        U[后台用户浏览器]
    end

    subgraph Web["Next.js (web)"]
        API["/api/v1/emails 等 API"]
        UI[管理后台页面 / Server Actions]
        PUB[Queue Publisher]
    end

    subgraph Infra
        DB[(MySQL / Prisma)]
        MQ[[RabbitMQ]]
    end

    subgraph Worker["Node Worker (独立进程)"]
        SCH[定时任务扫描]
        RELAY[Outbox 补偿发布]
        CONS[发送消费者]
        WH[Webhook 消费者]
        SMTP[SMTP Provider / Nodemailer]
    end

    EXT[Mailpit / 真实 SMTP / 邮件服务商]

    C --> API
    U --> UI
    API --> DB
    API --> PUB
    UI --> DB
    PUB --> MQ
    SCH --> DB
    SCH --> PUB
    RELAY --> DB
    RELAY --> PUB
    MQ --> CONS
    MQ --> WH
    CONS --> SMTP --> EXT
    CONS --> DB
    WH --> DB
    EXT -. 投递回执 Webhook .-> API
```

**核心原则**

- **Web 进程只负责接收请求、落库、入队**，不做长连接消费；发送与重试全部在独立 Worker 进程中，避免 Next.js 部署模型（Serverless/多实例/热更新）带来的消费者不稳定问题。
- **先落库、后入队**：`POST /api/v1/emails` 在一个事务里写 `EmailMessage(status=PENDING)`，提交后立即发布到 RabbitMQ（发布确认）。若发布失败，Worker 的 Outbox 补偿任务会扫描超过 30s 仍为 `PENDING` 的记录重新发布，保证消息不丢。
- **至少一次投递 + 幂等消费**：Worker 用条件更新 `updateMany({ where: { id, status: QUEUED }, data: { status: SENDING } })` 抢占任务，重复消息直接 ack 跳过；固定 `Message-ID` 为 `<{messageId}@{domain}>` 便于上游去重。

---

## 3. 技术选型

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 框架 | Next.js 16.5（App Router） | 项目已有；注意 16 中 Middleware 更名为 `proxy.ts`，且开启了 `cacheComponents`，动态页面/数据需遵循新版缓存约定 |
| 样式 | Tailwind CSS 4 | 项目已内置 |
| ORM | Prisma（当前最新大版本）+ `@prisma/adapter-mariadb` | Prisma 7+ 使用 driver adapter 连接 MySQL；采用 `prisma-client` 生成器输出到 `lib/generated/prisma`，具体版本以安装时实际 API 为准 |
| 数据库 | MySQL 8.x（Docker） | 本地与生产一致，使用 utf8mb4 |
| 消息队列 | RabbitMQ 4.x + management 插件 | 本地 Docker 起，带管理界面 `:15672` |
| MQ 客户端 | `amqplib` | 手写拓扑声明、发布确认、消费封装，不引入过重框架 |
| 发信 | `nodemailer` | SMTP 连接池；封装 `MailProvider` 接口便于接 SES/Resend |
| 校验 | `zod` 4 | API 入参、模板变量、环境变量统一校验 |
| 模板渲染 | 轻量占位符替换（`{{var}}`，HTML 转义）+ React Email（系统邮件） | 后台模板存 HTML；系统内置模板用 `@react-email/components` 编写并导出 HTML |
| 认证 | `jose`（JWT Cookie 会话）+ `bcryptjs` | 简单可靠；API Key 使用 SHA-256 哈希存储，仅创建时展示一次 |
| Worker 运行 | `tsx`（开发 `tsx watch`，生产可用 `tsx` 或 `tsup` 打包） | 与 Next 共享 `lib/` 代码与 tsconfig 路径别名 |
| 日志 | `pino`（或先 `console` + 统一 logger 封装） | 带 `messageId` 关联，便于排查 |
| 测试 | `vitest`（单元）+ 脚本化 E2E（Mailpit + Docker） | 覆盖渲染、重试策略、幂等逻辑与端到端发信 |

> 说明：安装前先确认 `prisma` / `@prisma/client` 的匹配版本及 MySQL adapter 用法（Prisma 7 起不再内置 Rust 查询引擎，需要 driver adapter）；`amqplib` 已发布 2.x，注意与 0.x 的 API 差异。

---

## 4. 目录结构（规划）

```
email-service-nextjs/
├─ app/
│  ├─ (auth)/login/page.tsx
│  ├─ (dashboard)/
│  │  ├─ layout.tsx                 # 侧边栏 + 登录态校验
│  │  ├─ page.tsx                   # 概览：发送量、失败数、队列积压
│  │  ├─ messages/page.tsx          # 消息列表（筛选/分页）
│  │  ├─ messages/[id]/page.tsx     # 详情：状态时间线、原文、重发/取消
│  │  ├─ templates/...              # 模板列表、编辑、预览、测试发送
│  │  ├─ senders/page.tsx           # 发件身份
│  │  ├─ api-keys/page.tsx          # API Key 管理
│  │  └─ dead-letters/page.tsx      # 死信查看与重放
│  └─ api/
│     ├─ v1/emails/route.ts         # POST 提交邮件
│     ├─ v1/emails/[id]/route.ts    # GET 状态
│     ├─ v1/emails/[id]/cancel/route.ts
│     ├─ webhooks/provider/route.ts # 服务商投递回执
│     └─ health/route.ts            # DB + RabbitMQ 健康检查
├─ worker/
│  ├─ index.ts                      # 入口：连接、注册消费者、优雅停机
│  ├─ consumers/send.ts             # 发送消费（重试/死信）
│  ├─ consumers/webhook.ts          # 回执消费
│  ├─ scheduler.ts                  # 定时邮件扫描
│  └─ relay.ts                      # Outbox 补偿发布
├─ lib/
│  ├─ db.ts                         # PrismaClient 单例
│  ├─ env.ts                        # zod 校验环境变量
│  ├─ queue/
│  │  ├─ topology.ts                # exchange / queue / binding 声明
│  │  ├─ connection.ts              # 连接管理、重连、优雅关闭
│  │  ├─ publisher.ts               # 发布 + confirm + 可选持久化
│  │  └─ consumer.ts                # prefetch、ack/nack 封装
│  ├─ mailer/
│  │  ├─ provider.ts                # MailProvider 接口
│  │  ├─ smtp.ts                    # Nodemailer 实现
│  │  └─ render.ts                  # 模板渲染 + 变量校验
│  ├─ auth/                         # 会话、API Key 校验、权限
│  └─ validation/                   # zod schema
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/
│  └─ seed.ts
├─ scripts/
│  ├─ smoke-queue.ts                # MQ 冒烟测试
│  └─ e2e-send.ts                   # 端到端发信脚本
├─ docker-compose.yml               # mysql + rabbitmq + mailpit
├─ .env.example
└─ docs/development-plan.md
```

---

## 5. 数据模型（Prisma / MySQL）

```prisma
enum Role          { ADMIN OPERATOR VIEWER }
enum TemplateStatus { DRAFT PUBLISHED }
enum EmailStatus {
  SCHEDULED   // 定时待发
  PENDING     // 已落库，待入队/入队中
  QUEUED      // 已入队，等待 Worker
  SENDING     // Worker 已抢占，发送中
  SENT        // SMTP 已接受
  DELIVERED   // 回执确认送达
  BOUNCED     // 退信
  FAILED      // 永久失败或重试耗尽
  CANCELLED   // 已取消
}
```

核心表：

| 模型 | 关键字段 | 说明 |
| --- | --- | --- |
| `User` | id, email(unique), name, passwordHash, role, timestamps | 后台用户 |
| `ApiKey` | id, name, keyPrefix(unique), keyHash(unique), scopes(Json), lastUsedAt, expiresAt, revokedAt, createdById | 只存哈希；`prefix` 用于展示与检索 |
| `SenderIdentity` | id, name, email, replyTo, isDefault, isActive | 发件身份（From） |
| `Template` | id, slug(unique), name, subject, htmlBody, textBody?, variables(Json), status, currentVersion, timestamps | 模板主表 |
| `TemplateVersion` | id, templateId, version, subject, htmlBody, variables, createdById, createdAt | 发布快照，便于回滚与追溯 |
| `EmailMessage` | id, idempotencyKey(unique?), senderId, templateId?, to(Json), cc/bcc(Json?), subject, html?, text?, variables(Json?), attachments(Json?), status, priority, attempts, maxAttempts, scheduledAt?, queuedAt?, sentAt?, deliveredAt?, failedAt?, lastError?, provider?, providerMessageId?, metadata(Json?), timestamps | 核心消息表；索引 `(status, scheduledAt)`、`(status, updatedAt)`、`(createdAt)` |
| `EmailEvent` | id, messageId, type, detail(Json), createdAt | 状态机审计：queued/sending/sent/delivered/bounced/failed/retry/dead_lettered 等 |
| `Attachment` | id, messageId, filename, contentType, size, storageKey | 附件元数据（可选表，或直接存 `EmailMessage.attachments` Json + 文件） |
| `Suppression` | id, email(unique), reason(BOUNCE/COMPLAINT/MANUAL), note?, createdAt | 退信/投诉抑制名单，发送前检查 |
| `WebhookEndpoint` | id, url, secret, events(Json), isActive | 可选：向调用方回调发送结果 |

---

## 6. RabbitMQ 拓扑与可靠性设计

### 6.1 拓扑

```
Exchange: email.exchange (direct, durable)
  ├─ rk: email.send    → email.send.q      （主发送队列，durable，prefetch=10）
  └─ rk: email.webhook → email.webhook.q   （回执处理）

Exchange: email.retry.exchange (direct, durable)
  ├─ rk: retry.5s   → email.retry.5s.q     (x-message-ttl=5000,  DLX→email.exchange / email.send)
  ├─ rk: retry.30s  → email.retry.30s.q    (x-message-ttl=30000, DLX→email.exchange / email.send)
  └─ rk: retry.5m   → email.retry.5m.q     (x-message-ttl=300000,DLX→email.exchange / email.send)

Exchange: email.dead.exchange (direct, durable)
  └─ rk: email.dead    → email.dlq         （死信队列，人工重放）
```

### 6.2 重试与死信

- 消费失败区分 **可重试**（网络超时、SMTP 4xx 临时错误、限流）与 **不可重试**（地址格式非法、5xx 永久拒收、模板渲染失败）。
- 可重试：`attempts` 未达 `maxAttempts`（默认 5）时，按次数选择延迟队列（5s → 30s → 5m → 5m → 5m），发布到重试队列后 ack 原消息；Worker 同时把消息状态回写为 `QUEUED` 并记录 `EmailEvent(type=retry)`。
- 重试耗尽或不可重试：发布到 `email.dlq`，消息状态置 `FAILED`，写入 `lastError`。
- 死信重放：后台按钮/接口将消息重新置为 `PENDING`/`QUEUED` 并重新入队（或从 DLQ 消费后回投主队列，需注意与 DB 状态同步，推荐以 DB 为准：更新状态 + 重新发布）。
- 注意：每个延迟队列内 TTL 固定，避免“单队列 per-message TTL 队头阻塞”问题。

### 6.3 关键保障

- **发布确认**：publisher 开启 confirm channel，`waitForConfirms` 失败则保留 `PENDING` 交给 Outbox 补偿任务重发。
- **消费幂等**：条件更新抢占（`QUEUED → SENDING`），并发/重复投递不会重复发信。
- **手动 ack**：DB 状态更新成功后再 ack；Worker 崩溃导致消息重新入队时，靠抢占逻辑避免重复发送（若已 `SENT` 则直接 ack）。
- **优先级**：`email.send.q` 设 `x-max-priority: 5`，事务类邮件优先级高，批量邮件低（可选）。
- **优雅停机**：`SIGTERM/SIGINT` → 停止接收新消息 → 等待在途消息处理完 → 关闭 channel/connection。
- **断线重连**：连接 `error/close` 事件触发指数退避重连并重新声明拓扑（声明需幂等）。
- **健康检查**：`/api/health` 检查 MySQL 连通性与 RabbitMQ 连接状态；Worker 心跳写日志（或可选写 DB/Redis 供后台展示）。

### 6.4 状态机

```
SCHEDULED ──(到期)──▶ PENDING ──(入队)──▶ QUEUED ──(抢占)──▶ SENDING ──(成功)──▶ SENT ──(回执)──▶ DELIVERED
                                            ▲                    │
                                            └──(可重试失败)──────┤
                                                                 └──(耗尽/永久失败)──▶ FAILED
任意非终态 ──(取消)──▶ CANCELLED        SENT ──(退信)──▶ BOUNCED
```

---

## 7. 分阶段开发计划

### Phase 0：基础设施与工程基线（0.5–1 天）

- [ ] `docker-compose.yml`：MySQL 8、RabbitMQ 4（management）、Mailpit（本地收信 UI `:8025`），含健康检查与数据卷。
- [ ] 安装依赖并初始化配置：Prisma、adapter、`amqplib`、`nodemailer`、`zod`、`tsx`、`jose`、`bcryptjs`、`pino`、`vitest`；按需引入 `@react-email/components`。
- [ ] `lib/env.ts`：zod 校验环境变量；`.env.example` 补全；`.gitignore` 已忽略 `.env*`。
- [ ] `package.json` 脚本：`db:up`、`db:migrate`、`db:studio`、`db:seed`、`worker:dev`、`worker:start`、`test`、`e2e:send`。
- [ ] 在 `next.config.ts` 确认 `serverExternalPackages`（如 `amqplib`、`nodemailer`、`@prisma/client` 等是否需要外置，按实际构建结果调整）。

**验收**：`docker compose up -d` 三个服务健康；`pnpm db:migrate` 可连库；`pnpm dev` 与 `pnpm worker:dev` 均能启动。

### Phase 1：数据模型与持久层（1 天）

- [ ] 编写 `prisma/schema.prisma`（第 5 节模型），生成初始 migration。
- [ ] `lib/db.ts` Prisma 单例（开发环境防热更新重复实例）。
- [ ] `prisma/seed.ts`：管理员账号、默认发件身份、2 个示例模板（欢迎邮件、验证码）、1 个测试 API Key（控制台输出一次明文）。
- [ ] 基础验证：编写一个 `scripts/db-smoke.ts` 验证增删查。

**验收**：`prisma migrate dev` 成功；`prisma studio` 能看到种子数据；`lib/db.ts` 在 Next 与 Worker 两侧都可正常导入。

### Phase 2：RabbitMQ 基础设施（1 天）

- [ ] `lib/queue/topology.ts`：声明全部 exchange/queue/binding（含 DLX、TTL、优先级参数），启动时幂等 `assert`。
- [ ] `lib/queue/connection.ts`：连接管理、错误日志、指数退避重连、优雅关闭。
- [ ] `lib/queue/publisher.ts`：confirm channel、JSON 序列化、`persistent: true`、统一 `publish(routingKey, payload, headers)`。
- [ ] `lib/queue/consumer.ts`：封装 prefetch、手动 ack/nack、错误捕获与重试回调。
- [ ] `GET /api/health`：检查 DB（`SELECT 1`）与 RabbitMQ。
- [ ] `scripts/smoke-queue.ts`：发布测试消息，Worker 打印并 ack；模拟失败验证进入延迟队列 → 重试 → 最终 DLQ。

**验收**：冒烟脚本全流程通过；RabbitMQ 管理界面能看到拓扑与 DLQ 消息；重启 RabbitMQ 后 Worker 能自动重连。

### Phase 3：邮件发送核心链路（2 天）

- [ ] `lib/mailer/render.ts`：模板变量 schema（zod）校验 + `{{var}}` 替换 + HTML 转义；生成纯文本兜底；支持 React Email 渲染系统模板。
- [ ] `lib/mailer/provider.ts` + `smtp.ts`：`MailProvider` 接口（`send(message): { providerMessageId }`，抛出可区分重试/永久错误的类型化异常），Nodemailer 连接池 + 启动时 `verify()`。
- [ ] `POST /api/v1/emails`：API Key 鉴权（Bearer）、zod 入参校验、幂等键处理、抑制名单检查、模板渲染/校验、写库（`SCHEDULED`/`PENDING`）并发布；返回 `202 { id, status }`。
- [ ] `GET /api/v1/emails/:id`：返回状态、时间线、错误信息。
- [ ] `POST /api/v1/emails/:id/cancel`：仅 `SCHEDULED/PENDING/QUEUED` 可取消。
- [ ] `worker/consumers/send.ts`：抢占 → 渲染 → 发送 → 更新状态与事件 → ack；可重试失败走延迟队列；不可重试/耗尽入 DLQ。
- [ ] `worker/scheduler.ts`：每 30s 扫描到期的 `SCHEDULED` 消息 → 条件更新为 `PENDING` 并入队。
- [ ] `worker/relay.ts`：扫描超过 30s 的 `PENDING` 记录补发（Outbox 兜底）。
- [ ] `worker/index.ts`：注册消费者、定时器、信号处理、优雅退出。

**验收**（Mailpit）：
1. 提交邮件后 `GET` 状态变为 `SENT`，Mailpit 收到内容正确的邮件（含变量替换与附件）。
2. 相同 `Idempotency-Key` 重复提交返回同一消息 ID，不重复发送。
3. 停掉 Mailpit 模拟失败，观察重试 5 次后进入 `FAILED` 与 DLQ。
4. 定时邮件到期后自动发送；取消后不再发送。

### Phase 4：追踪、回执与可靠性加固（1–1.5 天）

- [ ] `app/api/webhooks/provider/route.ts`：接收服务商/本地模拟的送达、退信、投诉回执（校验签名/密钥），写入 `EmailEvent` 并更新状态；退信/投诉写入 `Suppression`。
- [ ] 发送前检查抑制名单；抑制地址直接标记 `FAILED`（或跳过）并记录原因。
- [ ] `POST /api/v1/emails/:id/resend`（或后台重发）：基于原消息生成新消息（新 ID，保留关联 `metadata.resentFrom`）。
- [ ] 死信重放逻辑：后台/接口触发，重置状态并重新发布，防止重复重放（条件更新）。
- [ ] 并发与幂等测试：同一消息并发消费 10 次仅发送 1 次；发布确认失败时由 Outbox 补齐。
- [ ] 统一日志：pino 输出 JSON，字段含 `messageId`、`event`、`attempt`、`durationMs`。
- [ ] 单元测试（vitest）：渲染与转义、重试分级策略、状态机非法迁移、幂等抢占。

**验收**：模拟回执可驱动 `SENT → DELIVERED / BOUNCED`；抑制地址不再发送；死信可重放成功；单元测试全绿。

### Phase 5：管理后台与认证（2 天）

- [ ] 认证：`app/(auth)/login` 登录页 + `POST` 登录 Server Action / Route Handler，签发 HttpOnly Cookie（`jose`）；`proxy.ts`（Next 16 的 Middleware）做乐观重定向；服务端 `requireUser(role?)` 做真实鉴权。
- [ ] 后台布局：侧边栏（概览 / 消息 / 模板 / 发件身份 / API Key / 死信）、顶栏用户信息与退出。
- [ ] 概览页：今日/累计发送量、成功率、失败数、队列积压（通过管理 API 或 DB 统计），最近消息列表。
- [ ] 消息页：分页 + 状态/时间/收件人筛选；详情页展示状态时间线（`EmailEvent`）、渲染后的 HTML 预览、错误信息、重发/取消按钮。
- [ ] 模板页：列表、新建/编辑（slug、主题、HTML、变量定义）、实时预览（iframe `srcDoc`）、保存草稿/发布（写 `TemplateVersion`）、测试发送。
- [ ] API Key 页：创建（明文仅展示一次）、启用/吊销、最近使用时间。
- [ ] 发件身份页：增删改、设默认。
- [ ] 死信页：列出 DLQ 中消息与失败原因、单条/批量重放。
- [ ] Next.js 16 注意点：项目开启了 `cacheComponents`，读取动态数据（DB、Cookie、`searchParams`）的页面需按新版文档使用 `connection()` / Suspense，写操作使用 Server Action + `revalidatePath`/`refresh`；避免在客户端组件直接引 Prisma。

**验收**：未登录访问后台被重定向到登录页；完整走通“创建模板 → 测试发送 → 查看状态 → 重发 → 吊销 Key 后 API 401”。

### Phase 6：生产化、测试与交付（1 天）

- [ ] Dockerfile（web 与 worker 分阶段构建）或部署说明；`docker compose` 增加 `web`/`worker` 服务。
- [ ] 生产迁移策略：`prisma migrate deploy`；Worker 生产启动方式（`tsx` 或 `tsup` 打包）；健康检查接入容器。
- [ ] 安全加固：API Key 哈希存储与恒定时间比较、登录限流、请求体大小限制、附件类型/大小校验、SMTP 密码等敏感配置仅走环境变量、模板 HTML 预览使用 sandbox iframe。
- [ ] 可观测性：结构化日志、`/api/health`、关键指标（可选 `/metrics`：发送量、失败量、重试量、队列长度）。
- [ ] 测试：`pnpm test`（单元）+ `pnpm e2e:send`（Docker + Mailpit 端到端脚本）；CI 可选（GitHub Actions：lint + typecheck + test）。
- [ ] 文档：更新 `README.md`（快速开始、环境变量表、API 示例 curl、后台使用、Worker 部署、故障排查 runbook）。

**验收**：全新克隆 → `docker compose up -d` → 安装依赖 → `migrate deploy` + `seed` → 启动 web/worker → 端到端发信成功。

---

## 8. 里程碑汇总

| 里程碑 | 包含阶段 | 预计工时 | 可演示成果 |
| --- | --- | --- | --- |
| **M1 骨架可用** | Phase 0–2 | 2.5–3 天 | 基础设施、数据模型、RabbitMQ 冒烟通过，健康检查可用 |
| **M2 核心发信可用** | Phase 3–4 | 3–3.5 天 | API 提交 → 队列 → Worker 发送 → Mailpit 收到；幂等、重试、死信、定时、回执全部可用 |
| **M3 完整交付** | Phase 5–6 | 3 天 | 管理后台 + 认证 + Docker 化部署 + 测试文档，可交付使用 |

---

## 9. API 草案

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/v1/emails` | API Key | 提交邮件；支持 `Idempotency-Key` 请求头；返回 `202 { id, status }` |
| GET | `/api/v1/emails/:id` | API Key | 查询状态、事件时间线、错误 |
| POST | `/api/v1/emails/:id/cancel` | API Key | 取消未发送邮件 |
| GET | `/api/v1/templates` | API Key | 模板列表（可选） |
| POST | `/api/webhooks/provider` | 签名/共享密钥 | 投递回执 |
| GET | `/api/health` | 无 | DB + MQ 健康状态 |

请求示例：

```http
POST /api/v1/emails
Authorization: Bearer <api-key>
Idempotency-Key: order-12345-welcome
Content-Type: application/json

{
  "from": "noreply@example.com",
  "to": ["user@example.com"],
  "template": "welcome",
  "variables": { "name": "张三", "actionUrl": "https://example.com/verify?t=..." },
  "scheduledAt": null,
  "metadata": { "orderId": "12345" }
}
```

错误约定：`400` 参数/模板变量错误、`401` 未认证、`404` 不存在、`409` 幂等冲突（同键不同内容）、`422` 模板渲染失败、`429` 限流、`503` 依赖不可用。

---

## 10. 环境变量（`.env.example` 规划）

```bash
# App
APP_URL=http://localhost:3000
SESSION_SECRET=change-me

# MySQL
DATABASE_URL=mysql://mailer:mailer@localhost:3306/email_service

# RabbitMQ
RABBITMQ_URL=amqp://mailer:mailer@localhost:5672

# SMTP（开发指向 Mailpit：localhost:1025，无需认证）
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
MAIL_FROM="Email Service <noreply@example.com>"

# Worker
WORKER_PREFETCH=10
WORKER_MAX_ATTEMPTS=5
SCHEDULER_INTERVAL_MS=30000
OUTBOX_SWEEP_INTERVAL_MS=30000
```

---

## 11. 风险与注意事项

1. **Prisma 7/8 与 MySQL**：新版使用 `prisma-client` 生成器 + `@prisma/adapter-mariadb`，导入路径、实例化方式与旧版不同；Phase 0 先做最小验证，再写 schema。
2. **Next.js 16 变化**：`proxy.ts` 取代 `middleware.ts`；`cacheComponents` 开启后动态数据与缓存行为需按 `node_modules/next/dist/docs/` 中最新文档编写；Route Handler 使用 `RouteContext<'/path'>` 类型。
3. **Worker 与 Next 共享代码**：Worker 走 `tsx`，确保 `tsconfig.json` 路径别名与模块解析在两侧一致；Next 打包时若遇到 Node 原生依赖问题，调整 `serverExternalPackages`。
4. **重复发送**：任何重试/重放场景都必须经过状态抢占；对外说明是“至少一次投递”，通过固定 `Message-ID` 和幂等键把重复影响降到最低。
5. **SMTP 限流与信誉**：真实发信需配置 SPF/DKIM/DMARC；批量发送需加速率限制（后续可在 Worker 内加令牌桶）。
6. **附件存储**：MVP 本地磁盘只适合单机，多实例部署前需切换对象存储（S3/OSS/MinIO）。
7. **死信重放与 DB 一致性**：以 DB 状态为准执行重放（条件更新 + 重新发布），不要直接搬运 DLQ 消息而不更新数据库，否则会出现状态错乱。

---

## 12. 待确认事项（不阻塞开工，按默认值推进）

1. 发信通道：是否只用 SMTP，还是需要直接接入某个厂商（Resend / SES / 阿里云邮件推送）？默认先 SMTP。
2. 后台登录方式：邮箱密码即可，还是需要接入现有 SSO/企业微信？默认邮箱密码 + 种子管理员。
3. 模板形态：后台维护 HTML 模板是否满足，还是需要 React Email 代码模板 / 可视化编辑器？默认前者 + 系统邮件用 React Email。
4. 是否需要多租户（多个业务方隔离 API Key、模板、统计）？默认单工作区。
5. 是否需要打开/点击追踪与退订链接？默认不在 MVP，预留事件模型。
