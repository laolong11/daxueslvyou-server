const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const fs = require('fs');
const multer = require('multer');
const OSS = require('ali-oss');
const mysql = require('mysql2/promise');
const { WebSocketServer } = require('ws');
const { v4: uuidv4 } = require('uuid');
const dotenv = require('dotenv');
const { initMySQL, getPool } = require('./db/mysql');

dotenv.config();

const app = express();
const port = process.env.PORT || 3000;
const useMySQL = process.env.USE_MYSQL !== 'false';
const wxAppId = process.env.WX_APPID || '';
const wxAppSecret = process.env.WX_APP_SECRET || '';
const sessions = new Map();
const adminSessions = new Map();

app.use(cors());
app.use(express.json());

const ADMIN_CACHE_OSS_DIR = 'admin/cache/';
const ADMIN_PUBLISH_OSS_DIR = 'admin/publish/';
let ossClient = null;

const cacheUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 }
});

let wss = null;

function createSessionToken() {
  return crypto.randomBytes(24).toString('hex');
}

function hashPassword(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function publicUser(user = {}) {
  return {
    id: user.id,
    nickname: user.nickname || '',
    avatar: user.avatar || '',
    school: normalizeSchoolValue(user.school)
  };
}

function normalizeSchoolValue(raw) {
  if (!raw) return null;
  if (typeof raw === 'object' && raw !== null) {
    const school = {
      id: raw.id ? Number(raw.id) : 0,
      name: String(raw.name || '').trim(),
      address: String(raw.address || '').trim(),
      provinceName: String(raw.provinceName || raw.province_name || '').trim(),
      cityName: String(raw.cityName || raw.city_name || '').trim(),
      districtName: String(raw.districtName || raw.district_name || '').trim(),
      adcode: String(raw.adcode || '').trim(),
      lat: raw.lat !== undefined && raw.lat !== null ? Number(raw.lat) : null,
      lng: raw.lng !== undefined && raw.lng !== null ? Number(raw.lng) : null
    };
    const locationParts = [school.provinceName, school.cityName, school.districtName].filter(Boolean);
    school.locationText = locationParts.join(' ');
    school.displayText = school.name || school.locationText;
    return school.name ? school : null;
  }
  const text = String(raw || '').trim();
  if (!text) return null;
  if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']'))) {
    try {
      return normalizeSchoolValue(JSON.parse(text));
    } catch (_error) {
      // ignore invalid json and fallback to plain string
    }
  }
  return {
    id: 0,
    name: text,
    address: '',
    provinceName: '',
    cityName: '',
    districtName: '',
    adcode: '',
    lat: null,
    lng: null,
    locationText: '',
    displayText: text
  };
}

function stringifySchoolValue(raw) {
  const school = normalizeSchoolValue(raw);
  return school ? JSON.stringify(school) : '';
}

function parseBearerToken(header) {
  if (!header) return '';
  return header.replace(/^Bearer\s+/i, '').trim();
}

function formatDate(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().split('T')[0];
}

function formatDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().replace('T', ' ').replace('Z', '');
}

function formatDateTimeMinute(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

function validateGroupSchedule({ date, departureTime, expireAt }) {
  const day = String(date || '').trim();
  const time = String(departureTime || '').trim();
  const expireRaw = String(expireAt || '').trim();
  if (!day || !time || !expireRaw) {
    return { ok: false, message: '请补全出发日期、出发时间和截止时间' };
  }
  const departureTs = new Date(`${day} ${time}:00`).getTime();
  const expireTs = new Date(expireRaw).getTime();
  if (Number.isNaN(departureTs) || Number.isNaN(expireTs)) {
    return { ok: false, message: '时间格式无效' };
  }
  const now = Date.now();
  if (departureTs - now < 24 * 60 * 60 * 1000) {
    return { ok: false, message: '出发时间需晚于当前24小时' };
  }
  if (expireTs >= departureTs) {
    return { ok: false, message: '截止时间需早于出发时间' };
  }
  return { ok: true };
}

function parseJsonArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return [];
  }
}

function sameId(a, b) {
  return String(a || '') === String(b || '');
}

function getOssConfig() {
  const endpoint = String(process.env.OSS_ENDPOINT || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
  const bucket = String(process.env.OSS_BUCKET || '').trim();
  const accessKeyId = String(process.env.OSS_ACCESS_KEY_ID || '').trim();
  const accessKeySecret = String(process.env.OSS_ACCESS_KEY_SECRET || '').trim();
  if (!endpoint || !bucket || !accessKeyId || !accessKeySecret) {
    throw new Error('OSS 配置不完整');
  }
  return { endpoint, bucket, accessKeyId, accessKeySecret };
}

function getOssClient() {
  if (ossClient) return ossClient;
  const config = getOssConfig();
  ossClient = new OSS({
    endpoint: `https://${config.endpoint}`,
    bucket: config.bucket,
    accessKeyId: config.accessKeyId,
    accessKeySecret: config.accessKeySecret,
    secure: true,
    timeout: 60000
  });
  return ossClient;
}

function getOssPublicHost() {
  const config = getOssConfig();
  return `https://${config.bucket}.${config.endpoint}`;
}

function buildOssPublicUrl(objectKey) {
  return `${getOssPublicHost()}/${String(objectKey || '').replace(/^\/+/, '')}`;
}

function getOssObjectKeyFromUrl(url) {
  const rawUrl = String(url || '').trim();
  if (!rawUrl) return '';
  try {
    const parsedUrl = new URL(rawUrl);
    const publicHost = new URL(getOssPublicHost());
    if (parsedUrl.origin !== publicHost.origin) {
      return '';
    }
    return parsedUrl.pathname.replace(/^\/+/, '');
  } catch (_error) {
    return '';
  }
}

function getAdminCacheObjectKey(cacheKey) {
  const safeName = path.basename(String(cacheKey || '').trim());
  if (!safeName || safeName.includes('..')) return '';
  return `${ADMIN_CACHE_OSS_DIR}${safeName}`;
}

function parseCacheImageKeys(rawKeys) {
  if (!Array.isArray(rawKeys)) return [];
  return rawKeys
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .map((item) => path.basename(item))
    .filter(Boolean);
}

async function flushCacheImagesToOss(cacheKeys = []) {
  const ossUrls = [];
  const client = getOssClient();
  for (const key of parseCacheImageKeys(cacheKeys)) {
    const sourceObjectKey = getAdminCacheObjectKey(key);
    if (!sourceObjectKey) {
      continue;
    }
    const ext = path.extname(key) || '.jpg';
    const targetObjectKey = `${ADMIN_PUBLISH_OSS_DIR}${uuidv4()}${ext.toLowerCase()}`;
    try {
      await client.copy(targetObjectKey, sourceObjectKey);
      await client.delete(sourceObjectKey);
      ossUrls.push(buildOssPublicUrl(targetObjectKey));
    } catch (_error) {
      // 缓存图缺失或转存失败时跳过，避免整体发布中断
    }
  }
  return ossUrls;
}

function auditStatusLabel(value) {
  const map = {
    pending: '待审核',
    approved: '已通过',
    rejected: '已驳回'
  };
  return map[value] || value || '-';
}

async function hardDeleteGroup(connection, id) {
  await connection.query('DELETE FROM messages WHERE group_id = ? OR request_id IN (SELECT id FROM group_members WHERE group_id = ?)', [id, id]);
  await connection.query('DELETE FROM group_members WHERE group_id = ?', [id]);
  const [result] = await connection.query('DELETE FROM `groups` WHERE id = ?', [id]);
  return result;
}

async function hardDeleteGuide(connection, id) {
  await connection.query('DELETE FROM messages WHERE guide_id = ?', [id]);
  await connection.query('DELETE FROM guide_likes WHERE guide_id = ?', [id]);
  await connection.query('DELETE FROM guide_favorites WHERE guide_id = ?', [id]);
  const [result] = await connection.query('DELETE FROM guides WHERE id = ?', [id]);
  return result;
}

async function hardDeleteAd(connection, id) {
  const [[row]] = await connection.query('SELECT image FROM ads WHERE id = ? LIMIT 1', [id]);
  if (!row) {
    return { affectedRows: 0 };
  }
  const [result] = await connection.query('DELETE FROM ads WHERE id = ?', [id]);
  if (!result.affectedRows) {
    return result;
  }
  const objectKey = getOssObjectKeyFromUrl(row.image);
  if (objectKey) {
    try {
      const client = getOssClient();
      await client.delete(objectKey);
    } catch (_error) {
      // OSS 文件删除失败时不回滚数据库删除，避免管理端卡住
    }
  }
  return result;
}

function requestJson(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, (response) => {
        let raw = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          raw += chunk;
        });
        response.on('end', () => {
          try {
            const parsed = JSON.parse(raw || '{}');
            resolve(parsed);
          } catch (error) {
            reject(new Error('微信登录响应解析失败'));
          }
        });
      })
      .on('error', (error) => {
        reject(error);
      });
  });
}

async function fetchWechatSession(code) {
  if (!wxAppId || !wxAppSecret) {
    const fallbackOpenId = `mock_${crypto.createHash('md5').update(String(code)).digest('hex').slice(0, 24)}`;
    return {
      openid: fallbackOpenId,
      unionid: ''
    };
  }

  const query = new URLSearchParams({
    appid: wxAppId,
    secret: wxAppSecret,
    js_code: String(code),
    grant_type: 'authorization_code'
  });
  const url = `https://api.weixin.qq.com/sns/jscode2session?${query.toString()}`;
  const response = await requestJson(url);
  if (response.errcode) {
    throw new Error(response.errmsg || '微信登录失败');
  }
  if (!response.openid) {
    throw new Error('未获取到微信 openid');
  }
  return {
    openid: response.openid,
    unionid: response.unionid || ''
  };
}

async function ensureUserColumns(pool) {
  const [columns] = await pool.query('SHOW COLUMNS FROM users');
  const names = new Set(columns.map((col) => col.Field));
  const schoolColumn = columns.find((col) => col.Field === 'school');
  if (!names.has('wx_openid')) {
    await pool.query('ALTER TABLE users ADD COLUMN wx_openid VARCHAR(64) DEFAULT NULL');
  }
  if (!names.has('wx_unionid')) {
    await pool.query('ALTER TABLE users ADD COLUMN wx_unionid VARCHAR(64) DEFAULT NULL');
  }
  if (!schoolColumn) {
    await pool.query('ALTER TABLE users ADD COLUMN school TEXT');
  } else if (!String(schoolColumn.Type || '').toLowerCase().includes('text')) {
    await pool.query('ALTER TABLE users MODIFY COLUMN school TEXT');
  }
  const [indexes] = await pool.query('SHOW INDEX FROM users');
  const indexNames = new Set(indexes.map((idx) => idx.Key_name));
  if (!indexNames.has('uniq_users_wx_openid')) {
    await pool.query('ALTER TABLE users ADD UNIQUE KEY uniq_users_wx_openid (wx_openid)');
  }
  if (!indexNames.has('idx_users_wx_unionid')) {
    await pool.query('ALTER TABLE users ADD INDEX idx_users_wx_unionid (wx_unionid)');
  }
}

function toClientGroup(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.leader_user_id || ''),
    destination: row.destination,
    date: formatDate(row.travel_date || row.date),
    departureTime: row.departure_time || row.departureTime || '',
    expireAt: row.expire_at ? formatDateTime(row.expire_at) : '',
    contact: row.contact || '',
    plan: row.plan,
    maxPeople: row.max_people || row.maxPeople,
    joined: row.joined_people || row.joined,
    viewCount: Number(row.view_count || row.viewCount || 0),
    status: row.status,
    auditStatus: row.audit_status || 'pending',
    auditRemark: row.audit_remark || '',
    createdAt: row.created_at ? formatDateTimeMinute(row.created_at) : '',
    leader: row.leader || row.nickname || '团长',
    isOfficial: Boolean(row.is_official || row.isOfficial),
    images: parseJsonArray(row.images)
  };
}

function toClientGuide(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.author_user_id || ''),
    authorName: row.author_name || row.authorName || '攻略发布者',
    authorAvatar: row.author_avatar || row.authorAvatar || '/static/app_icon.png',
    title: row.title,
    destination: row.destination,
    route: row.route,
    summary: row.summary,
    viewCount: Number(row.view_count || row.viewCount || 0),
    likes: row.likes || 0,
    favorites: row.favorites || 0,
    auditStatus: row.audit_status || 'pending',
    createdAt: row.created_at ? formatDateTimeMinute(row.created_at) : '',
    isOfficial: Boolean(row.is_official || row.isOfficial),
    liked: Boolean(row.liked),
    favored: Boolean(row.favored),
    images: parseJsonArray(row.images)
  };
}

async function ensureVisitColumns(pool) {
  const [groupColumns] = await pool.query('SHOW COLUMNS FROM `groups`');
  const groupNames = new Set(groupColumns.map((col) => col.Field));
  if (groupNames.has('is_hot')) {
    await pool.query('ALTER TABLE `groups` DROP COLUMN is_hot');
  }
  if (!groupNames.has('view_count')) {
    await pool.query('ALTER TABLE `groups` ADD COLUMN view_count BIGINT NOT NULL DEFAULT 0 AFTER joined_people');
  }
  const [groupIndexes] = await pool.query('SHOW INDEX FROM `groups`');
  const groupIndexNames = new Set(groupIndexes.map((idx) => idx.Key_name));
  if (!groupIndexNames.has('idx_groups_view_count')) {
    await pool.query('ALTER TABLE `groups` ADD INDEX idx_groups_view_count (view_count)');
  }

  const [guideColumns] = await pool.query('SHOW COLUMNS FROM guides');
  const guideNames = new Set(guideColumns.map((col) => col.Field));
  if (!guideNames.has('view_count')) {
    await pool.query('ALTER TABLE guides ADD COLUMN view_count BIGINT NOT NULL DEFAULT 0 AFTER images');
  }
  const [guideIndexes] = await pool.query('SHOW INDEX FROM guides');
  const guideIndexNames = new Set(guideIndexes.map((idx) => idx.Key_name));
  if (!guideIndexNames.has('idx_guides_view_count')) {
    await pool.query('ALTER TABLE guides ADD INDEX idx_guides_view_count (view_count)');
  }
}

async function ensureGuideColumns(pool) {
  const [columns] = await pool.query('SHOW COLUMNS FROM guides');
  const names = new Set(columns.map((col) => col.Field));
  if (!names.has('author_user_id')) {
    await pool.query('ALTER TABLE guides ADD COLUMN author_user_id CHAR(36) DEFAULT NULL AFTER id');
  }
  const [indexes] = await pool.query('SHOW INDEX FROM guides');
  const indexNames = new Set(indexes.map((idx) => idx.Key_name));
  if (!indexNames.has('idx_guides_author_user')) {
    await pool.query('ALTER TABLE guides ADD INDEX idx_guides_author_user (author_user_id)');
  }
}

