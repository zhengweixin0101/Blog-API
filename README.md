# Blog API 接口文档

## 基础信息

- **Base URL**: `http://localhost:8000`
- **数据格式**: `application/json`
- **认证方式**: Bearer Token

## 环境变量

| 变量名 | 必填 | 说明 |
|--------|------|------|
| `DATABASE_URL` | 是 | PostgreSQL 连接字符串 |
| `REDIS_URL` | 是 | Redis 连接字符串 |
| `CORS_ORIGINS` | 否 | CORS 允许的来源域名，多个用逗号分隔。支持泛域名（`*.example.com`）。未设置时允许所有来源。示例：`https://*.example.com,https://www.example.com` |
| `TURNSTILE_SECRET_KEY` | 否 | Cloudflare Turnstile 密钥，未设置时禁用人机验证 |

## 常量配置

项目中的可配置常量统一管理在以下文件中：

| 文件 | 说明 |
|------|------|
| `utils/config.js` | 应用配置：Token 有效期、速率限制、日志过期时间、数据库连接池、Turnstile 等 |
| `utils/constants.js` | Redis 缓存键前缀和数据库索引名称 |

## 权限说明

系统支持基于 Token 的权限管理机制，用于控制不同接口的访问权限。

### 权限类型

| 权限 | 说明 |
|------|------|
| `article:write` | 文章添加、编辑、修改slug |
| `article:delete` | 文章删除 |
| `talk:write` | 说说添加、编辑 |
| `talk:delete` | 说说删除 |
| `share:write` | 分享添加、编辑 |
| `share:delete` | 分享删除 |
| `super` | 超级权限 |

### 接口权限要求

| 接口 | 权限要求 |
|------|---------|
| `POST /api/system/login` | 无需认证 |
| `POST /api/system/updateAccount` | `super` |
| `GET /api/system/tokens` | `super` |
| `POST /api/system/tokens` | `super` |
| `DELETE /api/system/tokens` | `super` |
| `GET /api/system/config` | `super` |
| `POST /api/system/config` | `super` |
| `GET /api/logs` | `super` |
| `DELETE /api/logs` | `super` |
| `GET /api/articles/:slug` | 公开 |
| `GET /api/articles` | 公开 |
| `POST /api/articles` | `article:write` |
| `PUT /api/articles` | `article:write` |
| `PATCH /api/articles` | `article:write` |
| `DELETE /api/articles` | `article:delete` |
| `GET /api/talks` | 公开 |
| `POST /api/talks` | `talk:write` |
| `PUT /api/talks` | `talk:write` |
| `DELETE /api/talks` | `talk:delete` |
| `GET /api/shares` | 公开 |
| `GET /api/shares?id=xxx` | 公开 |
| `POST /api/shares` | `share:write` |
| `DELETE /api/shares` | `share:delete` |

### 创建自定义权限Token

```bash
curl -X POST http://localhost:8000/api/system/tokens \
  -H "Authorization: Bearer <your_super_token>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "文章编辑Token",
    "description": "用于管理文章的Token",
    "expiresIn": 259200000,
    "permissions": ["article:write", "article:delete"]
  }'
```

**注意**:
- 只有 Super 权限的Token才能创建Token
- 登录自动创建的 Token 权限为 `super`
- 无法手动创建具有`super`权限的Token

## 统一响应格式

### 成功响应
```json
{
  "success": true,
  "message": "操作成功",
  "token": "...",           // 仅登录接口
  "expiresIn": 259200000,    // 仅登录接口（毫秒）
  "article": { ... },       // 单个文章
  "talk": { ... },          // 单个说说
  "share": { ... },         // 单个分享
  "config": { ... },        // 单个配置
  "data": [...],            // 列表数据
  "allTags": [...],         // 所有标签（说说列表）
  "page": 1,
  "pageSize": 10,
  "total": 100,
  "totalPages": 10
}
```

### 错误响应
```json
{
  "success": false,
  "error": "错误信息",
  "details": [...],        // 详细错误信息（可选）
  "needTurnstile": true     // 是否需要人机验证
}
```

---

## 内容版本校验（ETag / 304）

文章、说说、分享的公开读取接口均支持 HTTP 条件请求，前端可据此判断本地缓存是否过期，避免每次都下载完整内容。

