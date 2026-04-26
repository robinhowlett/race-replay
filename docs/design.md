# Horseracing Viewer - Design Reference

## Purpose

Horseracing Viewer is an interactive web application for browsing, visualizing, and replaying historical horse racing data. It provides a PDF-style race chart interface with comprehensive race statistics (finishing positions, odds, jockey/trainer details, pace calls, mutuel payoffs, exotic betting pools) and an animated 3D race replay engine that reconstructs the physical movement of horses around a 1-mile track, complete with fractional time tracking, running order overlays, and drone-camera cinematography.

## Tech Stack

**Languages:** JavaScript (ES6+), HTML5, CSS3
**Frontend Framework:** Vanilla JavaScript (no framework dependencies)
**Backend:** Node.js + Express.js 4.19
**Database:** PostgreSQL 11+ with custom schema (`handycapper` database)
**Key Dependencies:**
- `express` 4.19.2 — HTTP server and routing
- `pg` 8.11.5 — PostgreSQL client (node-postgres)
- `node` —— JavaScript runtime (module type: `"module"`)

## Architecture

### Entry Points

- **Backend Server:** `server.js` (port 3737)
  - Starts Express app, creates PostgreSQL pool connection
  - Serves static assets from `/public` directory
  - Listens on `http://localhost:3737`
  
- **Frontend:**
  - `/public/index.html` — Main HTML shell
  - `/public/app.js` — Navigation, race day UI, race chart builder
  - `/public/replay.js` — 3D replay engine with canvas rendering
  - `/public/style.css` — Styling (Georgia serif, dark blue sidebar, cream main area)

### Key Modules

**Backend (server.js):**
- `Pool` (pg) — PostgreSQL connection pool with 5 max connections
- `groupBy()` — Utility to group arrays by a key field
- REST API endpoints handling race data queries and aggregation
- Index creation on `handycapper.races` table for fast sidebar queries

**Frontend (app.js):**
- `init()` — Load available years, set up event listeners
- `loadDays()` — Fetch race days by year/month filter
- `loadRaceDay()` — Fetch all races for a specific date + track
- `loadRace()` — Fetch full race details (starters, fractionals, exotics, scratches)
- `buildRaceChart()` — Render race chart DOM (header, running line table, payoffs, exotics)
- `buildCallColumns()` — Extract distinct pace-call points for table columns
- Date/format utilities: `normalizeDate()`, `fmtDate()`, `fmtShortDate()`, `fmtOrdinal()`, `formatLengths()`

**Frontend (replay.js):**
- `Track` class — Geometry of a 1-mile horse racing oval; `point(fraction)` returns position + outward normal
- `buildFrames()` — Convert POC (points-of-call) data into animation keyframes
- `interpolateFrame(t)` — Linear interpolation between keyframes
- `updateCamera()` — Drone camera follow/zoom logic
- `drawFrame()` — Main canvas render (track, horses, UI overlays)
- `startReplay()`, `stopReplay()`, `startCoast()` — Animation lifecycle
- `drawHorse()`, `horseShape()` — Horse rendering as 5-point pentagons
- `drawFractionalMarkers()` — Track-side tick marks at each pace call
- `parseLateral()`, `buildLateralHints()` — Parse horse movement hints from narrative comments
- `buildLegend()` — Render horse legend with colors, favorites, winners

### Data Flow

1. **Page Load:** App loads → fetch available years → render year/month selectors
2. **Year/Month Filter:** User selects year/month → `loadDays()` → fetch race days from `/api/days` → render sidebar with date-grouped races
3. **Race Day Selection:** User clicks track in sidebar → `loadRaceDay()` → fetch races for that date+track → render race tabs, load first race
4. **Individual Race:** User clicks race tab → `loadRace()` → fetch race + starters + fractionals + exotics → `buildRaceChart()` → render full PDF-style chart
5. **Replay:** User clicks "Replay Race" button → `openReplay()` → `initReplay()` → build frames from starters/fractionals → render canvas
6. **Animation:** User presses Play → `startReplay()` → `requestAnimationFrame` loop calls `drawFrame()` → updates scrubber, displays fractional times