async function ensureMessageColumns(pool) {
  const [columns] = await pool.query('SHOW COLUMNS FROM messages');
  const names = new Set(columns.map((col) => col.Field));
  if (!names.has('category')) {
    await pool.query("ALTER TABLE messages ADD COLUMN category VARCHAR(32) DEFAULT 'other' AFTER type");
  }
  if (!names.has('group_id')) {
    await pool.query('ALTER TABLE messages ADD COLUMN group_id CHAR(36) DEFAULT NULL AFTER category');
  }
  if (!names.has('guide_id')) {
    await pool.query('ALTER TABLE messages ADD COLUMN guide_id CHAR(36) DEFAULT NULL AFTER group_id');
  }
  if (!names.has('target_path')) {
    await pool.query('ALTER TABLE messages ADD COLUMN target_path VARCHAR(255) DEFAULT "" AFTER guide_id');
  }
  if (!names.has('applicant_user_id')) {
    await pool.query('ALTER TABLE messages ADD COLUMN applicant_user_id CHAR(36) DEFAULT NULL AFTER target_path');
  }
  if (!names.has('request_id')) {
    await pool.query('ALTER TABLE messages ADD COLUMN request_id CHAR(36) DEFAULT NULL AFTER applicant_user_id');
  }
  const [indexes] = await pool.query('SHOW INDEX FROM messages');
  const indexNames = new Set(indexes.map((idx) => idx.Key_name));
  if (!indexNames.has('idx_messages_user_category')) {
    await pool.query('ALTER TABLE messages ADD INDEX idx_messages_user_category (user_id, category)');
  }
  if (!indexNames.has('idx_messages_request')) {
    await pool.query('ALTER TABLE messages ADD INDEX idx_messages_request (request_id)');
  }
}

async function ensureGroupContactColumn(pool) {
  const [groupColumns] = await pool.query('SHOW COLUMNS FROM `groups`');
  const groupNames = new Set(groupColumns.map((col) => col.Field));
  if (!groupNames.has('contact')) {
    await pool.query('ALTER TABLE `groups` ADD COLUMN contact VARCHAR(64) DEFAULT "" AFTER destination');
  }
}

async function ensureGroupStatusEnum(pool) {
  const [groupColumns] = await pool.query('SHOW COLUMNS FROM `groups` LIKE "status"');
  if (!groupColumns.length) return;
  const type = String(groupColumns[0].Type || '').toLowerCase();
  if (type.includes('已截止')) {
    return;
  }
  await pool.query("ALTER TABLE `groups` MODIFY COLUMN status ENUM('招募中', '成团', '已截止') DEFAULT '招募中'");
}

async function ensureNoticeTable(pool) {
  await pool.query(
    `CREATE TABLE IF NOT EXISTS notices (
      id CHAR(36) PRIMARY KEY,
      title VARCHAR(10) NOT NULL,
      content VARCHAR(50) NOT NULL,
      created_by_admin_id CHAR(36) DEFAULT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_notices_created (created_at)
    )`
  );
  const [columns] = await pool.query('SHOW COLUMNS FROM notices');
  const columnNames = new Set(columns.map((col) => col.Field));
  const [indexes] = await pool.query('SHOW INDEX FROM notices');
  const indexNames = new Set(indexes.map((idx) => idx.Key_name));
  if (indexNames.has('idx_notices_deleted_created')) {
    await pool.query('ALTER TABLE notices DROP INDEX idx_notices_deleted_created');
  }
  if (columnNames.has('is_deleted')) {
    await pool.query('ALTER TABLE notices DROP COLUMN is_deleted');
  }
  if (!indexNames.has('idx_notices_created')) {
    await pool.query('ALTER TABLE notices ADD INDEX idx_notices_created (created_at)');
  }
}

async function ensureAdTable(pool) {
  await pool.query(
    `CREATE TABLE IF NOT EXISTS ads (
      id CHAR(36) PRIMARY KEY,
      title VARCHAR(10) NOT NULL,
      content VARCHAR(50) NOT NULL,
      image VARCHAR(255) NOT NULL,
      created_by_admin_id CHAR(36) DEFAULT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_ads_created (created_at)
    )`
  );
  const [columns] = await pool.query('SHOW COLUMNS FROM ads');
  const columnNames = new Set(columns.map((col) => col.Field));
  const [indexes] = await pool.query('SHOW INDEX FROM ads');
  const indexNames = new Set(indexes.map((idx) => idx.Key_name));
  if (indexNames.has('idx_ads_deleted_created')) {
    await pool.query('ALTER TABLE ads DROP INDEX idx_ads_deleted_created');
  }
  if (columnNames.has('is_deleted')) {
    await pool.query('ALTER TABLE ads DROP COLUMN is_deleted');
  }
  if (!indexNames.has('idx_ads_created')) {
    await pool.query('ALTER TABLE ads ADD INDEX idx_ads_created (created_at)');
  }
}

async function importDistrictsSqlIfNeeded(pool) {
  const [[districtTableRow]] = await pool.query("SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'districts'");
  const [[schoolTableRow]] = await pool.query("SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'school'");
  const hasDistricts = Number(districtTableRow?.total || 0) > 0;
  const hasSchools = Number(schoolTableRow?.total || 0) > 0;
  if (hasDistricts && hasSchools) {
    const [[districtCountRow]] = await pool.query('SELECT COUNT(*) AS total FROM districts');
    const [[schoolCountRow]] = await pool.query('SELECT COUNT(*) AS total FROM school');
    if (Number(districtCountRow?.total || 0) > 0 && Number(schoolCountRow?.total || 0) > 0) {
      return;
    }
  }

  const districtsSqlPath = path.join(__dirname, 'db', 'districts.sql');
  if (!fs.existsSync(districtsSqlPath)) {
    return;
  }
  const districtsSql = fs.readFileSync(districtsSqlPath, 'utf-8');
  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST,
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE,
    multipleStatements: true
  });
  try {
    await connection.query(districtsSql);
    console.log('districts.sql 已导入。');
  } finally {
    await connection.end();
  }
}

async function getAdminPublisherUserId(pool, admin = {}) {
  const adminId = String(admin.id || '').trim();
  const nickname = '官方';
  const wxOpenId = `admin_publisher_${adminId || 'default'}`;
  const [rows] = await pool.query('SELECT id FROM users WHERE wx_openid = ? LIMIT 1', [wxOpenId]);
  if (rows.length) {
    const id = String(rows[0].id);
    await pool.query('UPDATE users SET nickname = ?, avatar = ?, school = ? WHERE id = ?', [
      nickname,
      '/static/app_icon.png',
      '官方',
      id
    ]);
    return id;
  }
  const publisherId = uuidv4();
  await pool.query(
    'INSERT INTO users (id, wx_openid, nickname, avatar, school) VALUES (?, ?, ?, ?, ?)',
    [publisherId, wxOpenId, nickname, '/static/app_icon.png', '官方']
  );
  return publisherId;
}

async function ensureAuditColumns(pool) {
  const [groupColumns] = await pool.query('SHOW COLUMNS FROM `groups`');
  const groupNames = new Set(groupColumns.map((col) => col.Field));
  if (!groupNames.has('audit_status')) {
    await pool.query("ALTER TABLE `groups` ADD COLUMN audit_status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending' AFTER status");
  }
  if (!groupNames.has('audit_remark')) {
    await pool.query('ALTER TABLE `groups` ADD COLUMN audit_remark VARCHAR(255) DEFAULT "" AFTER audit_status');
  }
  if (!groupNames.has('audited_at')) {
    await pool.query('ALTER TABLE `groups` ADD COLUMN audited_at DATETIME DEFAULT NULL AFTER audit_remark');
  }
  const [groupIndexes] = await pool.query('SHOW INDEX FROM `groups`');
  const groupIndexNames = new Set(groupIndexes.map((idx) => idx.Key_name));
  if (!groupIndexNames.has('idx_groups_audit_status')) {
    await pool.query('ALTER TABLE `groups` ADD INDEX idx_groups_audit_status (audit_status)');
  }

  const [guideColumns] = await pool.query('SHOW COLUMNS FROM guides');
  const guideNames = new Set(guideColumns.map((col) => col.Field));
  if (!guideNames.has('audit_status')) {
    await pool.query("ALTER TABLE guides ADD COLUMN audit_status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending' AFTER favorites");
  }
  if (!guideNames.has('audit_remark')) {
    await pool.query('ALTER TABLE guides ADD COLUMN audit_remark VARCHAR(255) DEFAULT "" AFTER audit_status');
  }
  if (!guideNames.has('audited_at')) {
    await pool.query('ALTER TABLE guides ADD COLUMN audited_at DATETIME DEFAULT NULL AFTER audit_remark');
  }
  const [guideIndexes] = await pool.query('SHOW INDEX FROM guides');
  const guideIndexNames = new Set(guideIndexes.map((idx) => idx.Key_name));
  if (!guideIndexNames.has('idx_guides_audit_status')) {
    await pool.query('ALTER TABLE guides ADD INDEX idx_guides_audit_status (audit_status)');
  }
}

async function ensureAdminTable(pool) {
  await pool.query(
    `CREATE TABLE IF NOT EXISTS admins (
      id CHAR(36) PRIMARY KEY,
      username VARCHAR(64) NOT NULL UNIQUE,
      password_hash VARCHAR(128) NOT NULL,
      nickname VARCHAR(64) NOT NULL DEFAULT '管理员',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`
  );
  const [[countRow]] = await pool.query('SELECT COUNT(*) AS total FROM admins');
  if (!countRow.total) {
    await pool.query(
      'INSERT INTO admins (id, username, password_hash, nickname) VALUES (?, ?, ?, ?)',
      [uuidv4(), 'admin', hashPassword('admin123456'), '系统管理员']
    );
  }
}

function requirePool(res) {
  if (!useMySQL) {
    res.status(500).json({ ok: false, message: '请在 .env 中启用 USE_MYSQL=true' });
    return null;
  }
  const pool = getPool();
  if (!pool) {
    res.status(503).json({ ok: false, message: '数据库尚未初始化' });
    return null;
  }
  return pool;
}

const publicApiPaths = new Set(['/health', '/auth/wechat-login', '/admin/login', '/oss/policy']);

app.use('/api', (req, res, next) => {
  if (req.path.startsWith('/admin')) {
    next();
    return;
  }
  const isGuestBrowse = req.method === 'GET' && (
    req.path === '/groups' ||
    req.path === '/guides' ||
    req.path === '/notices/latest' ||
    req.path === '/ads/latest' ||
    /^\/users\/[^/]+\/profile$/.test(req.path) ||
    /^\/groups\/[^/]+$/.test(req.path) ||
    /^\/guides\/[^/]+$/.test(req.path)
  );
  if (publicApiPaths.has(req.path) || isGuestBrowse) {
    next();
    return;
  }
  const token = parseBearerToken(req.headers.authorization);
  if (!token || !sessions.has(token)) {
    res.status(401).json({ ok: false, message: '请先登录' });
    return;
  }
  req.userId = sessions.get(token);
  next();
});

app.use('/api/admin', (req, res, next) => {
  if (req.path === '/login') {
    next();
    return;
  }
  const token = parseBearerToken(req.headers.authorization);
  if (!token || !adminSessions.has(token)) {
    res.status(401).json({ ok: false, message: '请先登录管理员账号' });
    return;
  }
  req.admin = adminSessions.get(token);
  next();
});

app.post('/api/admin/uploads/cache', cacheUpload.single('file'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ ok: false, message: '未接收到上传文件' });
    return;
  }
  try {
    const ext = path.extname(req.file.originalname || '') || '.jpg';
    const cacheKey = `${uuidv4()}${ext.toLowerCase()}`;
    const objectKey = getAdminCacheObjectKey(cacheKey);
    const client = getOssClient();
    await client.put(objectKey, req.file.buffer, {
      headers: { 'Content-Type': req.file.mimetype || 'application/octet-stream' }
    });
    res.json({
      ok: true,
      file: {
        cacheKey,
        url: buildOssPublicUrl(objectKey),
        name: req.file.originalname || cacheKey,
        size: req.file.size || 0
      }
    });
  } catch (error) {
    res.status(500).json({ ok: false, message: error.message || '上传到 OSS 失败' });
  }
});

app.delete('/api/admin/uploads/cache/:cacheKey', async (req, res) => {
  const objectKey = getAdminCacheObjectKey(req.params.cacheKey);
  if (!objectKey) {
    res.json({ ok: true });
    return;
  }
  try {
    const client = getOssClient();
    await client.delete(objectKey);
  } catch (_error) {
    // 删除缓存失败时允许幂等返回
  }
  res.json({ ok: true });
});

function broadcast(event, data) {
  if (!wss) return;
  const payload = JSON.stringify({ event, data, time: Date.now() });
  wss.clients.forEach((client) => {
    if (client.readyState === 1) {
      client.send(payload);
    }
  });
}

function toClientMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    type: row.type,
    category: row.category || 'other',
    groupId: row.groupId || null,
    guideId: row.guideId || null,
    targetPath: row.targetPath || '',
    applicantUserId: row.applicantUserId || null,
    requestId: row.requestId || null,
    read: Boolean(row.read),
    createdAt: row.createdAt || ''
  };
}

async function pushMessageToUser(connection, payload) {
  const {
    userId,
    title,
    content,
    type = 'system',
    category = 'other',
    groupId = null,
    guideId = null,
    targetPath = '',
    applicantUserId = null,
    requestId = null
  } = payload || {};
  if (!userId || !title || !content) {
    return null;
  }
  const messageId = uuidv4();
  await connection.query(
    'INSERT INTO messages (id, user_id, title, content, type, category, group_id, guide_id, target_path, applicant_user_id, request_id, is_read) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
    [messageId, userId, title, content, type, category, groupId, guideId, targetPath, applicantUserId, requestId]
  );
  const [rows] = await connection.query(
    'SELECT id, title, content, type, category, group_id AS groupId, guide_id AS guideId, target_path AS targetPath, applicant_user_id AS applicantUserId, request_id AS requestId, is_read AS `read`, created_at AS createdAt FROM messages WHERE id = ? LIMIT 1',
    [messageId]
  );
  return toClientMessage(rows[0] || null);
}

