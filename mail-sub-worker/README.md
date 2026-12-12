# K-Mail 收信子服务器

[主站 README](../README.md) · [部署与接入指南](https://k-mail-docs.kyx03.org/guide/sub-worker) · [English Docs](https://k-mail-docs.kyx03.org/en/guide/sub-worker)

如果收信域名和主站分属不同 Cloudflare 账号，可在域名所在账号部署 `mail-sub-worker`。它用自己的 D1 暂存原始邮件和附件。主站负责用户、邮箱、收信规则和最终存储。子站没有登录页，也不需要调用主站的 `/api/init`。

## 工作方式

```text
发件人 ──▶ Email Routing ──▶ 子服务器（存进自己的 D1）
                                  │ ① 通知主站：有新邮件（配置了 main_url 时）
                                  ▼
主站 ◀── ② 拉取 /api/pull ── 子服务器
主站 ── ③ 按收信规则入库、WebSocket 推送、Telegram / Webhook 推送
主站 ── ④ 确认 /api/v2/ack ──▶ 子服务器删除已确认的普通队列记录
```

- 收到通知、打开收件箱或「全部邮件」、每小时定时任务、后台点击「立即同步」均可触发主站拉取。
- 主站只处理这台子站声明的域名，沿用主站的黑名单、无人收件、验证码提取、附件存储和推送规则。
- 拉取本身不会删除邮件。主站处理并记录进度后发送累计确认。普通队列中的邮件超过 `retention_days`（默认 7 天）也会被定时清理，**暂停同步期间同样适用**。

### 换库确认与进度重建

从 1.2.0 起，子站在自己的 D1 中自动创建 `sub_meta`，保存队列 UUID 和已拉取的最高序号。主站自动给 `sub_worker` 添加 `instance_id`。这些变更不修改用户、邮箱或邮件表，无需手动执行 SQL。UUID 标识队列，与 Cloudflare 控制台的 D1 ID 不同。

1. **升级现有站点**时先更新主站，再尽快分别更新子站，保留原 Worker、D1 和密钥。版本不匹配时主站暂停同步，子站仍会收信。升级后在「系统设置 → 邮箱域名 → 收信子服务器」点击「立即同步」。原有进度与队列一致时，主站会自动绑定并续拉。
2. **准备换库**时先同步完旧库的待收邮件，并处理隔离邮件。保留旧库备份。新旧库不能共用同一份已复制的队列身份。要启用独立的新队列，请使用空 D1。
3. **意外连接了其他数据库**时先恢复原 D1 绑定，再点「立即同步」。确实要切换时，点「确认换库」，核对地址、域名、原库和新库 UUID、待拉取数量后确认。
4. **恢复备份或首次升级时进度有冲突**，主站会暂停。核对后点「重建同步进度」。确认只会重置该节点的同步进度，主站已有邮件保留。下次从当前队列第一封开始拉取，旧备份或上次未成功确认的邮件可能重复出现。此操作无法找回已被删除的原件。

同步中检测到数据库变化时，主站不会沿用旧进度确认新库邮件。子站会拒绝身份不符或超出已拉取范围的确认。积压邮件的收件域名已移除时，原件会进入隔离区。

### 异常隔离与重试（1.1.0）

子站自 1.1.0 起支持异常隔离。主站会重试一次导入失败的邮件；仍失败或分片不完整时，请求子站将原件和分片移入隔离区。只有确认隔离成功后才继续处理后面的邮件。旧版子站会暂停该节点的同步。

隔离区复用原表的负数 ID，与正常自增 ID 分开，不参与累计确认和定时清理。管理员可在「收信子服务器」查看数量和最近失败原因，排除故障后点「重试隔离邮件」。每次最多将 10 封原件放回队尾，使用新的正数 ID 重新投递。隔离邮件会持续占用子站 D1 空间；回退到不识别隔离区的旧版本前先处理完隔离邮件。

## 部署

以下命令从 **`k-mail` 仓库根目录**执行，推荐 Node.js 24 和 pnpm 12。先确认收信域名在 Cloudflare 中处于 Active 状态，并核对 Wrangler 登录的是子站账号。

```sh
pnpm install --frozen-lockfile --filter mail-sub-worker
pnpm --filter mail-sub-worker exec wrangler whoami
```

未登录时执行 `pnpm --filter mail-sub-worker exec wrangler login`。新站可自动创建 D1；**升级已有子站时，保留原 Worker 名称和 D1 绑定**。主站发布流程不会更新子站。

部署脚本优先读取 Git 忽略的 `mail-sub-worker/wrangler.local.toml`。如果使用这份配置，`secret put` 命令也要追加 `--config wrangler.local.toml`，确保写入同一台子站。

```sh
pnpm --filter mail-sub-worker run deploy
# 首次部署时，为每台子站分别设置至少 32 个字符的随机密钥
pnpm --filter mail-sub-worker exec wrangler secret put api_token
```

在 Cloudflare 控制台 → **Workers & Pages → 子站 Worker → 设置 → 变量和机密** 中核对运行时配置：

| 名称 | 类型 | 说明 |
|---|---|---|
| `api_token` | 密钥 | 上一步设置的密钥，主站添加此节点时填同一个值 |
| `domain` | JSON 或文本 | 收信后缀，如 `["inbox.example.com"]`，多个域名也可用逗号分隔 |
| `main_url` | 文本 | 可选，主站地址，如 `https://mail.example.com`。用于通知主站拉取新邮件 |
| `retention_days` | 文本 | 可选，普通队列保留天数，默认 `7`，`0` 表示不自动清理 |
| `name` | 文本 | 可选，在主站后台显示的名称 |

### 接入主站

1. 访问子站的 `/health`，确认 `service` 为 `k-mail-sub` 并核对版本。
2. 在主站 **管理中心 → 系统设置 → 邮箱域名 → 收信子服务器** 添加子站地址和 `api_token`，测试连接后保存。普通用户可用的域名仍受角色权限限制。
3. 在主站创建使用该后缀的测试邮箱。为每个收信后缀[设置 Email Routing](https://k-mail-docs.kyx03.org/guide/mail)，将 Catch-all 的 **Send to a Worker** 目标设为这台子站。
4. 从站外发送测试邮件，检查主站收件箱和子站待同步数量。未配置 `main_url` 时可点击「立即同步」。

主站和子站在同一个 Cloudflare 账号下时，如果 `workers.dev` 互访返回 `1042`，为被访问的 Worker 绑定自定义域名，并更新对应的子站地址或 `main_url`。

## 接口

所有 `/api/*` 接口都需要请求头 `Authorization: Bearer <api_token>`。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/info` | 名称、版本、域名、待拉取数量，以及 `instanceId`、最高自增序号 `highWater`、队首序号 `firstId`、已拉取最高序号 `servedThrough` |
| GET | `/api/pull?instanceId=<UUID>&after=0&limit=20&isolate=1` | 按 ID 升序返回进度之后的邮件和队列信息。`raw` 为 Base64 原件，分片不全时返回 `incomplete: true` 和 `raw: null` |
| POST | `/api/v2/ack` | 提交 `instanceId` 和 `upTo`，删除已确认的普通邮件及分片，保留隔离区 |
| POST | `/api/v2/isolate` | 提交 `instanceId` 和 `id`，保留失败原件并从普通队列移出 |
| POST | `/api/v2/retry` | 提交 `instanceId` 和 `cursor`，重新投递最多 10 封隔离邮件，返回 `retried` |
| GET | `/health` | 健康检查，不需要密钥 |

写接口使用 JSON 请求体。旧写接口路径也要求相同的参数。实例不符或进度回退时返回 HTTP 409，请核对数据库后再操作。

## 本地调试

先按[主站本地开发说明](../README.md#本地开发)启动主站。在 `mail-sub-worker/.dev.vars` 中配置以下两项，将示例密钥替换为本地随机值：

```dotenv
api_token="local-sub-token-0123456789abcdef0123"
domain="sub.test"
```

```sh
pnpm --filter mail-sub-worker run dev --local --ip 127.0.0.1 --port 8788
```

在本地主站添加 `http://127.0.0.1:8788`，填写同一个 `api_token`，创建 `hi@sub.test` 邮箱。另开终端模拟来信：

```sh
curl -fsS 'http://127.0.0.1:8788/cdn-cgi/local/email?from=demo@example.org&to=hi@sub.test' \
  --data-binary @- <<'MAIL'
From: K-Mail Demo <demo@example.org>
To: hi@sub.test
Subject: K-Mail sub-worker test
Message-ID: <k-mail-sub-demo@example.org>

Hello from the local sub-worker.
MAIL
```

在主站点击「立即同步」，确认 `hi@sub.test` 收到 `K-Mail sub-worker test`，子站待同步数量归零。要测试自动通知，在子站 `.dev.vars` 中增加 `main_url="http://127.0.0.1:8787"` 并重启子站。

## 限制

- 子服务器拉回的邮件支持 Telegram、Webhook 推送，暂不支持「转发到其他邮箱」（转发依赖收信当时的 Cloudflare 邮件对象）。
- 子服务器不能发信；用子服务器域名发信需要在主站为该域名另外配置 Resend 或 Cloudflare 发信。