**支持的接口**：`GET /api/articles`、`GET /api/articles/:slug`、`GET /api/talks`、`GET /api/shares`、`GET /api/shares?id=xxx`（`type=redirect` 的 302 跳转除外）。

**响应规则**

| 客户端请求 | 服务端响应 | 前端处理 |
|---|---|---|
| 不带 `If-None-Match` | `200` + 完整内容 + `ETag` 响应头 | 正常解析，并保存 `ETag` |
| 带 `If-None-Match` 且匹配 | `304 Not Modified`，无响应体 | 直接使用本地缓存，保留原 `ETag` |
| 带 `If-None-Match` 但不匹配 | `200` + 新内容 + 新 `ETag` | 更新本地缓存，并保存新 `ETag` |

**其他说明**

- 响应统一带 `Cache-Control: private, no-cache`：浏览器可存储但每次回源校验；`private` 避免共享缓存串源或缓存未发布内容。
- 前置 CDN 需透传 ETag（服务端已兼容 `-br` / `-gzip` / `-zstd` 后缀）；若要在边缘缓存，还需将 CORS 改为固定 `*` 并关闭 `credentials`。
- ETag 由内容指纹和查询参数生成，内容更新时指纹主动失效；文章列表按 `posts=all` / 已发布分键，改草稿不影响公开列表的 ETag。
- 跨域条件请求会触发 CORS 预检，已设 `maxAge: 600`，预检结果缓存 10 分钟。

**前端接入示例**

```js
const cached = loadFromLocalCache(key); // { data, etag }

const headers = cached?.etag
    ? { 'If-None-Match': cached.etag }
    : {};

const res = await fetch('/api/articles?page=1&pageSize=10', {
    headers,
    cache: 'no-cache'
});

if (res.status === 304) {
    // 内容未变化，直接使用本地缓存
    return cached.data;
}

if (res.ok) {
    const data = await res.json();
    saveToLocalCache(key, {
        data,
        etag: res.headers.get('ETag') // 跨域场景下服务端已通过 CORS 暴露该响应头
    });
    return data;
}
```

---

## 认证接口

### POST /api/system/login
管理员登录/注册

**说明**:
- 首次登录自动注册
- 管理员信息存储在 `configs` 表中,key 为 `admin`
- 仅支持单个用户
- 只存在一个登录 Token，重新登录会覆盖原 Token
- 可手动创建 Token，用于其他应用访问
- Token 信息仅存储在 Redis 中
- **速率限制**: 默认每个 IP 每分钟最多 3 次请求，超出返回 429

**请求头**:
- `Content-Type: application/json`

**请求体**:
```json
{
  "username": "admin",
  "password": "password123",
  "turnstileToken": "..."  // 可选，人机验证令牌
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "登录成功",
  "token": "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8s9t0u1v2w3x4y5z6",
  "expiresIn": 259200000
}
```

**错误响应**:
- `401` - 用户名或密码错误
- `400` - 需要人机验证
- `429` - 请求过于频繁

---

### POST /api/system/updateAccount
修改用户名或密码

**说明**:
- 修改用户名或密码都需要提供当前密码验证
- username 和 password 至少提供一个
- 修改后需要重新登录

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "username": "newadmin",        // 可选，修改用户名
  "password": "newpassword",   // 可选，修改密码
  "currentPassword": "oldpass"    // 必填，当前密码
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "账号信息更新成功，请重新登录"
}
```

**错误响应**:
- `400` - 未提供当前密码
- `401` - 当前密码错误
- `403` - 权限不足
- `404` - 账号不存在

---

## Token 管理接口

### GET /api/system/tokens
获取所有 token 列表

**请求头**:
- `Authorization: Bearer <token>`

**响应示例**:
```json
{
  "success": true,
  "message": "获取成功",
  "data": [
    {
      "id": 1,
      "name": "Login",
      "description": "登录时自动创建",
      "expiresAt": "2026-01-24T10:30:00.000Z",
      "createdAt": "2026-01-23T10:30:00.000Z",
      "lastUsedAt": "2026-01-23T11:00:00.000Z",
      "permissions": ["super"],
      "tokenPreview": "a1b2c3d4..."
    }
  ]
}
```

**错误响应**:
- `403` - 权限不足

---

### POST /api/system/tokens
创建新 token

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "name": "Token Name",
  "description": "这是 Token 的说明",
  "expiresIn": 259200000,
  "permissions": ["article:write", "article:delete"]
}
```

