<p align="center">
  <a href="https://k-mail-docs.kyx03.org/"><img src="mail-web/public/logo.png" width="76" alt="K-Mail"></a>
</p>
<h1 align="center">K-Mail</h1>
<p align="center">
  <strong>用自己的域名收发邮件，一个账号管理多个永久邮箱和临时邮箱。</strong><br>
  部署在 Cloudflare Workers 上，无需自建邮件服务器。
</p>
<p align="center">
  <a href="https://k-mail-docs.kyx03.org/"><strong>在线文档</strong></a> ·
  <a href="https://k-mail-docs.kyx03.org/guide/quick-start">快速开始</a> ·
  <a href="https://k-mail-docs.kyx03.org/guide/migration">迁移指南</a> ·
  <a href="https://k-mail-docs.kyx03.org/guide/agent">Agent 提示词</a> ·
  <a href="#本地开发">本地开发</a> ·
  <a href="https://k-mail-docs.kyx03.org/guide/faq">常见问题</a> ·
  <a href="https://k-mail-docs.kyx03.org/en/">English Docs</a>
</p>
<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Fjames-6-23%2Fk-mail">
    <img src="https://deploy.workers.cloudflare.com/button" alt="部署新站到 Cloudflare">
  </a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/inbox-dark.webp">
  <img src=".github/assets/inbox-light.webp" alt="K-Mail 工作台示例：左侧切换永久和临时邮箱，中间查看来信与验证码，右侧阅读图文邮件。截图使用模拟数据。">
</picture>

## 首次部署

