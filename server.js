import express from 'express';
import pg from 'pg';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const { Pool } = pg;
const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();

const pool = new Pool({
  host:     process.env.DB_HOST     || 'localhost',
  port:     parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_NAME     || 'handycapper',
  user:     process.env.DB_USER     || 'handycapper',
  password: process.env.DB_PASSWORD,
  max:      parseInt(process.env.DB_POOL_MAX || '5'),
});

// Ensure indexes exist for fast sidebar queries
pool.query(`
  CREATE INDEX IF NOT EXISTS idx_races_date ON handycapper.races (date);
  CREATE INDEX IF NOT EXISTS idx_races_date_track ON handycapper.races (date, track);
`).catch(err => console.warn('Index creation skipped:', err.message));

app.use(express.static(join(__dirname, 'public')));

// ── Race days index ──────────────────────────────────────────────────────────

app.get('/api/days', async (req, res) => {
  const { year, month } = req.query;
  let whereClause = '';
  const params = [];

  if (year && month) {
    // Date-range filter: index-friendly, avoids EXTRACT on every row
    params.push(
      `${year}-${String(month).padStart(2,'0')}-01`,
      month == 12
        ? `${parseInt(year)+1}-01-01`
        : `${year}-${String(parseInt(month)+1).padStart(2,'0')}-01`
    );
    whereClause = `WHERE date >= $1::date AND date < $2::date`;
  } else if (year) {
    params.push(`${year}-01-01`, `${parseInt(year)+1}-01-01`);
    whereClause = `WHERE date >= $1::date AND date < $2::date`;
  }

  const { rows } = await pool.query(`
    SELECT date, track, track_name, track_state, track_country,
           count(*) as race_count
    FROM handycapper.races
    ${whereClause}
    GROUP BY date, track, track_name, track_state, track_country
    ORDER BY date DESC, track
    LIMIT 500
  `, params);
  res.json(rows);
});

// ── Available years ──────────────────────────────────────────────────────────