**说明**:
- `name` - 必填，Token名称（1-100字符）
- `description` - 可选，Token描述（0-500字符）
- `expiresIn` - 过期时间（毫秒），未传该项时使用默认值（默认24小时），最小值为 1 毫秒
- `permissions` - 权限数组，可选值：`article:write`、`article:delete`、`talk:write`、`talk:delete`、`share:write`、`share:delete`。未传该项时默认为全部权限（`["article:write", "article:delete", "talk:write", "talk:delete", "share:write", "share:delete"]`）
- 不支持永不过期 token（但可以设置超长过期时间，如：9999年）

**响应示例**:
```json
{
  "success": true,
  "message": "Token 创建成功",
  "data": {
    "id": 2,
    "name": "开发环境 Token",
    "description": "用于本地开发测试",
    "token": "f5e6d7c8b9a0...",
    "expiresAt": "2026-01-30T10:30:00.000Z",
    "createdAt": "2026-01-23T10:30:00.000Z",
    "expiresIn": 259200000,
    "permissions": ["article:write", "article:delete"]
  }
}
```

**错误响应**:
- `400` - 请求参数验证失败
- `403` - 权限不足

---

### DELETE /api/system/tokens
删除 token

**说明**: 从 Redis 中删除 token

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "id": 2
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "Token 'Token Name' 已删除"
}
```

**错误响应**:
- `404` - Token 不存在
- `403` - 权限不足

---

## 配置接口

### POST /api/system/config
设置或修改配置

**说明**:
- 如果配置已存在则更新，不存在则创建
- 配置存储在 `configs` 表中，使用 JSONB 格式存储值

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "key": "site_name",
  "value": "我的博客",
  "description": "站点名称",
  "turnstileToken": "..."
}
```

**说明**:
- `key` - 必填，配置键名（1-200字符）
- `value` - 必填，配置值（可以是任意类型，将被序列化为 JSON）
- `description` - 可选，配置描述（0-500字符）

**响应示例**:
```json
{
  "success": true,
  "message": "配置创建成功",
  "data": {
    "key": "site_name",
    "value": "我的博客",
    "description": "站点名称"
  }
}
```

**错误响应**:
- `400` - 缺少必须的请求参数
- `401` - 未认证或 token 过期
- `403` - 权限不足

---

### GET /api/system/config
获取配置

**查询参数**（`key`、`keys`、`all` 三选一）:
- `key` - 配置键名，获取单个配置
- `keys` - 批量获取，可重复传参，最多 100 个：`?keys=a&keys=b`
- `all` - 传 `true` 获取全部非系统保留配置

**请求头**:
- `Authorization: Bearer <token>`

**示例请求**:
```
GET /api/system/config?key=site_name
GET /api/system/config?keys=site_name&keys=site_description
GET /api/system/config?all=true
```

**响应示例**（单个 `key`）:
```json
{
  "success": true,
  "data": {
    "key": "site_name",
    "value": "我的博客",
    "description": "站点名称",
    "updatedAt": "2024-01-01T00:00:00.000Z"
  }
}
```

**响应示例**（`keys` 或 `all`，`data` 以配置 key 为索引，不存在的 key 不会出现）:
```json
{
  "success": true,
  "data": {
    "site_name": {
      "value": "我的博客",
      "description": "站点名称",
      "updatedAt": "2024-01-01T00:00:00.000Z"
    },
    "site_description": {
      "value": "一个博客",
      "description": "站点描述",
      "updatedAt": "2024-01-01T00:00:00.000Z"
    }
  }
}
```

**错误响应**:
- `400` - 缺少必须的查询参数
- `403` - 权限不足
- `404` - 配置不存在

---

## 文章接口

### GET /api/articles
获取文章列表

**查询参数**:
- `posts` - 可选，`all` 表示返回所有文章（包括未发布，不包含正文），默认只返回已发布
- `fields` - 可选，指定返回字段，如 `slug,title,date`
- `page` - 可选，页码（需与 pageSize 同时使用）
- `pageSize` - 可选，每页数量（需与 page 同时使用）
- `sort` - 可选，排序方式，`asc` 或 `desc`，默认 `desc`

