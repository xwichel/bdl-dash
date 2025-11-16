const path = require('path');
const Database = require('better-sqlite3');

const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');

// Sentinel lap time used internally to reset seasons: 669 hours in milliseconds
const RESET_LAP_MS = 669 * 60 * 60 * 1000;
const CHAMP_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

db.exec(`
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  short_code TEXT,
  logo_slug TEXT,
  primary_color TEXT,
  secondary_color TEXT
);

CREATE TABLE IF NOT EXISTS tracks (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  short_code TEXT,
  layout TEXT
);

CREATE TABLE IF NOT EXISTS drivers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  team TEXT,
  team_id INTEGER,
  FOREIGN KEY(team_id) REFERENCES teams(id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT,
  track TEXT,
  track_id INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY(track_id) REFERENCES tracks(id)
);

CREATE TABLE IF NOT EXISTS laps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  driver_id INTEGER NOT NULL,
  lap_number INTEGER NOT NULL,
  lap_time_ms INTEGER NOT NULL,
  condition TEXT NOT NULL CHECK (condition IN ('dry', 'wet')),
  reported_laps INTEGER,
  reported_total_laps INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY(session_id) REFERENCES sessions(id),
  FOREIGN KEY(driver_id) REFERENCES drivers(id)
);

CREATE INDEX IF NOT EXISTS idx_laps_session_driver ON laps(session_id, driver_id);
CREATE INDEX IF NOT EXISTS idx_laps_session ON laps(session_id);
`);

const ensureColumn = (table, column, definition) => {
  const info = db.prepare(`PRAGMA table_info(${table})`).all();
  const hasColumn = info.some((col) => col.name === column);
  if (!hasColumn) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
  }
};

ensureColumn('drivers', 'team_id', 'team_id INTEGER');
ensureColumn('sessions', 'track_id', 'track_id INTEGER');
ensureColumn('laps', 'reported_laps', 'reported_laps INTEGER');
ensureColumn('laps', 'reported_total_laps', 'reported_total_laps INTEGER');

const getOrCreateTeam = (id, name = null, shortCode = null, primaryColor = null) => {
  if (id == null) return null;

  const existing = db
    .prepare(
      'SELECT id, name, short_code, logo_slug, primary_color, secondary_color FROM teams WHERE id = ?',
    )
    .get(id);
  if (existing) {
    let needsUpdate = false;
    const next = { ...existing };
    if (name && name !== existing.name) {
      next.name = name;
      needsUpdate = true;
    }
    if (shortCode && shortCode !== existing.short_code) {
      next.short_code = shortCode;
      needsUpdate = true;
    }
    if (primaryColor && primaryColor !== existing.primary_color) {
      next.primary_color = primaryColor;
      needsUpdate = true;
    }
    if (needsUpdate) {
      db
        .prepare('UPDATE teams SET name = ?, short_code = ?, primary_color = ? WHERE id = ?')
        .run(next.name, next.short_code, next.primary_color, existing.id);
      return next;
    }
    return existing;
  }

  const finalName = name || `Team ${id}`;
  const finalShort = shortCode || String(id).padStart(3, '0');
  const finalColor = primaryColor || null;

  db.prepare('INSERT INTO teams (id, name, short_code, primary_color) VALUES (?, ?, ?, ?)').run(
    id,
    finalName,
    finalShort,
    finalColor,
  );

  return {
    id,
    name: finalName,
    short_code: finalShort,
    logo_slug: null,
    primary_color: finalColor,
    secondary_color: null,
  };
};

const getOrCreateTrack = (id, name = null, shortCode = null) => {
  if (id == null) return null;

  const existing = db
    .prepare('SELECT id, name, short_code, layout FROM tracks WHERE id = ?')
    .get(id);
  if (existing) {
    let needsUpdate = false;
    const next = { ...existing };
    if (name && name !== existing.name) {
      next.name = name;
      needsUpdate = true;
    }
    if (shortCode && shortCode !== existing.short_code) {
      next.short_code = shortCode;
      needsUpdate = true;
    }
    if (needsUpdate) {
      db
        .prepare('UPDATE tracks SET name = ?, short_code = ? WHERE id = ?')
        .run(next.name, next.short_code, existing.id);
      return next;
    }
    return existing;
  }

  const finalName = name || `Track ${id}`;
  const finalShort = shortCode || String(id).padStart(3, '0');

  db.prepare('INSERT INTO tracks (id, name, short_code) VALUES (?, ?, ?)').run(
    id,
    finalName,
    finalShort,
  );

  return {
    id,
    name: finalName,
    short_code: finalShort,
    layout: null,
  };
};

