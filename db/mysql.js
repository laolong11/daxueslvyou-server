const mysql = require('mysql2/promise');

let pool;

async function initMySQL(config) {
  pool = mysql.createPool({
    host: config.host,
    port: Number(config.port || 3306),
    user: config.user,
    password: config.password,
    database: config.database,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    charset: 'utf8mb4'
  });

  await pool.query('SELECT 1');
  return pool;
}

function getPool() {
  return pool;
}

module.exports = {
  initMySQL,
  getPool
};