## Data Model

### Database Schema

**PostgreSQL database: `handycapper`**

#### Races Table
```
handycapper.races
- id (int, PK)
- date (date)
- track (varchar, 4-letter code, e.g. "KEE")
- track_name (varchar, full name)
- track_state (varchar, 2-letter state code)
- track_country (varchar)
- number (int, race number)
- race_name (varchar)
- type (varchar, e.g. "Stakes", "Maiden")
- code (varchar, race classification)
- breed (varchar, e.g. "Thoroughbred")
- grade (int, 1-4 for graded stakes)
- black_type (varchar, e.g. "Grade 1")
- distance_text (varchar, e.g. "1 1/16 Miles")
- distance_compact (varchar, e.g. "1 1/16m")
- furlongs (numeric, race distance in furlongs)
- surface (varchar, e.g. "Dirt", "Turf")
- course (varchar, e.g. "inner", "outer")
- track_condition (varchar, e.g. "Fast", "Sloppy")
- purse (numeric, prize money)
- purse_text (varchar, formatted purse)
- final_time (varchar, e.g. "1:42.30")
- number_of_runners (int)
- post_time (time)
- start_comments (varchar)
- weather (varchar)
- wind_speed (numeric)
- wind_direction (varchar)
- off_turf (boolean, if race moved from turf to dirt)
- conditions (text, race conditions prose)
- footnotes (text, long narrative about race events)

Indexes:
- idx_races_date ON (date)
- idx_races_date_track ON (date, track)
```

#### Starters Table
```
handycapper.starters
- id (int, PK)
- race_id (int, FK → races)
- program (varchar, post position printed on program, e.g. "1A", "12")
- pp (int, post position as integer)
- horse (varchar, horse name)
- weight (int, weight carried in lbs)
- jockey_allowance (int, weight allowance for apprentice jockey in lbs)
- jockey_first (varchar)
- jockey_last (varchar)
- trainer_last (varchar)
- medication_equipment (varchar, e.g. "L" for lasix, "B" for blinkers)
- odds (numeric)
- official_position (int, finishing position)
- finish_position (int, alternate finish column)
- winner (boolean)
- favorite (boolean)
- disqualified (boolean)
- position_dead_heat (boolean)
- comments (text, run-of-race narrative)
- last_raced_date (date)
- last_raced_track (varchar, 4-letter code)
- last_raced_number (int)
- last_raced_position (int)
```

#### Breeding Table
```
handycapper.breeding
- starter_id (int, FK → starters)
- color (varchar, e.g. "Bay", "Chestnut")
- sex (varchar, "C" for colt, "F" for filly, etc.)
- sire (varchar, sire name)
- dam (varchar, dam name)
- dam_sire (varchar)
- foaling_date (date)
```

#### Points of Call (POC) Table
```
handycapper.points_of_call
- id (int, PK)
- starter_id (int, FK → starters)
- point (int, internal POC identifier)
- feet (numeric, distance into race in feet)
- compact (varchar, label, e.g. "1/4", "1/2", "3/4", "Str", "Fin")
- furlongs (numeric, distance in furlongs)
- position (int, position at this call, e.g. 1st, 2nd)
- tot_len_bhd (numeric, total lengths behind leader)
- len_ahead (numeric, for leaders, lengths ahead of 2nd)
- wide (numeric, lateral offset in "lanes" from inner rail; 0 = rail, 2+ = wide)
```

#### Fractionals Table
```
handycapper.fractionals
- id (int, PK)
- race_id (int, FK → races)
- point (int)
- compact (varchar, e.g. "1/4", "1/2", "3/4", "1m")
- furlongs (numeric)
- feet (numeric)
- time (varchar, fractional time, e.g. "22.14", "45.23", "1:09.45")
```