async function sendNoticeToAllUsers(pool, notice = {}) {
  const title = String(notice.title || '').trim();
  const content = String(notice.content || '').trim();
  const noticeId = String(notice.id || '').trim();
  if (!title || !content) {
    return 0;
  }
  const [userRows] = await pool.query('SELECT id FROM users');
  if (!userRows.length) {
    return 0;
  }
  const targetPath = noticeId ? `/pages/message/index/index?noticeId=${noticeId}` : '/pages/message/index/index';
  const values = userRows.map((row) => [
    uuidv4(),
    row.id,
    `系统通知：${title}`,
    content,
    'system_notice',
    'system',
    null,
    null,
    targetPath,
    null,
    null,
    0
  ]);
  await pool.query(
    'INSERT INTO messages (id, user_id, title, content, type, category, group_id, guide_id, target_path, applicant_user_id, request_id, is_read) VALUES ?',
    [values]
  );
  return values.length;
}

app.get('/api/health', (req, res) => {
  const pool = getPool();
  res.json({
    ok: true,
    message: 'server running',
    mysql: useMySQL,
    dbReady: Boolean(pool),
    time: new Date().toISOString()
  });
});

app.post('/api/auth/wechat-login', async (req, res) => {
  const { code, profile = {} } = req.body || {};
  if (!code) {
    res.status(400).json({ ok: false, message: '缺少登录 code' });
    return;
  }
  const pool = requirePool(res);
  if (!pool) return;

  const session = await fetchWechatSession(code);
  const incomingNickname = String(profile.nickname || '').trim();
  const incomingAvatar = String(profile.avatar || '').trim();

  const [existingRows] = await pool.query(
    'SELECT id, nickname, avatar, school FROM users WHERE wx_openid = ? LIMIT 1',
    [session.openid]
  );

  let userId;
  if (existingRows.length) {
    const existingUser = existingRows[0] || {};
    userId = existingUser.id;
    const currentNickname = String(existingUser.nickname || '').trim();
    const currentAvatar = String(existingUser.avatar || '').trim();

    // 重新登录时默认值不应覆盖已完善资料，仅在有明确新值时更新
    const nextNickname = incomingNickname && incomingNickname !== '微信用户'
      ? incomingNickname
      : (currentNickname || '微信用户');
    const nextAvatar = incomingAvatar || currentAvatar;

    await pool.query(
      'UPDATE users SET nickname = ?, avatar = ?, wx_unionid = ? WHERE id = ?',
      [nextNickname, nextAvatar, session.unionid || null, userId]
    );
  } else {
    const nextNickname = incomingNickname || '微信用户';
    const nextAvatar = incomingAvatar;
    userId = uuidv4();
    await pool.query(
      'INSERT INTO users (id, wx_openid, wx_unionid, nickname, avatar, school) VALUES (?, ?, ?, ?, ?, ?)',
      [userId, session.openid, session.unionid || null, nextNickname, nextAvatar, '']
    );
  }

  const [freshRows] = await pool.query('SELECT id, nickname, avatar, school FROM users WHERE id = ? LIMIT 1', [userId]);
  const user = freshRows[0] || {};
  const token = createSessionToken();
  sessions.set(token, userId);
  res.json({ ok: true, token, user: publicUser(user) });
});

app.get('/api/oss/policy', (req, res) => {
  let config;
  try {
    config = getOssConfig();
  } catch (error) {
    res.status(500).json({ ok: false, message: error.message || 'OSS 配置不完整' });
    return;
  }
  const dir = (req.query.dir || 'miniapp/images/').toString();

  const expireAt = Math.floor(Date.now() / 1000) + 300;
  const policyObject = {
    expiration: new Date(expireAt * 1000).toISOString(),
    conditions: [
      ['content-length-range', 0, 5 * 1024 * 1024],
      ['starts-with', '$key', dir]
    ]
  };
  const policy = Buffer.from(JSON.stringify(policyObject)).toString('base64');
  const signature = crypto.createHmac('sha1', config.accessKeySecret).update(policy).digest('base64');
  const host = getOssPublicHost();

  res.json({
    ok: true,
    host,
    dir,
    accessId: config.accessKeyId,
    policy,
    signature,
    expireAt
  });
});

app.get('/api/user', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const [rows] = await pool.query('SELECT id, nickname, avatar, school FROM users WHERE id = ? LIMIT 1', [req.userId]);
  res.json(publicUser(rows[0] || {}));
});

app.get('/api/users/:id/profile', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  if (!id) {
    res.status(400).json({ ok: false, message: '缺少用户信息' });
    return;
  }
  const [rows] = await pool.query(
    'SELECT id, nickname, avatar, school, created_at, updated_at FROM users WHERE id = ? LIMIT 1',
    [id]
  );
  if (!rows.length) {
    res.status(404).json({ ok: false, message: '用户不存在' });
    return;
  }
  const user = publicUser(rows[0] || {});
  res.json(Object.assign({}, user, {
    createdAt: rows[0].created_at ? formatDateTimeMinute(rows[0].created_at) : '',
    updatedAt: rows[0].updated_at ? formatDateTimeMinute(rows[0].updated_at) : ''
  }));
});

app.put('/api/user', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const [existing] = await pool.query('SELECT nickname, avatar, school FROM users WHERE id = ? LIMIT 1', [req.userId]);
  const current = existing[0] || {};
  const nickname = req.body.nickname ?? current.nickname ?? '';
  const avatar = req.body.avatar ?? current.avatar ?? '';
  const school = req.body.school !== undefined ? stringifySchoolValue(req.body.school) : (current.school ?? '');
  await pool.query('UPDATE users SET nickname = ?, avatar = ?, school = ? WHERE id = ?', [nickname, avatar, school, req.userId]);
  const [rows] = await pool.query('SELECT id, nickname, avatar, school FROM users WHERE id = ? LIMIT 1', [req.userId]);
  res.json({ ok: true, data: publicUser(rows[0] || {}) });
});

app.get('/api/schools', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const keyword = String(req.query.keyword || '').trim();
  const limit = Math.min(Math.max(Number(req.query.limit || 20), 1), 50);
  if (!keyword) {
    res.json({ list: [] });
    return;
  }
  const [[tableRow]] = await pool.query("SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'school'");
  if (!Number(tableRow?.total || 0)) {
    res.json({ list: [] });
    return;
  }
  const [rows] = await pool.query(
    `SELECT id, name, address, province_name AS provinceName, city_name AS cityName,
      district_name AS districtName, adcode, lat, lng
      FROM school
      WHERE status = 0 AND name LIKE ?
      ORDER BY name ASC, id ASC
      LIMIT ?`,
    [`%${keyword}%`, limit]
  );
  const seen = new Set();
  const list = [];
  rows.forEach((row) => {
    const name = String(row.name || '').trim();
    if (!name || seen.has(name)) return;
    seen.add(name);
    list.push({
      id: Number(row.id || 0),
      name,
      address: String(row.address || '').trim(),
      provinceName: String(row.provinceName || '').trim(),
      cityName: String(row.cityName || '').trim(),
      districtName: String(row.districtName || '').trim(),
      adcode: String(row.adcode || '').trim(),
      lat: row.lat !== undefined && row.lat !== null ? Number(row.lat) : null,
      lng: row.lng !== undefined && row.lng !== null ? Number(row.lng) : null
    });
  });
  res.json({ list });
});

