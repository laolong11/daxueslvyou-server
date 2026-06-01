# 旅游 - Server

项目目录: 后端服务，用于旅游相关数据和 API。

概览
- 入口: `index.js`
- 数据库脚本: `db/schema.sql`, `db/districts.sql`, `scripts/setup-db.js`
- 数据访问: `db/mysql.js`
- 前端目录: `web/`（独立前端项目）

快速开始
1. 安装依赖

```bash
npm install
```

2. 准备环境变量
在项目根目录创建 `.env`，示例内容：

```
PORT=3000
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=yourpassword
DB_NAME=yourdbname
```

3. 初始化数据库

```bash
node scripts/setup-db.js
```

4. 启动服务

```bash
node index.js
```

前端页面

```bash
cd web
npm install
npm run dev
```

如需帮助请提 issue 或联系维护者。