#### WPS (Win/Place/Show) Payoffs Table
```
handycapper.wps
- id (int, PK)
- starter_id (int, FK → starters)
- type (varchar, "Win", "Place", or "Show")
- payoff (numeric, mutuel payoff per $2 wagered)
```

#### Exotics Table
```
handycapper.exotics
- id (int, PK)
- race_id (int, FK → races)
- name (varchar, e.g. "Exacta", "Trifecta", "Superfecta")
- winning_numbers (varchar, e.g. "4-7", "3-5-2", "2-4-6-8")
- payoff (numeric)
- pool (numeric, total pool size)
```

#### Scratches Table
```
handycapper.scratches
- id (int, PK)
- race_id (int, FK → races)
- horse (varchar)
- reason (varchar, e.g. "Trainer", "Veterinary")
```

## Key Capabilities

### REST API Endpoints

#### `GET /api/years`
Returns array of available years in descending order.
```
Response: [2024, 2023, 2022, ...]
```

#### `GET /api/days?year=2024&month=4`
Returns race days grouped by date and track. Supports optional year/month filters.
```
Response: [{
  date: "2024-04-01",
  track: "KEE",
  track_name: "Keeneland",
  track_state: "KY",
  track_country: "USA",
  race_count: 8
}, ...]
Limit: 500 entries (use month filter to narrow)
```

#### `GET /api/races?date=2024-04-01&track=KEE`
Returns all races for a specific race day.
```
Response: [{
  id: 12345,
  number: 1,
  race_name: "Elkhorn Stakes",
  type: "Stakes",
  distance_text: "1 1/8 Miles",
  surface: "Turf",
  purse: 250000,
  post_time: "13:00:00",
  ...
}, ...]
```

#### `GET /api/race/:id`
Returns complete race data including starters with enriched info (breeding, WPS), fractionals, exotics, scratches.
```
Response: {
  race: { ...full race object },
  starters: [{
    id, program, horse, weight, jockey_first, jockey_last, trainer_last,
    official_position, winner, favorite, disqualified,
    odds, comments, last_raced_date, last_raced_track, ...
    color, sex, sire, dam, foaling_date (from breeding join),
    wps: [{ type, payoff }, ...],
    points_of_call: [{
      point, feet, compact, furlongs, position,
      tot_len_bhd, len_ahead, wide
    }, ...]
  }, ...],
  fractionals: [{ point, compact, furlongs, feet, time }, ...],
  exotics: [{ name, winning_numbers, payoff, pool }, ...],
  scratches: [{ horse, reason }, ...]
}
```

#### `GET /api/track-dates/:track`
Returns all race dates for a specific track (last 200 in descending order).
```
Response: [{ date: "2024-04-01" }, ...]
```

### Frontend Features

**Race Chart Display:**
- Filterable sidebar: year/month dropdowns + track name search
- Race day picker grouped by date
- Race tabs for all races on a selected day
- PDF-style race chart with header (track name, date, race number, distance, surface, condition)
- Info bar with type, grade, purse, post time, final time, weather, start comments
- Running line table showing all starters with:
  - Last race info (date, track, position)
  - Program, horse name, jockey, trainer
  - Weight + allowance
  - Medication/equipment
  - Post position
  - Pace calls (1/4, 1/2, 3/4, Str, Fin columns showing position + lengths behind)
  - Official finish position
  - Odds
  - Run-of-race comments