app.get('/api/groups', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const { page = 1, pageSize = 10, keyword = '' } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = ['g.audit_status = ?'];
  const args = [];
  args.push('approved');
  if (keyword) {
    where.push('(g.destination LIKE ? OR g.plan LIKE ? OR COALESCE(u.nickname, \'团长\') LIKE ?)');
    args.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const groupFromSql = 'FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id';
  const [rows] = await pool.query(
    `SELECT g.*, COALESCE(u.nickname, '团长') AS leader,
      CASE WHEN COALESCE(u.wx_openid, '') LIKE 'admin_publisher_%' THEN 1 ELSE 0 END AS is_official
      ${groupFromSql} ${whereSql} ORDER BY g.view_count DESC, g.id DESC LIMIT ? OFFSET ?`,
    [...args, Number(pageSize), offset]
  );
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${groupFromSql} ${whereSql}`, args);
  res.json({
    list: rows.map(toClientGroup),
    page: Number(page),
    pageSize: Number(pageSize),
    total: countRows[0].total,
    hasMore: offset + Number(pageSize) < countRows[0].total
  });
});

app.post('/api/groups', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const travelDate = req.body.date || new Date().toISOString().split('T')[0];
    const departureTime = req.body.departureTime || '09:00';
    const expireAt = req.body.expireAt ? req.body.expireAt : null;
    const contact = String(req.body.contact || '').slice(0, 64);
    const plan = req.body.plan || '';
    const destination = req.body.destination || '';
    const maxPeople = Number(req.body.maxPeople) || 1;
    const images = JSON.stringify(req.body.images || []);
    const scheduleCheck = validateGroupSchedule({ date: travelDate, departureTime, expireAt });
    if (!scheduleCheck.ok) {
      await connection.rollback();
      res.status(400).json({ ok: false, message: scheduleCheck.message });
      return;
    }
    const [leaderRows] = await connection.query('SELECT nickname FROM users WHERE id = ? LIMIT 1', [req.userId]);
    const leaderName = leaderRows[0]?.nickname || '团长';
    const groupId = uuidv4();
    await connection.query(
      'INSERT INTO `groups` (id, destination, contact, travel_date, departure_time, expire_at, plan, max_people, joined_people, leader_user_id, status, audit_status, images) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        groupId,
        destination,
        contact,
        travelDate,
        departureTime,
        expireAt,
        plan,
        maxPeople,
        1,
        req.userId,
        '招募中',
        'pending',
        images
      ]
    );
    await connection.query('INSERT INTO group_members (id, group_id, user_id, role, apply_status) VALUES (?, ?, ?, ?, ?)', [
      uuidv4(),
      groupId,
      req.userId,
      'leader',
      'approved'
    ]);
    const [rows] = await connection.query(
      'SELECT g.*, COALESCE(u.nickname, ?) AS leader, CASE WHEN COALESCE(u.wx_openid, \'\') LIKE \'admin_publisher_%\' THEN 1 ELSE 0 END AS is_official FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id WHERE g.id = ? LIMIT 1',
      [leaderName, groupId]
    );
    await connection.commit();
    const group = toClientGroup(rows[0]);
    broadcast('group_created', group);
    res.json({ ok: true, data: group });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.post('/api/groups/:id/apply', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = req.params.id;
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query(
      'SELECT g.*, COALESCE(u.nickname, ?) AS leader FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id WHERE g.id = ? AND g.audit_status = ? FOR UPDATE',
      ['团长', id, 'approved']
    );
    if (!rows.length) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '拼团不存在' });
      return;
    }
    const current = rows[0];
    if (sameId(current.leader_user_id, req.userId)) {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '不能申请加入自己发起的拼团' });
      return;
    }
    if (current.status !== '招募中') {
      await connection.rollback();
      res.status(400).json({ ok: false, message: current.status === '已截止' ? '拼团已截止' : '该拼团当前不可加入' });
      return;
    }
    const expireTs = current.expire_at ? new Date(current.expire_at).getTime() : NaN;
    if (!Number.isNaN(expireTs) && expireTs <= Date.now()) {
      await connection.rollback();
      await connection.query('UPDATE `groups` SET status = ? WHERE id = ? AND status = ?', ['已截止', id, '招募中']);
      res.status(400).json({ ok: false, message: '拼团已截止' });
      return;
    }
    if (current.joined_people >= current.max_people) {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '拼团已满员' });
      return;
    }
    const [existingRequestRows] = await connection.query(
      'SELECT id, apply_status FROM group_members WHERE group_id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
      [id, req.userId]
    );
    if (existingRequestRows.length && existingRequestRows[0].apply_status === 'approved') {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '你已经是该拼团成员' });
      return;
    }
    if (existingRequestRows.length && existingRequestRows[0].apply_status === 'pending') {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '已提交申请，请等待处理' });
      return;
    }

    let requestId;
    if (existingRequestRows.length) {
      requestId = existingRequestRows[0].id;
      await connection.query('UPDATE group_members SET role = ?, apply_status = ? WHERE id = ?', [
        'member',
        'pending',
        requestId
      ]);
    } else {
      requestId = uuidv4();
      await connection.query(
        'INSERT INTO group_members (id, group_id, user_id, role, apply_status) VALUES (?, ?, ?, ?, ?)',
        [requestId, id, req.userId, 'member', 'pending']
      );
    }

    const [applicantRows] = await connection.query('SELECT nickname FROM users WHERE id = ? LIMIT 1', [req.userId]);
    const applicantName = applicantRows[0]?.nickname || '用户';
    const createdMessage = await pushMessageToUser(connection, {
      userId: current.leader_user_id,
      title: '拼团申请',
      content: `${applicantName} 申请加入你的拼团：${current.destination}`,
      type: 'group_apply',
      category: 'other',
      groupId: id,
      targetPath: `/pages/group/detail/index?id=${id}`,
      applicantUserId: req.userId,
      requestId
    });

    const [updated] = await connection.query(
      'SELECT g.*, COALESCE(u.nickname, ?) AS leader, CASE WHEN COALESCE(u.wx_openid, \'\') LIKE \'admin_publisher_%\' THEN 1 ELSE 0 END AS is_official FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id WHERE g.id = ? LIMIT 1',
      ['团长', id]
    );
    await connection.commit();
    if (createdMessage) {
      broadcast('message_created', createdMessage);
    }
    const group = toClientGroup(updated[0]);
    res.json({ ok: true, data: group, requestId: String(requestId), applyStatus: 'pending' });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.post('/api/groups/:id/close', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query('SELECT id, destination, leader_user_id, status FROM `groups` WHERE id = ? LIMIT 1 FOR UPDATE', [id]);
    if (!rows.length) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '拼团不存在' });
      return;
    }
    const group = rows[0];
    if (!sameId(group.leader_user_id, req.userId)) {
      await connection.rollback();
      res.status(403).json({ ok: false, message: '仅团长可截止入团' });
      return;
    }
    if (group.status === '已截止') {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '拼团已截止' });
      return;
    }
    const [result] = await connection.query('UPDATE `groups` SET status = ?, expire_at = NOW() WHERE id = ?', ['已截止', id]);
    if (!result.affectedRows) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '拼团不存在' });
      return;
    }
    const [updatedRows] = await connection.query(
      'SELECT g.*, COALESCE(u.nickname, ?) AS leader, CASE WHEN COALESCE(u.wx_openid, \'\') LIKE \'admin_publisher_%\' THEN 1 ELSE 0 END AS is_official FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id WHERE g.id = ? LIMIT 1',
      ['团长', id]
    );
    await connection.commit();
    const groupData = toClientGroup(updatedRows[0]);
    broadcast('group_updated', groupData);
    res.json({ ok: true, data: groupData });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.post('/api/groups/:id/leave', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [memberRows] = await connection.query(
      `SELECT gm.id, gm.user_id, gm.role, gm.apply_status,
        g.id AS group_id, g.destination, g.leader_user_id, g.status, g.joined_people,
        COALESCE(leader.wx_openid, '') AS leader_openid
        FROM group_members gm
        JOIN \`groups\` g ON g.id = gm.group_id
        LEFT JOIN users leader ON leader.id = g.leader_user_id
        WHERE gm.group_id = ? AND gm.user_id = ? LIMIT 1 FOR UPDATE`,
      [id, req.userId]
    );
    if (!memberRows.length) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '你不在该拼团中' });
      return;
    }
    const member = memberRows[0];
    if (member.apply_status !== 'approved') {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '当前不可退团' });
      return;
    }
    if (member.role === 'leader') {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '团长不可退团' });
      return;
    }
    const leaderIsOfficial = String(member.leader_openid || '').startsWith('admin_publisher_');
    const canLeaveNow = member.status === '招募中' || (leaderIsOfficial && member.status === '成团');
    if (!canLeaveNow) {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '已截止拼团不可退团' });
      return;
    }

    await connection.query('UPDATE group_members SET apply_status = ? WHERE id = ?', ['rejected', member.id]);
    const nextJoined = Math.max(Number(member.joined_people || 0) - 1, 1);
    await connection.query('UPDATE \`groups\` SET joined_people = ?, status = ? WHERE id = ?', [
      nextJoined,
      '招募中',
      id
    ]);

    let createdMessage = null;
    if (!leaderIsOfficial) {
      const [[leaver]] = await connection.query('SELECT nickname FROM users WHERE id = ? LIMIT 1', [req.userId]);
      const leaverName = leaver?.nickname || '团员';
      createdMessage = await pushMessageToUser(connection, {
        userId: member.leader_user_id,
        title: '团员退团通知',
        content: `${leaverName} 已退出你的拼团：${member.destination}`,
        type: 'group_member_leave',
        category: 'other',
        groupId: id,
        targetPath: `/pages/group/detail/index?id=${id}`,
        applicantUserId: req.userId
      });
    }

    const [updatedRows] = await connection.query(
      'SELECT g.*, COALESCE(u.nickname, ?) AS leader, CASE WHEN COALESCE(u.wx_openid, \'\') LIKE \'admin_publisher_%\' THEN 1 ELSE 0 END AS is_official FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id WHERE g.id = ? LIMIT 1',
      ['团长', id]
    );
    await connection.commit();
    if (createdMessage) {
      broadcast('message_created', createdMessage);
    }
    if (updatedRows.length) {
      broadcast('group_updated', toClientGroup(updatedRows[0]));
    }
    res.json({ ok: true });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.post('/api/groups/:id/members/:memberUserId/kick', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const memberUserId = String(req.params.memberUserId || '').trim();
  if (!memberUserId) {
    res.status(400).json({ ok: false, message: '缺少团员信息' });
    return;
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [groupRows] = await connection.query('SELECT id, destination, leader_user_id, status, joined_people FROM `groups` WHERE id = ? LIMIT 1 FOR UPDATE', [id]);
    if (!groupRows.length) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '拼团不存在' });
      return;
    }
    const group = groupRows[0];
    if (!sameId(group.leader_user_id, req.userId)) {
      await connection.rollback();
      res.status(403).json({ ok: false, message: '仅团长可管理团员' });
      return;
    }
    if (group.status !== '招募中') {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '当前状态不可踢出团员' });
      return;
    }
    if (sameId(memberUserId, group.leader_user_id)) {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '不能踢出团长' });
      return;
    }

    const [memberRows] = await connection.query(
      'SELECT id, role, apply_status FROM group_members WHERE group_id = ? AND user_id = ? LIMIT 1 FOR UPDATE',
      [id, memberUserId]
    );
    if (!memberRows.length || memberRows[0].apply_status !== 'approved') {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '团员不存在或已不在团内' });
      return;
    }
    if (memberRows[0].role === 'leader') {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '不能踢出团长' });
      return;
    }

    await connection.query('UPDATE group_members SET apply_status = ? WHERE id = ?', ['rejected', memberRows[0].id]);
    const nextJoined = Math.max(Number(group.joined_people || 0) - 1, 1);
    await connection.query('UPDATE `groups` SET joined_people = ?, status = ? WHERE id = ?', [nextJoined, '招募中', id]);

    const [[operator]] = await connection.query('SELECT nickname FROM users WHERE id = ? LIMIT 1', [req.userId]);
    const operatorName = operator?.nickname || '团长';
    const createdMessage = await pushMessageToUser(connection, {
      userId: memberUserId,
      title: '已被移出拼团',
      content: `${operatorName} 已将你移出拼团：${group.destination}`,
      type: 'group_member_kick',
      category: 'other',
      groupId: id,
      targetPath: '/pages/mine/index/index',
      applicantUserId: memberUserId
    });

    const [updatedRows] = await connection.query(
      'SELECT g.*, COALESCE(u.nickname, ?) AS leader, CASE WHEN COALESCE(u.wx_openid, \'\') LIKE \'admin_publisher_%\' THEN 1 ELSE 0 END AS is_official FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id WHERE g.id = ? LIMIT 1',
      ['团长', id]
    );
    await connection.commit();
    if (createdMessage) {
      broadcast('message_created', createdMessage);
    }
    if (updatedRows.length) {
      broadcast('group_updated', toClientGroup(updatedRows[0]));
    }
    res.json({ ok: true });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.post('/api/groups/applications/:id/review', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const requestId = req.params.id;
  const action = String(req.body.action || '').toLowerCase();
  if (!['approve', 'reject'].includes(action)) {
    res.status(400).json({ ok: false, message: '无效的审核操作' });
    return;
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [requestRows] = await connection.query(
      'SELECT gm.id, gm.group_id, gm.user_id, gm.apply_status, g.destination, g.leader_user_id, g.joined_people, g.max_people, g.status FROM group_members gm JOIN `groups` g ON g.id = gm.group_id WHERE gm.id = ? LIMIT 1 FOR UPDATE',
      [requestId]
    );
    if (!requestRows.length) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '申请记录不存在' });
      return;
    }
    const requestRow = requestRows[0];
    if (!sameId(requestRow.leader_user_id, req.userId)) {
      await connection.rollback();
      res.status(403).json({ ok: false, message: '无权限处理该申请' });
      return;
    }
    if (requestRow.apply_status !== 'pending') {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '该申请已处理' });
      return;
    }

    let nextStatus = requestRow.status;
    if (action === 'approve') {
      if (requestRow.joined_people >= requestRow.max_people) {
        await connection.rollback();
        res.status(400).json({ ok: false, message: '拼团已满员，无法同意' });
        return;
      }
      const nextJoined = requestRow.joined_people + 1;
      nextStatus = nextJoined >= requestRow.max_people ? '成团' : requestRow.status;
      await connection.query('UPDATE group_members SET apply_status = ? WHERE id = ?', ['approved', requestId]);
      await connection.query('UPDATE `groups` SET joined_people = ?, status = ? WHERE id = ?', [
        nextJoined,
        nextStatus,
        requestRow.group_id
      ]);
    } else {
      await connection.query('UPDATE group_members SET apply_status = ? WHERE id = ?', ['rejected', requestId]);
    }

    await connection.query('UPDATE messages SET is_read = 1 WHERE request_id = ? AND user_id = ?', [requestId, req.userId]);
    const [leaderRows] = await connection.query('SELECT nickname FROM users WHERE id = ? LIMIT 1', [req.userId]);
    const leaderName = leaderRows[0]?.nickname || '团长';
    const resultTitle = action === 'approve' ? '申请已通过' : '申请被拒绝';
    const resultContent = action === 'approve'
      ? `${leaderName} 已同意你加入拼团：${requestRow.destination}`
      : `${leaderName} 拒绝了你加入拼团：${requestRow.destination}`;
    const createdMessage = await pushMessageToUser(connection, {
      userId: requestRow.user_id,
      title: resultTitle,
      content: resultContent,
      type: 'group_apply_result',
      category: 'other',
      groupId: requestRow.group_id,
      targetPath: `/pages/group/detail/index?id=${requestRow.group_id}`,
      applicantUserId: requestRow.user_id,
      requestId
    });

    const [updatedRows] = await connection.query(
      'SELECT g.*, COALESCE(u.nickname, ?) AS leader, CASE WHEN COALESCE(u.wx_openid, \'\') LIKE \'admin_publisher_%\' THEN 1 ELSE 0 END AS is_official FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id WHERE g.id = ? LIMIT 1',
      ['团长', requestRow.group_id]
    );
    await connection.commit();
    if (createdMessage) {
      broadcast('message_created', createdMessage);
    }
    broadcast('group_updated', toClientGroup(updatedRows[0]));
    res.json({ ok: true, action, status: nextStatus });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.get('/api/groups/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = req.params.id;
  const token = parseBearerToken(req.headers.authorization);
  const currentUserId = token && sessions.has(token) ? String(sessions.get(token)) : '';
  await pool.query('UPDATE `groups` SET view_count = view_count + 1 WHERE id = ?', [id]);
  const [rows] = await pool.query(
    "SELECT g.*, COALESCE(u.nickname, ?) AS leader, CASE WHEN COALESCE(u.wx_openid, '') LIKE 'admin_publisher_%' THEN 1 ELSE 0 END AS is_official FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id WHERE g.id = ? AND (g.audit_status = ? OR (g.leader_user_id = ? AND g.audit_status <> 'deleted')) LIMIT 1",
    ['团长', id, 'approved', currentUserId || '__NO_USER__']
  );
  if (!rows.length) {
    res.status(404).json({ ok: false, message: '拼团不存在' });
    return;
  }
  const group = toClientGroup(rows[0]);
  const [memberRows] = await pool.query(
    'SELECT gm.user_id, gm.role, gm.apply_status, u.nickname, u.avatar FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ? AND gm.apply_status = ? ORDER BY (gm.role = ?) DESC, gm.id ASC',
    [id, 'approved', 'leader']
  );
  const members = memberRows.map((item) => ({
    userId: String(item.user_id),
    role: item.role,
    nickname: item.nickname || '用户',
    avatar: item.avatar || '/static/app_icon.png'
  }));
  const selfMember = memberRows.find((item) => sameId(item.user_id, currentUserId));
  const myRole = selfMember ? String(selfMember.role || '') : '';
  const joinedByMe = Boolean(selfMember && myRole !== 'leader');
  const canLeave = joinedByMe && (
    String(group.status || '') === '招募中' ||
    (Boolean(group.isOfficial) && String(group.status || '') === '成团')
  );
  const canViewContact = members.some((item) => sameId(item.userId, currentUserId));
  res.json({
    ...group,
    isOwner: sameId(group.userId, currentUserId),
    myRole,
    joinedByMe,
    canLeave,
    contact: canViewContact ? group.contact : '',
    canViewContact,
    members
  });
});

app.get('/api/guides', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const { page = 1, pageSize = 10, destination = '', keyword = '' } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = ['g.audit_status = ?'];
  const args = [];
  args.push('approved');
  if (destination) {
    where.push('g.destination = ?');
    args.push(destination);
  }
  if (keyword) {
    where.push('(g.title LIKE ? OR g.destination LIKE ? OR g.route LIKE ? OR g.summary LIKE ?)');
    args.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT g.id, g.author_user_id, g.title, g.destination, g.route, g.summary, g.images, g.view_count, g.likes, g.favorites, g.created_at,
      COALESCE(u.nickname, '攻略发布者') AS author_name,
      COALESCE(u.avatar, '/static/app_icon.png') AS author_avatar,
      CASE WHEN COALESCE(u.wx_openid, '') LIKE 'admin_publisher_%' THEN 1 ELSE 0 END AS is_official
      FROM guides g LEFT JOIN users u ON u.id = g.author_user_id ${whereSql} ORDER BY g.view_count DESC, g.id DESC LIMIT ? OFFSET ?`,
    [...args, Number(pageSize), offset]
  );
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total FROM guides g ${whereSql}`, args);
  res.json({
    list: rows.map(toClientGuide),
    page: Number(page),
    pageSize: Number(pageSize),
    total: countRows[0].total,
    hasMore: offset + Number(pageSize) < countRows[0].total
  });
});

app.get('/api/guides/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = req.params.id;
  const token = parseBearerToken(req.headers.authorization);
  const currentUserId = token && sessions.has(token) ? String(sessions.get(token)) : '';
  await pool.query('UPDATE guides SET view_count = view_count + 1 WHERE id = ?', [id]);
  const [rows] = await pool.query(
    "SELECT g.id, g.author_user_id, g.title, g.destination, g.route, g.summary, g.images, g.view_count, g.likes, g.favorites, g.audit_status, COALESCE(u.nickname, ?) AS author_name, COALESCE(u.avatar, ?) AS author_avatar, CASE WHEN COALESCE(u.wx_openid, '') LIKE 'admin_publisher_%' THEN 1 ELSE 0 END AS is_official FROM guides g LEFT JOIN users u ON u.id = g.author_user_id WHERE g.id = ? AND (g.audit_status = ? OR (g.author_user_id = ? AND g.audit_status <> 'deleted')) LIMIT 1",
    ['攻略发布者', '/static/app_icon.png', id, 'approved', currentUserId || '__NO_USER__']
  );
  if (!rows.length) {
    res.status(404).json({ ok: false, message: '攻略不存在' });
    return;
  }
  const guide = toClientGuide(rows[0]);
  res.json({
    ...guide,
    isOwner: sameId(guide.userId, currentUserId)
  });
});

app.post('/api/guides', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const images = JSON.stringify(req.body.images || []);
  const guideId = uuidv4();
  await pool.query(
    'INSERT INTO guides (id, author_user_id, title, destination, route, summary, likes, favorites, audit_status, images) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)',
    [guideId, req.userId, req.body.title, req.body.destination, req.body.route, req.body.summary, 'pending', images]
  );
  const [rows] = await pool.query(
    'SELECT id, author_user_id, title, destination, route, summary, likes, favorites, images FROM guides WHERE id = ? LIMIT 1',
    [guideId]
  );
  const guide = toClientGuide(rows[0]);
  broadcast('guide_created', guide);
  res.json({ ok: true, data: guide });
});

