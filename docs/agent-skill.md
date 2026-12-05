# Agent Skill 与文章自动化

本功能将 demo-flare-blog 超级管理员后台的文章编辑能力提供给可信本地 Agent。API、MCP、Agent Skill 使用同一套文章权限与保护规则，同一时间只能启用一个入口，初始全部关闭。

## 安装与配对

在本地 Agent 环境运行：

```sh
npx skills add https://github.com/cxyqiyue/demo-flare-blog --skill demo-flare-blog --global
```

Skill 源文件位于 [SKILL.md](../.agents/skills/demo-flare-blog/SKILL.md)。安装只提供工作流说明，不会获得站点权限；需要更新时可重新运行命令。

1. 使用站点配置的超级管理员账号登录博客，在“设置 → Agent Skill”选择 Agent Skill 并应用。
2. 进入“Agent 连接”，填写名称、有效期与最小范围，创建密钥或十分钟有效的一次性配对码。默认勾选只读范围。完整写作通常需要 `posts:read`、`posts:write`、`taxonomy:read`，上传文章图片另需 `media:write`。
3. 将准确站点地址和配对码交给可信本地 Agent。Agent 无浏览器 Cookie、无 Authorization 地调用 `POST /api/v1/pairing/exchange`，传入 `{code, requestId}`。`requestId` 为本次操作新建且本地保留的 UUID。兑换后的密钥仅显示一次，保存在可信本地凭据存储中。
4. Agent 以 `Authorization: Bearer <key>` 调用 `GET /api/v1/capabilities`，核对模式、范围和可用操作，再读取 `GET /api/v1/spec` 的 `data.paths` / `data.components.schemas` 后执行工作流。

密钥不写入仓库、日志、URL、截图或浏览器存储。连接管理页只在组件内暂存当次显示的密钥或配对码；浏览器会话存储中仅保留用于不确定回执恢复的非敏感请求 ID。一般管理员不能签发或批准连接；身份变更后的原创建者仍可查看和撤销自己此前的连接。

## 三种入口互斥

- **API**：在设置页启用 HTTP API，再创建该模式下的连接，基址为站点的 `/api/v1`。
- **MCP**：启用 MCP，再创建该模式下的连接。本地 MCP 客户端以 Bearer 连接站点的 `/mcp`，使用实际返回的文章工具清单。此前 OAuth 授权不能继续作为此文章入口的凭据。
- **Agent Skill**：启用 Agent Skill 后使用本仓库 Skill，HTTP 基址同为 `/api/v1`，但凭据必须绑定 Skill 模式。

模式由持久化策略控制，带代次和比较更新。切换模式（包括关闭、切回原模式）会增加代次，之前的密钥、配对码、文章授权和新草稿豁免均不能继承或复活。旧的未绑定密钥同样不能使用。设置结果未知时先刷新读取真实模式，不能盲目重复切换。已受理的在途请求仍可能完成，应核对回执与文章状态。

## 权限范围

包括文章列表与具体内容读取、草稿创建、正文（Markdown 或编辑器 JSON）、标题、摘要、slug、阅读时长、可见性、密码保护、发布时间、作者、已有分类/标签/文章关联、置顶、文章图片上传、发布/同步/取消发布、手动备份和具体历史版本的读取/恢复/删除，以及经明确批准的单篇文章删除。可用字段以运行站点的 OpenAPI 为准。密码明文不会通过读取接口返回。

不开放站点设置、账号与用户管理、评论、动态、友链、订阅、统计、全局媒体管理、分类/标签的创建改名删除或任意后台接口。文章中的 `skillId` 是已有的文章关联字段，与此自动化 Skill 不同。私密与密码保护文章的内容仍须按作者的意图保密；不能把其内容自动转发到公共页面或第三方服务。

## 已有文章保护

每次已有文章写入都必须携带当前 `saveToken`，防止覆盖浏览器或其他会话更新的版本。每次成功写入后使用响应返回的当前令牌；某些操作不会轮换它，因此令牌可能保持不变。下一次写入前重新读取文章，并保持同一文章的写入顺序执行。发生版本冲突，先重新读取并核对差异，不能强行覆盖。

仅当前连接自己新建、从未发布、且仍符合服务端归属记录的草稿，可在不逐次批准的情况下编辑、置顶、备份、上传图片和首次发布。发布/同步后永久封存此豁免；取消发布也不能恢复；其他密钥或新模式代次不能继承。删除自己的草稿仍须一次授权。

已有文章、曾发布文章，以及恢复/删除历史版本、文章删除等操作，必须由超级管理员在浏览器中逐篇逐操作批准：