- Fractional times bar (compact display of each call's time)
- WPS (Win/Place/Show) mutuel payoffs
- Exotic bet payoffs (Exacta, Trifecta, Superfecta, etc.)
- Scratches list
- Race conditions narrative
- Footnotes/race details

**Race Replay Engine:**
- 3D canvas animation of 1-mile oval track
  - Infield (green), dirt band (brown), outer/inner rails
  - Finish line with striped markings
  - Fractional call tick marks that light up as race progresses
- Horse representation as colored 5-point pentagons (compact shape, ~9×11px)
  - 18-color palette to distinguish all runners
  - Program number centered on each horse
  - Outlines (white on normal horses, gold on winner at finish)
  - Drop shadows
  - Name labels for leader and at finish
- Drone camera that:
  - Smoothly zooms to fit all horses on screen
  - Pans to follow the pack
  - Returns to finish-line view after race ends
  - Fully tracks view for gate scene
- Fractional time accumulator (left side, displays split times in sequence)
- Running order overlay (right side, top 9 horses in race order with colors)
- Scrubber (timeline) for manual frame-by-frame playback
- Play/Pause button
- Post-finish coast animation (horses continue 2 furlongs past finish with ease-out deceleration)
- Call label display (Gate, 1/4, 1/2, 3/4, Str, Fin, etc.)
- Legend showing all starters with favorite (★) and winner (🏆) badges

**Narrative Enhancement:**
- Horse movement hints extracted from race comments and footnotes
- Pattern matching for "wide", "inside", "rail", "between", "drifted out", "blocked"
- Lateral spread controlled by:
  - POC `wide` field (literal distance in lanes)
  - Parse comments for numeric quantifiers ("4 wide", "three wide")
  - Fallback to running position for horses without explicit data
  - Capped to track surface width for realism

## Input/Output

### Inputs

- **PostgreSQL Database:** Expects `handycapper` database with schema as defined above (populated externally)
- **Configuration:** 
  - Hardcoded PostgreSQL credentials in `server.js`:
    - Host: `localhost`
    - Port: `5432`
    - Database: `handycapper`
    - User: `handycapper`
    - Password: `handycapper`
  - Hardcoded port: `3737`
- **User Interactions:**
  - Year/month dropdown selections
  - Track name search filter
  - Click race day in sidebar to load race list
  - Click race tab to view chart
  - Click "Replay Race" button to start animation
  - Play/Pause button
  - Scrubber (timeline slider) for frame navigation

### Outputs

**Frontend:**
- HTML rendering of race chart (table, payoffs, exotics)
- Canvas 2D animation (replay engine)
- JSON API responses (REST endpoints)

**Display:**
- Browser UI at `http://localhost:3737`
- Chrome/Firefox/Safari compatible
- Responsive layout (sidebar left, main area right)
- Dark blue sidebar (#1c2841), cream background (#f5f0e8)

## Configuration

### Environment Variables
None currently required. All configuration is hardcoded in `server.js`.

### Database Connection Parameters (in server.js, line 10-17)
```javascript
const pool = new Pool({
  host: 'localhost',      // PostgreSQL server
  port: 5432,             // Standard PostgreSQL port
  database: 'handycapper', // Database name
  user: 'handycapper',     // Database user
  password: 'handycapper', // Database password (hardcoded)
  max: 5,                 // Max concurrent connections
});
```

### Server Configuration
- **Port:** 3737 (hardcoded in server.js, line 168)
- **Static Assets Directory:** `/public`
- **Index Creation:** Automatic on startup for `handycapper.races(date)` and `handycapper.races(date, track)`

### Startup
```bash
npm start          # Run server.js with node
npm run dev        # Run with --watch flag for development
```

## Integration Points

### External APIs Consumed
- PostgreSQL Server (direct TCP connection on localhost:5432)

### APIs Exposed
- HTTP REST API (see endpoints above)
- Server listens on `localhost:3737`

### File Formats Read/Written
- **Input:** PostgreSQL database dump format (custom format via `pg_dump`)
- **Output:** JSON (API responses), HTML (rendered charts), Canvas 2D (replay animations)

### IPC/Messaging
- Client-Server: HTTP/JSON over TCP
- No WebSockets or long-polling (stateless REST only)

### Browser Storage
- No localStorage or sessionStorage used
- All state passed via API calls and DOM (client-side)
- Scrubber position stored in input field value

### Static Assets
- HTML: `/public/index.html` (single-page app shell)
- JavaScript: `/public/app.js` (navigation/chart), `/public/replay.js` (animation)
- CSS: `/public/style.css` (styling)
- Served via Express `static()` middleware