app.post('/api/guides/:id/like', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = req.params.id;
  const [[guideRow]] = await pool.query('SELECT id, title, author_user_id, audit_status FROM guides WHERE id = ? LIMIT 1', [id]);
  if (!guideRow) {
    res.status(404).json({ ok: false, message: '攻略不存在' });
    return;
  }
  if (guideRow.audit_status !== 'approved') {
    res.status(403).json({ ok: false, message: '未审核通过的攻略不可点赞' });
    return;
  }
  if (sameId(guideRow.author_user_id, req.userId)) {
    res.status(400).json({ ok: false, message: '不能点赞自己发布的攻略' });
    return;
  }
  const [[operator]] = await pool.query('SELECT nickname FROM users WHERE id = ? LIMIT 1', [req.userId]);
  const likerName = operator?.nickname || '用户';
  const [exists] = await pool.query('SELECT id FROM guide_likes WHERE guide_id = ? AND user_id = ? LIMIT 1', [id, req.userId]);
  if (exists.length) {
    await pool.query('DELETE FROM guide_likes WHERE guide_id = ? AND user_id = ?', [id, req.userId]);
    await pool.query('UPDATE guides SET likes = GREATEST(likes - 1, 0) WHERE id = ?', [id]);
  } else {
    await pool.query('INSERT INTO guide_likes (id, guide_id, user_id) VALUES (?, ?, ?)', [uuidv4(), id, req.userId]);
    await pool.query('UPDATE guides SET likes = likes + 1 WHERE id = ?', [id]);
    if (!sameId(guideRow.author_user_id, req.userId)) {
      const createdMessage = await pushMessageToUser(pool, {
        userId: guideRow.author_user_id,
        title: '攻略获得新点赞',
        content: `${likerName} 点赞了你的攻略《${guideRow.title || '攻略'}》`,
        type: 'guide_like',
        category: 'other',
        guideId: guideRow.id,
        targetPath: `/pages/guide/detail/index?id=${guideRow.id}`
      });
      if (createdMessage) {
        broadcast('message_created', createdMessage);
      }
    }
  }
  res.json({ ok: true });
});

app.post('/api/guides/:id/favorite', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = req.params.id;
  const [[guideRow]] = await pool.query('SELECT id, author_user_id, audit_status FROM guides WHERE id = ? LIMIT 1', [id]);
  if (!guideRow) {
    res.status(404).json({ ok: false, message: '攻略不存在' });
    return;
  }
  if (guideRow.audit_status !== 'approved') {
    res.status(403).json({ ok: false, message: '未审核通过的攻略不可收藏' });
    return;
  }
  if (sameId(guideRow.author_user_id, req.userId)) {
    res.status(400).json({ ok: false, message: '不能收藏自己发布的攻略' });
    return;
  }
  const [exists] = await pool.query('SELECT id FROM guide_favorites WHERE guide_id = ? AND user_id = ? LIMIT 1', [id, req.userId]);
  if (exists.length) {
    await pool.query('DELETE FROM guide_favorites WHERE guide_id = ? AND user_id = ?', [id, req.userId]);
    await pool.query('UPDATE guides SET favorites = GREATEST(favorites - 1, 0) WHERE id = ?', [id]);
  } else {
    await pool.query('INSERT INTO guide_favorites (id, guide_id, user_id) VALUES (?, ?, ?)', [uuidv4(), id, req.userId]);
    await pool.query('UPDATE guides SET favorites = favorites + 1 WHERE id = ?', [id]);
  }
  res.json({ ok: true });
});

app.get('/api/messages', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const [rows] = await pool.query(
    'SELECT id, title, content, type, category, group_id AS groupId, guide_id AS guideId, target_path AS targetPath, applicant_user_id AS applicantUserId, request_id AS requestId, is_read AS `read`, created_at AS createdAt FROM messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
    [req.userId]
  );
  const list = rows.map(toClientMessage);
  const unread = list.filter((item) => !item.read).length;
  res.json({ list, unread });
});

app.post('/api/messages/:id/read', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = req.params.id;
  await pool.query('UPDATE messages SET is_read = 1 WHERE id = ? AND user_id = ?', [id, req.userId]);
  const [rows] = await pool.query('SELECT id, title, content, type, category, group_id AS groupId, guide_id AS guideId, target_path AS targetPath, applicant_user_id AS applicantUserId, request_id AS requestId, is_read AS `read`, created_at AS createdAt FROM messages WHERE id = ? LIMIT 1', [id]);
  if (rows.length) {
    broadcast('message_updated', toClientMessage(rows[0]));
  }
  res.json({ ok: true, data: toClientMessage(rows[0] || null) });
});

app.get('/api/notices/latest', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const [rows] = await pool.query(
    `SELECT id, title, content,
      DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS createdAt
      FROM notices ORDER BY created_at DESC, id DESC LIMIT 1`
  );
  res.json({ notice: rows[0] || null });
});

app.get('/api/ads/latest', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const [rows] = await pool.query(
    `SELECT id, title, content, image,
      DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS createdAt
      FROM ads ORDER BY created_at DESC, id DESC LIMIT 1`
  );
  res.json({ ad: rows[0] || null });
});

app.post('/api/admin/login', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  if (!username || !password) {
    res.status(400).json({ ok: false, message: '请输入账号和密码' });
    return;
  }
  const [rows] = await pool.query(
    'SELECT id, username, nickname, password_hash FROM admins WHERE username = ? LIMIT 1',
    [username]
  );
  const admin = rows[0];
  if (!admin || admin.password_hash !== hashPassword(password)) {
    res.status(401).json({ ok: false, message: '账号或密码错误' });
    return;
  }
  const token = createSessionToken();
  adminSessions.set(token, {
    id: String(admin.id),
    username: admin.username,
    nickname: admin.nickname || '管理员'
  });
  res.json({
    ok: true,
    token,
    admin: {
      id: String(admin.id),
      username: admin.username,
      nickname: admin.nickname || '管理员'
    }
  });
});

app.get('/api/admin/overview', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const [[userTotalRow]] = await pool.query('SELECT COUNT(*) AS total FROM users');

  const [groupRows] = await pool.query(
    "SELECT audit_status, COUNT(*) AS total FROM `groups` WHERE audit_status <> 'deleted' GROUP BY audit_status"
  );
  const groupStats = {
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0
  };
  groupRows.forEach((item) => {
    const key = item.audit_status || 'pending';
    const value = Number(item.total || 0);
    groupStats.total += value;
    if (Object.prototype.hasOwnProperty.call(groupStats, key)) {
      groupStats[key] = value;
    }
  });

  const [guideRows] = await pool.query(
    "SELECT audit_status, COUNT(*) AS total FROM guides WHERE audit_status <> 'deleted' GROUP BY audit_status"
  );
  const guideStats = {
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0
  };
  guideRows.forEach((item) => {
    const key = item.audit_status || 'pending';
    const value = Number(item.total || 0);
    guideStats.total += value;
    if (Object.prototype.hasOwnProperty.call(guideStats, key)) {
      guideStats[key] = value;
    }
  });

  res.json({
    users: {
      total: Number(userTotalRow.total || 0)
    },
    groups: groupStats,
    guides: guideStats
  });
});

app.get('/api/admin/users', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const { page = 1, pageSize = 10, keyword = '' } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = [];
  const args = [];
  if (keyword) {
    where.push('(u.nickname LIKE ? OR u.wx_openid LIKE ?)');
    args.push(`%${keyword}%`, `%${keyword}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT u.id, u.nickname, u.wx_openid, u.avatar, u.school, u.created_at,
      (SELECT COUNT(*) FROM \`groups\` g WHERE g.leader_user_id = u.id AND g.audit_status <> 'deleted') AS group_count,
      (SELECT COUNT(*) FROM guides gd WHERE gd.author_user_id = u.id AND gd.audit_status <> 'deleted') AS guide_count
      FROM users u ${whereSql} ORDER BY u.id DESC LIMIT ? OFFSET ?`,
    [...args, Number(pageSize), offset]
  );
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total FROM users u ${whereSql}`, args);
  res.json({
    list: rows,
    total: Number(countRows[0].total || 0),
    page: Number(page),
    pageSize: Number(pageSize)
  });
});

app.get('/api/admin/users/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  if (!id) {
    res.status(400).json({ ok: false, message: '用户ID不能为空' });
    return;
  }
  const [rows] = await pool.query(
    `SELECT u.id, u.nickname, u.wx_openid, u.wx_unionid, u.avatar, u.school,
      DATE_FORMAT(u.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
      DATE_FORMAT(u.updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at,
      (SELECT COUNT(*) FROM \`groups\` g WHERE g.leader_user_id = u.id AND g.audit_status <> 'deleted') AS group_count,
      (SELECT COUNT(*) FROM guides gd WHERE gd.author_user_id = u.id AND gd.audit_status <> 'deleted') AS guide_count
      FROM users u WHERE u.id = ? LIMIT 1`,
    [id]
  );
  const detail = rows[0];
  if (!detail) {
    res.status(404).json({ ok: false, message: '用户不存在' });
    return;
  }
  res.json(detail);
});

app.get('/api/admin/groups', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const { page = 1, pageSize = 10, keyword = '', auditStatus = '' } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = ["g.audit_status <> 'deleted'"];
  const args = [];
  if (auditStatus) {
    where.push('g.audit_status = ?');
    args.push(auditStatus);
  }
  if (keyword) {
    where.push('(CAST(g.id AS CHAR) LIKE ? OR g.destination LIKE ? OR g.plan LIKE ? OR COALESCE(u.nickname, "团长") LIKE ?)');
    args.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const fromSql = 'FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id';
  const [rows] = await pool.query(
    `SELECT g.id, g.destination, g.contact, g.travel_date, g.departure_time, g.expire_at, g.plan, g.max_people, g.joined_people, g.status, g.audit_status, g.audit_remark, g.audited_at, g.images,
      DATE_FORMAT(g.created_at, '%Y-%m-%d %H:%i') AS created_at,
      g.leader_user_id, COALESCE(u.nickname, '团长') AS leader_nickname
      ${fromSql} ${whereSql} ORDER BY g.id DESC LIMIT ? OFFSET ?`,
    [...args, Number(pageSize), offset]
  );
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${fromSql} ${whereSql}`, args);
  res.json({
    list: rows,
    total: Number(countRows[0].total || 0),
    page: Number(page),
    pageSize: Number(pageSize)
  });
});

app.get('/api/admin/groups/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = req.params.id;
  const [rows] = await pool.query(
    `SELECT g.id, g.destination, g.contact, g.travel_date, g.departure_time, g.expire_at, g.plan, g.max_people, g.joined_people, g.status, g.audit_status, g.audit_remark, g.audited_at, g.images, g.created_at,
      g.leader_user_id, COALESCE(u.nickname, '团长') AS leader_nickname,
      CASE WHEN COALESCE(u.wx_openid, '') LIKE 'admin_publisher_%' THEN 1 ELSE 0 END AS is_official
      FROM \`groups\` g LEFT JOIN users u ON u.id = g.leader_user_id WHERE g.id = ? LIMIT 1`,
    [id]
  );
  if (!rows.length) {
    res.status(404).json({ ok: false, message: '拼团不存在' });
    return;
  }
  const [memberRows] = await pool.query(
    `SELECT gm.user_id,
      gm.role,
      gm.apply_status,
      COALESCE(u.nickname, '用户') AS nickname,
      COALESCE(u.avatar, '/static/app_icon.png') AS avatar,
      DATE_FORMAT(gm.created_at, '%Y-%m-%d %H:%i') AS joined_at
      FROM group_members gm
      LEFT JOIN users u ON u.id = gm.user_id
      WHERE gm.group_id = ? AND gm.apply_status = 'approved'
      ORDER BY (gm.role = 'leader') DESC, gm.created_at ASC, gm.id ASC`,
    [id]
  );
  res.json({
    ...rows[0],
    members: memberRows.map((item) => ({
      user_id: String(item.user_id || ''),
      role: item.role || 'member',
      apply_status: item.apply_status || 'approved',
      nickname: item.nickname || '用户',
      avatar: item.avatar || '/static/app_icon.png',
      joined_at: item.joined_at || ''
    }))
  });
});

app.post('/api/admin/groups/:id/kick-members', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const memberUserIds = Array.isArray(req.body.memberUserIds)
    ? req.body.memberUserIds.map((item) => String(item || '').trim()).filter(Boolean)
    : [];
  const uniqueMemberIds = Array.from(new Set(memberUserIds));
  if (!uniqueMemberIds.length) {
    res.status(400).json({ ok: false, message: '请至少选择一个团员' });
    return;
  }
  const connection = await pool.getConnection();
  let createdMessages = [];
  try {
    await connection.beginTransaction();
    const [groupRows] = await connection.query(
      `SELECT g.id, g.destination, g.status, g.joined_people, g.leader_user_id,
        COALESCE(leader.wx_openid, '') AS leader_openid
        FROM \`groups\` g
        LEFT JOIN users leader ON leader.id = g.leader_user_id
        WHERE g.id = ? LIMIT 1 FOR UPDATE`,
      [id]
    );
    if (!groupRows.length) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '拼团不存在' });
      return;
    }
    const group = groupRows[0];
    if (!String(group.leader_openid || '').startsWith('admin_publisher_')) {
      await connection.rollback();
      res.status(403).json({ ok: false, message: '仅支持官方拼团踢人' });
      return;
    }
    if (String(group.status || '') !== '招募中') {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '当前状态不可踢出团员' });
      return;
    }
    const [memberRows] = await connection.query(
      `SELECT id, user_id, role, apply_status
        FROM group_members
        WHERE group_id = ? AND user_id IN (?)
        FOR UPDATE`,
      [id, uniqueMemberIds]
    );
    const kickableMembers = memberRows.filter((item) => String(item.apply_status || '') === 'approved' && String(item.role || '') !== 'leader');
    if (!kickableMembers.length) {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '未找到可踢出的有效团员' });
      return;
    }

    await connection.query(
      'UPDATE group_members SET apply_status = ? WHERE id IN (?)',
      ['rejected', kickableMembers.map((item) => item.id)]
    );

    const nextJoined = Math.max(Number(group.joined_people || 0) - kickableMembers.length, 1);
    await connection.query('UPDATE `groups` SET joined_people = ?, status = ? WHERE id = ?', [nextJoined, '招募中', id]);

    const [[adminRow]] = await connection.query('SELECT nickname FROM admins WHERE id = ? LIMIT 1', [req.admin.id]);
    const adminName = adminRow?.nickname || '官方管理员';
    for (const member of kickableMembers) {
      const createdMessage = await pushMessageToUser(connection, {
        userId: member.user_id,
        title: '已被移出拼团',
        content: `${adminName} 已将你移出官方拼团：${group.destination}`,
        type: 'group_member_kick',
        category: 'other',
        groupId: id,
        targetPath: '/pages/mine/index/index',
        applicantUserId: member.user_id
      });
      if (createdMessage) {
        createdMessages.push(createdMessage);
      }
    }

    const [updatedRows] = await connection.query(
      'SELECT g.*, COALESCE(u.nickname, ?) AS leader, CASE WHEN COALESCE(u.wx_openid, \"\") LIKE \"admin_publisher_%\" THEN 1 ELSE 0 END AS is_official FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id WHERE g.id = ? LIMIT 1',
      ['团长', id]
    );
    await connection.commit();
    createdMessages.forEach((item) => broadcast('message_created', item));
    if (updatedRows.length) {
      broadcast('group_updated', toClientGroup(updatedRows[0]));
    }
    res.json({ ok: true, kickedCount: kickableMembers.length });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.post('/api/admin/groups/:id/review', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = req.params.id;
  const action = String(req.body.action || '').toLowerCase();
  const remark = String(req.body.remark || '').trim().slice(0, 255);
  const statusMap = {
    approve: 'approved',
    reject: 'rejected'
  };
  const nextAuditStatus = statusMap[action];
  if (!nextAuditStatus) {
    res.status(400).json({ ok: false, message: '无效审核操作' });
    return;
  }
  if (action === 'reject' && !remark) {
    res.status(400).json({ ok: false, message: '驳回必须填写原因' });
    return;
  }
  const [[currentRow]] = await pool.query('SELECT id, destination, leader_user_id FROM `groups` WHERE id = ? LIMIT 1', [id]);
  if (!currentRow) {
    res.status(404).json({ ok: false, message: '拼团不存在' });
    return;
  }
  const [result] = await pool.query(
    'UPDATE `groups` SET audit_status = ?, audit_remark = ?, audited_at = NOW() WHERE id = ?',
    [nextAuditStatus, remark, id]
  );
  if (result.affectedRows) {
    const summary = action === 'approve'
      ? '你的拼团已审核通过'
      : `你的拼团已被驳回：${remark}`;
    const createdMessage = await pushMessageToUser(pool, {
      userId: currentRow.leader_user_id,
      title: action === 'approve' ? '拼团审核通过' : '拼团审核驳回',
      content: `${summary}（${currentRow.destination || '拼团'}）`,
      type: 'group_audit',
      category: 'audit',
      groupId: currentRow.id,
      targetPath: `/pages/group/detail/index?id=${currentRow.id}`
    });
    if (createdMessage) {
      broadcast('message_created', createdMessage);
    }
  }
  res.json({ ok: true, auditStatus: nextAuditStatus });
});