const getOrCreateDriver = (
  name,
  teamId = null,
  teamName = null,
  teamShortCode = null,
  teamPrimaryColor = null,
) => {
  const teamRow = teamId != null
    ? getOrCreateTeam(teamId, teamName, teamShortCode, teamPrimaryColor)
    : null;

  const existing = db
    .prepare('SELECT id, name, team, team_id FROM drivers WHERE name = ?')
    .get(name);
  if (existing) {
    if (teamRow && existing.team_id !== teamRow.id) {
      db.prepare('UPDATE drivers SET team_id = ? WHERE id = ?').run(teamRow.id, existing.id);
      existing.team_id = teamRow.id;
      if (!existing.team) {
        existing.team = teamRow.name;
      }
    }
    return existing;
  }

  const teamText = teamRow ? teamRow.name : teamName || null;

  const info = db
    .prepare('INSERT INTO drivers (name, team, team_id) VALUES (?, ?, ?)')
    .run(name, teamText, teamRow ? teamRow.id : null);

  return db
    .prepare('SELECT id, name, team, team_id FROM drivers WHERE id = ?')
    .get(info.lastInsertRowid);
};

const getOrCreateSession = (
  code,
  name = null,
  trackName = null,
  trackId = null,
  trackShortCode = null,
) => {
  const trackRow = trackId != null ? getOrCreateTrack(trackId, trackName, trackShortCode) : null;

  const existing = db
    .prepare('SELECT id, code, name, track, track_id, created_at FROM sessions WHERE code = ?')
    .get(code);
  if (existing) {
    if (trackRow && existing.track_id !== trackRow.id) {
      db.prepare('UPDATE sessions SET track_id = ?, track = ? WHERE id = ?').run(
        trackRow.id,
        trackRow.name,
        existing.id,
      );
      existing.track_id = trackRow.id;
      existing.track = trackRow.name;
    }
    return existing;
  }

  const finalTrackName = trackRow ? trackRow.name : trackName;

  const info = db
    .prepare('INSERT INTO sessions (code, name, track, track_id) VALUES (?, ?, ?, ?)')
    .run(code, name || code, finalTrackName, trackRow ? trackRow.id : null);

  return db
    .prepare('SELECT id, code, name, track, track_id, created_at FROM sessions WHERE id = ?')
    .get(info.lastInsertRowid);
};

const insertLap = ({
  sessionId,
  driverId,
  lapTimeMs,
  condition,
  reportedLaps = null,
  reportedTotalLaps = null,
}) => {
  const lastLap = db
    .prepare(
      'SELECT lap_number FROM laps WHERE session_id = ? AND driver_id = ? ORDER BY lap_number DESC LIMIT 1'
    )
    .get(sessionId, driverId);

  const lapNumber = lastLap ? lastLap.lap_number + 1 : 1;

  const info = db
    .prepare(
      'INSERT INTO laps (session_id, driver_id, lap_number, lap_time_ms, condition, reported_laps, reported_total_laps) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(sessionId, driverId, lapNumber, lapTimeMs, condition, reportedLaps, reportedTotalLaps);

  return db.prepare('SELECT * FROM laps WHERE id = ?').get(info.lastInsertRowid);
};

const listSessions = () => {
  return db
    .prepare(`
      SELECT s.id,
             s.code,
             s.name,
             COALESCE(s.track, tr.name) AS track,
             s.track_id,
             s.created_at,
             COUNT(l.id) AS lap_count
      FROM sessions s
      LEFT JOIN laps l ON l.session_id = s.id AND l.lap_time_ms < ?
      LEFT JOIN tracks tr ON tr.id = s.track_id
      GROUP BY s.id
      ORDER BY (s.track_id IS NULL), s.track_id ASC, s.created_at DESC
    `)
    .all(RESET_LAP_MS);
};

const getDriverChampionship = ({ season = null } = {}) => {
  let seasonFilterClause = '';
  const params = [RESET_LAP_MS];

  if (season != null) {
    seasonFilterClause = 'AND s.code LIKE ?';
    params.push(`bdl_season_${season}_%`);
  }

  const rows = db
    .prepare(
      `
      SELECT s.id AS session_id,
             s.code AS session_code,
             l.condition AS condition,
             d.id AS driver_id,
             d.name,
             COALESCE(t.name, d.team) AS team,
             t.short_code AS team_code,
             t.id AS team_id,
             t.primary_color AS team_primary_color,
             MIN(l.lap_time_ms) AS best_lap_ms
      FROM laps l
      JOIN sessions s ON s.id = l.session_id
      JOIN drivers d ON d.id = l.driver_id
      LEFT JOIN teams t ON t.id = d.team_id
      WHERE l.lap_time_ms < ?
        ${seasonFilterClause}
      GROUP BY s.id, l.condition, d.id
      HAVING best_lap_ms IS NOT NULL
      ORDER BY s.id ASC, l.condition ASC, best_lap_ms ASC
    `,
    )
    .all(...params);

  const byDriver = new Map();

  let currentSessionId = null;
  let currentCondition = null;
  let positionIndex = -1;

  for (const row of rows) {
    if (row.session_id !== currentSessionId || row.condition !== currentCondition) {
      currentSessionId = row.session_id;
      currentCondition = row.condition;
      positionIndex = -1;
    }

    positionIndex += 1;
    const points = CHAMP_POINTS[positionIndex] || 0;
    const position = positionIndex + 1;

    let agg = byDriver.get(row.driver_id);
    if (!agg) {
      agg = {
        driver_id: row.driver_id,
        name: row.name,
        team: row.team,
        team_code: row.team_code,
        team_id: row.team_id,
        team_primary_color: row.team_primary_color,
        points: 0,
        wins: 0,
        results: 0,
        best_position: null,
      };
      byDriver.set(row.driver_id, agg);
    }

    agg.points += points;
    // Count each (session, condition) classification as a separate "start"
    agg.results += 1;
    if (position === 1) {
      agg.wins += 1;
    }
    if (agg.best_position == null || position < agg.best_position) {
      agg.best_position = position;
    }
  }

  const standings = Array.from(byDriver.values());

  standings.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.wins !== a.wins) return b.wins - a.wins;
    const bestA = a.best_position != null ? a.best_position : 999;
    const bestB = b.best_position != null ? b.best_position : 999;
    if (bestA !== bestB) return bestA - bestB;
    return (a.name || '').localeCompare(b.name || '');
  });

  return standings;
};