**说明**:
- 当不传 `page` 和 `pageSize` 时，返回所有匹配的文章（不分页）
- 当传入 `page` 和 `pageSize` 时，返回分页数据
- `fields` 参数指定的字段必须是以下之一：`slug`, `title`, `description`, `tags`, `published`, `date`, `updated`

**错误响应**:
- `400` - 排序参数无效（只能为 asc 或 desc）
- `400` - 分页参数不完整

**示例请求**:
```
GET /api/articles?posts=all&fields=slug,title,date
GET /api/articles?page=1&pageSize=10
GET /api/articles?sort=asc
```

**响应示例**:
```json
{
  "success": true,
  "message": "获取成功",
  "data": [
    {
      "slug": "my-first-post",
      "title": "我的第一篇文章",
      "description": "这是文章摘要",
      "tags": ["技术", "Vue"],
      "published": true,
      "date": "2024-01-01",
      "updated": "2024-01-02"
    }
  ]
}
```

---

### GET /api/articles/:slug
获取单篇文章内容

**路径参数**:
- `slug` - 必填，文章标识符

**查询参数**:
- `type` - 可选，`markdown` 或 `html`，默认 `markdown`

**示例请求**:
```
GET /api/articles/my-first-post?type=html
```

**响应示例**:
```json
{
  "success": true,
  "message": "获取成功",
  "frontmatter": {
    "slug": "my-first-post",
    "title": "我的第一篇文章",
    "description": "这是文章摘要",
    "tags": ["技术", "Vue"],
    "published": true,
    "date": "2024-01-01",
    "updated": "2024-01-02"
  },
  "content": "<h1>文章内容</h1><p>...</p>"
}
```

---

### POST /api/articles
添加文章

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "slug": "my-new-post",
  "title": "新文章标题",
  "content": "# 文章内容\n...",
  "description": "文章摘要",
  "tags": ["技术", "Vue"],
  "date": "2024-01-01",
  "published": true,
  "turnstileToken": "..."  // 可选
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "文章添加成功",
  "article": {
    "id": 1,
    "slug": "my-new-post",
    "title": "新文章标题",
    "content": "# 文章内容\n...",
    "description": "文章摘要",
    "tags": ["技术", "Vue"],
    "date": "2024-01-01",
    "published": true,
    "created_at": "2024-01-01T00:00:00.000Z",
    "updated_at": "2024-01-01T00:00:00.000Z"
  }
}
```

**错误响应**:
- `401` - 未认证或 token 过期
- `403` - 权限不足
- `409` - slug 已存在

---

### PUT /api/articles
更新文章

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "slug": "my-first-post",
  "title": "更新的标题",
  "content": "更新的内容",
  "description": "更新的摘要",
  "tags": ["技术"],
  "date": "2024-01-02",
  "published": false,
  "turnstileToken": "..."
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "文章更新成功",
  "article": {
    "id": 1,
    "slug": "my-first-post",
    "title": "更新的标题",
    "content": "更新的内容",
    ...
  }
}
```

**错误响应**:
- `401` - 未认证或 token 过期
- `403` - 权限不足
- `404` - 文章不存在

---

### PATCH /api/articles
修改文章 slug

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "oldSlug": "old-slug",
  "newSlug": "new-slug",
  "turnstileToken": "..."
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "slug 更新成功",
  "article": {
    "id": 1,
    "slug": "new-slug",
    ...
  }
}
```

**错误响应**:
- `401` - 未认证或 token 过期
- `403` - 权限不足
- `404` - 文章不存在
- `409` - 新slug已存在

---

### DELETE /api/articles
删除文章

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "slug": "my-first-post",
  "turnstileToken": "..."
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "文章 'my-first-post' 删除成功"
}
```

**错误响应**:
- `401` - 未认证或 token 过期
- `403` - 权限不足
- `404` - 文章不存在

---

## 说说接口

### GET /api/talks
获取说说列表

**查询参数**:
- `page` - 可选，页码（需与 pageSize 同时使用）
- `pageSize` - 可选，每页数量（需与 page 同时使用）
- `tag` - 可选，按标签筛选
- `sort` - 可选，排序方式，`asc` 或 `desc`，默认 `desc`

**说明**:
- 当不传 `page` 和 `pageSize` 时，返回所有说说（不分页）
- 当传入 `page` 和 `pageSize` 时，返回分页数据

