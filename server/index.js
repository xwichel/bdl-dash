const express = require('express');
const cors = require('cors');

const {
  getOrCreateDriver,
  getOrCreateSession,
  insertLap,
  listSessions,
  getSessionByCode,
  getStandings,
  getLaps,
  getDriverTotalLaps,
  getDriverChampionship,
  getTeamChampionship,
} = require('./db');

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());

app.get('/', (req, res) => {
  res.json({ ok: true, service: 'BDL timing API' });
});

app.post('/api/ingest-lap', (req, res) => {
  try {
    const {
      session,
      driver,
      lap_time_ms,
      condition,
      // legacy text fields
      track,
      team,
      // new ID-based fields
      team_id,
      team_name,
      team_short_code,
      team_hex,
      track_id,
      track_name,
      track_short_code,
      laps,
      totallaps,
    } = req.body || {};

    if (!session || !driver || lap_time_ms == null || !condition) {
      return res.status(400).json({
        error: 'Missing required fields: session, driver, lap_time_ms, condition',
      });
    }

    const numericLapTime = Number(lap_time_ms);
    if (!Number.isFinite(numericLapTime) || numericLapTime <= 0) {
      return res.status(400).json({ error: 'lap_time_ms must be a positive number (milliseconds)' });
    }

    const normalizedCondition = String(condition).toLowerCase();
    if (!['dry', 'wet'].includes(normalizedCondition)) {
      return res.status(400).json({ error: 'condition must be "dry" or "wet"' });
    }

    const resolvedTrackName = track_name || track || null;
    const resolvedTeamName = team_name || team || null;

    const parsedTeamId =
      typeof team_id === 'number'
        ? team_id
        : team_id != null && !Number.isNaN(Number(team_id))
          ? Number(team_id)
          : null;

    const parsedTrackId =
      typeof track_id === 'number'
        ? track_id
        : track_id != null && !Number.isNaN(Number(track_id))
          ? Number(track_id)
          : null;

    const parsedLaps =
      typeof laps === 'number' ? laps : laps != null && !Number.isNaN(Number(laps)) ? Number(laps) : null;

    const parsedTotalLaps =
      typeof totallaps === 'number'
        ? totallaps
        : totallaps != null && !Number.isNaN(Number(totallaps))
          ? Number(totallaps)
          : null;

    let teamPrimaryColor = null;
    if (typeof team_hex === 'string' && team_hex.trim().length > 0) {
      const raw = team_hex.trim().replace(/^#/, '');
      teamPrimaryColor = `#${raw}`;
    }

    const sessionRow = getOrCreateSession(
      session,
      session,
      resolvedTrackName,
      parsedTrackId,
      track_short_code || null,
    );

    const driverRow = getOrCreateDriver(
      driver,
      parsedTeamId,
      resolvedTeamName,
      team_short_code || null,
      teamPrimaryColor,
    );

    const lap = insertLap({
      sessionId: sessionRow.id,
      driverId: driverRow.id,
      lapTimeMs: numericLapTime,
      condition: normalizedCondition,
      reportedLaps: parsedLaps,
      reportedTotalLaps: parsedTotalLaps,
    });

    return res
      .status(201)
      .json({ ok: true, session: sessionRow, driver: driverRow, lap });
  } catch (err) {
    console.error('Error in /api/ingest-lap', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.get('/api/sessions', (req, res) => {
  const sessions = listSessions();
  res.json({ sessions });
});

app.get('/api/sessions/:code/standings', (req, res) => {
  const { code } = req.params;
  const condition = String(req.query.condition || 'all').toLowerCase();

  if (!['all', 'dry', 'wet'].includes(condition)) {
    return res.status(400).json({ error: 'Invalid condition, must be all|dry|wet' });
  }

  const session = getSessionByCode(code);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const standings = getStandings({ sessionId: session.id, condition });
  res.json({ session, condition, standings });
});

app.get('/api/sessions/:code/laps', (req, res) => {
  const { code } = req.params;

  const session = getSessionByCode(code);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }

  const laps = getLaps({ sessionId: session.id });
  res.json({ session, laps });
});

app.get('/api/championship/driver-totals', (req, res) => {
  const rows = getDriverTotalLaps();
  res.json({ drivers: rows });
});

app.get('/api/championship/drivers', (req, res) => {
  const seasonParam = req.query.season;
  let season = null;

  if (seasonParam != null && seasonParam !== '' && seasonParam !== 'all') {
    const parsed = Number(seasonParam);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return res.status(400).json({ error: 'Invalid season parameter' });
    }
    season = parsed;
  }

  const drivers = getDriverChampionship({ season });
  res.json({ season: season == null ? 'all' : season, drivers });
});

app.get('/api/championship/teams', (req, res) => {
  const seasonParam = req.query.season;
  let season = null;

  if (seasonParam != null && seasonParam !== '' && seasonParam !== 'all') {
    const parsed = Number(seasonParam);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return res.status(400).json({ error: 'Invalid season parameter' });
    }
    season = parsed;
  }

  const teams = getTeamChampionship({ season });
  res.json({ season: season == null ? 'all' : season, teams });
});

app.listen(PORT, () => {
  console.log(`BDL timing API listening on port ${PORT}`);
});
