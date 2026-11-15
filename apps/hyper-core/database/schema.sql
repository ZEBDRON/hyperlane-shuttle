-- HyperCore schema for an empty MariaDB database. No data is seeded.
SET NAMES utf8mb4;

CREATE TABLE `hyper_core_auth_accounts` (
  `user_id` int(11) NOT NULL,
  `revision` binary(16) NOT NULL,
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE `hyper_core_auth_challenges` (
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

CREATE TABLE `hyper_core_auth_limits` (
  `scope_hash` binary(32) NOT NULL,
  `attempts` smallint(5) unsigned NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  PRIMARY KEY (`scope_hash`),
  KEY `expires_at` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE `hyper_core_booking_audit` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `booking_id` int(11) DEFAULT NULL,
  `actor_id` int(11) DEFAULT NULL,
  `action` varchar(32) NOT NULL,
  `details` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`details`)),
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `booking_id` (`booking_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE `hyper_core_commands` (
  `scope` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `command_key` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `request_hash` char(64) NOT NULL,
  `response` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`response`)),
  `created_at` timestamp(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`scope`,`command_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `hyper_core_outbox` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `topic` varchar(100) NOT NULL,
  `dedupe_key` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `payload` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`payload`)),
  `attempts` int(11) NOT NULL DEFAULT 0,
  `available_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `lease_until` datetime(3) DEFAULT NULL,
  `lease_owner` char(36) DEFAULT NULL,
  `completed_at` datetime(3) DEFAULT NULL,
  `failed_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `dedupe_key` (`dedupe_key`),
  KEY `dispatch_ready` (`completed_at`,`failed_at`,`available_at`,`lease_until`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `hyper_core_sessions` (
  `session_id` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `expires` int(10) unsigned NOT NULL,
  `data` mediumtext DEFAULT NULL,
  PRIMARY KEY (`session_id`),
  KEY `expires` (`expires`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `hyper_core_stripe_events` (
  `id` varchar(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `event_type` varchar(100) NOT NULL,
  `state` enum('received','processed','ignored') NOT NULL DEFAULT 'received',
  `received_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `processed_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE `shuttle_locations` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `type` enum('airport','city') NOT NULL,
  `name` varchar(255) NOT NULL,
  `airport_id` int(11) DEFAULT NULL,
  `active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_shuttle_location_type` (`id`,`type`),
  KEY `idx_shuttle_locations_type_active` (`type`,`active`),
  KEY `fk_shuttle_location_airport` (`airport_id`),
  CONSTRAINT `chk_shuttle_location_airport_owner` CHECK (`type`='city' OR `airport_id` IS NULL),
  CONSTRAINT `fk_shuttle_location_airport` FOREIGN KEY (`airport_id`) REFERENCES `shuttle_locations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_promo_codes` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `code` varchar(80) NOT NULL,
  `code_type` enum('promo','free_ride','medical_support','sponsored_ride','hotel_discount','corporate_discount') NOT NULL DEFAULT 'promo',
  `discount_type` enum('amount','percent','free') NOT NULL DEFAULT 'amount',
  `value` decimal(10,2) NOT NULL DEFAULT 0.00,
  `usage_limit` int(11) DEFAULT NULL,
  `used_count` int(11) NOT NULL DEFAULT 0,
  `expires_at` date DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_account_identities` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `email` varchar(255) NOT NULL,
  `account_kind` varchar(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `email` (`email`),
  UNIQUE KEY `identity_binding` (`id`,`email`,`account_kind`),
  CONSTRAINT `chk_identity_kind` CHECK (`account_kind` IN ('user','driver','admin'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_users` (
  `id` int(11) NOT NULL,
  `account_kind` varchar(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'user',
  `role` enum('customer','hotel','corporate') NOT NULL DEFAULT 'customer',
  `account_type` enum('individual','hotel','corporate','admin') NOT NULL DEFAULT 'individual',
  `company_name` varchar(255) DEFAULT NULL,
  `full_name` varchar(255) NOT NULL,
  `email` varchar(255) NOT NULL,
  `phone` varchar(50) DEFAULT NULL,
  `alt_phone` varchar(50) DEFAULT NULL,
  `address` text DEFAULT NULL,
  `password_hash` varchar(255) NOT NULL,
  `phone_verified` tinyint(1) NOT NULL DEFAULT 0,
  `email_verified` tinyint(1) NOT NULL DEFAULT 0,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `email` (`email`),
  CONSTRAINT `fk_shuttle_users_identity` FOREIGN KEY (`id`,`email`,`account_kind`) REFERENCES `shuttle_account_identities` (`id`,`email`,`account_kind`),
  CONSTRAINT `chk_shuttle_users_kind` CHECK (`account_kind`='user')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_drivers` (
  `id` int(11) NOT NULL,
  `account_kind` varchar(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'driver',
  `full_name` varchar(255) NOT NULL,
  `email` varchar(255) NOT NULL,
  `phone` varchar(50) DEFAULT NULL,
  `alt_phone` varchar(50) DEFAULT NULL,
  `password_hash` varchar(255) NOT NULL,
  `phone_verified` tinyint(1) NOT NULL DEFAULT 0,
  `email_verified` tinyint(1) NOT NULL DEFAULT 0,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `email` (`email`),
  CONSTRAINT `fk_shuttle_drivers_identity` FOREIGN KEY (`id`,`email`,`account_kind`) REFERENCES `shuttle_account_identities` (`id`,`email`,`account_kind`),
  CONSTRAINT `chk_shuttle_drivers_kind` CHECK (`account_kind`='driver')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_admins` (
  `id` int(11) NOT NULL,
  `account_kind` varchar(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'admin',
  `role` enum('super_admin','airport_admin','dispatcher','read_only') NOT NULL DEFAULT 'read_only',
  `full_name` varchar(255) NOT NULL,
  `email` varchar(255) NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `email` (`email`),
  CONSTRAINT `fk_shuttle_admins_identity` FOREIGN KEY (`id`,`email`,`account_kind`) REFERENCES `shuttle_account_identities` (`id`,`email`,`account_kind`),
  CONSTRAINT `chk_shuttle_admins_kind` CHECK (`account_kind`='admin')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_vehicles` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `unit_number` varchar(100) NOT NULL,
  `plate_number` varchar(100) DEFAULT NULL,
  `make_model` varchar(255) DEFAULT NULL,
  `colour` varchar(100) DEFAULT NULL,
  `passenger_capacity` int(11) NOT NULL DEFAULT 1,
  `description` text DEFAULT NULL,
  `active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_saved_passengers` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `full_name` varchar(255) NOT NULL,
  `phone` varchar(50) DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `fk_shuttle_saved_passengers_user` (`user_id`),
  CONSTRAINT `fk_shuttle_saved_passengers_user` FOREIGN KEY (`user_id`) REFERENCES `shuttle_account_identities` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_user_addresses` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `recipient_name` varchar(255) NOT NULL,
  `address_line1` varchar(255) NOT NULL,
  `city` varchar(100) NOT NULL,
  `province` varchar(50) NOT NULL DEFAULT 'BC',
  `postal_code` varchar(10) NOT NULL,
  `country` char(2) NOT NULL DEFAULT 'CA',
  `google_place_id` varchar(255) DEFAULT NULL,
  `latitude` decimal(10,8) DEFAULT NULL,
  `longitude` decimal(11,8) DEFAULT NULL,
  `is_default` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_city` (`city`),
  KEY `idx_postal` (`postal_code`),
  KEY `fk_shuttle_address_user` (`user_id`),
  CONSTRAINT `fk_shuttle_address_user` FOREIGN KEY (`user_id`) REFERENCES `shuttle_account_identities` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_pickup_points` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `point_type` enum('airport','city') NOT NULL,
  `location_id` int(11) DEFAULT NULL,
  `airport_id` int(11) GENERATED ALWAYS AS (CASE WHEN point_type='airport' THEN location_id END) STORED,
  `city_id` int(11) GENERATED ALWAYS AS (CASE WHEN point_type='city' THEN location_id END) STORED,
  `name` varchar(255) NOT NULL,
  `address` text DEFAULT NULL,
  `is_default` tinyint(1) NOT NULL DEFAULT 0,
  `active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `user_address_id` bigint(20) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `fk_shuttle_point_location` (`location_id`,`point_type`),
  KEY `fk_shuttle_point_address` (`user_address_id`),
  CONSTRAINT `fk_shuttle_point_address` FOREIGN KEY (`user_address_id`) REFERENCES `shuttle_user_addresses` (`id`),
  CONSTRAINT `fk_shuttle_point_location` FOREIGN KEY (`location_id`,`point_type`) REFERENCES `shuttle_locations` (`id`,`type`),
  CONSTRAINT `chk_shuttle_standard_stop_owner` CHECK (`user_address_id` IS NOT NULL OR `location_id` IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_trips` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `from_type` enum('airport','city') NOT NULL,
  `from_location_id` int(11) NOT NULL,
  `to_type` enum('airport','city') NOT NULL,
  `to_location_id` int(11) NOT NULL,
  `airport_id` int(11) GENERATED ALWAYS AS (case when `from_type` = 'airport' and `to_type` = 'city' then `from_location_id` when `from_type` = 'city' and `to_type` = 'airport' then `to_location_id` end) STORED,
  `city_id` int(11) GENERATED ALWAYS AS (case when `from_type` = 'airport' and `to_type` = 'city' then `to_location_id` when `from_type` = 'city' and `to_type` = 'airport' then `from_location_id` end) STORED,
  `direction` varchar(15) GENERATED ALWAYS AS (case when `from_type` = 'airport' and `to_type` = 'city' then 'airport_to_city' when `from_type` = 'city' and `to_type` = 'airport' then 'city_to_airport' end) STORED,
  `trip_date` date NOT NULL,
  `departure_time` time DEFAULT NULL,
  `seat_capacity` int(11) NOT NULL,
  `driver_id` int(11) DEFAULT NULL,
  `vehicle_id` int(11) DEFAULT NULL,
  `fare` decimal(10,2) NOT NULL DEFAULT 0.00,
  `booking_cutoff_minutes` int(11) NOT NULL DEFAULT 60,
  `status` enum('scheduled','open','full','delayed','departed','completed','cancelled') NOT NULL DEFAULT 'open',
  `active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `fk_shuttle_trips_from` (`from_location_id`,`from_type`),
  KEY `fk_shuttle_trips_to` (`to_location_id`,`to_type`),
  KEY `fk_shuttle_trips_driver` (`driver_id`),
  KEY `fk_shuttle_trips_vehicle` (`vehicle_id`),
  KEY `idx_shuttle_trips_locations_date` (`airport_id`,`city_id`,`direction`,`trip_date`),
  KEY `idx_shuttle_trips_reminder_departure` (`trip_date`,`departure_time`),
  CONSTRAINT `chk_shuttle_trip_capacity` CHECK (`seat_capacity` > 0),
  CONSTRAINT `fk_shuttle_trips_driver` FOREIGN KEY (`driver_id`) REFERENCES `shuttle_drivers` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_shuttle_trips_from` FOREIGN KEY (`from_location_id`,`from_type`) REFERENCES `shuttle_locations` (`id`,`type`),
  CONSTRAINT `fk_shuttle_trips_to` FOREIGN KEY (`to_location_id`,`to_type`) REFERENCES `shuttle_locations` (`id`,`type`),
  CONSTRAINT `fk_shuttle_trips_vehicle` FOREIGN KEY (`vehicle_id`) REFERENCES `shuttle_vehicles` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_bookings` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `booking_number` varchar(40) NOT NULL,
  `user_id` int(11) NOT NULL,
  `account_type` enum('individual','hotel','corporate','admin') NOT NULL DEFAULT 'individual',
  `trip_id` int(11) DEFAULT NULL,
  `pickup_point_id` int(11) DEFAULT NULL,
  `dropoff_point_id` int(11) DEFAULT NULL,
  `passenger_adult` int(11) NOT NULL DEFAULT 1,
  `passenger_child` int(11) NOT NULL DEFAULT 0,
  `passenger_infant` int(11) NOT NULL DEFAULT 0,
  `passenger_total` int(11) NOT NULL DEFAULT 1,
  `booker_name` varchar(255) NOT NULL,
  `booker_email` varchar(255) NOT NULL,
  `booker_phone` varchar(50) NOT NULL,
  `customer_notes` text DEFAULT NULL,
  `admin_notes` text DEFAULT NULL,
  `child_safety_agreed` tinyint(1) NOT NULL DEFAULT 0,
  `status` enum('pending_payment','pending_confirmation','confirmed','rejected','cancelled','completed','no_show') NOT NULL DEFAULT 'pending_confirmation',
  `payment_method` enum('card','manual','invoice','free') NOT NULL DEFAULT 'card',
  `payment_status` enum('unpaid','pending','paid','refunded','manual') NOT NULL DEFAULT 'unpaid',
  `subtotal_amount` decimal(10,2) NOT NULL DEFAULT 0.00,
  `discount_amount` decimal(10,2) NOT NULL DEFAULT 0.00,
  `total_amount` decimal(10,2) NOT NULL DEFAULT 0.00,
  `promo_code` varchar(80) DEFAULT NULL,
  `stripe_session_id` varchar(255) DEFAULT NULL,
  `stripe_payment_intent` varchar(255) DEFAULT NULL,
  `cancellation_reason` text DEFAULT NULL,
  `reminder_24_sent` tinyint(1) NOT NULL DEFAULT 0,
  `reminder_1_sent` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `booking_request_notified_at` datetime DEFAULT NULL,
  `reminder_2_sent` tinyint(1) NOT NULL DEFAULT 0,
  `pickup_address_id` bigint(20) DEFAULT NULL,
  `dropoff_address_id` bigint(20) DEFAULT NULL,
  `custom_location_fee` decimal(10,2) NOT NULL DEFAULT 0.00,
  `hyper_core_revision` int(10) unsigned NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `booking_number` (`booking_number`),
  KEY `fk_shuttle_bookings_user` (`user_id`),
  KEY `fk_shuttle_bookings_trip` (`trip_id`),
  KEY `fk_shuttle_bookings_pickup` (`pickup_point_id`),
  KEY `fk_shuttle_bookings_dropoff` (`dropoff_point_id`),
  KEY `fk_shuttle_booking_pickup_address` (`pickup_address_id`),
  KEY `fk_shuttle_booking_dropoff_address` (`dropoff_address_id`),
  CONSTRAINT `fk_shuttle_booking_dropoff_address` FOREIGN KEY (`dropoff_address_id`) REFERENCES `shuttle_user_addresses` (`id`),
  CONSTRAINT `fk_shuttle_booking_history_trip` FOREIGN KEY (`trip_id`) REFERENCES `shuttle_trips` (`id`),
  CONSTRAINT `fk_shuttle_booking_history_user` FOREIGN KEY (`user_id`) REFERENCES `shuttle_account_identities` (`id`),
  CONSTRAINT `fk_shuttle_booking_pickup_address` FOREIGN KEY (`pickup_address_id`) REFERENCES `shuttle_user_addresses` (`id`),
  CONSTRAINT `fk_shuttle_bookings_dropoff` FOREIGN KEY (`dropoff_point_id`) REFERENCES `shuttle_pickup_points` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_shuttle_bookings_pickup` FOREIGN KEY (`pickup_point_id`) REFERENCES `shuttle_pickup_points` (`id`) ON DELETE SET NULL,
  CONSTRAINT `chk_shuttle_booking_trip` CHECK (`trip_id` IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `hyper_core_kiosk_checkout` (
  `session_hash` binary(32) NOT NULL,
  `booking_id` int(11) DEFAULT NULL,
  `expires_at` datetime(3) NOT NULL,
  PRIMARY KEY (`session_hash`),
  KEY `expires_at` (`expires_at`),
  KEY `booking_id` (`booking_id`),
  CONSTRAINT `hyper_core_kiosk_checkout_ibfk_1` FOREIGN KEY (`booking_id`) REFERENCES `shuttle_bookings` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE `shuttle_booking_passengers` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `booking_id` int(11) NOT NULL,
  `full_name` varchar(255) NOT NULL,
  `phone` varchar(50) DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `checkin_status` enum('pending','checked_in','no_show','cancelled') NOT NULL DEFAULT 'pending',
  `checked_by_driver_id` int(11) DEFAULT NULL,
  `checked_at` datetime DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `fk_shuttle_passengers_booking` (`booking_id`),
  KEY `fk_shuttle_passengers_driver` (`checked_by_driver_id`),
  CONSTRAINT `fk_shuttle_passengers_booking` FOREIGN KEY (`booking_id`) REFERENCES `shuttle_bookings` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_shuttle_passengers_driver` FOREIGN KEY (`checked_by_driver_id`) REFERENCES `shuttle_account_identities` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_messages` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `trip_id` int(11) DEFAULT NULL,
  `booking_id` int(11) DEFAULT NULL,
  `sent_by_user_id` int(11) DEFAULT NULL,
  `channel` enum('email','sms','both','whatsapp') NOT NULL DEFAULT 'both',
  `target_type` varchar(80) DEFAULT NULL,
  `subject` varchar(255) DEFAULT NULL,
  `message` text NOT NULL,
  `recipient_count` int(11) NOT NULL DEFAULT 0,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `fk_shuttle_messages_trip` (`trip_id`),
  KEY `fk_shuttle_messages_booking` (`booking_id`),
  KEY `fk_shuttle_messages_user` (`sent_by_user_id`),
  CONSTRAINT `fk_shuttle_messages_booking` FOREIGN KEY (`booking_id`) REFERENCES `shuttle_bookings` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_shuttle_messages_trip` FOREIGN KEY (`trip_id`) REFERENCES `shuttle_trips` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_shuttle_messages_user` FOREIGN KEY (`sent_by_user_id`) REFERENCES `shuttle_account_identities` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `shuttle_payments` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `booking_id` int(11) NOT NULL,
  `method` enum('card','manual','invoice','free') NOT NULL DEFAULT 'card',
  `amount` decimal(10,2) NOT NULL DEFAULT 0.00,
  `status` enum('pending','paid','refunded','failed') NOT NULL DEFAULT 'pending',
  `reference` varchar(255) DEFAULT NULL,
  `notes` text DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `fk_shuttle_payments_booking` (`booking_id`),
  CONSTRAINT `fk_shuttle_payments_booking` FOREIGN KEY (`booking_id`) REFERENCES `shuttle_bookings` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci;

CREATE TABLE `hyper_core_card_attempts` (
  `payment_id` int(11) NOT NULL,
  `booking_id` int(11) NOT NULL,
  `token` char(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `channel` enum('public','kiosk') NOT NULL,
  `expires_at` int(10) unsigned NOT NULL,
  `creation_started` tinyint(4) NOT NULL DEFAULT 0,
  `session_id` varchar(255) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  `intent_id` varchar(255) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  PRIMARY KEY (`payment_id`),
  UNIQUE KEY `token` (`token`),
  UNIQUE KEY `session_id` (`session_id`),
  UNIQUE KEY `intent_id` (`intent_id`),
  KEY `booking_id` (`booking_id`),
  CONSTRAINT `hyper_core_card_attempts_ibfk_1` FOREIGN KEY (`payment_id`) REFERENCES `shuttle_payments` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