app.get('/api/years', async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT DISTINCT EXTRACT(YEAR FROM date)::int AS year
    FROM handycapper.races
    ORDER BY year DESC
  `);
  res.json(rows.map(r => r.year));
});

// ── Races for a given date + track ──────────────────────────────────────────

app.get('/api/races', async (req, res) => {
  const { date, track } = req.query;
  if (!date || !track) return res.status(400).json({ error: 'date and track required' });

  const { rows } = await pool.query(`
    SELECT id, number, race_name, type, code, breed, grade, black_type,
           distance_text, distance_compact, furlongs, surface, course,
           track_condition, purse, purse_text, final_time, number_of_runners,
           post_time, start_comments, footnotes, conditions
    FROM handycapper.races
    WHERE date=$1 AND track=$2
    ORDER BY number
  `, [date, track]);
  res.json(rows);
});

// ── Full race detail (chart + replay data) ───────────────────────────────────

app.get('/api/race/:id', async (req, res) => {
  const id = parseInt(req.params.id);
  if (!id) return res.status(400).json({ error: 'invalid id' });

  const [raceR, startersR, fracsR, exoticsR] = await Promise.all([
    pool.query(`SELECT * FROM handycapper.races WHERE id=$1`, [id]),
    pool.query(`
      SELECT s.*,
             coalesce(b.color, '') as color, coalesce(b.sex,'') as sex,
             coalesce(b.sire,'') as sire, coalesce(b.dam,'') as dam,
             coalesce(b.dam_sire,'') as dam_sire,
             coalesce(b.foaling_date::text,'') as foaling_date
      FROM handycapper.starters s
      LEFT JOIN handycapper.breeding b ON b.starter_id = s.id
      WHERE s.race_id=$1
      ORDER BY s.official_position, s.program
    `, [id]),
    pool.query(`SELECT * FROM handycapper.fractionals WHERE race_id=$1 ORDER BY point`, [id]),
    pool.query(`SELECT * FROM handycapper.exotics WHERE race_id=$1 ORDER BY name`, [id]),
  ]);

  if (!raceR.rows.length) return res.status(404).json({ error: 'race not found' });

  const race = raceR.rows[0];
  const starters = startersR.rows;
  const starterIds = starters.map(s => s.id);

  // Batch-fetch per-starter data
  const [wpsR, pocR, scratchR] = await Promise.all([
    starterIds.length
      ? pool.query(`SELECT * FROM handycapper.wps WHERE starter_id=ANY($1) ORDER BY starter_id, type`, [starterIds])
      : { rows: [] },
    starterIds.length
      ? pool.query(`SELECT * FROM handycapper.points_of_call WHERE starter_id=ANY($1) ORDER BY point, position`, [starterIds])
      : { rows: [] },
    pool.query(`SELECT * FROM handycapper.scratches WHERE race_id=$1`, [id]),
  ]);

  // Group per-starter data by starter_id
  const wpsMap = groupBy(wpsR.rows, 'starter_id');
  const pocMap = groupBy(pocR.rows, 'starter_id');

  const enrichedStarters = starters.map(s => ({
    ...s,
    wps: wpsMap[s.id] || [],
    points_of_call: pocMap[s.id] || [],
  }));

  res.json({
    race,
    starters: enrichedStarters,
    fractionals: fracsR.rows,
    exotics: exoticsR.rows,
    scratches: scratchR.rows,
  });
});

// ── Quick race list for a track (for navigation) ─────────────────────────────

app.get('/api/track-dates/:track', async (req, res) => {
  const { rows } = await pool.query(`
    SELECT DISTINCT date
    FROM handycapper.races
    WHERE track=$1
    ORDER BY date DESC
    LIMIT 200
  `, [req.params.track]);
  res.json(rows.map(r => r.date));
});

function groupBy(arr, key) {
  return arr.reduce((acc, row) => {
    (acc[row[key]] = acc[row[key]] || []).push(row);
    return acc;
  }, {});
}

// ── Win Probability helpers ──────────────────────────────────────────────────

// Par cache: "track:furlongs:surface[:condition]" → Map(to_text → {med_fps, sd_fps})
const parCache = new Map();

async function loadPar(track, furlongs, surface, condition) {
  // Try condition-specific first, then fall back to all conditions
  for (const cond of [condition, null]) {
    const key = `${track}:${furlongs}:${surface}:${cond || '*'}`;
    if (parCache.has(key)) return parCache.get(key);

    const params = [track, furlongs, surface];
    const condClause = cond ? `AND r.track_condition=$4` : '';
    if (cond) params.push(cond);

    const { rows } = await pool.query(`
      SELECT ins.to_text AS section,
             AVG(ins.feet::numeric / (ins.millis::numeric / 1000.0))       AS mean_fps,
             STDDEV(ins.feet::numeric / (ins.millis::numeric / 1000.0))    AS sd_fps,
             PERCENTILE_CONT(0.5) WITHIN GROUP (
               ORDER BY ins.feet::numeric / (ins.millis::numeric / 1000.0)
             )                                                              AS med_fps,
             COUNT(*)                                                       AS n
      FROM handycapper.indiv_splits ins
      JOIN handycapper.starters st ON ins.starter_id = st.id
      JOIN handycapper.races r     ON st.race_id = r.id
      WHERE r.track  = $1
        AND r.furlongs = $2
        AND r.surface  = $3
        ${condClause}
        AND r.breed    = 'TB'
        AND r.date >= '2000-01-01'
        AND r.date <  '2017-01-01'
        AND ins.millis > 500
        AND ins.feet   > 0
      GROUP BY ins.to_text
      HAVING COUNT(*) >= 50
    `, params);

    if (rows.length > 0) {
      const par = new Map();
      for (const r of rows) {
        par.set(r.section, {
          med_fps: parseFloat(r.med_fps),
          sd_fps:  Math.max(parseFloat(r.sd_fps) || 1.0, 0.2),
          n:       parseInt(r.n),
        });
      }
      parCache.set(key, par);
      return par;
    }
  }

  const fallbackKey = `${track}:${furlongs}:${surface}:*`;
  parCache.set(fallbackKey, new Map());
  return new Map();
}

function softmaxProbs(logits) {
  const max = Math.max(...logits);
  const exps = logits.map(x => Math.exp(x - max));
  const sum  = exps.reduce((a, b) => a + b, 0);
  return exps.map(e => e / sum);
}

function arrMedian(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function arrStddev(arr) {
  if (arr.length < 2) return 1.0;
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  return Math.sqrt(arr.reduce((a, b) => a + (b - mean) ** 2, 0) / arr.length) || 1.0;
}

// ── Win probability endpoint ─────────────────────────────────────────────────

app.get('/api/race/:id/win-probability', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'invalid id' });

    const [raceR, startersR] = await Promise.all([
      pool.query(`SELECT * FROM handycapper.races WHERE id=$1`, [id]),
      pool.query(`
        SELECT id, horse, program, pp, odds, winner, official_position, comments
        FROM handycapper.starters WHERE race_id=$1 ORDER BY pp, program
      `, [id]),
    ]);

    if (!raceR.rows.length) return res.status(404).json({ error: 'not found' });
    const race     = raceR.rows[0];
    const starters = startersR.rows;
    const sids     = starters.map(s => s.id);
    if (!sids.length) return res.json({ horses: [], calls: [], probs_position: {}, probs_energy: {}, trip: {} });

    const [pocR, splitsR, par] = await Promise.all([
      pool.query(`
        SELECT starter_id, point, text, compact, feet, position, tot_len_bhd, len_ahead
        FROM handycapper.points_of_call
        WHERE starter_id = ANY($1) ORDER BY starter_id, point
      `, [sids]),
      pool.query(`
        SELECT starter_id, text, feet, millis, from_feet, to_feet, to_text
        FROM handycapper.indiv_splits
        WHERE starter_id = ANY($1) AND millis > 500 AND feet > 0
        ORDER BY starter_id, COALESCE(from_feet, 0)
      `, [sids]),
      loadPar(race.track, race.furlongs, race.surface, race.track_condition),
    ]);

    const raceFeet = race.feet || Math.round(parseFloat(race.furlongs) * 660);

    const pocByStarter    = groupBy(pocR.rows,    'starter_id');
    const splitsByStarter = groupBy(splitsR.rows, 'starter_id');

    // ── Within-race fallback par (median fps per section across all horses) ──
    const withinRaceFps = {};
    for (const row of splitsR.rows) {
      const fps = row.feet / (row.millis / 1000.0);
      if (!isFinite(fps) || fps <= 0 || fps > 100) continue;
      (withinRaceFps[row.to_text] = withinRaceFps[row.to_text] || []).push(fps);
    }

    // ── Z-scores per horse per section ──
    const horseZ = {}; // starter_id → { to_text → z }
    for (const s of starters) {
      horseZ[s.id] = {};
      for (const split of (splitsByStarter[s.id] || [])) {
        const fps = split.feet / (split.millis / 1000.0);
        if (!isFinite(fps) || fps <= 0 || fps > 100) continue;
        const p = par.get(split.to_text);
        let z;
        if (p && p.sd_fps > 0) {
          z = (fps - p.med_fps) / p.sd_fps;
        } else {
          const arr = withinRaceFps[split.to_text] || [];
          const med = arrMedian(arr);
          const sd  = arrStddev(arr);
          z = sd > 0 ? (fps - med) / sd : 0;
        }
        horseZ[s.id][split.to_text] = Math.max(-4, Math.min(4, z));
      }
    }

    // ── Gate-trouble detection ──
    const gateRe = /slow\s*start|bobbled|bumped|squeez|stumbl|reared|fractious|dwelt/i;
    const gateIssue = Object.fromEntries(starters.map(s => [s.id, gateRe.test(s.comments || '')]));

    // ── Odds prior ──
    const rawPrior = starters.map(s => {
      const o = parseFloat(s.odds);
      return (isFinite(o) && o >= 0) ? 1.0 / (o + 1) : null;
    });
    const meanP = rawPrior.filter(p => p !== null).reduce((a, b) => a + b, 0) /
                  (rawPrior.filter(p => p !== null).length || 1);
    const filled = rawPrior.map(p => p !== null ? p : meanP);
    const pSum   = filled.reduce((a, b) => a + b, 0);
    const prior  = filled.map(p => p / pSum);

    // ── Build call timeline from POC ──
    const callMap = new Map();
    for (const row of pocR.rows) {
      const feet = row.feet != null ? parseInt(row.feet) : 0;
      if (!callMap.has(feet)) callMap.set(feet, { text: row.text, compact: row.compact, feet });
    }
    const callTimeline = [...callMap.values()].sort((a, b) => {
      if (a.text === 'Start') return -1;
      if (b.text === 'Start') return 1;
      return a.feet - b.feet;
    });

    // ── Probability computation ──
    function computeProbs(useEnergy) {
      const result = {};

      // Gate: odds prior (+ gate-trouble penalty for energy model)
      const gateLogits = starters.map((s, i) => {
        let l = Math.log(Math.max(prior[i], 1e-7));
        if (useEnergy && gateIssue[s.id]) l -= 0.4;
        return l;
      });
      result['Gate'] = Object.fromEntries(
        starters.map((s, i) => [s.id, softmaxProbs(gateLogits)[i]])
      );

      for (const call of callTimeline) {
        const callFeet = call.feet || 0;
        const remaining    = Math.max((raceFeet - callFeet) / 660, 0.01);
        const fractionDone = callFeet / raceFeet;

        // Actual finish: winner = 1.0, rest = 0.0
        if (call.text === 'Fin') {
          const fin = {};
          let hasWinner = false;
          for (const s of starters) {
            if (s.winner) { fin[s.id] = 1.0; hasWinner = true; }
            else fin[s.id] = 0.0;
          }
          if (hasWinner) { result['Fin'] = fin; continue; }
        }

        const pocAtCall = {};
        for (const row of pocR.rows) {
          if ((row.feet != null ? parseInt(row.feet) : 0) === callFeet) {
            pocAtCall[row.starter_id] = row;
          }
        }

        const logits = starters.map((s, i) => {
          const poc = pocAtCall[s.id];
          let l = Math.log(Math.max(prior[i], 1e-7)) * (1 - fractionDone * 0.75);

          if (poc && poc.position != null) {
            const gap = Math.max(parseFloat(poc.tot_len_bhd) || 0, 0);
            // Penalty: lengths behind / furlongs remaining (harsher when less track left)
            l -= gap * 0.5 / (remaining + 0.25);
          } else {
            // No POC data → horse likely pulled up / DNF
            l -= 6.0;
          }

          if (useEnergy) {
            const z = horseZ[s.id][call.text];
            if (z !== undefined && isFinite(z)) {
              // Energy signal grows in importance as race progresses
              l += z * 0.4 * fractionDone;
            }
          }

          return l;
        });

        result[call.text] = Object.fromEntries(
          starters.map((s, i) => [s.id, softmaxProbs(logits)[i]])
        );
      }

      return result;
    }

    const posResult    = computeProbs(false);
    const energyResult = computeProbs(true);

    // ── Trip quality ──
    const trip = {};
    for (const s of starters) {
      const splits = (splitsByStarter[s.id] || [])
        .sort((a, b) => (a.from_feet || 0) - (b.from_feet || 0));
      const zArr = splits
        .map(sp => ({ section: sp.to_text, to_feet: sp.to_feet, z: horseZ[s.id][sp.to_text] }))
        .filter(z => z.z !== undefined && isFinite(z.z));

      const earlyZ = zArr.length > 0 ? zArr[0].z : null;
      const lateZ  = zArr.length > 0 ? zArr[zArr.length - 1].z : null;

      let assessment = 'Normal';
      if (earlyZ !== null && lateZ !== null) {
        if      (earlyZ > 0.8  && lateZ < -0.5) assessment = 'Pace Collapse';
        else if (earlyZ < -0.3 && lateZ > 0.8)  assessment = 'Strong Closer';
        else if (earlyZ > 0.5  && lateZ > 0.5)  assessment = 'Dominant';
        else if (earlyZ < -0.5 && lateZ < -0.5) assessment = 'Outclassed';
        else if (lateZ > 1.0 && earlyZ > -0.2)   assessment = 'Strong Finish';
        else if (earlyZ > 0.6 && Math.abs(lateZ) < 0.5) assessment = 'Front Runner';
        else if (Math.abs(lateZ - earlyZ) < 0.4) assessment = 'Even Pace';
      }

      const finPos = s.official_position;
      let signal = null;
      if (finPos > 3 && lateZ !== null && lateZ > 1.0)
        signal = 'UPGRADE';
      else if (finPos !== null && finPos <= 3 && earlyZ !== null && earlyZ > 1.5 && lateZ !== null && lateZ < -0.3)
        signal = 'DOWNGRADE';

      trip[s.id] = {
        sections:  zArr.map(z => ({ section: z.section, z: Math.round(z.z * 100) / 100 })),
        earlyZ:    earlyZ !== null ? Math.round(earlyZ * 100) / 100 : null,
        lateZ:     lateZ  !== null ? Math.round(lateZ  * 100) / 100 : null,
        assessment,
        gateIssue: gateIssue[s.id],
        signal,
      };
    }

    // ── Format response ──
    function fmtProbs(raw) {
      const out = {};
      for (const [label, map] of Object.entries(raw)) {
        out[label] = {};
        for (const [sid, p] of Object.entries(map)) {
          out[label][sid] = Math.round(p * 1000) / 10; // as %
        }
      }
      return out;
    }

    res.json({
      horses: starters.map((s, i) => ({
        id: s.id, horse: s.horse, program: s.program, pp: s.pp,
        odds: s.odds, winner: s.winner, official_position: s.official_position,
      })),
      calls: [
        { label: 'Gate', feet: 0 },
        ...callTimeline.map(c => ({ label: c.text, feet: c.feet || 0 })),
      ],
      probs_position: fmtProbs(posResult),
      probs_energy:   fmtProbs(energyResult),
      trip,
    });

  } catch (err) {
    console.error('/api/race/win-probability error:', err);
    res.status(500).json({ error: err.message });
  }
});

const PORT = parseInt(process.env.PORT || '3737');
app.listen(PORT, () => console.log(`Racing viewer → http://localhost:${PORT}`));
