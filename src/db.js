// SQLite database: schema + connection (WAL mode, foreign keys on).
// The DB file lives in data/real-estate.db (gitignored); tests point
// REALESTATE_DB at a temp file. Money is integer cents everywhere.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.REALESTATE_DB || path.join(__dirname, '..', 'data', 'real-estate.db');

function openDb(dbPath = DB_PATH) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin','broker','client')),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS brokers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
      agency TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      license_no TEXT NOT NULL DEFAULT '',
      rating_avg REAL NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS properties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      broker_id INTEGER NOT NULL REFERENCES brokers(id),
      title TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('apartment','villa','office','land','shop')),
      purpose TEXT NOT NULL CHECK (purpose IN ('sale','rent')),
      city TEXT NOT NULL,
      area TEXT NOT NULL,
      price_cents INTEGER NOT NULL,
      area_sqm INTEGER NOT NULL DEFAULT 0,
      bedrooms INTEGER NOT NULL DEFAULT 0,
      bathrooms INTEGER NOT NULL DEFAULT 0,
      floor INTEGER NOT NULL DEFAULT 0,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','reserved','sold','rented')),
      featured INTEGER NOT NULL DEFAULT 0,
      views INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS property_media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      kind TEXT NOT NULL CHECK (kind IN ('photo','video')),
      url TEXT NOT NULL,
      is_cover INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS property_features (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      feature TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pois (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('school','hospital','mall','metro','park')),
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      city TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS saved_searches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      filters_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      property_id INTEGER NOT NULL REFERENCES properties(id),
      broker_id INTEGER NOT NULL REFERENCES brokers(id),
      client_user_id INTEGER REFERENCES users(id),
      client_name TEXT NOT NULL,
      client_phone TEXT NOT NULL,
      client_email TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'website',
      stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new','contacted','viewing','negotiating','closed_won','closed_lost')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lead_activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL REFERENCES leads(id),
      kind TEXT NOT NULL CHECK (kind IN ('call','meeting','note','stage')),
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_user_id INTEGER NOT NULL REFERENCES users(id),
      to_user_id INTEGER NOT NULL REFERENCES users(id),
      property_id INTEGER REFERENCES properties(id),
      text TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      token TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_properties_filter ON properties (city, area, price_cents, type, purpose, status);
    CREATE INDEX IF NOT EXISTS idx_properties_geo ON properties (latitude, longitude);
    CREATE INDEX IF NOT EXISTS idx_leads_broker_stage ON leads (broker_id, stage);
    CREATE INDEX IF NOT EXISTS idx_saved_searches_user ON saved_searches (user_id);
    CREATE INDEX IF NOT EXISTS idx_media_property ON property_media (property_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_messages_users ON messages (from_user_id, to_user_id);
  `);
  return db;
}

module.exports = { openDb, DB_PATH };