app.get('/api/admin/guides', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const { page = 1, pageSize = 10, keyword = '', auditStatus = '' } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = ["g.audit_status <> 'deleted'"];
  const args = [];
  if (auditStatus) {
    where.push('g.audit_status = ?');
    args.push(auditStatus);
  }
  if (keyword) {
    where.push('(CAST(g.id AS CHAR) LIKE ? OR g.title LIKE ? OR g.destination LIKE ? OR g.route LIKE ? OR g.summary LIKE ? OR COALESCE(u.nickname, "攻略发布者") LIKE ?)');
    args.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const fromSql = 'FROM guides g LEFT JOIN users u ON u.id = g.author_user_id';
  const [rows] = await pool.query(
    `SELECT g.id, g.author_user_id, g.title, g.destination, g.route, g.summary, g.images, g.likes, g.favorites, g.view_count, g.audit_status, g.audit_remark, g.audited_at,
      DATE_FORMAT(g.created_at, '%Y-%m-%d %H:%i') AS created_at,
      COALESCE(u.nickname, '攻略发布者') AS author_nickname
      ${fromSql} ${whereSql} ORDER BY g.id DESC LIMIT ? OFFSET ?`,
    [...args, Number(pageSize), offset]
  );
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${fromSql} ${whereSql}`, args);
  res.json({
    list: rows,
    total: Number(countRows[0].total || 0),
    page: Number(page),
    pageSize: Number(pageSize)
  });
});

app.get('/api/admin/official-posts', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const { page = 1, pageSize = 10, keyword = '' } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const like = `%${String(keyword || '').trim()}%`;
  const [rows] = await pool.query(
    `SELECT * FROM (
      SELECT 'group' AS post_type, g.id, g.destination, '' AS title, g.audit_status,
        DATE_FORMAT(g.created_at, '%Y-%m-%d %H:%i') AS created_at,
        COALESCE(u.nickname, '官方') AS author_name
      FROM \`groups\` g JOIN users u ON u.id = g.leader_user_id
      WHERE u.wx_openid LIKE 'admin_publisher_%' AND g.audit_status <> 'deleted'
      UNION ALL
      SELECT 'guide' AS post_type, gd.id, gd.destination, gd.title, gd.audit_status,
        DATE_FORMAT(gd.created_at, '%Y-%m-%d %H:%i') AS created_at,
        COALESCE(u.nickname, '官方') AS author_name
      FROM guides gd JOIN users u ON u.id = gd.author_user_id
      WHERE u.wx_openid LIKE 'admin_publisher_%' AND gd.audit_status <> 'deleted'
    ) t
    WHERE (? = '%%' OR CAST(t.id AS CHAR) LIKE ? OR t.destination LIKE ? OR t.title LIKE ?)
    ORDER BY t.created_at DESC, t.id DESC
    LIMIT ? OFFSET ?`,
    [like, like, like, like, Number(pageSize), offset]
  );
  const [[countRow]] = await pool.query(
    `SELECT COUNT(*) AS total FROM (
      SELECT g.id, g.destination, '' AS title FROM \`groups\` g JOIN users u ON u.id = g.leader_user_id WHERE u.wx_openid LIKE 'admin_publisher_%' AND g.audit_status <> 'deleted'
      UNION ALL
      SELECT gd.id, gd.destination, gd.title FROM guides gd JOIN users u ON u.id = gd.author_user_id WHERE u.wx_openid LIKE 'admin_publisher_%' AND gd.audit_status <> 'deleted'
    ) t
    WHERE (? = '%%' OR CAST(t.id AS CHAR) LIKE ? OR t.destination LIKE ? OR t.title LIKE ?)`,
    [like, like, like, like]
  );
  res.json({ list: rows, total: Number(countRow.total || 0), page: Number(page), pageSize: Number(pageSize) });
});

app.get('/api/admin/official-group-applications', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const { page = 1, pageSize = 10, keyword = '', applyStatus = '' } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = ["leader.wx_openid LIKE 'admin_publisher_%'", "gm.role = 'member'"];
  const args = [];
  if (applyStatus) {
    where.push('gm.apply_status = ?');
    args.push(String(applyStatus));
  }
  if (keyword) {
    where.push('(CAST(gm.id AS CHAR) LIKE ? OR CAST(g.id AS CHAR) LIKE ? OR CAST(u.id AS CHAR) LIKE ? OR COALESCE(u.wx_openid, "") LIKE ? OR COALESCE(u.nickname, "") LIKE ? OR g.destination LIKE ?)');
    args.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const fromSql = `FROM group_members gm
    JOIN \`groups\` g ON g.id = gm.group_id
    JOIN users leader ON leader.id = g.leader_user_id
    JOIN users u ON u.id = gm.user_id`;
  const [rows] = await pool.query(
    `SELECT gm.id AS request_id, gm.group_id, gm.user_id, gm.apply_status,
      DATE_FORMAT(gm.created_at, '%Y-%m-%d %H:%i') AS apply_time,
      g.destination, g.audit_status, g.status AS group_status,
      COALESCE(u.nickname, '用户') AS user_nickname,
      COALESCE(u.wx_openid, '') AS user_openid
      ${fromSql} ${whereSql}
      ORDER BY gm.created_at DESC, gm.id DESC LIMIT ? OFFSET ?`,
    [...args, Number(pageSize), offset]
  );
  const [[countRow]] = await pool.query(`SELECT COUNT(*) AS total ${fromSql} ${whereSql}`, args);
  res.json({ list: rows, total: Number(countRow.total || 0), page: Number(page), pageSize: Number(pageSize) });
});

app.post('/api/admin/official-group-applications/:id/review', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const requestId = String(req.params.id || '').trim();
  const action = String(req.body.action || '').toLowerCase();
  const remark = String(req.body.remark || '').trim().slice(0, 255);
  if (!['approve', 'reject'].includes(action)) {
    res.status(400).json({ ok: false, message: '无效的审核操作' });
    return;
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [requestRows] = await connection.query(
      `SELECT gm.id, gm.group_id, gm.user_id, gm.apply_status,
        g.destination, g.leader_user_id, g.joined_people, g.max_people, g.status, g.audit_status,
        COALESCE(leader.wx_openid, '') AS leader_openid
        FROM group_members gm
        JOIN \`groups\` g ON g.id = gm.group_id
        JOIN users leader ON leader.id = g.leader_user_id
        WHERE gm.id = ? LIMIT 1 FOR UPDATE`,
      [requestId]
    );
    if (!requestRows.length) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '申请记录不存在' });
      return;
    }
    const row = requestRows[0];
    if (!String(row.leader_openid || '').startsWith('admin_publisher_')) {
      await connection.rollback();
      res.status(403).json({ ok: false, message: '仅可处理官方拼团申请' });
      return;
    }
    if (row.apply_status !== 'pending') {
      await connection.rollback();
      res.status(400).json({ ok: false, message: '该申请已处理' });
      return;
    }

    let nextStatus = row.status;
    if (action === 'approve') {
      if (row.audit_status !== 'approved') {
        await connection.rollback();
        res.status(400).json({ ok: false, message: '拼团未审核通过，无法同意入团' });
        return;
      }
      if (row.status !== '招募中') {
        await connection.rollback();
        res.status(400).json({ ok: false, message: '拼团当前不可加入' });
        return;
      }
      if (row.joined_people >= row.max_people) {
        await connection.rollback();
        res.status(400).json({ ok: false, message: '拼团已满员，无法同意' });
        return;
      }
      const nextJoined = Number(row.joined_people || 0) + 1;
      nextStatus = nextJoined >= Number(row.max_people || 0) ? '成团' : row.status;
      await connection.query('UPDATE group_members SET apply_status = ? WHERE id = ?', ['approved', requestId]);
      await connection.query('UPDATE `groups` SET joined_people = ?, status = ? WHERE id = ?', [nextJoined, nextStatus, row.group_id]);
    } else {
      await connection.query('UPDATE group_members SET apply_status = ? WHERE id = ?', ['rejected', requestId]);
    }

    const [[adminRow]] = await connection.query('SELECT nickname FROM admins WHERE id = ? LIMIT 1', [req.admin.id]);
    const reviewer = adminRow?.nickname || '官方管理员';
    const createdMessage = await pushMessageToUser(connection, {
      userId: row.user_id,
      title: action === 'approve' ? '入团申请已通过' : '入团申请被拒绝',
      content: action === 'approve'
        ? `${reviewer} 已同意你加入官方拼团：${row.destination}`
        : `${reviewer} 拒绝了你加入官方拼团：${row.destination}${remark ? `（${remark}）` : ''}`,
      type: 'group_apply_result',
      category: 'other',
      groupId: row.group_id,
      targetPath: `/pages/group/detail/index?id=${row.group_id}`,
      applicantUserId: row.user_id,
      requestId
    });

    const [updatedRows] = await connection.query(
      'SELECT g.*, COALESCE(u.nickname, ?) AS leader, CASE WHEN COALESCE(u.wx_openid, \'\') LIKE \'admin_publisher_%\' THEN 1 ELSE 0 END AS is_official FROM `groups` g LEFT JOIN users u ON u.id = g.leader_user_id WHERE g.id = ? LIMIT 1',
      ['团长', row.group_id]
    );
    await connection.commit();
    if (createdMessage) {
      broadcast('message_created', createdMessage);
    }
    if (updatedRows.length) {
      broadcast('group_updated', toClientGroup(updatedRows[0]));
    }
    res.json({ ok: true, action, status: nextStatus });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.put('/api/admin/groups/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const destination = String(req.body.destination || '').trim();
  const contact = String(req.body.contact || '').trim().slice(0, 64);
  const date = String(req.body.date || '').trim();
  const departureTime = String(req.body.departureTime || '').trim();
  const expireAt = req.body.expireAt ? String(req.body.expireAt) : '';
  const plan = String(req.body.plan || '').trim();
  const maxPeople = Math.max(2, Number(req.body.maxPeople || 4));
  const images = Array.isArray(req.body.images) ? req.body.images.filter(Boolean) : [];
  if (!destination || !contact || !date || !departureTime || !expireAt || !plan || !images.length) {
    res.status(400).json({ ok: false, message: '请补全拼团信息' });
    return;
  }
  const scheduleCheck = validateGroupSchedule({ date, departureTime, expireAt });
  if (!scheduleCheck.ok) {
    res.status(400).json({ ok: false, message: scheduleCheck.message });
    return;
  }
  const [result] = await pool.query(
    `UPDATE \`groups\` SET destination = ?, contact = ?, travel_date = ?, departure_time = ?, expire_at = ?,
      plan = ?, max_people = ?, images = ?, audit_status = 'approved', audit_remark = '管理员编辑', audited_at = NOW()
      WHERE id = ?`,
    [destination, contact, date, departureTime, expireAt, plan, maxPeople, JSON.stringify(images), id]
  );
  if (!result.affectedRows) {
    res.status(404).json({ ok: false, message: '拼团不存在' });
    return;
  }
  res.json({ ok: true });
});

app.delete('/api/admin/groups/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const connection = await pool.getConnection();
  let result;
  try {
    await connection.beginTransaction();
    const [[exists]] = await connection.query('SELECT id FROM `groups` WHERE id = ? LIMIT 1', [id]);
    if (!exists) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '拼团不存在' });
      return;
    }
    result = await hardDeleteGroup(connection, id);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  if (!result.affectedRows) {
    res.status(404).json({ ok: false, message: '拼团不存在' });
    return;
  }
  res.json({ ok: true });
});

app.put('/api/admin/guides/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const title = String(req.body.title || '').trim();
  const destination = String(req.body.destination || '').trim();
  const route = String(req.body.route || '').trim();
  const summary = String(req.body.summary || '').trim();
  const images = Array.isArray(req.body.images) ? req.body.images.filter(Boolean) : [];
  if (!title || !destination || !route || !summary || !images.length) {
    res.status(400).json({ ok: false, message: '请补全攻略信息' });
    return;
  }
  const [result] = await pool.query(
    `UPDATE guides SET title = ?, destination = ?, route = ?, summary = ?, images = ?,
      audit_status = 'approved', audit_remark = '管理员编辑', audited_at = NOW()
      WHERE id = ?`,
    [title, destination, route, summary, JSON.stringify(images), id]
  );
  if (!result.affectedRows) {
    res.status(404).json({ ok: false, message: '攻略不存在' });
    return;
  }
  res.json({ ok: true });
});