const getTeamChampionship = ({ season = null } = {}) => {
  const driverStandings = getDriverChampionship({ season });

  const byTeam = new Map();

  for (const driver of driverStandings) {
    if (driver.team_id == null) continue;

    let agg = byTeam.get(driver.team_id);
    if (!agg) {
      agg = {
        team_id: driver.team_id,
        team: driver.team,
        team_code: driver.team_code,
        team_primary_color: driver.team_primary_color,
        points: 0,
        wins: 0,
        results: 0,
        driver_count: 0,
        _driverIds: new Set(),
      };
      byTeam.set(driver.team_id, agg);
    }

    agg.points += driver.points || 0;
    agg.wins += driver.wins || 0;
    agg.results += driver.results || 0;

    if (!agg._driverIds.has(driver.driver_id)) {
      agg._driverIds.add(driver.driver_id);
      agg.driver_count += 1;
    }
  }

  const teams = Array.from(byTeam.values()).map((team) => {
    const shallow = { ...team };
    delete shallow._driverIds;
    return shallow;
  });

  teams.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.wins !== a.wins) return b.wins - a.wins;
    return (a.team || '').localeCompare(b.team || '');
  });

  return teams;
};

const getSessionByCode = (code) => {
  return db
    .prepare('SELECT id, code, name, track, created_at FROM sessions WHERE code = ?')
    .get(code);
};

const getStandings = ({ sessionId, condition }) => {
  let query = `
    SELECT d.id AS driver_id,
           d.name,
           COALESCE(t.name, d.team) AS team,
           t.short_code AS team_code,
           t.id AS team_id,
           t.primary_color AS team_primary_color,
           MIN(l.lap_time_ms) AS best_lap_ms,
           MAX(l.reported_laps) AS laps,
           MAX(l.reported_total_laps) AS total_laps
    FROM laps l
    JOIN drivers d ON d.id = l.driver_id
    LEFT JOIN teams t ON t.id = d.team_id
    WHERE l.session_id = ?
      AND l.lap_time_ms < ?
  `;

  const params = [sessionId, RESET_LAP_MS];

  if (condition && condition !== 'all') {
    query += ' AND l.condition = ?';
    params.push(condition);
  }

  query += `
    GROUP BY d.id
    HAVING best_lap_ms IS NOT NULL
    ORDER BY best_lap_ms ASC
  `;

  return db.prepare(query).all(...params);
};

const getDriverTotalLaps = () => {
  return db
    .prepare(`
      SELECT d.id AS driver_id,
             d.name,
             COALESCE(t.name, d.team) AS team,
             t.short_code AS team_code,
             t.id AS team_id,
             t.primary_color AS team_primary_color,
             MAX(l.reported_total_laps) AS total_laps
      FROM laps l
      JOIN drivers d ON d.id = l.driver_id
      LEFT JOIN teams t ON t.id = d.team_id
      WHERE l.lap_time_ms < ?
      GROUP BY d.id
      HAVING total_laps IS NOT NULL
      ORDER BY total_laps DESC
    `)
    .all(RESET_LAP_MS);
};

const getLaps = ({ sessionId }) => {
  return db
    .prepare(`
      SELECT l.id,
             l.session_id,
             l.driver_id,
             l.lap_number,
             l.lap_time_ms,
             l.condition,
             l.created_at,
             d.name AS driver_name,
             COALESCE(t.name, d.team) AS driver_team,
             t.short_code AS team_code,
             t.id AS team_id
      FROM laps l
      JOIN drivers d ON d.id = l.driver_id
      LEFT JOIN teams t ON t.id = d.team_id
      WHERE l.session_id = ?
        AND l.lap_time_ms < ?
      ORDER BY l.id ASC
    `)
    .all(sessionId, RESET_LAP_MS);
};

module.exports = {
  db,
  getOrCreateDriver,
  getOrCreateSession,
  insertLap,
  listSessions,
  getSessionByCode,
  getStandings,
  getDriverTotalLaps,
  getDriverChampionship,
  getTeamChampionship,
  getLaps,
};
