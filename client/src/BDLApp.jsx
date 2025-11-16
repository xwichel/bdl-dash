import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'

const API_BASE = import.meta.env.VITE_BDL_API_BASE || 'http://127.0.0.1:4000'

function parseSeasonFromCode(code) {
  if (!code) return null
  const match = code.match(/bdl_season_(\d+)/i)
  if (!match) return null
  return Number.parseInt(match[1], 10)
}

function formatLapTime(ms) {
  if (ms == null || Number.isNaN(ms)) return '–'
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  const milliseconds = ms % 1000
  const paddedSeconds = seconds.toString().padStart(2, '0')
  const paddedMs = milliseconds.toString().padStart(3, '0')
  return `${minutes}:${paddedSeconds}.${paddedMs}`
}

function getTeamShortCode(teamName, teamCode, teamId) {
  if (teamCode && teamCode.trim().length > 0) return teamCode.trim().toUpperCase()
  if (teamName && teamName.trim().length > 0) {
    const parts = teamName.trim().split(/\s+/)
    if (parts.length === 1) return parts[0].slice(0, 3).toUpperCase()
    return parts
      .map((p) => p[0])
      .join('')
      .slice(0, 3)
      .toUpperCase()
  }
  if (teamId != null) return String(teamId).padStart(3, '0')
  return 'BDL'
}

function TeamBlock({ teamId, teamName, teamCode, teamPrimaryColor }) {
  const [useLogoFallback, setUseLogoFallback] = useState(false)
  const [hasImage, setHasImage] = useState(false)

  const isIndependent =
    teamId == null && (!teamName || teamName.toLowerCase() === 'independent')

  const code = isIndependent ? '–' : getTeamShortCode(teamName, teamCode, teamId)
  const style = !isIndependent && teamPrimaryColor ? { background: teamPrimaryColor } : undefined

  const primaryImageSrc = !isIndependent && teamId != null ? `/teams/timage_${teamId}.png` : null
  const fallbackImageSrc = !isIndependent && teamId != null ? `/teams/tlogo_${teamId}.png` : null
  const imageSrc = useLogoFallback ? fallbackImageSrc : primaryImageSrc

  if (isIndependent) {
    return (
      <span className="cell-team">
        <span className="team-name">{teamName || 'Independent'}</span>
      </span>
    )
  }

  return (
    <span className="cell-team">
      <span className="team-badge" style={style}>
        {imageSrc ? (
          <img
            src={imageSrc}
            alt={teamName || code}
            className="team-image"
            onLoad={() => setHasImage(true)}
            onError={(e) => {
              if (!useLogoFallback && fallbackImageSrc) {
                setUseLogoFallback(true)
                setHasImage(false)
                return
              }
              // both primary and fallback failed: hide image, show text only
              setHasImage(false)
              e.currentTarget.style.display = 'none'
            }}
          />
        ) : null}
        <span
          className="team-badge-code"
          style={hasImage ? { opacity: 0 } : undefined}
        >
          {code}
        </span>
      </span>
      <span className="team-name">{teamName}</span>
    </span>
  )
}

function GapCell({ finalGap, rowIndex, deltaToggleCount }) {
  const [display, setDisplay] = useState(finalGap)
  const lastToggleRef = useRef(deltaToggleCount)

  // Keep display in sync on first render and when data changes without a delta toggle
  useEffect(() => {
    if (deltaToggleCount === lastToggleRef.current) {
      setDisplay(finalGap)
    }
  }, [finalGap, deltaToggleCount])

  // Scramble the gap briefly when delta mode is toggled
  useEffect(() => {
    if (deltaToggleCount === lastToggleRef.current) return
    lastToggleRef.current = deltaToggleCount

    if (!finalGap || finalGap === '–') {
      setDisplay(finalGap)
      return
    }

    const steps = 4
    const baseDuration = 40
    let cancelled = false

    const runStep = (stepIndex) => {
      if (cancelled) return
      if (stepIndex >= steps) {
        setDisplay(finalGap)
        return
      }

      const t = stepIndex / (steps - 1) // 0..1
      const jitterScale = 1 - t * 0.7
      const randomBase = Math.random() * 1.8 * jitterScale
      setDisplay(`+${randomBase.toFixed(3)}`)

      const easeOut = 1 - Math.pow(1 - t, 2)
      const delay = baseDuration + easeOut * 90 + rowIndex * 4

      setTimeout(() => runStep(stepIndex + 1), delay)
    }

    runStep(0)

    return () => {
      cancelled = true
    }
  }, [finalGap, rowIndex, deltaToggleCount])

  return <span className="cell-gap">{display}</span>
}