app.delete('/api/admin/guides/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const connection = await pool.getConnection();
  let result;
  try {
    await connection.beginTransaction();
    const [[exists]] = await connection.query('SELECT id FROM guides WHERE id = ? LIMIT 1', [id]);
    if (!exists) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '攻略不存在' });
      return;
    }
    result = await hardDeleteGuide(connection, id);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  if (!result.affectedRows) {
    res.status(404).json({ ok: false, message: '攻略不存在' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/admin/guides/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = req.params.id;
  const [rows] = await pool.query(
    `SELECT g.id, g.author_user_id, g.title, g.destination, g.route, g.summary, g.images, g.likes, g.favorites, g.view_count, g.audit_status, g.audit_remark, g.audited_at, g.created_at,
      COALESCE(u.nickname, '攻略发布者') AS author_nickname
      FROM guides g LEFT JOIN users u ON u.id = g.author_user_id WHERE g.id = ? LIMIT 1`,
    [id]
  );
  if (!rows.length) {
    res.status(404).json({ ok: false, message: '攻略不存在' });
    return;
  }
  res.json(rows[0]);
});

app.post('/api/admin/guides/:id/review', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = req.params.id;
  const action = String(req.body.action || '').toLowerCase();
  const remark = String(req.body.remark || '').trim().slice(0, 255);
  const statusMap = {
    approve: 'approved',
    reject: 'rejected'
  };
  const nextAuditStatus = statusMap[action];
  if (!nextAuditStatus) {
    res.status(400).json({ ok: false, message: '无效审核操作' });
    return;
  }
  if (action === 'reject' && !remark) {
    res.status(400).json({ ok: false, message: '驳回必须填写原因' });
    return;
  }
  const [[currentRow]] = await pool.query('SELECT id, title, author_user_id FROM guides WHERE id = ? LIMIT 1', [id]);
  if (!currentRow) {
    res.status(404).json({ ok: false, message: '攻略不存在' });
    return;
  }
  const [result] = await pool.query(
    'UPDATE guides SET audit_status = ?, audit_remark = ?, audited_at = NOW() WHERE id = ?',
    [nextAuditStatus, remark, id]
  );
  if (result.affectedRows) {
    const summary = action === 'approve'
      ? '你的攻略已审核通过'
      : `你的攻略已被驳回：${remark}`;
    const createdMessage = await pushMessageToUser(pool, {
      userId: currentRow.author_user_id,
      title: action === 'approve' ? '攻略审核通过' : '攻略审核驳回',
      content: `${summary}（${currentRow.title || '攻略'}）`,
      type: 'guide_audit',
      category: 'audit',
      guideId: currentRow.id,
      targetPath: `/pages/guide/detail/index?id=${currentRow.id}`
    });
    if (createdMessage) {
      broadcast('message_created', createdMessage);
    }
  }
  res.json({ ok: true, auditStatus: nextAuditStatus });
});

app.post('/api/admin/groups/publish', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const destination = String(req.body.destination || '').trim();
  const contact = String(req.body.contact || '').trim().slice(0, 64);
  const date = String(req.body.date || '').trim();
  const departureTime = String(req.body.departureTime || '').trim();
  const expireAt = req.body.expireAt ? String(req.body.expireAt) : null;
  const plan = String(req.body.plan || '').trim();
  const maxPeople = Math.max(2, Number(req.body.maxPeople || 4));
  const directImages = Array.isArray(req.body.images) ? req.body.images : [];
  const cacheKeys = Array.isArray(req.body.cacheImageKeys) ? req.body.cacheImageKeys : [];
  if (!destination || !date || !departureTime || !plan || !contact) {
    res.status(400).json({ ok: false, message: '请补全拼团发布信息（含联系方式）' });
    return;
  }
  const scheduleCheck = validateGroupSchedule({ date, departureTime, expireAt });
  if (!scheduleCheck.ok) {
    res.status(400).json({ ok: false, message: scheduleCheck.message });
    return;
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const publisherId = await getAdminPublisherUserId(connection, req.admin);
    const uploadedImages = await flushCacheImagesToOss(cacheKeys);
    const finalImages = Array.from(new Set([...directImages, ...uploadedImages])).filter(Boolean);
    const groupId = uuidv4();
    await connection.query(
      'INSERT INTO `groups` (id, destination, contact, travel_date, departure_time, expire_at, plan, max_people, joined_people, leader_user_id, status, audit_status, images, audit_remark, audited_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())',
      [groupId, destination, contact, date, departureTime, expireAt, plan, maxPeople, 1, publisherId, '招募中', 'approved', JSON.stringify(finalImages), '管理员发布']
    );
    await connection.query('INSERT INTO group_members (id, group_id, user_id, role, apply_status) VALUES (?, ?, ?, ?, ?)', [
      uuidv4(),
      groupId,
      publisherId,
      'leader',
      'approved'
    ]);
    await connection.commit();
    res.json({ ok: true, id: groupId });
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
});

app.post('/api/admin/guides/publish', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const title = String(req.body.title || '').trim();
  const destination = String(req.body.destination || '').trim();
  const route = String(req.body.route || '').trim();
  const summary = String(req.body.summary || '').trim();
  const directImages = Array.isArray(req.body.images) ? req.body.images : [];
  const cacheKeys = Array.isArray(req.body.cacheImageKeys) ? req.body.cacheImageKeys : [];
  if (!title || !destination || !route || !summary) {
    res.status(400).json({ ok: false, message: '请补全攻略发布信息' });
    return;
  }
  const publisherId = await getAdminPublisherUserId(pool, req.admin);
  const uploadedImages = await flushCacheImagesToOss(cacheKeys);
  const finalImages = Array.from(new Set([...directImages, ...uploadedImages])).filter(Boolean);
  const guideId = uuidv4();
  await pool.query(
    'INSERT INTO guides (id, author_user_id, title, destination, route, summary, likes, favorites, audit_status, audit_remark, audited_at, images) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, NOW(), ?)',
    [guideId, publisherId, title, destination, route, summary, 'approved', '管理员发布', JSON.stringify(finalImages)]
  );
  res.json({ ok: true, id: guideId });
});

app.get('/api/admin/notices', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const { page = 1, pageSize = 10, keyword = '' } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = [];
  const args = [];
  if (keyword) {
    where.push('(n.title LIKE ? OR n.content LIKE ?)');
    args.push(`%${keyword}%`, `%${keyword}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT n.id, n.title, n.content,
      DATE_FORMAT(n.created_at, '%Y-%m-%d %H:%i') AS created_at,
      COALESCE(a.nickname, '管理员') AS admin_nickname
      FROM notices n LEFT JOIN admins a ON a.id = n.created_by_admin_id
      ${whereSql} ORDER BY n.created_at DESC, n.id DESC LIMIT ? OFFSET ?`,
    [...args, Number(pageSize), offset]
  );
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total FROM notices n ${whereSql}`, args);
  res.json({
    list: rows,
    total: Number(countRows[0].total || 0),
    page: Number(page),
    pageSize: Number(pageSize)
  });
});

app.post('/api/admin/notices', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const title = String(req.body.title || '').trim().slice(0, 10);
  const content = String(req.body.content || '').trim().slice(0, 50);
  if (!title || !content) {
    res.status(400).json({ ok: false, message: '请填写通知标题和内容' });
    return;
  }
  const noticeId = uuidv4();
  await pool.query(
    'INSERT INTO notices (id, title, content, created_by_admin_id) VALUES (?, ?, ?, ?)',
    [noticeId, title, content, req.admin.id]
  );
  await sendNoticeToAllUsers(pool, { id: noticeId, title, content });
  broadcast('notice_created', { id: noticeId, title, content });
  res.json({ ok: true, id: noticeId });
});

app.delete('/api/admin/notices/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const [result] = await pool.query('DELETE FROM notices WHERE id = ?', [id]);
  if (!result.affectedRows) {
    res.status(404).json({ ok: false, message: '通知不存在' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/admin/ads', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const { page = 1, pageSize = 10, keyword = '' } = req.query;
  const offset = (Number(page) - 1) * Number(pageSize);
  const where = [];
  const args = [];
  if (keyword) {
    where.push('(a.title LIKE ? OR a.content LIKE ?)');
    args.push(`%${keyword}%`, `%${keyword}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT a.id, a.title, a.content, a.image,
      DATE_FORMAT(a.created_at, '%Y-%m-%d %H:%i') AS created_at,
      COALESCE(ad.nickname, '管理员') AS admin_nickname
      FROM ads a LEFT JOIN admins ad ON ad.id = a.created_by_admin_id
      ${whereSql} ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`,
    [...args, Number(pageSize), offset]
  );
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total FROM ads a ${whereSql}`, args);
  res.json({
    list: rows,
    total: Number(countRows[0].total || 0),
    page: Number(page),
    pageSize: Number(pageSize)
  });
});

app.post('/api/admin/ads', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const title = String(req.body.title || '').trim().slice(0, 10);
  const content = String(req.body.content || '').trim().slice(0, 50);
  const image = String(req.body.image || '').trim();
  const cacheKeys = Array.isArray(req.body.cacheImageKeys) ? req.body.cacheImageKeys : [];
  const uploadedImages = await flushCacheImagesToOss(cacheKeys);
  const finalImage = uploadedImages[0] || image;
  if (!title || !content || !finalImage) {
    res.status(400).json({ ok: false, message: '请填写广告标题、内容并上传图片' });
    return;
  }
  const [existingRows] = await pool.query('SELECT id, title FROM ads ORDER BY created_at DESC, id DESC LIMIT 1');
  if (existingRows.length) {
    res.status(409).json({
      ok: false,
      code: 'AD_ALREADY_EXISTS',
      message: '当前已有广告，请先删除后再发布',
      existingAd: {
        id: existingRows[0].id,
        title: existingRows[0].title || ''
      }
    });
    return;
  }
  const adId = uuidv4();
  await pool.query(
    'INSERT INTO ads (id, title, content, image, created_by_admin_id) VALUES (?, ?, ?, ?, ?)',
    [adId, title, content, finalImage, req.admin.id]
  );
  res.json({ ok: true, id: adId });
});

app.delete('/api/admin/ads/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const connection = await pool.getConnection();
  let result;
  try {
    result = await hardDeleteAd(connection, id);
  } finally {
    connection.release();
  }
  if (!result.affectedRows) {
    res.status(404).json({ ok: false, message: '广告不存在' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/records', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const userId = req.userId;
  const [[groupPublishedAll]] = await pool.query("SELECT COUNT(*) AS count FROM `groups` WHERE leader_user_id = ? AND audit_status <> 'deleted'", [userId]);
  const [[groupPublishedApproved]] = await pool.query('SELECT COUNT(*) AS count FROM `groups` WHERE leader_user_id = ? AND audit_status = ?', [userId, 'approved']);
  const [[groupPublishedRejected]] = await pool.query('SELECT COUNT(*) AS count FROM `groups` WHERE leader_user_id = ? AND audit_status = ?', [userId, 'rejected']);
  const [[groupJoined]] = await pool.query('SELECT COUNT(*) AS count FROM group_members WHERE user_id = ? AND apply_status = ?', [userId, 'approved']);
  const [[guidePublishedAll]] = await pool.query("SELECT COUNT(*) AS count FROM guides WHERE author_user_id = ? AND audit_status <> 'deleted'", [userId]);
  const [[guidePublishedApproved]] = await pool.query('SELECT COUNT(*) AS count FROM guides WHERE author_user_id = ? AND audit_status = ?', [userId, 'approved']);
  const [[guidePublishedRejected]] = await pool.query('SELECT COUNT(*) AS count FROM guides WHERE author_user_id = ? AND audit_status = ?', [userId, 'rejected']);
  const [[guideFavorited]] = await pool.query('SELECT COUNT(*) AS count FROM guide_favorites WHERE user_id = ?', [userId]);
  const [[guideLiked]] = await pool.query('SELECT COUNT(*) AS count FROM guide_likes WHERE user_id = ?', [userId]);
  res.json({
    groupPublished: groupPublishedAll.count,
    groupPublishedApproved: groupPublishedApproved.count,
    groupPublishedRejected: groupPublishedRejected.count,
    groupJoined: groupJoined.count,
    guidePublished: guidePublishedAll.count,
    guidePublishedApproved: guidePublishedApproved.count,
    guidePublishedRejected: guidePublishedRejected.count,
    guideFavorited: guideFavorited.count,
    guideLiked: guideLiked.count
  });
});

app.get('/api/mine/groups', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const userId = String(req.userId);
  const auditStatus = String(req.query.auditStatus || '').trim();
  const page = Math.max(Number(req.query.page || 1), 1);
  const pageSize = Math.min(Math.max(Number(req.query.pageSize || 10), 1), 50);
  const offset = (page - 1) * pageSize;
  const where = ['g.leader_user_id = ?', "g.audit_status <> 'deleted'"];
  const args = [userId];
  if (auditStatus) {
    where.push('g.audit_status = ?');
    args.push(auditStatus);
  }
  const whereSql = where.join(' AND ');
  const fromSql = 'FROM `groups` g';
  const [rows] = await pool.query(
    `SELECT
      g.id,
      g.destination,
      g.travel_date,
      g.departure_time,
      g.plan,
      g.max_people,
      g.joined_people,
      g.status,
      g.audit_status,
      g.audit_remark,
      g.images,
      g.created_at
    ${fromSql}
    WHERE ${whereSql}
    ORDER BY g.created_at DESC, g.id DESC
    LIMIT ? OFFSET ?`,
    [...args, pageSize, offset]
  );
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${fromSql} WHERE ${whereSql}`, args);
  const total = Number((countRows[0] && countRows[0].total) || 0);
  const list = rows.map((item) => ({
    id: String(item.id),
    destination: item.destination,
    date: formatDate(item.travel_date),
    createdAt: item.created_at ? formatDateTimeMinute(item.created_at) : '',
    departureTime: item.departure_time || '',
    plan: item.plan || '',
    maxPeople: Number(item.max_people || 0),
    joined: Number(item.joined_people || 0),
    status: item.status || '',
    auditStatus: item.audit_status || 'pending',
    auditStatusText: auditStatusLabel(item.audit_status),
    auditRemark: item.audit_remark || '',
    images: parseJsonArray(item.images)
  }));
  res.json({
    list,
    page,
    pageSize,
    total,
    hasMore: offset + pageSize < total
  });
});

app.get('/api/mine/groups/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const [[row]] = await pool.query(
    `SELECT id, destination, contact, travel_date, departure_time, expire_at, plan, max_people, joined_people, status,
      audit_status, audit_remark, images, created_at
      FROM \`groups\` WHERE id = ? AND leader_user_id = ? LIMIT 1`,
    [id, req.userId]
  );
  if (!row) {
    res.status(404).json({ ok: false, message: '拼团不存在' });
    return;
  }
  res.json({
    id: String(row.id),
    destination: row.destination || '',
    contact: row.contact || '',
    date: formatDate(row.travel_date),
    departureTime: row.departure_time || '',
    expireAt: row.expire_at ? formatDateTime(row.expire_at) : '',
    plan: row.plan || '',
    maxPeople: Number(row.max_people || 4),
    images: parseJsonArray(row.images),
    createdAt: row.created_at ? formatDateTimeMinute(row.created_at) : ''
  });
});

