import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data')
fs.mkdirSync(dataDir, { recursive: true })
const databasePath = process.env.MATCHDAY_DB_PATH ?? path.join(dataDir, 'matchday.db')
export const db = new Database(databasePath)
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')

export function initializeDatabase(database: Database.Database = db) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      nickname TEXT,
      preferred_sport TEXT NOT NULL CHECK(preferred_sport IN ('PADEL','FUTBOL7')),
      elo INTEGER NOT NULL CHECK(elo BETWEEN 1 AND 100),
      position TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sport TEXT NOT NULL CHECK(sport IN ('PADEL','FUTBOL7')),
      format TEXT NOT NULL CHECK(format IN ('LIGA','ELIMINATORIA','AMERICANO_PADEL')),
      status TEXT NOT NULL DEFAULT 'ACTIVO' CHECK(status IN ('ACTIVO','FINALIZADO','BORRADOR')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS teams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER,
      name TEXT NOT NULL,
      sport TEXT NOT NULL CHECK(sport IN ('PADEL','FUTBOL7')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS team_members (
      team_id INTEGER NOT NULL,
      player_id INTEGER NOT NULL,
      PRIMARY KEY(team_id, player_id),
      FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE,
      FOREIGN KEY(player_id) REFERENCES players(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS event_participants (
      event_id INTEGER NOT NULL,
      team_id INTEGER,
      player_id INTEGER,
      PRIMARY KEY(event_id, team_id, player_id),
      FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE CASCADE,
      FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE,
      FOREIGN KEY(player_id) REFERENCES players(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER,
      round_name TEXT NOT NULL,
      home_team_id INTEGER,
      away_team_id INTEGER,
      home_score INTEGER NOT NULL DEFAULT 0,
      away_score INTEGER NOT NULL DEFAULT 0,
      sport_score TEXT,
      status TEXT NOT NULL DEFAULT 'PROGRAMADO' CHECK(status IN ('PROGRAMADO','EN_CURSO','FINALIZADO','CANCELADO')),
      mvp_player_id INTEGER,
      played_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE CASCADE,
      FOREIGN KEY(home_team_id) REFERENCES teams(id) ON DELETE SET NULL,
      FOREIGN KEY(away_team_id) REFERENCES teams(id) ON DELETE SET NULL,
      FOREIGN KEY(mvp_player_id) REFERENCES players(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS match_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id INTEGER NOT NULL,
      player_id INTEGER NOT NULL,
      goals INTEGER NOT NULL DEFAULT 0,
      assists INTEGER NOT NULL DEFAULT 0,
      yellow_cards INTEGER NOT NULL DEFAULT 0,
      red_cards INTEGER NOT NULL DEFAULT 0,
      points_won INTEGER NOT NULL DEFAULT 0,
      UNIQUE(match_id, player_id),
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY(player_id) REFERENCES players(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS elo_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      player_id INTEGER NOT NULL,
      match_id INTEGER NOT NULL,
      elo_before INTEGER NOT NULL CHECK(elo_before BETWEEN 1 AND 100),
      elo_after INTEGER NOT NULL CHECK(elo_after BETWEEN 1 AND 100),
      delta INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(player_id, match_id),
      FOREIGN KEY(player_id) REFERENCES players(id) ON DELETE CASCADE,
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS live_events (
      id TEXT PRIMARY KEY,
      match_id INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('GOAL','ASSIST','YELLOW_CARD','RED_CARD','GAME','SET')),
      side TEXT NOT NULL CHECK(side IN ('home','away')),
      player_id INTEGER,
      period TEXT NOT NULL,
      elapsed_seconds INTEGER NOT NULL CHECK(elapsed_seconds >= 0),
      created_at TEXT NOT NULL,
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY(player_id) REFERENCES players(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS season_archives (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
  `)
}
