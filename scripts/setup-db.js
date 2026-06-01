const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const dotenv = require('dotenv');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');

dotenv.config();

const schemaPath = path.join(__dirname, '..', 'db', 'schema.sql');
const districtsPath = path.join(__dirname, '..', 'db', 'districts.sql');


function toBoolean(value, defaultValue = false) {
  if (value === undefined || value === null || value === '') return defaultValue;
  const text = String(value).trim().toLowerCase();
  return ['1', 'true', 'yes', 'y', 'on'].includes(text);
}

const shouldSeedData = toBoolean(process.env.INSERT_SEED_DATA, false);

function hashPassword(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

const dbConfig = {
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: Number(process.env.MYSQL_PORT || 3306),
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
  database: process.env.MYSQL_DATABASE || 'lvyou'
};

async function ensureAdminAccount() {
  const pool = mysql.createPool({
    ...dbConfig,
    waitForConnections: true,
    connectionLimit: 2,
    queueLimit: 0
  });
  try {
    const [[adminRow]] = await pool.query('SELECT id FROM admins WHERE username = ? LIMIT 1', ['admin']);
    if (!adminRow) {
      await pool.query(
        'INSERT INTO admins (id, username, password_hash, nickname) VALUES (?, ?, ?, ?)',
        [uuidv4(), 'admin', hashPassword('admin123456'), '系统管理员']
      );
      console.log('Default admin account created.');
    }
  } finally {
    await pool.end();
  }
}

async function applySchema() {
  const schemaSql = fs.readFileSync(schemaPath, 'utf-8');
  const districtsSql = fs.existsSync(districtsPath) ? fs.readFileSync(districtsPath, 'utf-8') : '';
  const connection = await mysql.createConnection({
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    multipleStatements: true
  });
  await connection.query(schemaSql);
  if (districtsSql) {
    await connection.query(districtsSql);
  }
  await connection.end();
}

async function seedData() {
  const pool = mysql.createPool({
    ...dbConfig,
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 0
  });

  try {
    await pool.query('DELETE FROM guide_favorites');
    await pool.query('DELETE FROM guide_likes');
    await pool.query('DELETE FROM group_members');
    await pool.query('DELETE FROM messages');
    await pool.query('DELETE FROM ads');
    await pool.query('DELETE FROM notices');
    await pool.query('DELETE FROM `groups`');
    await pool.query('DELETE FROM guides');
    await pool.query('DELETE FROM users');

    // const normalUserId = uuidv4();
    // await pool.query(
    //   'INSERT INTO users (id, wx_openid, nickname, avatar, school) VALUES (?, ?, ?, ?, ?)',
    //   [normalUserId, seedOpenId, '普通用户', '', '']
    // );

    const seedUserId = uuidv4();
    await pool.query(
      'INSERT INTO users (id, wx_openid, nickname, avatar, school) VALUES (?, ?, ?, ?, ?)',
      [seedUserId, 'admin_publisher_1', '官方', '/static/app_icon.png', '平台官方']
    );

    const groups = [
      {
        destination: '广东省 广州市',
        contact: '微信 admin_group_01',
        travelDate: '2026-04-10',
        departureTime: '09:00',
        expireAt: '2026-04-08 08:30',
        plan: '测试拼团1：广州城市慢游，地铁+步行路线。',
        maxPeople: 5,
        joinedPeople: 1,
        status: '招募中',
        image: '/static/test-1.jpg'
      },
      {
        destination: '广东省 珠海市',
        contact: '微信 admin_group_02',
        travelDate: '2026-04-18',
        departureTime: '08:30',
        expireAt: '2026-04-16 08:00',
        plan: '测试拼团2：情侣路+日月贝拍照打卡。',
        maxPeople: 4,
        joinedPeople: 1,
        status: '招募中',
        image: '/static/test-2.jpg'
      },
      {
        destination: '湖南省 长沙市',
        contact: '微信 admin_group_03',
        travelDate: '2026-05-02',
        departureTime: '07:30',
        expireAt: '2026-04-30 07:00',
        plan: '测试拼团3：岳麓山+橘子洲一日路线。',
        maxPeople: 6,
        joinedPeople: 1,
        status: '招募中',
        image: '/static/test-3.jpg'
      },
      {
        destination: '浙江省 杭州市',
        contact: '微信 admin_group_04',
        travelDate: '2026-05-16',
        departureTime: '08:00',
        expireAt: '2026-05-14 07:30',
        plan: '测试拼团4：西湖环线+河坊街夜游。',
        maxPeople: 5,
        joinedPeople: 1,
        status: '招募中',
        image: '/static/test-4.jpg'
      },
      {
        destination: '四川省 成都市',
        contact: '微信 admin_group_05',
        travelDate: '2026-06-01',
        departureTime: '09:30',
        expireAt: '2026-05-30 09:00',
        plan: '测试拼团5：宽窄巷子+锦里美食路线。',
        maxPeople: 5,
        joinedPeople: 1,
        status: '招募中',
        image: '/static/test-5.jpg'
      }
    ];

    for (const group of groups) {
      const groupId = uuidv4();
      await pool.query(
        'INSERT INTO `groups` (id, destination, contact, travel_date, departure_time, expire_at, plan, max_people, joined_people, leader_user_id, status, audit_status, images) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          groupId,
          group.destination,
          group.contact,
          group.travelDate,
          group.departureTime,
          group.expireAt,
          group.plan,
          group.maxPeople,
          group.joinedPeople,
          seedUserId,
          group.status,
          'approved',
          JSON.stringify([group.image])
        ]
      );
      await pool.query('INSERT INTO group_members (id, group_id, user_id, role, apply_status) VALUES (?, ?, ?, ?, ?)', [
        uuidv4(),
        groupId,
        seedUserId,
        'leader',
        'approved'
      ]);
    }

    const guides = [
      {
        title: '测试攻略1：广州一日轻松游',
        destination: '广东省 广州市',
        route: '陈家祠 -> 永庆坊 -> 北京路',
        summary: '步行友好路线，预算友好，适合学生周末打卡。',
        likes: 8,
        favorites: 5,
        image: '/static/test-1.jpg'
      },
      {
        title: '测试攻略2：珠海拍照机位合集',
        destination: '广东省 珠海市',
        route: '日月贝 -> 情侣路 -> 城市阳台',
        summary: '包含日落机位与避坑提醒，路线紧凑。',
        likes: 9,
        favorites: 6,
        image: '/static/test-2.jpg'
      },
      {
        title: '测试攻略3：长沙夜市路线',
        destination: '湖南省 长沙市',
        route: '黄兴路步行街 -> 坡子街 -> 太平老街',
        summary: '晚间路线+人均预算，吃喝不踩雷。',
        likes: 7,
        favorites: 4,
        image: '/static/test-3.jpg'
      },
      {
        title: '测试攻略4：杭州西湖环线',
        destination: '浙江省 杭州市',
        route: '断桥 -> 白堤 -> 苏堤 -> 雷峰塔',
        summary: '西湖经典环线，步行与公交结合。',
        likes: 11,
        favorites: 7,
        image: '/static/test-4.jpg'
      },
      {
        title: '测试攻略5：成都老城美食地图',
        destination: '四川省 成都市',
        route: '宽窄巷子 -> 奎星楼 -> 锦里',
        summary: '老城漫游+川味小吃路线，适合第一次来成都。',
        likes: 10,
        favorites: 6,
        image: '/static/test-5.jpg'
      }
    ];

    for (const guide of guides) {
      const guideId = uuidv4();
      await pool.query(
        'INSERT INTO guides (id, author_user_id, title, destination, route, summary, likes, favorites, audit_status, images) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          guideId,
          seedUserId,
          guide.title,
          guide.destination,
          guide.route,
          guide.summary,
          guide.likes,
          guide.favorites,
          'approved',
          JSON.stringify([guide.image])
        ]
      );
    }

    const noticeId = uuidv4();
    await pool.query('INSERT INTO notices (id, title, content, created_by_admin_id) VALUES (?, ?, ?, ?)', [
      noticeId,
      '系统通知',
      '欢迎使用大学生旅游。',
      null
    ]);

    await pool.query('INSERT INTO ads (id, title, content, image, created_by_admin_id) VALUES (?, ?, ?, ?, ?)', [
      uuidv4(),
      '春游福利',
      '新用户首发内容可获首页推荐。',
      '/static/test-1.jpg',
      null
    ]);

    await pool.query('INSERT INTO messages (id, user_id, title, content, type, category, target_path, is_read) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      uuidv4(),
      seedUserId,
      '测试数据初始化完成',
      '已生成 5 条拼团与 5 条攻略测试数据。',
      'system',
      'system',
      '',
      0
    ]);
  } finally {
    await pool.end();
  }
}

async function main() {
  try {
    console.log('设置数据库模式...');
    await applySchema();
    console.log('确保管理员账户存在...');
    await ensureAdminAccount();
    if (shouldSeedData) {
      console.log('正在生成测试数据...');
      await seedData();
    } else {
      console.log('跳过生成测试数据 (INSERT_SEED_DATA=false)。');
    }
    console.log('数据库设置完成。');
  } catch (error) {
    console.error('数据库设置失败:', error);
    process.exit(1);
  }
}

main();