app.put('/api/groups/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const destination = String(req.body.destination || '').trim();
  const contact = String(req.body.contact || '').trim().slice(0, 64);
  const date = String(req.body.date || '').trim();
  const departureTime = String(req.body.departureTime || '').trim();
  const expireAt = req.body.expireAt ? String(req.body.expireAt) : '';
  const plan = String(req.body.plan || '').trim();
  const maxPeople = Math.max(2, Number(req.body.maxPeople || 4));
  const images = Array.isArray(req.body.images) ? req.body.images.filter(Boolean) : [];
  if (!destination || !contact || !date || !departureTime || !expireAt || !plan || !images.length) {
    res.status(400).json({ ok: false, message: '请补全拼团信息' });
    return;
  }
  const scheduleCheck = validateGroupSchedule({ date, departureTime, expireAt });
  if (!scheduleCheck.ok) {
    res.status(400).json({ ok: false, message: scheduleCheck.message });
    return;
  }
  const [result] = await pool.query(
    `UPDATE \`groups\` SET destination = ?, contact = ?, travel_date = ?, departure_time = ?, expire_at = ?,
      plan = ?, max_people = ?, images = ?, audit_status = 'pending', audit_remark = '编辑后待审核', audited_at = NULL
      WHERE id = ? AND leader_user_id = ?`,
    [destination, contact, date, departureTime, expireAt, plan, maxPeople, JSON.stringify(images), id, req.userId]
  );
  if (!result.affectedRows) {
    res.status(404).json({ ok: false, message: '拼团不存在或无权限编辑' });
    return;
  }
  res.json({ ok: true });
});

app.delete('/api/groups/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const connection = await pool.getConnection();
  let result;
  let createdMessages = [];
  try {
    await connection.beginTransaction();
    const [[group]] = await connection.query(
      'SELECT id, destination, leader_user_id, status, joined_people FROM `groups` WHERE id = ? AND leader_user_id = ? LIMIT 1 FOR UPDATE',
      [id, req.userId]
    );
    if (!group) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '拼团不存在或无权限删除' });
      return;
    }

    const status = String(group.status || '').trim();
    if (status === '已截止') {
      const [memberRows] = await connection.query(
        `SELECT user_id
          FROM group_members
          WHERE group_id = ? AND apply_status = 'approved' AND role <> 'leader'
          ORDER BY id ASC`,
        [id]
      );
      if (memberRows.length) {
        const nextLeaderUserId = String(memberRows[0].user_id || '').trim();
        await connection.query('UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?', ['leader', id, nextLeaderUserId]);
        await connection.query('DELETE FROM group_members WHERE group_id = ? AND user_id = ? AND role = ?', [id, req.userId, 'leader']);
        const nextJoined = Math.max(Number(group.joined_people || 1) - 1, 1);
        result = await connection.query('UPDATE `groups` SET leader_user_id = ?, joined_people = ? WHERE id = ?', [nextLeaderUserId, nextJoined, id]);
        result = result[0];
      } else {
        result = await hardDeleteGroup(connection, id);
      }
    } else {
      const [memberRows] = await connection.query(
        `SELECT user_id
          FROM group_members
          WHERE group_id = ? AND apply_status = 'approved' AND role <> 'leader'`,
        [id]
      );
      const destination = String(group.destination || '').trim() || '该拼团';
      for (const row of memberRows) {
        const memberUserId = String(row.user_id || '').trim();
        if (!memberUserId) continue;
        const createdMessage = await pushMessageToUser(connection, {
          userId: memberUserId,
          title: '拼团已解散',
          content: `团主已删除拼团，${destination} 已解散。`,
          type: 'group_dismissed',
          category: 'other',
          groupId: null,
          targetPath: '',
          applicantUserId: req.userId
        });
        if (createdMessage) {
          createdMessages.push(createdMessage);
        }
      }
      result = await hardDeleteGroup(connection, id);
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  if (!result.affectedRows) {
    res.status(404).json({ ok: false, message: '拼团不存在或无权限删除' });
    return;
  }
  createdMessages.forEach((item) => {
    broadcast('message_created', item);
  });
  res.json({ ok: true });
});

app.get('/api/mine/guides', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const userId = String(req.userId);
  const auditStatus = String(req.query.auditStatus || '').trim();
  const page = Math.max(Number(req.query.page || 1), 1);
  const pageSize = Math.min(Math.max(Number(req.query.pageSize || 10), 1), 50);
  const offset = (page - 1) * pageSize;
  const where = ['g.author_user_id = ?', "g.audit_status <> 'deleted'"];
  const args = [userId];
  if (auditStatus) {
    where.push('g.audit_status = ?');
    args.push(auditStatus);
  }
  const whereSql = where.join(' AND ');
  const fromSql = 'FROM guides g';
  const [rows] = await pool.query(
    `SELECT
      g.id,
      g.title,
      g.destination,
      g.summary,
      g.likes,
      g.favorites,
      g.audit_status,
      g.audit_remark,
      g.images,
      g.created_at
    ${fromSql}
    WHERE ${whereSql}
    ORDER BY g.created_at DESC, g.id DESC
    LIMIT ? OFFSET ?`,
    [...args, pageSize, offset]
  );
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${fromSql} WHERE ${whereSql}`, args);
  const total = Number((countRows[0] && countRows[0].total) || 0);
  const list = rows.map((item) => ({
    id: String(item.id),
    title: item.title || '',
    destination: item.destination || '',
    createdAt: item.created_at ? formatDateTimeMinute(item.created_at) : '',
    summary: item.summary || '',
    likes: Number(item.likes || 0),
    favorites: Number(item.favorites || 0),
    auditStatus: item.audit_status || 'pending',
    auditStatusText: auditStatusLabel(item.audit_status),
    auditRemark: item.audit_remark || '',
    images: parseJsonArray(item.images)
  }));
  res.json({
    list,
    page,
    pageSize,
    total,
    hasMore: offset + pageSize < total
  });
});

app.get('/api/mine/favorite-guides', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const page = Math.max(Number(req.query.page || 1), 1);
  const pageSize = Math.min(Math.max(Number(req.query.pageSize || 10), 1), 50);
  const offset = (page - 1) * pageSize;
  const fromSql = `
      FROM guide_favorites gf
      JOIN guides g ON g.id = gf.guide_id
      LEFT JOIN users u ON u.id = g.author_user_id
      WHERE gf.user_id = ? AND g.audit_status = 'approved'`;
  const args = [req.userId];
  const [rows] = await pool.query(
    `SELECT g.id, g.title, g.destination, g.summary, g.likes, g.favorites, g.images,
      COALESCE(u.nickname, '攻略发布者') AS author_name,
      DATE_FORMAT(gf.created_at, '%Y-%m-%d %H:%i') AS favorited_at,
      DATE_FORMAT(g.created_at, '%Y-%m-%d %H:%i') AS created_at
      ${fromSql}
      ORDER BY gf.created_at DESC, gf.id DESC
      LIMIT ? OFFSET ?`,
    [...args, pageSize, offset]
  );
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${fromSql}`, args);
  const total = Number((countRows[0] && countRows[0].total) || 0);
  const list = rows.map((item) => ({
    id: String(item.id),
    title: item.title || '',
    destination: item.destination || '',
    summary: item.summary || '',
    likes: Number(item.likes || 0),
    favorites: Number(item.favorites || 0),
    authorName: item.author_name || '攻略发布者',
    createdAt: item.created_at || '',
    favoritedAt: item.favorited_at || '',
    images: parseJsonArray(item.images)
  }));
  res.json({
    list,
    page,
    pageSize,
    total,
    hasMore: offset + pageSize < total
  });
});

app.get('/api/mine/joined-groups', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const page = Math.max(Number(req.query.page || 1), 1);
  const pageSize = Math.min(Math.max(Number(req.query.pageSize || 10), 1), 50);
  const offset = (page - 1) * pageSize;
  const status = String(req.query.status || '').trim();
  const where = [
    'gm.user_id = ?',
    "gm.apply_status = 'approved'",
    "gm.role <> 'leader'",
    "g.audit_status = 'approved'"
  ];
  const args = [req.userId];
  if (status) {
    where.push('g.status = ?');
    args.push(status);
  }
  const whereSql = where.join(' AND ');
  const fromSql = `
      FROM group_members gm
      JOIN \`groups\` g ON g.id = gm.group_id
      LEFT JOIN users u ON u.id = g.leader_user_id
      WHERE ${whereSql}`;
  const [rows] = await pool.query(
    `SELECT g.id, g.destination, g.travel_date, g.departure_time, g.expire_at, g.plan,
      g.max_people, g.joined_people, g.status,
      COALESCE(u.nickname, '团长') AS leader_name,
      DATE_FORMAT(gm.created_at, '%Y-%m-%d %H:%i') AS joined_at,
      DATE_FORMAT(g.created_at, '%Y-%m-%d %H:%i') AS created_at
      ${fromSql}
      ORDER BY gm.created_at DESC, gm.id DESC
      LIMIT ? OFFSET ?`,
    [...args, pageSize, offset]
  );
  const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${fromSql}`, args);
  const total = Number((countRows[0] && countRows[0].total) || 0);
  const list = rows.map((item) => ({
    id: String(item.id),
    destination: item.destination || '',
    date: formatDate(item.travel_date),
    departureTime: item.departure_time || '',
    expireAt: item.expire_at ? formatDateTime(item.expire_at) : '',
    plan: item.plan || '',
    maxPeople: Number(item.max_people || 0),
    joined: Number(item.joined_people || 0),
    status: item.status || '',
    leaderName: item.leader_name || '团长',
    createdAt: item.created_at || '',
    joinedAt: item.joined_at || '',
    canQuit: String(item.status || '') === '招募中'
  }));
  res.json({
    list,
    page,
    pageSize,
    total,
    hasMore: offset + pageSize < total
  });
});

app.get('/api/mine/guides/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const [[row]] = await pool.query(
    `SELECT id, title, destination, route, summary, images, created_at
      FROM guides WHERE id = ? AND author_user_id = ? LIMIT 1`,
    [id, req.userId]
  );
  if (!row) {
    res.status(404).json({ ok: false, message: '攻略不存在' });
    return;
  }
  res.json({
    id: String(row.id),
    title: row.title || '',
    destination: row.destination || '',
    route: row.route || '',
    summary: row.summary || '',
    images: parseJsonArray(row.images),
    createdAt: row.created_at ? formatDateTimeMinute(row.created_at) : ''
  });
});

app.put('/api/guides/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const title = String(req.body.title || '').trim();
  const destination = String(req.body.destination || '').trim();
  const route = String(req.body.route || '').trim();
  const summary = String(req.body.summary || '').trim();
  const images = Array.isArray(req.body.images) ? req.body.images.filter(Boolean) : [];
  if (!title || !destination || !route || !summary || !images.length) {
    res.status(400).json({ ok: false, message: '请补全攻略信息' });
    return;
  }
  const [result] = await pool.query(
    `UPDATE guides SET title = ?, destination = ?, route = ?, summary = ?, images = ?,
      audit_status = 'pending', audit_remark = '编辑后待审核', audited_at = NULL
      WHERE id = ? AND author_user_id = ?`,
    [title, destination, route, summary, JSON.stringify(images), id, req.userId]
  );
  if (!result.affectedRows) {
    res.status(404).json({ ok: false, message: '攻略不存在或无权限编辑' });
    return;
  }
  res.json({ ok: true });
});

app.delete('/api/guides/:id', async (req, res) => {
  const pool = requirePool(res);
  if (!pool) return;
  const id = String(req.params.id || '').trim();
  const connection = await pool.getConnection();
  let result;
  try {
    await connection.beginTransaction();
    const [[exists]] = await connection.query('SELECT id FROM guides WHERE id = ? AND author_user_id = ? LIMIT 1', [id, req.userId]);
    if (!exists) {
      await connection.rollback();
      res.status(404).json({ ok: false, message: '攻略不存在或无权限删除' });
      return;
    }
    result = await hardDeleteGuide(connection, id);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  if (!result.affectedRows) {
    res.status(404).json({ ok: false, message: '攻略不存在或无权限删除' });
    return;
  }
  res.json({ ok: true });
});

const webDistPath = path.join(__dirname, 'web', 'dist');
const miniappStaticPath = path.join(__dirname, '..', 'daxueslvyou', 'static');
const webStaticPath = path.join(__dirname, 'web', 'src', 'static');
app.use('/static', express.static(miniappStaticPath));
app.use('/static', express.static(webStaticPath));
app.use(express.static(webDistPath));
app.get('*', (req, res) => {
  res.sendFile(path.join(webDistPath, 'index.html'));
});

async function start() {
  if (!useMySQL) {
    console.error('USE_MYSQL must be set to true before starting the server.');
    process.exit(1);
  }
  try {
    await initMySQL({
      host: process.env.MYSQL_HOST,
      port: process.env.MYSQL_PORT,
      user: process.env.MYSQL_USER,
      password: process.env.MYSQL_PASSWORD,
      database: process.env.MYSQL_DATABASE
    });
    await ensureUserColumns(getPool());
    await ensureGuideColumns(getPool());
    await ensureGroupContactColumn(getPool());
    await ensureGroupStatusEnum(getPool());
    await ensureVisitColumns(getPool());
    await ensureMessageColumns(getPool());
    await ensureAuditColumns(getPool());
    await ensureAdminTable(getPool());
    await ensureNoticeTable(getPool());
    await ensureAdTable(getPool());
    await importDistrictsSqlIfNeeded(getPool());
    console.log('MySQL已连接.');
  } catch (error) {
    console.error('MySQL连接失败:', error.message);
    process.exit(1);
  }

  const server = app.listen(port, () => {
    console.log(`服务器运行在 http://localhost:${port} Ctrl+单击 前往` );
  });

  wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ event: 'connected', time: Date.now() }));
  });
}

start();
