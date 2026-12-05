const Joi = require('joi');

// 登录验证
const loginSchema = Joi.object({
    username: Joi.string().min(1).max(100).required(),
    password: Joi.string().min(1).required(),
    turnstileToken: Joi.string().optional()
});

const turnstileTokenField = Joi.string().optional();

// 文章验证
const articleSchema = Joi.object({
    slug: Joi.string().min(1).max(200).required(),
    title: Joi.string().allow('').max(500).optional(),
    content: Joi.string().allow('').optional(),
    tags: Joi.array().items(Joi.string()).optional(),
    description: Joi.string().allow(null, '').max(1000).optional(),
    date: Joi.date().iso().allow(null).optional(),
    published: Joi.boolean().optional(),
    turnstileToken: turnstileTokenField
});

// 编辑文章验证
const editArticleSchema = Joi.object({
    slug: Joi.string().min(1).max(200).required(),
    title: Joi.string().allow('').max(500).optional(),
    content: Joi.string().allow('').optional(),
    tags: Joi.array().items(Joi.string()).optional(),
    description: Joi.string().allow(null, '').max(1000).optional(),
    date: Joi.date().iso().allow(null).optional(),
    published: Joi.boolean().optional(),
    turnstileToken: turnstileTokenField
});

// 编辑 slug 验证
const editSlugSchema = Joi.object({
    oldSlug: Joi.string().min(1).max(200).required(),
    newSlug: Joi.string().min(1).max(200).required(),
    turnstileToken: turnstileTokenField
});

// 删除文章验证
const deleteArticleSchema = Joi.object({
    slug: Joi.string().min(1).max(200).required(),
    turnstileToken: turnstileTokenField
});

// 说说验证
const talkSchema = Joi.object({
    content: Joi.string().min(1).required(),
    location: Joi.string().allow(null, '').max(200).optional(),
    links: Joi.array().items(Joi.object({
        text: Joi.string().max(200).required(),
        url: Joi.string().uri().required()
    })).max(10).optional(),
    imgs: Joi.array().items(Joi.object({
        alt: Joi.string().required(),
        url: Joi.string().uri().required()
    })).max(10).optional(),
    tags: Joi.array().items(Joi.string().max(50)).max(10).optional(),
    turnstileToken: turnstileTokenField
});

// 编辑说说验证
const editTalkSchema = Joi.object({
    id: Joi.number().integer().positive().required(),
    content: Joi.string().min(1).optional(),
    location: Joi.string().allow(null, '').max(200).optional(),
    links: Joi.array().items(Joi.object({
        text: Joi.string().max(200).required(),
        url: Joi.string().uri().required()
    })).max(10).optional(),
    imgs: Joi.array().items(Joi.object({
        alt: Joi.string().required(),
        url: Joi.string().uri().required()
    })).max(10).optional(),
    tags: Joi.array().items(Joi.string().max(50)).max(10).optional(),
    turnstileToken: turnstileTokenField
});

// 删除说说验证
const deleteTalkSchema = Joi.object({
    id: Joi.alternatives().try(
        Joi.number().integer().positive(),
        Joi.string()
    ).required(),
    turnstileToken: turnstileTokenField
});

// 分享验证
const shareSchema = Joi.object({
    id: Joi.string().pattern(/^[A-Za-z0-9_-]{1,64}$/).optional(),
    name: Joi.string().min(1).max(200).optional(),
    description: Joi.string().allow('', null).max(500).optional(),
    drives: Joi.array().items(Joi.object({
        driveName: Joi.string().min(1).max(50).required(),
        url: Joi.string().uri({ scheme: ['http', 'https'] }).required(),
        accessCode: Joi.string().allow('', null).max(50).optional()
    })).max(10).optional(),
    turnstileToken: turnstileTokenField
}).or('id', 'name');

// 删除分享验证
const deleteShareSchema = Joi.object({
    id: Joi.string().pattern(/^[A-Za-z0-9_-]{1,64}$/).required(),
    turnstileToken: turnstileTokenField
});

// 修改账号验证
const updateAccountSchema = Joi.object({
    username: Joi.string().min(1).max(100).optional(),
    password: Joi.string().min(1).optional(),
    currentPassword: Joi.string().required(),
    turnstileToken: turnstileTokenField
}).or('username', 'password');

// Token 删除验证
const deleteTokenSchema = Joi.object({
    id: Joi.number().integer().positive().required(),
    turnstileToken: turnstileTokenField
});

// Token 创建验证
const createTokenSchema = Joi.object({
    name: Joi.string().max(100).required(),
    description: Joi.string().max(500).allow('', null),
    expiresIn: Joi.number()
        .integer()
        .min(1)
        .default(259200000),
    permissions: Joi.array().items(
        Joi.string().valid(
            'article:write',
            'article:delete',
            'talk:write',
            'talk:delete',
            'share:write',
            'share:delete'
        )
    ).min(1).default(['article:write', 'article:delete', 'talk:write', 'talk:delete', 'share:write', 'share:delete']),
    turnstileToken: turnstileTokenField
});

// 设置配置验证
const setConfigSchema = Joi.object({
    key: Joi.string().min(1).max(200).required(),
    value: Joi.any().required(),
    description: Joi.string().allow(null, '').max(500).optional(),
    turnstileToken: turnstileTokenField
});

// 获取配置验证
const getConfigSchema = Joi.object({
    key: Joi.string().min(1).max(200),
    keys: Joi.array().items(Joi.string().min(1).max(200)).single().max(100),
    all: Joi.boolean().valid(true)
}).or('key', 'keys', 'all');

// 日志查询验证
const logsQuerySchema = Joi.object({
    page: Joi.number().integer().min(1).default(1),
    pageSize: Joi.number().integer().min(1).max(100).default(20),
    userId: Joi.number().integer().optional(),
    action: Joi.string().optional(),
    method: Joi.string().valid('GET', 'POST', 'PUT', 'PATCH', 'DELETE').optional(),
    status: Joi.number().integer().optional(),
    startDate: Joi.date().iso().optional(),
    endDate: Joi.date().iso().optional()
});

/**
 * 验证中间件
 * @param {Joi.Schema} schema - Joi 验证模式
 * @param {string} property - 要验证的请求属性 (body, query, params)
 */
function validate(schema, property = 'body') {
    return (req, res, next) => {
        const { error, value } = schema.validate(req[property], {
            abortEarly: false,
            stripUnknown: true
        });

        if (error) {
            return res.status(400).json({
                success: false,
                error: '缺少必须的请求参数',
                details: error.details.map(detail => ({
                    field: detail.path.join('.'),
                    message: detail.message
                }))
            });
        }

        req[property] = value;
        next();
    };
}

module.exports = {
    validate,
    loginSchema,
    articleSchema,
    editArticleSchema,
    editSlugSchema,
    deleteArticleSchema,
    talkSchema,
    editTalkSchema,
    deleteTalkSchema,
    shareSchema,
    deleteShareSchema,
    updateAccountSchema,
    deleteTokenSchema,
    createTokenSchema,
    setConfigSchema,
    getConfigSchema,
    logsQuerySchema
};
