require('dotenv').config();

const db = require('./db.js');
const express = require('express');
const cors = require('cors');
const app = express();
// 验证环境变量
const requiredEnvVars = ['DATABASE_URL', 'REDIS_URL'];
const missingEnvVars = requiredEnvVars.filter(envVar => !process.env[envVar]);

if (missingEnvVars.length > 0) {
    console.error(`❌ 缺少必需的环境变量: ${missingEnvVars.join(', ')}`);
    process.exit(1);
}

// CORS 白名单：支持多个来源，逗号分隔
// 未设置 CORS_ORIGINS 时默认放行所有域名
// 示例：CORS_ORIGINS=https://example.com,https://www.example.com,http://localhost:3000
const corsWhitelist = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map(s => s.trim()).filter(Boolean)
    : null;

const { App, RateLimit, AllowCors } = require('./utils/config');
const { CacheKeys } = require('./utils/constants');
const redis = db.redis;

app.use(cors({
    origin: async function (origin, callback) {
        // 允许无 origin 的请求（如 Postman、curl、服务端调用）
        if (!origin) {
            return callback(null, true);
        }

        // 检查允许跨域是否开启
        try {
            const allowCorsEnabled = await redis.get(CacheKeys.SYSTEM_ALLOW_CORS);
            if (allowCorsEnabled === '1') {
                return callback(null, true);
            }
        } catch (err) {
            // Redis 查询失败时继续使用白名单判断
        }

        // 未设置白名单 → 放行所有；已设置白名单 → 仅放行列表中的域名
        // 通配符匹配需要解析 hostname，Origin 非法时解析失败按不匹配处理
        let hostname = null;
        try {
            hostname = new URL(origin).hostname;
        } catch (err) {
            // Origin 不是合法的绝对 URL
        }

        if (corsWhitelist === null || corsWhitelist.some(pattern => {
            if (pattern.startsWith('*.')) {
                if (!hostname) return false;
                const domain = pattern.slice(1); // ".example.com"
                return hostname === pattern.slice(2) || hostname.endsWith(domain);
            }
            return origin === pattern;
        })) {
            callback(null, true);
        } else {
            console.warn(`⚠️  CORS 拦截：来源 ${origin} 不在白名单中`);
            const error = new Error('不允许的跨域请求来源');
            error.status = 403;
            error.origin = origin;
            callback(error);
        }
    },
    exposedHeaders: ['ETag'],
    maxAge: 600,
    credentials: true
}));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

const PORT = process.env.PORT || App.PORT;