function BDLApp() {
  const [sessions, setSessions] = useState([])
  const [selectedSeason, setSelectedSeason] = useState('all')
  const [selectedSession, setSelectedSession] = useState(null)
  const [condition, setCondition] = useState('dry')
  const [deltaMode, setDeltaMode] = useState('previous') // 'leader' | 'previous'
  const [standings, setStandings] = useState([])
  const [totalLapsDrivers, setTotalLapsDrivers] = useState([])
  const [driverChampRows, setDriverChampRows] = useState([])
  const [teamChampRows, setTeamChampRows] = useState([])
  const [loadingSessions, setLoadingSessions] = useState(true)
  const [loadingStandings, setLoadingStandings] = useState(false)
  const [loadingTotals, setLoadingTotals] = useState(false)
  const [loadingDriverChamp, setLoadingDriverChamp] = useState(false)
  const [loadingTeamChamp, setLoadingTeamChamp] = useState(false)
  const [error, setError] = useState(null)

  const [deltaToggleCount, setDeltaToggleCount] = useState(0)
  const deltaModeRef = useRef(deltaMode)

  const [viewMode, setViewMode] = useState('track') // 'track' | 'totalLaps' | 'driverChamp' | 'teamChamp'
  const [viewMenuOpen, setViewMenuOpen] = useState(false)
  const [trackSort, setTrackSort] = useState('time') // 'time' | 'laps'

  useEffect(() => {
    if (deltaModeRef.current !== deltaMode) {
      deltaModeRef.current = deltaMode
      setDeltaToggleCount((c) => c + 1)
    }
  }, [deltaMode])

  useEffect(() => {
    async function loadSessions() {
      try {
        setLoadingSessions(true)
        setError(null)
        const res = await fetch(`${API_BASE}/api/sessions`)
        if (!res.ok) {
          throw new Error(`Failed to load sessions (${res.status})`)
        }
        const data = await res.json()
        const list = data.sessions || []

        const enriched = list.map((s) => ({
          ...s,
          season: parseSeasonFromCode(s.code),
        }))

        setSessions(enriched)

        if (enriched.length > 0) {
          const seasons = [...new Set(enriched.map((s) => s.season).filter((x) => x != null))]
          const maxSeason = seasons.length > 0 ? Math.max(...seasons) : null
          if (maxSeason != null) {
            setSelectedSeason(maxSeason)
            const firstInSeason = enriched.find((s) => s.season === maxSeason) || enriched[0]
            setSelectedSession(firstInSeason)
          } else {
            setSelectedSeason('all')
            setSelectedSession(enriched[0])
          }
        }
      } catch (err) {
        setError(err.message || 'Failed to load sessions')
      } finally {
        setLoadingSessions(false)
      }
    }

    loadSessions()
  }, [])

  const seasons = useMemo(() => {
    const unique = new Set()
    sessions.forEach((s) => {
      if (s.season != null) unique.add(s.season)
    })
    return [...unique].sort((a, b) => a - b)
  }, [sessions])

  const filteredSessions = useMemo(() => {
    if (selectedSeason === 'all') return sessions
    return sessions.filter((s) => s.season === selectedSeason)
  }, [sessions, selectedSeason])

  const handleViewModeChange = (mode) => {
    setViewMode(mode)
    setViewMenuOpen(false)
  }

  useEffect(() => {
    if (!filteredSessions.length) {
      setSelectedSession(null)
      return
    }
    if (!selectedSession || !filteredSessions.some((s) => s.code === selectedSession.code)) {
      setSelectedSession(filteredSessions[0])
    }
  }, [filteredSessions, selectedSession])

  useEffect(() => {
    if (viewMode !== 'track') return

    async function loadStandings() {
      if (!selectedSession) return
      try {
        setLoadingStandings(true)
        setError(null)
        const res = await fetch(
          `${API_BASE}/api/sessions/${encodeURIComponent(
            selectedSession.code,
          )}/standings?condition=${condition}`,
        )
        if (!res.ok) {
          throw new Error(`Failed to load standings (${res.status})`)
        }
        const data = await res.json()
        setStandings(data.standings || [])
      } catch (err) {
        setError(err.message || 'Failed to load standings')
      } finally {
        setLoadingStandings(false)
      }
    }

    loadStandings()
  }, [selectedSession, condition, viewMode])

  useEffect(() => {
    if (viewMode !== 'totalLaps') return

    async function loadTotals() {
      try {
        setLoadingTotals(true)
        setError(null)
        const res = await fetch(`${API_BASE}/api/championship/driver-totals`)
        if (!res.ok) {
          throw new Error(`Failed to load totals (${res.status})`)
        }
        const data = await res.json()
        setTotalLapsDrivers(data.drivers || [])
      } catch (err) {
        setError(err.message || 'Failed to load totals')
      } finally {
        setLoadingTotals(false)
      }
    }

    loadTotals()
  }, [viewMode])

  useEffect(() => {
    if (viewMode !== 'driverChamp') return

    async function loadDriverChamp() {
      try {
        setLoadingDriverChamp(true)
        setError(null)
        const seasonParam = selectedSeason === 'all' ? 'all' : selectedSeason
        const res = await fetch(
          `${API_BASE}/api/championship/drivers?season=${encodeURIComponent(seasonParam)}`,
        )
        if (!res.ok) {
          throw new Error(`Failed to load driver championship (${res.status})`)
        }
        const data = await res.json()
        setDriverChampRows(data.drivers || [])
      } catch (err) {
        setError(err.message || 'Failed to load driver championship')
      } finally {
        setLoadingDriverChamp(false)
      }
    }

    loadDriverChamp()
  }, [viewMode, selectedSeason])

  useEffect(() => {
    if (viewMode !== 'teamChamp') return

    async function loadTeamChamp() {
      try {
        setLoadingTeamChamp(true)
        setError(null)
        const seasonParam = selectedSeason === 'all' ? 'all' : selectedSeason
        const res = await fetch(
          `${API_BASE}/api/championship/teams?season=${encodeURIComponent(seasonParam)}`,
        )
        if (!res.ok) {
          throw new Error(`Failed to load team championship (${res.status})`)
        }
        const data = await res.json()
        setTeamChampRows(data.teams || [])
      } catch (err) {
        setError(err.message || 'Failed to load team championship')
      } finally {
        setLoadingTeamChamp(false)
      }
    }

    loadTeamChamp()
  }, [viewMode, selectedSeason])

  const leaderBestMs = standings.length > 0 ? standings[0].best_lap_ms : null
  const driverLeaderPoints =
    driverChampRows.length > 0 && driverChampRows[0].points != null
      ? driverChampRows[0].points
      : null
  const teamLeaderPoints =
    teamChampRows.length > 0 && teamChampRows[0].points != null
      ? teamChampRows[0].points
      : null

  const sortedStandings = useMemo(() => {
    if (!standings || standings.length === 0) return []
    if (trackSort === 'laps') {
      const copy = [...standings]
      copy.sort((a, b) => {
        const lapsA = a.laps ?? 0
        const lapsB = b.laps ?? 0
        if (lapsB !== lapsA) return lapsB - lapsA
        const bestA = a.best_lap_ms ?? Number.MAX_SAFE_INTEGER
        const bestB = b.best_lap_ms ?? Number.MAX_SAFE_INTEGER
        return bestA - bestB
      })
      return copy
    }
    return standings
  }, [standings, trackSort])

  const handleSeasonClick = (value) => {
    setSelectedSeason(value)
  }

  const viewModeLabel =
    viewMode === 'track'
      ? 'Track'
      : viewMode === 'totalLaps'
      ? 'Total laps'
      : viewMode === 'driverChamp'
      ? 'Drivers'
      : 'Teams'

  const displayTrackName = selectedSession?.track || selectedSession?.name || 'Unnamed track'
  const leaderboardKey = `${selectedSession?.code || 'none'}-${condition}`

  return (
    <div className="app-root">
      <div className="app-shell">
        <header className="app-header">
          <div className="brand">
            <div className="brand-mark">
              <span className="brand-mark-inner" />
            </div>
            <div className="brand-text">
              <span className="brand-title">Boat Drift League</span>
              <span className="brand-subtitle">Official Leaderboards</span>
            </div>
          </div>
          <div className="leaderboard-controls">
            <div className="condition-tabs" style={{ marginRight: '0.5rem' }}>
              <button
                type="button"
                className={`condition-tab ${
                  selectedSeason === 'all' ? 'condition-tab-active' : ''
                }`}
                onClick={() => handleSeasonClick('all')}
              >
                All
              </button>
              {seasons.map((season) => (
                <button
                  key={season}
                  type="button"
                  className={`condition-tab ${
                    selectedSeason === season ? 'condition-tab-active' : ''
                  }`}
                  onClick={() => handleSeasonClick(season)}
                >
                  S{season}
                </button>
              ))}
            </div>
            <div className="view-menu-anchor">
              <button
                type="button"
                className="pill pill-small view-menu-trigger"
                onClick={() => setViewMenuOpen((open) => !open)}
              >
                {viewModeLabel}
                <span className="view-menu-caret">▾</span>
              </button>
              {viewMenuOpen && (
                <div className="view-menu">
                  <button
                    type="button"
                    className={`view-menu-item ${
                      viewMode === 'track' ? 'view-menu-item-active' : ''
                    }`}
                    onClick={() => handleViewModeChange('track')}
                  >
                    Track
                  </button>
                  <button
                    type="button"
                    className={`view-menu-item ${
                      viewMode === 'totalLaps' ? 'view-menu-item-active' : ''
                    }`}
                    onClick={() => handleViewModeChange('totalLaps')}
                  >
                    Total laps
                  </button>
                  <button
                    type="button"
                    className={`view-menu-item ${
                      viewMode === 'driverChamp' ? 'view-menu-item-active' : ''
                    }`}
                    onClick={() => handleViewModeChange('driverChamp')}
                  >
                    Drivers
                  </button>
                  <button
                    type="button"
                    className={`view-menu-item ${
                      viewMode === 'teamChamp' ? 'view-menu-item-active' : ''
                    }`}
                    onClick={() => handleViewModeChange('teamChamp')}
                  >
                    Teams
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="app-main">
          <div className="layout">
            <section
              className={`sessions-panel ${
                viewMode === 'track' ? '' : 'sessions-panel-disabled'
              }`}
            >
              <div className="panel-header">
                <span className="panel-title">Tracks</span>
                {loadingSessions && <span className="pill pill-small">Loading</span>}
              </div>
              {error && (
                <div className="error-banner">
                  <span>{error}</span>
                </div>
              )}
              {filteredSessions.length === 0 && !loadingSessions ? (
                <div className="empty-state">
                  <p>No tracks yet.</p>
                  <p className="empty-sub">
                    Sync laps from your Boat Drift League server to see leaderboards here.
                  </p>
                </div>
              ) : (
                <ul className="session-list">
                  {filteredSessions.map((session) => {
                    const isActive =
                      selectedSession && selectedSession.code === session.code
                    const trackLabel = session.track || session.name || 'Unnamed track'
                    return (
                      <li key={session.id}>
                        <button
                          type="button"
                          className={`session-item ${
                            isActive ? 'session-item-active' : ''
                          }`}
                          onClick={() => {
                            if (viewMode !== 'track') return
                            setSelectedSession(session)
                          }}
                        >
                          <div className="session-meta">
                            <span className="session-code">{trackLabel}</span>
                          </div>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            <section className="leaderboard-panel">
              <div className="leaderboard-header">
                <div className="leaderboard-header-main">
                  {viewMode === 'track' && (
                    <span className="leaderboard-title">
                      {displayTrackName || 'No track selected'}
                    </span>
                  )}
                  {viewMode === 'totalLaps' && (
                    <span className="leaderboard-title">Total laps driven</span>
                  )}
                  {viewMode === 'driverChamp' && (
                    <span className="leaderboard-title">Driver championship</span>
                  )}
                  {viewMode === 'teamChamp' && (
                    <span className="leaderboard-title">Team championship</span>
                  )}
                </div>
                <div className="leaderboard-controls">
                  {viewMode === 'track' && (
                    <div className="condition-tabs" style={{ marginRight: '0.6rem' }}>
                      {['dry', 'wet'].map((c) => (
                        <button
                          key={c}
                          type="button"
                          className={`condition-tab ${
                            condition === c ? 'condition-tab-active' : ''
                          }`}
                          onClick={() => setCondition(c)}
                        >
                          {c.charAt(0).toUpperCase() + c.slice(1)}
                        </button>
                      ))}
                    </div>
                  )}
                  {(viewMode === 'track' || viewMode === 'driverChamp' || viewMode === 'teamChamp') && (
                    <button
                      type="button"
                      className={`delta-pill ${
                        deltaMode === 'previous' ? 'delta-pill-active' : ''
                      }`}
                      onClick={() =>
                        setDeltaMode((prev) => (prev === 'leader' ? 'previous' : 'leader'))
                      }
                      aria-label="Toggle delta mode (leader / car ahead)"
                    >
                      Δ
                    </button>
                  )}
                  {viewMode === 'track' && loadingStandings && (
                    <span className="pill pill-small pill-subtle">Updating</span>
                  )}
                  {viewMode === 'driverChamp' && loadingDriverChamp && (
                    <span className="pill pill-small pill-subtle">Updating</span>
                  )}
                  {viewMode === 'teamChamp' && loadingTeamChamp && (
                    <span className="pill pill-small pill-subtle">Updating</span>
                  )}
                </div>
              </div>

              <div className="leaderboard">
                {viewMode === 'track' && (
                  <>
                    <div className="leaderboard-head">
                      <span className="col-pos">P</span>
                      <span className="col-team">Team</span>
                      <span className="col-driver">Driver</span>
                      <button
                        type="button"
                        className={`col-lap col-sort ${
                          trackSort === 'time' ? 'col-sort-active' : ''
                        }`}
                        onClick={() => setTrackSort('time')}
                      >
                        Best lap
                      </button>
                      <span className="col-gap">Δ</span>
                      <button
                        type="button"
                        className={`col-laps col-sort ${
                          trackSort === 'laps' ? 'col-sort-active' : ''
                        }`}
                        onClick={() => setTrackSort('laps')}
                      >
                        Laps
                      </button>
                    </div>
                    {sortedStandings.length === 0 ? (
                      <div className="leaderboard-empty">
                        {selectedSession
                          ? 'No laps recorded yet for this track/condition.'
                          : 'Select a track to see the leaderboard.'}
                      </div>
                    ) : (
                      <ul key={leaderboardKey} className="leaderboard-body">
                        {sortedStandings.map((entry, index) => {
                          const pos = index + 1
                          const bestMs = entry.best_lap_ms
                          const gapToLeader =
                            leaderBestMs != null && bestMs != null
                              ? (bestMs - leaderBestMs) / 1000
                              : null
                          const prevBestMs =
                            index > 0 ? sortedStandings[index - 1].best_lap_ms : null
                          const gapToPrev =
                            index > 0 && prevBestMs != null && bestMs != null
                              ? (bestMs - prevBestMs) / 1000
                              : null

                          let gap = '–'
                          if (bestMs != null && pos > 1) {
                            const value =
                              deltaMode === 'leader' ? gapToLeader : gapToPrev || gapToLeader
                            if (value != null && value > 0) {
                              gap = `+${value.toFixed(3)}`
                            }
                          }

                          const team = entry.team || ''
                          const teamName = team || 'Independent'
                          const teamCode = entry.team_code || null
                          const teamId = entry.team_id ?? null
                          const teamPrimaryColor = entry.team_primary_color || null
                          const laps = entry.laps ?? null

                          return (
                            <li
                              key={entry.driver_id ?? entry.name ?? pos}
                              className="leaderboard-row"
                            >
                              <span className="cell-pos">{pos}</span>
                              <TeamBlock
                                teamId={teamId}
                                teamName={teamName}
                                teamCode={teamCode}
                                teamPrimaryColor={teamPrimaryColor}
                              />
                              <span className="cell-driver">
                                <span
                                  className="driver-avatar"
                                  style={
                                    teamPrimaryColor
                                      ? {
                                          background: `radial-gradient(circle at 25% 20%, #ffffff, ${teamPrimaryColor} 40%, ${teamPrimaryColor} 100%)`,
                                        }
                                      : undefined
                                  }
                                >
                                  {entry.name ? entry.name.charAt(0).toUpperCase() : '?'}
                                </span>
                                <span className="driver-name">{entry.name}</span>
                              </span>
                              <span className="cell-lap">{formatLapTime(bestMs)}</span>
                              <GapCell
                                finalGap={gap}
                                rowIndex={index}
                                deltaToggleCount={deltaToggleCount}
                              />
                              <span className="cell-laps">{laps != null ? laps : '–'}</span>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </>
                )}
                {viewMode === 'totalLaps' && (
                  <>
                    <div className="leaderboard-head">
                      <span className="col-pos">P</span>
                      <span className="col-team">Team</span>
                      <span className="col-driver">Driver</span>
                      <span className="col-lap">Total laps</span>
                    </div>
                    {totalLapsDrivers.length === 0 ? (
                      <div className="leaderboard-empty">
                        {loadingTotals
                          ? 'Loading total laps…'
                          : 'No laps recorded yet for this server.'}
                      </div>
                    ) : (
                      <ul className="leaderboard-body">
                        {totalLapsDrivers.map((entry, index) => {
                          const pos = index + 1
                          const team = entry.team || ''
                          const teamName = team || 'Independent'
                          const teamCode = entry.team_code || null
                          const teamId = entry.team_id ?? null
                          const teamPrimaryColor = entry.team_primary_color || null
                          const laps = entry.total_laps ?? null

                          return (
                            <li
                              key={entry.driver_id ?? entry.name ?? pos}
                              className="leaderboard-row"
                            >
                              <span className="cell-pos">{pos}</span>
                              <TeamBlock
                                teamId={teamId}
                                teamName={teamName}
                                teamCode={teamCode}
                                teamPrimaryColor={teamPrimaryColor}
                              />
                              <span className="cell-driver">
                                <span
                                  className="driver-avatar"
                                  style={
                                    teamPrimaryColor
                                      ? {
                                          background: `radial-gradient(circle at 25% 20%, #ffffff, ${teamPrimaryColor} 40%, ${teamPrimaryColor} 100%)`,
                                        }
                                      : undefined
                                  }
                                >
                                  {entry.name ? entry.name.charAt(0).toUpperCase() : '?'}
                                </span>
                                <span className="driver-name">{entry.name}</span>
                              </span>
                              <span className="cell-lap">{laps != null ? laps : '–'}</span>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </>
                )}
                {viewMode === 'driverChamp' && (
                  <>
                    <div className="leaderboard-head">
                      <span className="col-pos">P</span>
                      <span className="col-team">Team</span>
                      <span className="col-driver">Driver</span>
                      <span className="col-lap">Points</span>
                      <span className="col-gap">Δ</span>
                      <span className="col-laps">Wins</span>
                    </div>
                    {driverChampRows.length === 0 ? (
                      <div className="leaderboard-empty">
                        {loadingDriverChamp
                          ? 'Loading driver championship…'
                          : 'No results yet for this season.'}
                      </div>
                    ) : (
                      <ul className="leaderboard-body">
                        {driverChampRows.map((entry, index) => {
                          const pos = index + 1
                          const team = entry.team || ''
                          const teamName = team || 'Independent'
                          const teamCode = entry.team_code || null
                          const teamId = entry.team_id ?? null
                          const teamPrimaryColor = entry.team_primary_color || null
                          const points = entry.points ?? 0
                          const wins = entry.wins ?? 0
                          const prevPoints =
                            index > 0 && driverChampRows[index - 1].points != null
                              ? driverChampRows[index - 1].points
                              : null

                          const diffLeader =
                            driverLeaderPoints != null ? driverLeaderPoints - points : null
                          const diffPrev =
                            prevPoints != null ? prevPoints - points : null

                          let gapDisplay = '–'
                          if (pos > 1) {
                            const chosen =
                              deltaMode === 'leader'
                                ? diffLeader
                                : diffPrev != null
                                  ? diffPrev
                                  : diffLeader
                            if (chosen != null && chosen > 0) {
                              gapDisplay = `+${chosen}`
                            }
                          }

                          return (
                            <li
                              key={entry.driver_id ?? entry.name ?? pos}
                              className="leaderboard-row"
                            >
                              <span className="cell-pos">{pos}</span>
                              <TeamBlock
                                teamId={teamId}
                                teamName={teamName}
                                teamCode={teamCode}
                                teamPrimaryColor={teamPrimaryColor}
                              />
                              <span className="cell-driver">
                                <span
                                  className="driver-avatar"
                                  style={
                                    teamPrimaryColor
                                      ? {
                                          background: `radial-gradient(circle at 25% 20%, #ffffff, ${teamPrimaryColor} 40%, ${teamPrimaryColor} 100%)`,
                                        }
                                      : undefined
                                  }
                                >
                                  {entry.name ? entry.name.charAt(0).toUpperCase() : '?'}
                                </span>
                                <span className="driver-name">{entry.name}</span>
                              </span>
                              <span className="cell-lap">{points}</span>
                              <span className="cell-gap">{gapDisplay}</span>
                              <span className="cell-laps">{wins}</span>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </>
                )}
                {viewMode === 'teamChamp' && (
                  <>
                    <div className="leaderboard-head">
                      <span className="col-pos">P</span>
                      <span className="col-team">Team</span>
                      <span className="col-driver">Drivers</span>
                      <span className="col-lap">Points</span>
                      <span className="col-gap">Δ</span>
                      <span className="col-laps">Wins</span>
                    </div>
                    {teamChampRows.length === 0 ? (
                      <div className="leaderboard-empty">
                        {loadingTeamChamp
                          ? 'Loading team championship…'
                          : 'No team results yet for this season.'}
                      </div>
                    ) : (
                      <ul className="leaderboard-body">
                        {teamChampRows.map((entry, index) => {
                          const pos = index + 1
                          const teamName = entry.team || 'Independent'
                          const teamCode = entry.team_code || null
                          const teamId = entry.team_id ?? null
                          const teamPrimaryColor = entry.team_primary_color || null
                          const points = entry.points ?? 0
                          const wins = entry.wins ?? 0
                          const driverCount = entry.driver_count ?? 0
                          const prevPoints =
                            index > 0 && teamChampRows[index - 1].points != null
                              ? teamChampRows[index - 1].points
                              : null

                          const diffLeader =
                            teamLeaderPoints != null ? teamLeaderPoints - points : null
                          const diffPrev =
                            prevPoints != null ? prevPoints - points : null

                          let gapDisplay = '–'
                          if (pos > 1) {
                            const chosen =
                              deltaMode === 'leader'
                                ? diffLeader
                                : diffPrev != null
                                  ? diffPrev
                                  : diffLeader
                            if (chosen != null && chosen > 0) {
                              gapDisplay = `+${chosen}`
                            }
                          }

                          return (
                            <li key={teamId ?? teamName ?? pos} className="leaderboard-row">
                              <span className="cell-pos">{pos}</span>
                              <TeamBlock
                                teamId={teamId}
                                teamName={teamName}
                                teamCode={teamCode}
                                teamPrimaryColor={teamPrimaryColor}
                              />
                              <span className="cell-driver">{driverCount}</span>
                              <span className="cell-lap">{points}</span>
                              <span className="cell-gap">{gapDisplay}</span>
                              <span className="cell-laps">{wins}</span>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </>
                )}
              </div>
            </section>
          </div>
        </main>
      </div>
    </div>
  )
}

export default BDLApp
