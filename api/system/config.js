const express = require('express');
const db = require('../../db.js');
const { asyncHandler } = require('../../middleware/errorHandler');
const logger = require('../../logger');
const { RESERVED_CONFIG_KEYS } = require('../../utils/constants');

const router = express.Router();

// 系统保留 key：由专用逻辑读写，禁止通过通用 config 接口读写
function isReservedKey(key) {
    return RESERVED_CONFIG_KEYS.includes(key);
}

/**
 * GET /api/system/config - 获取配置
 * Query（三选一）:
 * - { key }  获取单个配置
 * - { keys } 批量获取，可重复传参：?keys=a&keys=b
 * - { all }  传 true 获取全部非保留配置
 */
router.get('/', asyncHandler(async (req, res) => {
    const { key, keys, all } = req.query;

    // 批量获取
    if (all || keys) {
        let result;

        if (all) {
            // 排除系统保留 key
            result = await db.query(
                'SELECT * FROM configs WHERE key <> ALL($1) ORDER BY key',
                [RESERVED_CONFIG_KEYS]
            );
        } else {
            const requestedKeys = [...new Set(Array.isArray(keys) ? keys : [keys])];

            const reservedKey = requestedKeys.find(isReservedKey);
            if (reservedKey) {
                return res.status(403).json({
                    success: false,
                    error: `key "${reservedKey}" 为系统保留，不能通过此接口读取`
                });
            }

            result = await db.query(
                'SELECT * FROM configs WHERE key = ANY($1) ORDER BY key',
                [requestedKeys]
            );
        }

        const data = Object.fromEntries(result.rows.map(config => [
            config.key,
            {
                value: config.value,
                description: config.description,
                updatedAt: config.updated_at
            }
        ]));

        return res.json({
            success: true,
            data
        });
    }

    // 单个获取
    if (!key) {
        return res.status(400).json({
            success: false,
            error: '缺少必须的查询参数: key'
        });
    }

    if (isReservedKey(key)) {
        return res.status(403).json({
            success: false,
            error: `key "${key}" 为系统保留，不能通过此接口读取`
        });
    }

    // 从数据库获取配置
    const result = await db.query(
        'SELECT * FROM configs WHERE key = $1',
        [key]
    );

    if (result.rows.length === 0) {
        return res.json({
            success: true,
            data: {}
        });
    }

    const config = result.rows[0];

    res.json({
        success: true,
        data: {
            key: config.key,
            value: config.value,
            description: config.description,
            updatedAt: config.updated_at
        }
    });
}));

/**
 * POST /api/system/config - 设置或修改配置
 * Body: { key, value, description? }
 */
router.post('/', asyncHandler(async (req, res) => {
    const { key, value, description } = req.body;

    if (!key || value === undefined) {
        return res.status(400).json({
            success: false,
            error: '缺少必须的请求参数: key 和 value'
        });
    }

    if (isReservedKey(key)) {
        return res.status(403).json({
            success: false,
            error: `key "${key}" 为系统保留，不能通过此接口写入`
        });
    }

    await db.query(
        `INSERT INTO configs (key, value, description)
         VALUES ($1, $2::jsonb, $3)
         ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value,
               description = EXCLUDED.description,
               updated_at = NOW()`,
        [key, JSON.stringify(value), description || null]
    );

    logger.logFromRequest(req, `保存配置 "${key}"`, 200);

    res.json({
        success: true,
        message: '配置保存成功',
        data: {
            key,
            value,
            description
        }
    });
}));

module.exports = router;
