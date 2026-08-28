# race-replay

An interactive web application for browsing, visualizing, and replaying historical horse racing data. Built around Equibase race chart PDFs imported with [pdf-importer](https://github.com/robinhowlett/pdf-importer), it combines a PDF-style race chart viewer with an animated 3D race replay engine, a live win probability model, and per-horse trip quality assessment.

![Race Replay Demo](docs/screenshots/replay-small.gif)

---

## Features

- **Race chart browser** — PDF-style running lines, fractional times, WPS payoffs, exotic bets, scratches, and race conditions, browsable by year/month/track
- **3D replay engine** — animated canvas replay of any race, with a drone camera that zooms and pans to follow the pack, fractional time accumulation, and a running order overlay
- **Win probability model** — SVG chart of each horse's win probability from gate to finish, derived from position, lengths behind, and sectional pace z-scores; toggle between position-only and position+pace models
- **Trip quality assessment** — per-horse pace z-scores compared against historical par times, with labels (`Strong Closer`, `Pace Collapse`, `Dominant`, etc.) and UPGRADE/DOWNGRADE signals

---

## Screenshots

### Race chart: running line, payoffs, and exotics

Races are browsed by year and month in the left sidebar. Clicking a track loads all races for that day in numbered tabs. Each tab displays a full Equibase-style chart.

![Race chart with running line and payoffs](docs/screenshots/04-stakes-race-chart.png)

### Win probability and trip quality

Below every chart, a "Win Probability by Call Point" panel shows each horse's live win probability at each point of call. The Position + Pace toggle adds sectional speed z-scores. Trip quality cards summarize each horse's pace profile.

![Win probability and trip quality](docs/screenshots/07-win-probability.png)

### Replay: gate start and mid-race

Clicking **▶ Replay Race** opens a canvas animation of the race. Horses are rendered as colored pentagons with program numbers. The drone camera follows the pack and zooms to fit.

| Gate | Mid-race (4f) |
|------|--------------|
| ![Gate](docs/screenshots/09-replay-open.png) | ![Mid-race](docs/screenshots/11-replay-mid.png) |

### Replay: finish

At the finish, horses are labeled and the running order overlay shows final positions.

![Finish](docs/screenshots/13-replay-finish.png)

---

## Prerequisites

- **[Node.js](https://nodejs.org/) 18 or later** — the application server
- **PostgreSQL 12 or later** — stores race data in the `handycapper` schema
  - The quickstart uses **[Docker Desktop](https://www.docker.com/products/docker-desktop/) or [Docker Engine](https://docs.docker.com/engine/install/)** to run PostgreSQL in a container; install one of these if you do not have PostgreSQL locally
- **[pdf-importer](https://github.com/robinhowlett/pdf-importer)** — the separate tool that parses Equibase race chart PDFs and writes them to the database; race-replay has no built-in importer

---

## Quickstart

### 1. Clone the repository

```bash
git clone https://github.com/robinhowlett/race-replay.git
cd race-replay
npm install
```

### 2. Configure the environment

```bash
cp .env.example .env
```

Open `.env` and set `DB_PASSWORD`:

```
DB_HOST=localhost
DB_PORT=5433        # 5433 matches the Docker Compose setup below; change to 5432 for a local PostgreSQL
DB_NAME=handycapper
DB_USER=handycapper
DB_PASSWORD=handycapper
DB_POOL_MAX=5
PORT=3737
```

> **Why port 5433?** The Docker Compose file maps the container's PostgreSQL to `localhost:5433` (not the default 5432). This avoids clashing with any PostgreSQL instance you may already have running locally. If you have an existing PostgreSQL installation you want to use instead, set `DB_PORT=5432` (or whatever port it listens on) and skip step 3.

### 3. Start PostgreSQL with Docker

[Docker](https://docs.docker.com/get-started/get-docker/) runs the database in an isolated container with no installation required. The `-d` flag runs it in the background.

```bash
docker compose up -d
```

This starts a PostgreSQL 16 container, creates the `handycapper` database and user, and applies `db/schema.sql` automatically on first start. Data persists in a named volume (`handycapper_data`) across restarts; re-running `docker compose up -d` on an already-initialized database is safe — the schema is only applied once.

To verify it is ready:

```bash
docker compose ps         # should show "healthy"
docker compose logs postgres | tail -5
```

To stop the container without deleting data:

```bash
docker compose down       # stops and removes the container; data volume is preserved
docker compose down -v    # also deletes the data volume (full reset)
```

### 4. Import race chart PDFs

race-replay reads data written by **[pdf-importer](https://github.com/robinhowlett/pdf-importer)**. Download the latest JAR and run it against a directory of Equibase race chart PDFs:

```bash
# Download the importer (requires Java 21+)
curl -L -o pdf-importer.jar \
  https://github.com/robinhowlett/pdf-importer/releases/download/v1.0.0.RELEASE/pdf-importer-1.0.0.RELEASE.jar

# Run it against your PDF directory (port 5433 matches the Docker Compose above)
IMPORTER_JDBC_URL="jdbc:postgresql://localhost:5433/handycapper" \
IMPORTER_DB_USER="handycapper" \
IMPORTER_DB_PASSWORD="handycapper" \
  java -Xmx4g -jar pdf-importer.jar /path/to/your/pdfs/
```

The importer tracks progress in `~/import-progress.db` (a SQLite file). If you interrupt and re-run, it skips already-imported files. A single PDF contains one race day; the sample PDF used in the gif above is [ARP_2016-07-24_race-charts.pdf](https://github.com/robinhowlett/pdf-importer/blob/master/src/test/resources/ARP_2016-07-24_race-charts.pdf) from the pdf-importer test suite.

> **Java requirement:** The importer requires Java 21 or later. Check with `java -version`. Download from [Adoptium](https://adoptium.net/) if needed.

### 5. Start the server

```bash
npm start
```

The server listens on `http://localhost:3737`.

> **Why port 3737?** It is non-standard and unlikely to conflict with other services on a development machine (unlike 3000 or 8080). Override with `PORT=<number>` in your `.env`.

Open your browser at **http://localhost:3737**. Select a year and month in the left sidebar, click a track, then select a race tab to view the chart. Click **▶ Replay Race** to open the animated replay.

For development with auto-restart on file changes:

```bash
npm run dev
```

---

## Configuration

All configuration is read from environment variables (or a `.env` file in the project root, via Node's `--env-file` support if you use Node 20.6+, or the `dotenv` approach in the start scripts).

| Variable | Default | Description |
|----------|---------|-------------|
| `DB_HOST` | `localhost` | PostgreSQL hostname |
| `DB_PORT` | `5432` | PostgreSQL port (use `5433` with the provided Docker Compose) |
| `DB_NAME` | `handycapper` | Database name |
| `DB_USER` | `handycapper` | Database user |
| `DB_PASSWORD` | *(required, no default)* | Database password |
| `DB_POOL_MAX` | `5` | Max concurrent connections in the pool |
| `PORT` | `3737` | HTTP port the server listens on |

---

## Using the app

### Browsing races

- **Year / Month dropdowns** — filter the sidebar to a specific month; the list shows at most 500 race days; use the month filter to narrow it down for large datasets
- **Filter tracks… field** — client-side text filter on track code and name
- **Clicking a track** — loads all races for that date at that track into numbered tabs (R1, R2, …); the first race loads automatically

### Race chart

Each race chart shows:

- **Header**: track name, date, race number, race name (if a stakes)
- **Info bar**: race type, grade, purse, post time, final time, weather, start comments; the **▶ Replay Race** button is here
- **Running line table**: every starter with last-raced info, program number, horse name, jockey, trainer, weight, medication/equipment, post position, position and lengths behind at each call point, official finish, odds, and run-of-race comments
- **Fractional times**: cumulative times at each call point (e.g. `:22.14`, `:45.30`, `1:09.45`)
- **WPS payoffs**: Win, Place, Show mutuel payoffs per $2 wagered
- **Exotic payoffs**: Exacta, Trifecta, Superfecta, Daily Double, etc. with pool sizes
- **Scratches**: withdrawn horses and reasons
- **Conditions**: the full race eligibility condition text
- **Footnotes**: the chartwriter's race narrative

### Replay

1. Click **▶ Replay Race** in the info bar
2. The modal opens at the **Gate** with horses lined up at the start
3. Press **▶ Play** to begin the animation
4. The **scrubber** (timeline slider) lets you jump to any point in the race
5. The **fractional times accumulator** (top left) shows split times as each call point is passed
6. The **running order overlay** (top right) shows the current top 8 horses in race order with their colors
7. The **drone camera** automatically zooms and pans to keep all horses visible; it pans back to the finish line after the race ends
8. Horses continue a short distance past the finish with easing (coast-out) before stopping

### Win probability

Two models are available via the **Position / Position + Pace** toggle:

- **Position only**: win probability derived from odds prior decayed by race progress, with a penalty proportional to lengths behind divided by furlongs remaining
- **Position + Pace**: adds a per-horse sectional speed z-score signal (horse's fps vs. historical par for that track/distance/surface), weighted by fraction of race completed

At the **Fin** call, the actual result is shown: winner = 100%, all others = 0%.

### Trip quality

Below the probability chart, a card for each starter shows:

- Section-by-section pace z-scores (fps vs. historical par)
- A summary label: `Dominant`, `Front Runner`, `Strong Closer`, `Pace Collapse`, `Strong Finish`, `Outclassed`, `Even Pace`, or `Normal`
- An **UPGRADE** or **DOWNGRADE** signal where applicable

---

## API

| Endpoint | Description |
|----------|-------------|
| `GET /api/years` | Years with data, descending |
| `GET /api/days?year=&month=` | Race days (date, track, race count); max 500 |
| `GET /api/races?date=&track=` | All races for a date+track |
| `GET /api/race/:id` | Full race: starters, POCs, fractionals, WPS, exotics, scratches |
| `GET /api/race/:id/win-probability` | Win probability series + trip quality for all starters |
| `GET /api/track-dates/:track` | All race dates for a track (last 200) |

---

## iRacing data (optional)

`scripts/iracing-fetch.js` is a standalone script — unrelated to the horse racing app above — that authenticates to the [iRacing Data API](https://members-ng.iracing.com/data) and dumps your recent race results, lap data, and member/career stats to local JSON files under `data/iracing/` (gitignored). It does not write to the `handycapper` database or touch the UI.

```bash
cp .env.example .env   # if you haven't already
```

Set `IRACING_EMAIL` and `IRACING_PASSWORD` in `.env` (your iRacing member login), then run:

```bash
npm run iracing:fetch
```

To avoid storing your password in `.env`, use the [1Password CLI](https://developer.1password.com/docs/cli/) instead: install `op`, run `op signin`, and set `IRACING_EMAIL_OP_REF`/`IRACING_PASSWORD_OP_REF` in `.env` to `op://vault/item/field` references (see `.env.example`) instead of `IRACING_EMAIL`/`IRACING_PASSWORD`. The script shells out to `op read` at runtime to resolve them.

This fetches, in order: member info, your most recent races (`IRACING_RECENT_RACE_LIMIT`, default 10), career/yearly stats, iRating and license (Safety Rating) history per category, and results + lap-by-lap data for each recent race. Note the Data API only exposes results/laps/stats — not raw car telemetry (`.ibt` files), which iRacing only writes locally during a session.

---

## Tech stack

| Layer | Technology |
|-------|-----------|
| Frontend | HTML5, CSS3, vanilla JavaScript (ES6+) |
| Backend | Node.js, Express 4 |
| Database | PostgreSQL 12+ (`handycapper` schema) |
| Replay canvas | HTML5 Canvas 2D |
| CI | GitHub Actions (Node 20, syntax check) |