准备一个 Cloudflare 账号和一个已托管在 Cloudflare 的收信域名。**已有邮箱数据？先看[更新与迁移](#更新与迁移)。**

三种方式任选一种，都支持首次部署时自动创建 D1 和 KV。

| 部署方式 | 适用场景 | 配置入口 |
| --- | --- | --- |
| [Cloudflare 控制台](https://k-mail-docs.kyx03.org/guide/deploy) | 全程在网页上操作 | 连接 Git 仓库，使用根目录的 [wrangler.toml](wrangler.toml) |
| [Wrangler 命令行](https://k-mail-docs.kyx03.org/guide/cli) | 从本地发布，手动指定绑定 | [mail-worker/wrangler.toml](mail-worker/wrangler.toml) 或同目录的 `wrangler.local.toml` |
| [GitHub Actions](https://k-mail-docs.kyx03.org/guide/actions) | 推送主站改动后自动测试、发布 | 在 Fork 中配置 Actions Secrets，首次手动运行[部署工作流](.github/workflows/deploy-cloudflare.yml) |

**Fork 自动同步更新**：在 Fork 仓库的 Actions 页面启用[上游同步工作流](.github/workflows/sync-upstream.yml)，可每日定时或手动同步上游提交；同步到主站相关更新且已配置 Actions 部署凭据时，会自动触发[部署工作流](.github/workflows/deploy-cloudflare.yml)。若上游修改了 workflow 文件导致自动同步失败，在 GitHub 页面手动点击一次 **Sync fork** 即可恢复。

**用 AI Agent 部署**：在本仓库打开 Agent，发给它[新站部署提示词](https://k-mail-docs.kyx03.org/prompts/deploy.md)的链接，或在[提示词页面](https://k-mail-docs.kyx03.org/guide/agent)复制全文。密钥直接填入对应平台的 Secrets。

### 收到第一封邮件

1. **配置并登录主站**。核对 [5 个运行时参数](https://k-mail-docs.kyx03.org/guide/deploy#variables)：`domain`、`admin`、`password`、`jwt_secret` 和 `init_secret`。两个密钥必须不同。若 Actions 未执行初始化，先[手动初始化](https://k-mail-docs.kyx03.org/guide/deploy#init)，再用管理员账号登录。
2. **接入收信域名**。例如用 `mail.example.com` 打开网站，要让 `hello@example.com` 收信，就为 **`example.com`** [启用 Email Routing](https://k-mail-docs.kyx03.org/guide/mail)，将 Catch-all 指向收信 Worker。
3. **验证站外来信**。在工作台创建 `hello@example.com`，用另一个邮件服务给它发一封带附件的邮件，确认正文和附件都能打开。

站外发信支持 Cloudflare Email Sending、Resend 和 [Sendflare](https://docs.sendflare.com/docs/)。域名分属不同 Cloudflare 账号时，可以[部署收信子服务器](https://k-mail-docs.kyx03.org/guide/sub-worker)。

使用 Sendflare 时，先在服务商验证发件域名并创建 [API Key](https://app.sendflare.com/apiKeys)，再到「系统设置 → 邮件设置 → 发件服务商凭据」添加 Sendflare Token，选择域名并粘贴密钥。凭据保存在主站 D1，首次使用自动建表。

配置了 Sendflare 的域名优先通过它发送站外邮件。未配置时沿用原顺序，先用 Cloudflare Email Sending，未绑定时用该域名的 Resend。发信失败后不会自动换服务商重发。收件人全部在站内时仍走本地投递。

Sendflare 使用发件邮箱作为回复地址。K-Mail 保留本地回复关联，收件方可能把回复显示为新会话。「已发送」表示服务商已受理，实际送达情况请在 Sendflare 查看。

## 更新与迁移

### 安全更新与旧接口迁移

**同时更新主站 Worker 和 React 工作台。** 有效的 `auth-v2-uid:` 会话会自动迁移至 D1，更早版本的用户需要重新登录。旧实时连接在下一次活动时断开。旧版公共令牌不再生效，`POST /api/public/genToken` 固定返回 HTTP 410。已有 `km_` 密钥保留原权限，不会自动获得下列权限。

在「管理中心 → API 密钥」按应用分别创建密钥，将新令牌填入原调用程序的 `Authorization` 请求头。只勾选应用需要的接口。

| 保留的接口 | 新增的独立权限 | 调用要求 |
| --- | --- | --- |
| `POST /api/public/addUser` | 批量添加默认身份用户 | 只创建默认身份用户，禁止指定其他角色。显式密码至少 6 位，关闭密码登录时暂停建号 |
| `POST /api/public/emailList` | 检索全站邮件及正文 | 可读取其他用户的邮件正文。每页 1–50 封，默认 20 封，从第 1 页开始 |

文件入口只接受本站生成的附件或背景对象键。**持有完整附件链接的人仍可访问该文件**。自定义路径和不符合规则的历史扩展名可能返回 404，请在升级前核对备份。

### 怀疑已有未授权访问时

1. **先限制公网访问并保留证据。** 覆盖自定义域名、备用入口和旧部署。保存访问日志、D1 快照、相关 KV 与对象存储备份，限制备份访问权限。不要在公开 Issue 粘贴令牌、密码摘要或邮件正文。
2. 在隔离环境核对站长身份，用可信管理途径重置现有站长密码，安排受影响用户改密。单改部署变量 `password` 对已有账号无效。检查新增账号、角色与权限、API 密钥、通行密钥、第三方登录绑定、邮箱分享、转发地址和 Webhook，撤销未经确认的授权。
3. 在各服务商处撤销并更换可能泄露的凭据，包括 Telegram、发信服务、OAuth、Turnstile、翻译服务、对象存储和子站令牌，更新站内配置。若需更换 `jwt_secret`，请先安排个人 Telegram 机器人重新绑定及 Webhook 更新，该密钥还参与机器人令牌加密。可参考 [OWASP 泄露凭据处置建议](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html#9-incident-response)。
4. 部署更新，清理 CDN 中旧文件入口的缓存。保全证据后清理旧 KV 键 `public_key:` 和 `auth-uid:` 前缀的旧会话，保留附件、背景和当前设置。新版本无需等待旧键删除即可拒绝旧凭据。[KV 更新跨节点传播需要时间](https://developers.cloudflare.com/kv/concepts/how-kv-works/#consistency)，请确认新配置已生效。
5. 恢复公网访问前，用测试账号验证登录和收发，确认旧凭据被拒绝、未授权应用无法读信或建号。根据日志核查受影响的邮件、验证码和重置链接，通知受影响用户并跟进相关账号的恢复。

### 其他升级事项

**通行密钥（Passkey）与 API 密钥** 请同时更新主站 Worker 和 React 工作台。D1 会在初始化或首次使用时自动补齐通行密钥表、索引及触发器，并为 `user_passkey` 增加可为空的 `owner_email` 字段，记录站长授权。无需手动执行 SQL。站长请按[升级已有凭证](#升级已有凭证)完成一次验证。

**个人回收站**需要同时更新主站 Worker 和工作台。D1 自动添加 `email_trash`、附件清理队列 `mail_object_gc`、相关索引和触发器，以及 `setting.trash_retention_days`，无需手动执行 SQL。原邮件表结构不变。升级前没有删除时间的历史记录仍按原有后台规则处理，不会出现在个人回收站。

在「系统设置 → 邮件设置 → 回收站保留天数」可将默认的 30 天改为 1–3650 天。每次移入时确定期限，之后修改设置不影响已有记录。按邮件原始日期自动清理时会跳过回收站。到期邮件立即不可访问，由每小时的定时任务分批永久清理。恢复后重新适用普通邮件清理规则。

「同步删除」仅影响邮箱地址和账号。管理员永久清理、临时邮箱到期和彻底删除邮箱或账号仍会一并移除相关邮件，个人回收站无法找回。

**使用收信子站的站点**请先更新主站，再将每个子站升级至 1.2.0 或更高版本，保留原 D1 绑定。版本不匹配时会暂停同步，子站仍按保留期限暂存来信。主站和子站会自动补齐数据库结构，无需手动执行 SQL。若更换或恢复了子站数据库，请阅读[换库确认与进度重建](mail-sub-worker/README.md#换库确认与进度重建)。

**后台批量清理**需要先预览再确认。旧网页或旧版调用方直接提交清理请求会被拒绝，请刷新管理页面后操作。清理按所选本地日期执行，起止日期需要同时填写或同时留空。预览之后收到的新邮件不会被这次清理删除。

只更新当前 K-Mail 站点，请按[更新与回退](https://k-mail-docs.kyx03.org/guide/update)操作。要迁入旧数据，先[备份数据库和文件](https://k-mail-docs.kyx03.org/guide/migration#backup)，在副本上验证。**主站 D1 备份不包含附件原件**，请另行备份 S3、R2 或 KV 中的文件。

| 来源与目标 | 操作顺序 | Agent 提示词 |
| --- | --- | --- |
| K-Mail 换 D1 或跨账号搬迁 | [把完整备份导入空库](https://k-mail-docs.kyx03.org/guide/migration#move)，再部署并初始化 | [搬迁](https://k-mail-docs.kyx03.org/prompts/move.md) |
| Cloud Mail 或旧版 K-Mail | 在副本上验证兼容后，才可[复用原库升级](https://k-mail-docs.kyx03.org/guide/migration#upgrade) | [原库升级](https://k-mail-docs.kyx03.org/prompts/upgrade.md) |
| Xi-Mail（X-Mail） | [先初始化独立的 K-Mail 目标库](https://k-mail-docs.kyx03.org/guide/xi-mail)，再转换账号、权限、邮件和附件。不要直接绑定源库 | [Xi-Mail 专用](https://k-mail-docs.kyx03.org/prompts/xi-mail.md) |
| 其他系统或自定义表结构 | [初始化独立目标库并映射字段](https://k-mail-docs.kyx03.org/guide/migration#convert)，分批导入并去重 | [数据转换](https://k-mail-docs.kyx03.org/prompts/convert.md) |

不确定选哪条路径？把[迁移助手](https://k-mail-docs.kyx03.org/prompt.md)交给 Agent，让它先核对源项目、版本和表结构。切换收信路由前，按[验收清单](https://k-mail-docs.kyx03.org/guide/migration#verify)检查账号归属、历史邮件和附件。

## 功能特性

- **个人回收站**　拥有 `email:delete` 权限的用户在工作台删除收件、已发送或星标邮件后，5 秒内可直接撤销。回收站统一显示名下有效邮箱中的已删除邮件，可按来源邮箱、收发类型和关键词查找。恢复会保留原来的收发时间、已读状态、星标和附件。清空回收站会永久删除所有邮箱中本次确认范围内的邮件。

- **多个地址，一个收件箱**：在不同域名下自定义或随机生成地址，在「全部收件」集中阅读。临时邮箱可选 10 分钟、1 小时、24 小时或 7 天，可续期、转为永久或到期后自动清理。
- **实时收信**：新邮件通过 WebSocket 推送。同一浏览器的多个标签页可同步已读、星标、删除和邮箱变动。
- **邮件快捷操作**　收件列表和来信提示可同时显示验证码与链接。系统根据按钮文字、上下文和网址，区分登录、邮箱验证、密码重置、邀请和账户安全链接，过滤退订、取消和普通导航入口。长邮件的摘要如果缺少链接，打开详情后会将识别到的链接补到列表。
- **查找和处理邮件**　支持跨页搜索、回复、抄送、密送、附件、本地草稿、批量操作和可选的双语对照翻译。
- **限时分享**：有分享权限的用户可生成只读链接，访客只能看到该邮箱在链接创建后收到的新邮件。链接可随时撤销。
- **阅读与外观**：中英文界面、浅色与深色主题，可调整分栏宽度、字体大小和列表密度。
- **多用户管理**：按角色设置可用域名、邮箱数量和发信额度。支持邀请码、收发统计和邮件清理。

  在「管理中心 → 用户列表」按邮箱片段或 `#用户ID` 搜索，可组合身份、账号状态和 Passkey 绑定状态筛选。勾选同一页上的用户后可批量设置身份。超级管理员单独归类，不参与批量修改。

  站长点击用户的 Passkey 数量，可查看凭证名称、绑定站点、添加时间及最近使用记录。勾选本站凭证后，用站长自己的授权 Passkey 确认撤销，可同时退出目标用户的全部网页会话。密码登录关闭时必须保留用户在本站的最后一把凭证。站长自己的凭证仍在「账户与安全」中管理。
- **[API 密钥](#api-密钥)**：站长可为每个应用单独授权、设置有效期、预检权限、停用、轮换或撤销密钥。
- **登录页展示域名**：在「系统设置 → 基本设置 → 登录页展示域名」中选择展示全部域名，或勾选部分域名并指定默认项。登录、注册和第三方账号绑定共用这份列表。开启「隐藏登录域名」会隐藏整个列表并保留选择。用户仍可输入完整地址，注册和工作台的域名权限由角色控制。
- **登录与安全**　可选[个人通行密钥](#个人通行密钥)、密码、GitHub、Google 和 LinuxDo 登录。密码使用 PBKDF2 加盐哈希，内置登录限速，可选 Turnstile 人机验证。

  密码验证按 15 分钟计数：同 IP 和邮箱组合 8 次、同邮箱 20 次、同 IP 总计 60 次。验证成功只清除前两项。注册和邀请码校验分别限制每 IP 15 分钟 10 次，第三方首次绑定也占用注册额度。超限返回 HTTP 429 和 `Retry-After`（秒）。注册页对无效、过期和用尽的邀请码使用相同提示。
- **登录设备**　点击右上角头像 →「登录设备」，查看本账号的网页登录会话，当前会话置顶。同一设备可有多个会话。新登录会记录设备、系统、浏览器、登录 IP 和时间。设备信息来自浏览器，IP 取自 Cloudflare。会话失效后从列表移除。

  升级前没有记录设备和 IP 的会话会合并显示。用原浏览器重新打开工作台或刷新「登录设备」后，其他设备也能看到该会话。登录时间取自原凭证的签发时间，访问 IP 取自补录时的请求，无法追溯当时的登录 IP。D1 自动建表，每个旧会话只保留最近一次补录的信息，30 天未更新会自动清理。

  每个会话可单独退出，待识别的旧会话可整组退出。「退出其他会话」会保留当前会话，只退出确认时列出的其他会话。退出当前会话会同时退出该浏览器中共用登录状态的标签页。退出不影响账号的 API 密钥。

  请同时更新主站 Worker 与工作台。D1 自动建表，每台设备独立保存会话标识摘要、过期时间和登录信息。当前代次的 KV 会话按账号一次性迁移，沿用原剩余期限。新凭据有效期 30 天，剩余 7 天内重新打开工作台会自动续期。每个账号最多保留 11 个会话。

  封禁、注销或管理员重置密码会撤销全部网页登录，本人改密保留当前会话。解封、恢复账号不会恢复旧会话。已连接的设备通过实时连接接收退出通知，离线或未启用实时收信的设备在下次请求时返回登录页。
- **消息推送**：支持个人 Telegram 机器人、站点级 Telegram 和 Webhook 通知。主站直接收到的邮件还可按规则转发到其他邮箱。

  管理员可在「个人设置 → Telegram 推送 → 站点机器人」设置邮件预览链接有效期（15 分钟至 7 天，默认 24 小时）。站点机器人、个人机器人和 `/latest` 都按签发时的设置生成链接。升级后原来的永久链接失效；链接到期可登录邮箱阅读，Telegram 中已发送的文字不受影响。
- **远程图片**：在「管理中心 → 系统设置 → 邮件设置」控制图片代理和单图大小上限（默认开启、10 MB）。代理只接受授权邮件内的 PNG、JPEG、GIF、WebP 和 AVIF 图片，链接最多有效一小时。关闭代理后拦截远程图片，不回退到浏览器直连。请同时更新主站 Worker 和 React 工作台。

  在「个人设置 → 阅读与布局」关闭「自动加载远程图片」，可在当前浏览器逐封选择「仅本次显示」。内嵌图片和附件不受此开关影响。

<details>
<summary><strong>邮件搜索示例</strong></summary>

在工作台搜索框输入关键词，或用空格组合条件。含空格的短语用双引号包起来。

| 想找的邮件 | 搜索内容 |
| --- | --- |
| 还没读的验证码邮件 | `is:unread has:code` |
| 指定来源、主题含「配色方案」且有附件 | `from:example.org subject:"配色方案" has:attachment` |
| 12 月发给指定邮箱的邮件 | `to:hello@example.com after:2026-12-01 before:2027-01-01` |

还可用 `body:` 搜正文、`code:` 搜验证码、`is:read` 筛已读。日期按 UTC 计算，包含 `after:` 当天，不包含 `before:` 当天。

</details>

## 主题与外观

在「外观与设置 → 外观」选好主题后，明暗模式、浅色和深色配色、强调色、界面材质、光晕、字号、密度和阅读背景会自动保存到当前账号。侧栏布局和分栏宽度仍保存在各自的设备上。

清空网站数据后，登录页先跟随系统明暗。登录同一账号后会自动恢复已保存的外观。选择「跟随系统」时，每台设备会根据自己的系统设置切换浅色和深色主题。

升级时请同时更新主站 Worker 和 React 工作台。首次登录时，如果账号还没有保存外观，会自动导入浏览器中已有的自定义主题。升级前已经清掉且没有其他副本的主题需要重新选一次。

## 个人通行密钥

1. 登录后打开「外观与设置 → 账户与安全」，点击「添加通行密钥」。首次绑定时，普通用户可通过当前密码或已关联的第三方账号确认身份，站长需验证当前站长密码。
2. 在登录页点击「使用 Passkey 登录」，选择账号并按设备提示验证，无需先填写邮箱。请使用首次绑定时的 HTTPS 前端地址，协议、域名和端口都要一致。前后端分开部署时，将前端完整来源加入主站 `cors_allowed_origins`。本地测试可使用 <http://localhost:3001>。
3. 在「账户与安全」查看创建时间和最近使用时间，也可重命名或移除凭证。普通用户可用密码、另一把通行密钥或已关联的第三方账号确认移除。移除后，设备或密码管理器中保存的副本需自行删除。

**登录时为什么有时还要验证指纹或 PIN？** 站长和普通账号登录都采用 `preferred`。K-Mail 只请求一次通行密钥，设备或密码管理器仍可能要求指纹、面容或 PIN。绑定新凭证和用通行密钥确认敏感操作时，仍须完成身份验证。

同时更新主站 Worker 和 React 工作台后，刷新登录页即可使用新流程。无需清理浏览器数据或重新绑定已有凭证。

**站长只需绑定一次。** 新绑定的站长通行密钥可以登录，也可以确认敏感操作。每次创建、按配置复制或轮换 API 密钥、关闭密码登录、注销站长账号，都要重新验证。已有通行密钥的站长修改密码时还需核验当前密码。添加备用凭证须由已启用敏感操作的凭证批准，移除时须用另一把已启用凭证确认。建议在另一台设备或密码管理器中保存备用凭证。

### 升级已有凭证

已有凭证无需重新创建。请在原绑定站点的「外观与设置 → 账户与安全」中按下表操作。

| 已有凭证 | 操作 |
| --- | --- |
| 只有个人登录凭证 | 点击「启用敏感操作」，输入当前站长密码并用这把凭证确认一次 |
| 有原 API 专用凭证 | 点击「验证并迁移」，用原 API 凭证确认。每把旧凭证可单独迁移 |
| 两种凭证都有 | 先迁移原 API 凭证。原登录凭证仍可登录，如需用于敏感操作，可再用已迁移的凭证批准启用 |

旧登录凭证不会自动获得站长授权。验证迁移时保留原凭证标识、公钥和创建时间，成功后才将该条记录从 `api_key_passkey` 移到 `user_passkey`。旧表和未迁移记录保留。回退到分开管理凭证的旧版本前，请留意旧版无法从原表读取已迁移的凭证。

### 登录方式设置

在「管理中心 → 系统设置 → 基本设置 → 登录方式」可分别控制通行密钥登录、允许绑定和密码登录。三项默认开启，用户自愿绑定。每个账号默认可绑定 10 把，可设为 1–20 把。调低上限只限制新增，已有凭证仍可迁移。关闭通行密钥登录不会删除已绑定的凭证，也不会关闭站长敏感操作验证。普通用户绑定开关不限制站长添加授权凭证。

**关闭密码登录前请先准备备用凭证。** 仅站长可更改密码登录开关。关闭前须在当前站点实际使用个人通行密钥登录一次，并确保所有正常账号都已绑定个人通行密钥或可用的第三方账号。关闭后，邮箱密码注册和后台添加密码账号也会暂停。此时须保持通行密钥登录和绑定开启，不能移除最后一把个人通行密钥。密码仍可用于登录后的身份复核。

## API 密钥

1. 进入「管理中心 → API 密钥」。已启用的站长通行密钥会显示在页面顶部。若尚未启用，点击「前往账户与安全」添加或验证已有凭证。
2. 点击「创建密钥」，勾选接口和有效期（7、30、90、365 天或长期），点击「验证并创建」，用指纹、面容、设备 PIN 或安全密钥确认。同一把 Passkey 可多次使用，每次验证请求只对当前会话和指定操作有效，使用一次或 2 分钟后失效。
3. 应用调用接口时只需要 Token。轮换时须重新验证，旧 Token 会在轮换成功后失效。

每把密钥以站长身份调用勾选的接口。「我的邮箱」指站长自己的邮箱，读取其他用户的邮件需单独授权「全站邮件」。

完整 Token 仅在创建或轮换时显示一次，D1 只保存摘要、脱敏片段和管理信息。将 Token 存入调用程序的 `KMAIL_TOKEN` 环境变量，按[接口文档](https://docs.skymail.ink/api/api-doc.html)直接放入 `Authorization` 请求头，**不加 `Bearer` 前缀**。例如为密钥勾选「邮箱列表」后：

```sh
curl 'https://mail.example.com/api/account/list?size=10' \
  -H "Authorization: $KMAIL_TOKEN"
```

将示例域名换成你的站点。「接入指南」提供各接口的 cURL 示例；「权限预检」根据当前列表模拟鉴权，不会发送邮件、执行删除或计入最近使用。实际调用查看 JSON 中的 `code`：`401` 表示密钥不可用，`403` 表示未授权。

- 授权范围为[明确列出的 19 个接口](shared/api-key-scopes.mts)，按请求方法和路径匹配。全选也不会自动获得后续新增的权限。密钥不能签发其他密钥、修改系统设置、禁用或删除站长。添加用户使用默认身份。
- 停用后可重新启用。轮换会立即替换旧 Token 并保留到期时间；需要平滑切换时，可用「按此配置新建」，切换应用后再撤销旧密钥。永久撤销后保留记录，无法恢复。
- 密钥独立于网页登录会话。退出登录不影响密钥。站长账号停用或注销后，原密钥失效。旧版公共令牌请按[安全更新与旧接口迁移](#安全更新与旧接口迁移)更换。

## 本地开发

推荐 **Node.js 24 + pnpm 12**。以下命令在仓库根目录执行，使用本地模拟的 D1 和 KV。

首次运行前，在 `mail-worker/.dev.vars` 中设置 `password="你的本地测试密码"`。该文件已被 Git 忽略。[开发配置](mail-worker/wrangler-dev.toml)默认管理员为 `admin@example.com`。**密码为空时，初始化即使返回 `success` 也不会创建管理员。** 已有管理员的密码不会因重新初始化而改变。

**终端一**：安装依赖、生成 Worker 需要的静态资源，再启动后端。

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run dev:worker --local --ip 127.0.0.1
```

**终端二**：首次启动时用仓库自带的本地开发口令初始化。看到 `success` 后启动前端。

```sh
curl -fsS 'http://127.0.0.1:8787/api/init/local-dev-init-secret-7f3a9c1e5b2d48a6'
pnpm run dev:web --host 127.0.0.1
```

打开 <http://127.0.0.1:3001>，输入前缀 `admin`、选择 `@example.com`，使用刚设置的本地密码登录。

<details>
<summary><strong>模拟投递一封邮件，无需真实域名</strong></summary>

保持服务运行，在另一个终端执行：

```sh
curl -fsS 'http://127.0.0.1:8787/cdn-cgi/local/email?from=demo@example.org&to=admin@example.com' \
  --data-binary @- <<'MAIL'
From: K-Mail Demo <demo@example.org>
To: admin@example.com
Subject: K-Mail local test
Message-ID: <k-mail-demo@example.org>

Your verification code is 123456.
MAIL
```

在管理员收件箱中应能看到 `K-Mail local test`，并可直接复制验证码 `123456`。

</details>

| 命令 | 用途 |
| --- | --- |
| `pnpm --filter mail-web run typecheck` | 检查前端 TypeScript 类型 |
| `pnpm --filter mail-web run test` | 检查页面加载、版本切换和设置预览 |
| `pnpm test` | 运行主站后端单元测试 |
| `pnpm run build` | 将 React 前端构建到 `mail-worker/dist/` |
| `pnpm run deploy` | 发布主站，优先使用 `mail-worker/wrangler.local.toml`，详见[命令行部署](https://k-mail-docs.kyx03.org/guide/cli) |

如果沿用旧的 `wrangler.local.toml`，请把 `[assets]` 下的 `not_found_handling` 改为 `"none"`。登录回调和分享页由构建产物中的 `_redirects` 转到首页。失效的 `/assets/` 脚本和样式应返回 404，避免浏览器把首页当成脚本加载。

## 项目结构

| 目录 | 职责 |
| --- | --- |
| [mail-web/](mail-web/) | React 19、TypeScript、Tailwind CSS 4 编写的工作台和管理后台 |
| [mail-worker/](mail-worker/) | 主站 Worker，使用 Hono、Drizzle ORM、D1 和 KV，通过 Durable Object `MailHub` 推送新邮件 |
| [mail-sub-worker/](mail-sub-worker/README.md) | 可选的独立收信节点，暂存来信，支持异常隔离和重试，需单独部署和升级 |
| [shared/](shared/) | 前后端共用的邮件操作链接识别逻辑与 API 密钥授权范围 |
| [mail-vue/](mail-vue/) | 旧版 Vue 前端，保留供参考 |

中英文文档和 Agent 提示词在独立仓库 [k-mail-docs](https://github.com/james-6-23/k-mail-docs) 维护。

## 致谢与许可

K-Mail 基于 [Cloud Mail](https://github.com/maillab/cloud-mail) 和 [Xi-Mail](https://github.com/PastKing/xi-mail) 开发。感谢两个项目的作者与贡献者。K-Mail 采用 [MIT 许可证](LICENSE)。