**错误响应**:
- `400` - 排序参数无效（只能为 asc 或 desc）

**示例请求**:
```
GET /api/talks?page=1&pageSize=20&tag=技术&sort=desc
GET /api/talks?sort=asc
```

**响应示例**:
```json
{
  "success": true,
  "message": "获取成功",
  "data": [
    {
      "id": 1,
      "content": "今天天气不错",
      "location": "北京",
      "links": [
        {
          "text": "Google",
          "url": "https://google.com"
        }
      ],
      "imgs": [
        {
          "alt": "照片",
          "url": "https://example.com/img.jpg"
        }
      ],
      "tags": ["生活"],
      "created_at": "2024-01-01T00:00:00.000Z"
    }
  ],
  "allTags": ["生活", "技术", "Vue"],
  "page": 1,
  "pageSize": 20,
  "total": 100,
  "totalPages": 5
}
```

---

### POST /api/talks
添加说说

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "content": "今天天气不错",
  "location": "北京",
  "links": [
    {
      "text": "Google",
      "url": "https://google.com"
    }
  ],
  "imgs": [
    {
      "alt": "照片",
      "url": "https://example.com/img.jpg"
    }
  ],
  "tags": ["生活"],
  "turnstileToken": "..."
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "说说添加成功",
  "talk": {
    "id": 1,
    "content": "今天天气不错",
    "location": "北京",
    ...
  }
}
```

**错误响应**:
- `401` - 未认证或 token 过期
- `403` - 权限不足

---

### PUT /api/talks
更新说说

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "id": 1,
  "content": "更新后的内容",
  "location": "上海",
  "links": [...],
  "imgs": [...],
  "tags": ["技术"],
  "turnstileToken": "..."
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "说说更新成功",
  "talk": {
    "id": 1,
    "content": "更新后的内容",
    ...
  }
}
```

**错误响应**:
- `401` - 未认证或 token 过期
- `403` - 权限不足
- `404` - 说说不存在

---