1. 在“Agent 连接 → 单篇文章一次授权”选择当前模式下有效的文章写入连接。
2. 输入文章 ID 并加载真实标题、状态及当前版本；恢复或删除历史版本时从真实历史清单选择具体版本。
3. 核对操作并勾选确认，授予一次权限。
4. 将页面回执交给该本地 Agent。回执包含 `approvalId`、`keyId`、`postId`、`action`、`saveToken`、需要时的 `revisionId` 和到期时间。
5. Agent 仅对该篇该版本执行一次对应操作。授权绑定当前所有者、密钥、模式代次、文章、版本、操作以及具体历史版本；十分钟过期，使用一次即消耗。执行随后失败也不能回收重用。

不提供批量写入、批量授权或通配符。编辑授权不能兼作发布、置顶、上传或删除授权。上传图片和将其引用写回文章是两个操作；备份和后续改动也是两个操作。按每个响应返回的当前令牌继续（可能不变）；每个受保护操作仍须分别批准。未知授权结果通过“读取授权回执”核对，不能自动重发。

## 文章工作流

1. Agent 获取能力清单、现有分类标签及任务涉及文章。
2. `POST /api/v1/posts` 创建草稿；`status` 只接受 `draft`。正文只选择 `contentMarkdown` 或 `contentJson` 其中一个。
3. 读取返回的 ID 和保存令牌，顺序执行图片上传、正文校对和元数据调整。`PATCH /posts/{id}` 使用 `{saveToken, approvalId?, data}`；置顶 `pinnedAt` 必须单独修改。图片使用文章绑定的 multipart `image`、`saveToken`、可选 `approvalId`，只接受 JPEG/PNG/GIF/WebP，最大 10 MiB。按上传响应返回的当前 `saveToken`（可能不变）进行后续内容编辑；如需审批，内容编辑仍需独立授权。
4. 用户任务授权发布后才调用 `POST /posts/{id}/actions`，传 `{saveToken, approvalId?, action:"publish"}`。文章编辑与公开快照独立，修改已发布文章后需要另行批准 `sync` 才更新公开版本。
5. 回读文章，并匿名核对真实 `/post/{slug}` 页面。私密/密码内容应核对其访问限制，不得为验证而公开内容。

其他文章操作路径（均相对 `/api/v1`）：

| 操作 | 请求 | 一次授权动作 |
| --- | --- | --- |
| 读文章 | `GET /posts/{id}` | 只读 |
| 读历史列表/版本 | `GET /posts/{id}/revisions[/{revisionId}]` | 只读 |
| 指定已有分类标签 | `PUT /posts/{id}/taxonomy` | `update` |
| 单独修改置顶 | `PATCH /posts/{id}`，`data:{pinnedAt}` | `pin` |
| 发布/取消发布/同步 | `POST /posts/{id}/actions` | `publish` / `unpublish` / `sync` |
| 手动备份 | `POST /posts/{id}/revisions` | `backup` |
| 恢复具体版本 | `POST /posts/{id}/revisions/{revisionId}/restore` | `restore`，绑定该版本 |
| 删除具体版本 | `DELETE /posts/{id}/revisions/{revisionId}` | `revision-delete`，绑定该版本 |
| 上传一张文章图片 | `POST /posts/{id}/media` | `upload` |
| 删除单篇文章 | `DELETE /posts/{id}` | `delete`，包括自己的草稿 |

除创建草稿外的文章写入带 `saveToken`，需批准时另带 `approvalId`。无正文丢弃（discard）接口，不可通过覆盖历史内容模拟。生成 slug/摘要/文章的助手路径位于 `/helpers/slug`、`/helpers/summary`、`/helpers/article`，字段以协议为准；使用站点 AI 生成涉及处理内容时应得到相应任务授权。

## 不确定回执与恢复

响应统一为 `{ok:true,data}` 或 `{ok:false,error:{code,message,details?}}`；OpenAPI 本体也位于 `data` 内。客户端须同时检查 HTTP 状态和 `ok`，禁用自动重定向与写请求自动重试。

- **配对兑换未知**：使用同一 code / requestId 调 `POST /pairing/status`（无密钥和 Cookie）。不能再次兑换或更换请求 ID绕过；已丢失的密钥不能从状态中恢复，必要时由浏览器撤销后重新配对。
- **签发密钥/配对码未知**：浏览器读取创建回执，必要时取消该请求及其已签发连接，再进行新的明确操作。
- **版本冲突**：读取最新文章与差异，受保护操作重新申请浏览器授权。
- **401/403、模式不符或授权无效**：停止写入，核对当前身份、模式、范围及精确授权，不尝试其他身份或旧端点绕过。
- **超时、断连、500/503 或无法解析的写响应**：可能已经成功，先核对文章、历史版本与授权回执。新建草稿没有通用幂等重试保证，先查找实际生成的文章，不自动再创建。不能唯一确定结果时保留“未知”状态并解释。
- **429**：按 `Retry-After` 等待；写入仍须先确认是否已受理。

Agent 应准确报告草稿、保存、已发布、已同步、已验证或结果未知，不可仅凭请求发出就声称成功。
