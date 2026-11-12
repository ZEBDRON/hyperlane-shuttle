-- Add the authentication tables required by password and phone-code login.
-- Apply explicitly to the selected HyperCore database. Existing tables and users are preserved.

CREATE TABLE IF NOT EXISTS `hyper_core_auth_accounts` (
  `user_id` int(11) NOT NULL,
  `revision` binary(16) NOT NULL,
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `hyper_core_auth_challenges` (
  `user_id` int(11) NOT NULL,
  `channel` enum('email','phone') NOT NULL,
  `id` binary(16) NOT NULL,
  `proof` binary(32) NOT NULL,
  `contact_hash` binary(32) NOT NULL,
  `session_hash` binary(32) NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `remaining` smallint(5) unsigned NOT NULL,
  PRIMARY KEY (`user_id`,`channel`),
  UNIQUE KEY `id` (`id`),
  KEY `expires_at` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS `hyper_core_auth_limits` (
  `scope_hash` binary(32) NOT NULL,
  `attempts` smallint(5) unsigned NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  PRIMARY KEY (`scope_hash`),
  KEY `expires_at` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
