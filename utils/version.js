/**
 * 内容版本校验（ETag / 条件请求）
 *
 * 公开内容接口在响应中返回 ETag，前端缓存该值后，
 * 下次请求带上 If-None-Match：
 *   - 命中（内容未变）→ 304 Not Modified，响应体为空
 *   - 未命中（内容已变）→ 200 + 新内容 + 新 ETag
 */
const crypto = require('crypto');
const db = require('../db.js');

const redis = db.redis;

/**
 * 把多个版本信号组合成稳定的字符串
 * @param  {...any} parts
 * @returns {string}
 */
function buildSource(...parts) {
    return parts
        .map(p => {
            if (p === null || p === undefined) return '';
            if (p instanceof Date) return p.toISOString();
            return String(p);
        })
        .join('|');
}

/**
 * 用"已生效的参数"拼成稳定字符串，供 ETag 使用。
 *
 * 参数必须由调用方先归一化，并与决定响应内容的那份判断共用同一个变量，
 * 不能直接把 req.query 传进来：默认值、大小写、等价写法会为同一个表示算出不同的标签。
 *
 * @param {object} values - 已归一化的参数
 * @returns {string}
 */
function stableParams(values) {
    if (!values) return '';

    return Object.keys(values)
        .filter(key => values[key] !== undefined && values[key] !== null)
        .sort()
        .map(key => {
            const value = Array.isArray(values[key])
                ? values[key].join(',')
                : values[key];
            return `${key}=${value}`;
        })
        .join('&');
}

/**
 * 生成强 ETag
 * @param {string} source
 * @returns {string}
 */
function makeEtag(source) {
    return `"${crypto.createHash('sha1').update(String(source)).digest('hex')}"`;
}

/**
 * 应用条件请求校验
 * 无论是否命中都会设置 ETag / Cache-Control 响应头
 *
 * @param {object} req - Express 请求对象
 * @param {object} res - Express 响应对象
 * @param {string} source - 当前内容的版本来源字符串
 * @returns {boolean} true 表示已发送 304，调用方应立即 return
 */
function applyETag(req, res, source) {
    const etag = makeEtag(source);

    res.set('ETag', etag);
    // private：禁止共享缓存留存副本。CORS 头按 Origin 回显，
    // 且 posts=all 会含未发布文章，共享缓存按 URL 存储会串源或留存草稿。
    // no-cache：仍然允许浏览器存储，但每次使用前必须回源验证（配合 ETag 很便宜）。
    res.set('Cache-Control', 'private, no-cache');

    const header = req.headers['if-none-match'];
    if (!header) return false;

    // 弱比较：忽略 W/ 前缀，并剥掉 CDN 压缩追加的编码后缀。
    // Cloudflare 等 CDN 压缩响应时会把源站 ETag 改写成 W/"xxx-br" 或 W/"xxx-gzip"，
    // 不剥掉的话客户端回带的标签永远不可能匹配，"304"会彻底失效。
    // 本服务生成的 ETag 是 40 位十六进制，不会误命中这些后缀。
    const normalize = value => String(value)
        .trim()
        .replace(/^W\//i, '')
        .replace(/(-br|-gzip|-zstd)(?="?$)/i, '')
        .replace(/^"|"$/g, '');
    const candidates = String(header).split(',').map(normalize);

    if (candidates.includes('*') || candidates.includes(normalize(etag))) {
        res.status(304).end();
        return true;
    }

    return false;
}

/**
 * 通用聚合版本查询：MAX(updated_at) + COUNT(*) + MAX(<id列>)
 * COUNT / MAX(id) 用于捕获"删除最新一条"导致 MAX(updated_at) 不变的情况。
 *
 * @param {string} table - 表名
 * @param {string} whereSql - 可选 WHERE 子句
 * @param {any[]} params - 查询参数
 * @param {string} maxIdColumn - 用于 MAX() 的列名
 * @returns {Promise<string>} 版本信号字符串
 */
async function aggregateVersion(table, whereSql, params, maxIdColumn) {
    const sql = `
        SELECT COALESCE(MAX(updated_at)::text, '') AS updated,
               COUNT(*)::text AS count,
               COALESCE(MAX(${maxIdColumn})::text, '') AS max_id
        FROM ${table}
        ${whereSql || ''}
    `;
    const { rows } = await db.query(sql, params || []);
    const row = rows[0] || {};
    return buildSource(row.updated, row.count, row.max_id);
}

/** 同一版本键的并发重建去重 */
const inFlight = new Map();

/**
 * 读取版本信号：优先用 Redis 里的值，缺失时才回退到数据库聚合并写回。
 *
 * @param {string} key - 版本信号缓存键
 * @param {number} ttl - 版本信号缓存秒数（见 Cache.TTL.VERSION_SIGNAL）
 * @param {Function} compute - 缓存缺失时的回退计算，返回版本信号字符串
 * @returns {Promise<string>}
 */
async function cachedVersion(key, ttl, compute) {
    const hit = await redis.get(key);
    if (hit !== null) return hit;

    if (inFlight.has(key)) return inFlight.get(key);

    const pending = (async () => {
        try {
            const source = await compute();
            try {
                await redis.set(key, source, 'EX', ttl);
            } catch (err) {
                // 写入失败不影响本次响应，下次请求会重新计算
                console.error(`❌ 写入版本信号失败 [${key}]:`, err.message);
            }
            return source;
        } finally {
            inFlight.delete(key);
        }
    })();

    inFlight.set(key, pending);
    return pending;
}

/**
 * 列表接口的"版本信号 + 列表体"读取
 *
 * - 客户端不带 If-None-Match：两者都要用，用 pipeline 合并成一次往返
 * - 客户端带 If-None-Match：只读版本信号；命中 304 时完全不碰列表体
 *
 * 返回的 body 为 null 时，由调用方通过 getBody() 按需获取：
 * 版本信号缺失时 getBody() 固定返回 null，
 * 防止把同一时刻尚未清理的旧列表体当作新内容返回。
 *
 * @param {object} req - Express 请求对象
 * @param {string} verKey - 版本信号缓存键
 * @param {number} ttl - 版本信号缓存秒数
 * @param {string} bodyKey - 列表体缓存键
 * @param {Function} compute - 版本信号缺失时的回退计算
 * @returns {Promise<{version: string, body: string|null, getBody: Function}>}
 */
async function readListState(req, verKey, ttl, bodyKey, compute) {
    if (!req.headers['if-none-match']) {
        const [verRes, bodyRes] = await redis
            .pipeline()
            .get(verKey)
            .get(bodyKey)
            .exec();

        if (verRes[0]) throw verRes[0];
        if (bodyRes[0]) throw bodyRes[0];

        // 版本信号缺失说明列表刚被清理，此时缓存的列表体可能是旧内容，不能再用
        if (verRes[1] === null) {
            const version = await cachedVersion(verKey, ttl, compute);
            return { version, body: null, getBody: async () => null };
        }

        return { version: verRes[1], body: bodyRes[1], getBody: async () => bodyRes[1] };
    }

    const version = await cachedVersion(verKey, ttl, compute);
    return { version, body: null, getBody: () => redis.get(bodyKey) };
}

module.exports = {
    buildSource,
    stableParams,
    applyETag,
    aggregateVersion,
    cachedVersion,
    readListState
};
