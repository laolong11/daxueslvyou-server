CREATE DATABASE IF NOT EXISTS lvyou DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
USE lvyou;

DROP TABLE IF EXISTS guide_favorites;
DROP TABLE IF EXISTS guide_likes;
DROP TABLE IF EXISTS group_members;
DROP TABLE IF EXISTS ads;
DROP TABLE IF EXISTS notices;
DROP TABLE IF EXISTS messages;
DROP TABLE IF EXISTS `groups`;
DROP TABLE IF EXISTS guides;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS admins;

CREATE TABLE IF NOT EXISTS users (
  id CHAR(36) PRIMARY KEY,
  wx_openid VARCHAR(64) DEFAULT NULL,
  wx_unionid VARCHAR(64) DEFAULT NULL,
  nickname VARCHAR(64) NOT NULL,
  avatar VARCHAR(255) DEFAULT '',
  school TEXT,

  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_users_wx_openid (wx_openid),
  INDEX idx_users_wx_unionid (wx_unionid)
);

CREATE TABLE IF NOT EXISTS `groups` (
  id CHAR(36) PRIMARY KEY,
  destination VARCHAR(128) NOT NULL,
  contact VARCHAR(64) DEFAULT '',
  travel_date DATE NOT NULL,
  departure_time VARCHAR(16) DEFAULT '',
  expire_at DATETIME DEFAULT NULL,
  plan TEXT NOT NULL,
  max_people INT NOT NULL,
  joined_people INT NOT NULL DEFAULT 1,
  view_count BIGINT NOT NULL DEFAULT 0,
  leader_user_id CHAR(36),
  status ENUM('招募中', '成团', '已截止') DEFAULT '招募中',
  audit_status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  audit_remark VARCHAR(255) DEFAULT '',
  audited_at DATETIME DEFAULT NULL,
  images TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_groups_destination (destination),
  INDEX idx_groups_view_count (view_count),
  INDEX idx_groups_status (status),
  INDEX idx_groups_audit_status (audit_status)
);

CREATE TABLE IF NOT EXISTS group_members (
  id CHAR(36) PRIMARY KEY,
  group_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  role ENUM('leader', 'member') DEFAULT 'member',
  apply_status ENUM('pending', 'approved', 'rejected') DEFAULT 'approved',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_group_members_group_user (group_id, user_id),
  INDEX idx_group_members_group (group_id),
  INDEX idx_group_members_user (user_id)
);

CREATE TABLE IF NOT EXISTS guides (
  id CHAR(36) PRIMARY KEY,
  author_user_id CHAR(36),
  title VARCHAR(200) NOT NULL,
  destination VARCHAR(128) NOT NULL,
  route TEXT NOT NULL,
  summary TEXT NOT NULL,
  images TEXT,
  view_count BIGINT NOT NULL DEFAULT 0,
  likes INT NOT NULL DEFAULT 0,
  favorites INT NOT NULL DEFAULT 0,
  audit_status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  audit_remark VARCHAR(255) DEFAULT '',
  audited_at DATETIME DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_guides_author_user (author_user_id),
  INDEX idx_guides_view_count (view_count),
  INDEX idx_guides_destination (destination),
  INDEX idx_guides_audit_status (audit_status)
);

CREATE TABLE IF NOT EXISTS admins (
  id CHAR(36) PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  password_hash VARCHAR(128) NOT NULL,
  nickname VARCHAR(64) NOT NULL DEFAULT '管理员',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS guide_likes (
  id CHAR(36) PRIMARY KEY,
  guide_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_guide_user_like (guide_id, user_id)
);

CREATE TABLE IF NOT EXISTS guide_favorites (
  id CHAR(36) PRIMARY KEY,
  guide_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_guide_user_fav (guide_id, user_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  title VARCHAR(128) NOT NULL,
  content TEXT NOT NULL,
  type VARCHAR(32) DEFAULT 'system',
  category VARCHAR(32) DEFAULT 'other',
  group_id CHAR(36) DEFAULT NULL,
  guide_id CHAR(36) DEFAULT NULL,
  target_path VARCHAR(255) DEFAULT '',
  applicant_user_id CHAR(36) DEFAULT NULL,
  request_id CHAR(36) DEFAULT NULL,
  is_read TINYINT(1) DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_messages_user_category (user_id, category),
  INDEX idx_messages_request (request_id),
  INDEX idx_messages_user_read (user_id, is_read)
);

CREATE TABLE IF NOT EXISTS notices (
  id CHAR(36) PRIMARY KEY,
  title VARCHAR(10) NOT NULL,
  content VARCHAR(50) NOT NULL,
  created_by_admin_id CHAR(36) DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_notices_created (created_at)
);

CREATE TABLE IF NOT EXISTS ads (
  id CHAR(36) PRIMARY KEY,
  title VARCHAR(10) NOT NULL,
  content VARCHAR(50) NOT NULL,
  image VARCHAR(255) NOT NULL,
  created_by_admin_id CHAR(36) DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_ads_created (created_at)
);