### DELETE /api/talks
删除说说

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "id": 1,
  "turnstileToken": "..."
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "说说 '1' 删除成功"
}
```

**错误响应**:
- `401` - 未认证或 token 过期
- `403` - 权限不足
- `404` - 说说不存在

---

## 分享接口

### GET /api/shares
获取分享列表，或按 id 获取单个分享。

**查询参数**:
- `id` - 可选，分享 id。不传则返回列表；传则返回该分享
- `type` - 可选，`json`（默认）或 `redirect`，仅当传了 `id` 时生效
  - `json`：返回分享对象（含全部网盘）
  - `redirect`：HTTP 302 跳转到一个网盘直链（浏览器直接打开），博客文章可写 `<a href="/api/shares?id=a3b5c7d9&type=redirect">`
- `driveName` - 可选，`type=redirect` 时选定具体网盘，不传默认跳转 `drives[0]`

**id 说明**:
- 不传 `id` 时由服务端自动生成 8 位随机十六进制字符串（仅 `0-9a-f`）
- 通过 POST 可指定为 1-64 位的字母、数字、`-`、`_`，区分大小写

**说明**:
- 单条结果缓存 `shares:detail:<id>` 1 小时，404 负缓存 60 秒，增/改/删后自动清理
- 列表缓存 `shares:list` 1 小时

**示例请求**:
```
GET /api/shares                                 # 完整列表
GET /api/shares?id=a3b5c7d9                     # JSON 单条
GET /api/shares?id=a3b5c7d9&type=redirect       # 302 跳转到 drives[0].url
GET /api/shares?id=a3b5c7d9&type=redirect&driveName=阿里云盘  # 跳转到指定网盘
```

**响应示例·列表**:
```json
{
  "success": true,
  "message": "获取成功",
  "data": [
    {
      "id": "a3b5c7d9",
      "name": "资源分享",
      "description": "这是一个资源分享链接",
      "drives": [
        {
          "driveName": "阿里云盘",
          "url": "https://www.aliyundrive.com/s/xxxxxx",
          "accessCode": "1234"
        },
        {
          "driveName": "夸克网盘",
          "url": "https://pan.quark.cn/s/yyyyyy",
          "accessCode": null
        }
      ],
      "created_at": "2026-01-01T00:00:00.000Z",
      "updated_at": "2026-01-01T00:00:00.000Z"
    }
  ]
}
```
> 传入 `id` 时返回 `data` 为单个分享对象，`type=redirect` 时返回 302 而非 JSON。

**响应示例·单条(id，type=json)**:
```json
{
  "success": true,
  "message": "获取成功",
  "data": {
    "id": "a3b5c7d9",
    "name": "资源分享",
    "description": "这是一个资源分享链接",
    "drives": [
      { "driveName": "阿里云盘", "url": "https://www.aliyundrive.com/s/xxxxxx", "accessCode": "1234" },
      { "driveName": "夸克网盘", "url": "https://pan.quark.cn/s/yyyyyy", "accessCode": null }
    ],
    "created_at": "2024-01-01T00:00:00.000Z",
    "updated_at": "2024-01-01T00:00:00.000Z"
  }
}
```

**错误响应**:
- `400` - `id` 格式不正确
- `404` - 分享未找到 / `type=redirect` 时暂无可跳转的网盘或 `driveName` 不匹配

---

### POST /api/shares
添加/修改分享

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**说明**:
- 不传 `id` 为新增分享，`id` 由服务端自动生成（8 位随机十六进制字符串）
- 传 `id` 时为「存在即改、不存在即建」：该 `id` 已存在则修改，不存在则以该 `id` 新增（可先在文章里写好 id 再创建分享）
- 自定义 `id` 规则：1-64 位，仅允许字母、数字、`-`、`_`；**区分大小写**（`My-Res` 与 `my-res` 是两条不同记录）
- 修改时未传的字段保持不变，`drives` 传则整组替换
- 以 `id` 新增时必须提供 `name`
- `drives` 最多 10 项，每项 `url` 仅支持 `http` / `https` 协议；`driveName` 1-50 字符，`accessCode` 最多 50 字符
- 响应 `message` 会区分结果：`分享添加成功` 或 `分享更新成功`

**请求体**:
```json
{
  "name": "资源分享",
  "description": "这是一个资源分享链接",
  "drives": [
    {
      "driveName": "阿里云盘",
      "url": "https://www.aliyundrive.com/s/xxxxxx",
      "accessCode": "1234"
    }
  ],
  "turnstileToken": "..."
}
```

**指定 id 新增示例**:
```json
{
  "id": "a3b5c7d9",
  "name": "资源分享",
  "drives": [
    {
      "driveName": "阿里云盘",
      "url": "https://www.aliyundrive.com/s/xxxxxx",
      "accessCode": "1234"
    }
  ],
  "turnstileToken": "..."
}
```

**修改示例**:
```json
{
  "id": "a3b5c7d9",
  "drives": [
    {
      "driveName": "百度网盘",
      "url": "https://pan.baidu.com/s/zzzzzz",
      "accessCode": "abcd"
    }
  ],
  "turnstileToken": "..."
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "分享添加成功",
  "share": {
    "id": "my-2024-resources",
    "name": "资源分享",
    "description": "这是一个资源分享链接",
    "drives": [
      {
        "driveName": "阿里云盘",
        "url": "https://www.aliyundrive.com/s/xxxxxx",
        "accessCode": "1234"
      }
    ],
    "created_at": "2024-01-01T00:00:00.000Z",
    "updated_at": "2024-01-01T00:00:00.000Z"
  }
}
```

**错误响应**:
- `400` - 分享 id 格式不正确 / 没有需要更新的字段 / 新增分享需要提供 name
- `401` - 未认证或 token 过期
- `403` - 权限不足
- `409` - id 已被并发创建，请重试

---

### DELETE /api/shares
删除分享

**请求头**:
- `Authorization: Bearer <token>`
- `Content-Type: application/json`

**请求体**:
```json
{
  "id": "a3b5c7d9",
  "turnstileToken": "..."
}
```

**响应示例**:
```json
{
  "success": true,
  "message": "分享 'a3b5c7d9' 删除成功"
}
```

**错误响应**:
- `401` - 未认证或 token 过期
- `403` - 权限不足
- `404` - 分享未找到

---

## 日志接口

### GET /api/logs
获取日志列表

**权限要求**: `super`

**查询参数**:
- `page` - 可选，页码（默认 1）
- `pageSize` - 可选，每页数量（默认 20）
- `action` - 可选，操作名称筛选（模糊匹配）
- `method` - 可选，请求方法筛选
- `status` - 可选，状态码筛选
- `startDate` - 可选，开始日期（YYYY-MM-DD）
- `endDate` - 可选，结束日期（YYYY-MM-DD）

**响应示例**:
```json
{
  "success": true,
  "message": "获取成功",
  "data": [
    {
      "id": "a3b5c7d9e2f4g",
      "action": "删除文章",
      "ip": "1.2.3.4",
      "location": "浙江杭州 中国移动",
      "user_agent": "Mozilla/5.0 ...",
      "method": "DELETE",
      "path": "/api/articles?slug=test",
      "status": 200,
      "token_name": "Login",
      "browser": "Chrome 120.0",
      "created_at": "2025/04/05 12:00:00"
    }
  ],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "total": 100,
    "totalPages": 5
  }
}
```

---

### DELETE /api/logs
清空日志

**权限要求**: `super`

**查询参数**:
- `days` - 可选，保留最近多少天的日志（默认 0 表示清空所有）

**示例请求**:
```
DELETE /api/logs?days=7
```

**响应示例**:
```json
{
  "success": true,
  "message": "清理成功",
  "data": {
    "deletedCount": 50
  }
}
```

---

## 人机验证

部分接口支持 Cloudflare Turnstile 人机验证。当后端返回 `needTurnstile: true` 时，前端需要：

1. 弹出 Turnstile 验证组件
2. 获取验证 token
3. 将 token 通过以下方式之一传回后端：
   - 请求体中的 `turnstileToken` 字段
   - 请求头中的 `x-turnstile-token` 字段

**触发验证的场景**: 同一 IP 登录失败后，该 IP 的后续请求需通过人机验证（默认 10 分钟后自动过期）

---

## 错误码说明

| HTTP 状态码 | 说明 |
|------------|------|
| 200 | 请求成功 |
| 400 | 请求参数错误 |
| 401 | 未认证或认证失败 |
| 403 | 禁止访问 |
| 404 | 资源不存在 |
| 409 | 数据冲突（如重复的 slug） |
| 429 | 请求过于频繁（速率限制） |
| 500 | 服务器内部错误 |
| 503 | 服务不可用 |

---

## 数据库字段说明

### Article (文章)
| 字段 | 类型 | 说明 |
|------|------|------|
| id | number | 文章 ID |
| slug | string | 文章唯一标识符 |
| title | string | 文章标题 |
| content | string | 文章内容 |
| description | string | 文章摘要 |
| tags | string[] | 标签数组 |
| published | boolean | 是否已发布 |
| date | string | 发布日期 (YYYY-MM-DD) |
| created_at | string | 创建时间 |
| updated_at | string | 更新时间 |

### Talk (说说)
| 字段 | 类型 | 说明 |
|------|------|------|
| id | number | 说说 ID |
| content | string | 说说内容 |
| location | string \| null | 地点 |
| links | object[] | 链接数组，每项包含 `{text, url}` |
| imgs | object[] | 图片数组，每项包含 `{alt, url}` |
| tags | string[] | 标签数组 |
| created_at | string | 创建时间 |
| updated_at | string | 更新时间 |

### Share (分享)
| 字段 | 类型 | 说明 |
|------|------|------|
| id | string | 分享唯一标识符（1-64 位字母、数字、`-`、`_`，区分大小写；不指定时自动生成 8 位十六进制） |
| name | string | 分享名称 |
| description | string | 分享描述 |
| drives | object[] | 网盘数组，每项包含 `{driveName, url, accessCode}` |
| created_at | string | 创建时间 |
| updated_at | string | 更新时间 |

### Config (配置)
| 字段 | 类型 | 说明 |
|------|------|------|
| key | string | 配置键名 |
| value | JSONB | 配置值 (JSONB 格式) |
| description | string \| null | 配置描述 |
| updated_at | string | 更新时间 |

### Token (访问令牌)
| 字段 | 类型 | 说明 |
|------|------|------|
| id | number | 令牌 ID |
| token | string | 令牌值 |
| name | string \| null | 令牌名称 |
| description | string \| null | 令牌描述 |
| permissions | string[] | 权限数组 |
| expires_at | string | 过期时间 |
| created_at | string | 创建时间 |
| last_used_at | string | 最后使用时间 |