// Redis-based 速率限制：每个 IP 每分钟最多 N 次请求
const RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return count
`;

async function rateLimitCheck(req) {
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
               req.headers['x-real-ip'] ||
               req.connection?.remoteAddress ||
               req.socket?.remoteAddress ||
               req.ip ||
               'unknown';
    const key = `${CacheKeys.SYSTEM_RATE_LIMIT_PREFIX}${ip}`;
    const windowSeconds = Math.ceil(RateLimit.WINDOW_MS / 1000);
    const count = await redis.eval(RATE_LIMIT_LUA, 1, key, windowSeconds);
    return { ip, count };
}

function loginLimiter(req, res, next) {
    rateLimitCheck(req).then(({ count }) => {
        if (count > RateLimit.MAX) {
            return res.status(429).json({
                success: false,
                error: '请求过于频繁，请稍后再试'
            });
        }
        next();
    }).catch(next);
}

// 中间件
const verifyAuth = require('./middleware/auth');
const verifyTurnstile = require('./middleware/turnstile');
const { validate, loginSchema, articleSchema, editArticleSchema, deleteArticleSchema, editSlugSchema, talkSchema, editTalkSchema, deleteTalkSchema, shareSchema, deleteShareSchema, updateAccountSchema, deleteTokenSchema, createTokenSchema, setConfigSchema, getConfigSchema, logsQuerySchema } = require('./middleware/validate');
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { requirePermission } = require('./middleware/permission');

// 路由
const articleRoute = require('./api/articles');
const talksRoute = require('./api/talks');
const sharesRoute = require('./api/shares');
const loginRoute = require('./api/system/login');
const updateAccountRoute = require('./api/system/updateAccount');
const tokensRoute = require('./api/system/tokens');
const configRoute = require('./api/system/config');
const logsRoute = require('./api/logs');
  
app.use('/api/system/login', loginLimiter, validate(loginSchema), loginRoute);
app.use('/api/system/updateAccount', verifyAuth, requirePermission('super'), validate(updateAccountSchema), verifyTurnstile, updateAccountRoute);

app.use('/api/system/tokens', verifyAuth, requirePermission('super'), (req, res, next) => {
    if (req.method === 'GET') {
        return next();
    }
    
    if (req.method === 'POST') {
        return validate(createTokenSchema)(req, res, next);
    }
    
    if (req.method === 'DELETE') {
        return validate(deleteTokenSchema)(req, res, next);
    }
    
    next();
}, verifyTurnstile, tokensRoute);

app.use('/api/system/config', verifyAuth, requirePermission('super'), (req, res, next) => {
    if (req.method === 'POST') {
        return validate(setConfigSchema)(req, res, next);
    }
    
    if (req.method === 'GET') {
        return validate(getConfigSchema)(req, res, next);
    }
    
    next();
}, verifyTurnstile, configRoute);

app.use('/api/articles', (req, res, next) => {
    if (req.method === 'GET') {
        return next();
    }
    
    verifyAuth(req, res, () => {
        if (req.method === 'POST') {
            requirePermission('article:write')(req, res, () => {
                validate(articleSchema)(req, res, next);
            });
        } else if (req.method === 'PUT') {
            requirePermission('article:write')(req, res, () => {
                validate(editArticleSchema)(req, res, next);
            });
        } else if (req.method === 'PATCH') {
            requirePermission('article:write')(req, res, () => {
                validate(editSlugSchema)(req, res, next);
            });
        } else if (req.method === 'DELETE') {
            requirePermission('article:delete')(req, res, () => {
                validate(deleteArticleSchema)(req, res, next);
            });
        } else {
            next();
        }
    });
}, verifyTurnstile, articleRoute);

app.use('/api/talks', (req, res, next) => {
    if (req.method === 'GET') {
        return next();
    }

    verifyAuth(req, res, () => {
        requirePermission('talk:write')(req, res, () => {
            if (req.method === 'POST') {
                return validate(talkSchema)(req, res, next);
            }

            if (req.method === 'PUT') {
                return validate(editTalkSchema)(req, res, next);
            }

            if (req.method === 'DELETE') {
                return validate(deleteTalkSchema)(req, res, next);
            }

            next();
        });
    });
}, verifyTurnstile, talksRoute);

app.use('/api/shares', (req, res, next) => {
    if (req.method === 'GET') {
        return next();
    }

    verifyAuth(req, res, () => {
        if (req.method === 'POST') {
            requirePermission('share:write')(req, res, () => {
                validate(shareSchema)(req, res, next);
            });
        } else if (req.method === 'DELETE') {
            requirePermission('share:delete')(req, res, () => {
                validate(deleteShareSchema)(req, res, next);
            });
        } else {
            next();
        }
    });
}, verifyTurnstile, sharesRoute);

// 日志相关路由
app.use('/api/logs', verifyAuth, requirePermission('super'), (req, res, next) => {
    if (req.method === 'GET') {
        return validate(logsQuerySchema)(req, res, next);
    }

    if (req.method === 'DELETE') {
        return next();
    }

    next();
}, logsRoute);

// 允许跨域路由
app.post('/api/system/allowcors', verifyAuth, requirePermission('super'), async (req, res, next) => {
    try {
        const { enabled } = req.body;
        if (typeof enabled !== 'boolean') {
            return res.status(400).json({
                success: false,
                error: 'enabled 字段必须是布尔值'
            });
        }

        if (enabled) {
            await redis.set(CacheKeys.SYSTEM_ALLOW_CORS, '1', 'EX', AllowCors.TTL);
            console.log(`允许跨域已开启，${AllowCors.TTL / 60} 分钟后自动关闭`);
        } else {
            await redis.del(CacheKeys.SYSTEM_ALLOW_CORS);
            console.log('允许跨域已手动关闭');
        }

        res.json({
            success: true,
            data: {
                enabled,
                ttl: enabled ? AllowCors.TTL : 0
            }
        });
    } catch (err) {
        next(err);
    }
});

app.get('/api/system/allowcors', verifyAuth, requirePermission('super'), async (req, res, next) => {
    try {
        const ttl = await redis.ttl(CacheKeys.SYSTEM_ALLOW_CORS);
        const enabled = ttl > 0;

        res.json({
            success: true,
            data: {
                enabled,
                ttl: enabled ? ttl : 0
            }
        });
    } catch (err) {
        next(err);
    }
});

// 404 处理
app.use(notFoundHandler);

// 全局错误处理（必须放在最后）
app.use(errorHandler);

// 启动
(async () => {
    try {
        // 启动信息
        const turnstileEnabled = !!process.env.TURNSTILE_SECRET_KEY;
        console.log(`🔍 人机验证: ${turnstileEnabled ? '已启用' : '未启用'}`);
        console.log(`🌐 CORS 来源: ${corsWhitelist ? corsWhitelist.join(', ') : '全部放行'}`);

        await db.init(); // 初始化数据库
        const server = app.listen(PORT, () => console.log(`🚀 服务运行在 http://localhost:${PORT}/`));

        // 优雅关闭处理
        const gracefulShutdown = async (signal) => {
            console.log(`\n⚠️  收到 ${signal} 信号，开始关闭服务...`);

            // 停止接受新连接
            server.close(async (err) => {
                if (err) {
                    console.error('❌ 关闭 HTTP 服务器失败:', err);
                    process.exit(1);
                }

                try {
                    // 关闭数据库连接
                    await db.close();
                    console.log('✅ 所有连接已关闭，服务停止');
                    process.exit(0);
                } catch (closeErr) {
                    console.error('❌ 关闭数据库连接失败:', closeErr);
                    process.exit(1);
                }
            });

            // 如果超时内未完成关闭，强制退出
            setTimeout(() => {
                console.error('❌ 关闭超时，强制退出');
                process.exit(1);
            }, App.SHUTDOWN_TIMEOUT);
        };

        // 监听退出信号
        process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
        process.on('SIGINT', () => gracefulShutdown('SIGINT'));

    } catch (err) {
        console.error("❌ 数据库初始化失败：", err);
        process.exit(1);
    }
})();