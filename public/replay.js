/**
 * Race Replay Engine v3
 *
 * Coordinate model:
 *   fraction = 0   → bottom centre of front stretch (finish line)
 *   fraction ↑     → CCW in screen-y-down coords = American racing direction
 *   One length ≈ 8 ft
 *
 * v3 changes:
 *   - Fixed arc directions: both turns now anticlockwise=true (south→east→north, north→west→south)
 *   - Horses placed on inner rail, spreading outward across the dirt surface
 *   - laneOffset driven by `wide` field + narrative hints; spread capped to track width
 *   - Drone-camera: smoothly zooms/pans to follow the field
 *   - Live running-order overlay (right side, canvas-space)
 *   - Fractional-times bar accumulates as each split is passed
 */

const TRACK_FEET      = 5280;
const FEET_PER_LENGTH = 8;
const LANE_WIDTH      = 9;      // px per lateral lane unit (one horse width ≈ LANE_WIDTH)
const HORSE_R         = 8;      // horse dot radius (px)
const ANIM_DURATION   = 20000;  // ms for a full replay
const COAST_FRAC      = 1320 / 5280; // 2 furlongs past finish
const COAST_DURATION  = 3500;   // ms for the post-finish coast

const PALETTE = [
  '#e63946','#f4a261','#2a9d8f','#457b9d','#e9c46a','#264653',
  '#8338ec','#06d6a0','#fb8500','#023047','#d62828','#a8dadc',
  '#f77f00','#003049','#fcbf49','#606c38','#dda15e','#bc6c25',
];

/* ── Track geometry ─────────────────────────────────────────────────────── */

class Track {
  /**
   * cx, cy  – canvas centre
   * L       – half-straight (centre → turn centre, pixels)
   * Ro      – outer turn radius
   * Ri      – inner turn radius  (track surface width = Ro − Ri)
   *
   * Racing direction: counterclockwise in screen-y-down space
   *   ① Front stretch right half  – going east
   *   ② East turn                 – south → east → north  (anticlockwise=true)
   *   ③ Back stretch              – going west
   *   ④ West turn                 – north → west → south  (anticlockwise=true)
   *   ⑤ Front stretch left half   – going east
   */
  constructor(cx, cy, L, Ro, Ri) {
    this.cx = cx; this.cy = cy;
    this.L  = L;  this.Ro = Ro; this.Ri = Ri;
    this.perimeter = 4 * L + 2 * Math.PI * Ro;
  }

  /**
   * Point on the INNER rail at fraction [0,1].
   * Section lengths are parameterised by Ro so fractions stay consistent
   * with physical race distances; positions are projected at Ri.
   * Returns { x, y, nx, ny } where (nx,ny) is the outward unit normal
   * (pointing from inner rail toward outer rail = away from infield).
   */
  point(fraction) {
    fraction = ((fraction % 1) + 1) % 1;
    let s = fraction * this.perimeter;
    const { cx, cy, L, Ro, Ri } = this;
    const pR = Math.PI * Ro;

    if (s < L) {                                          // ① front right
      return { x: cx + s,              y: cy + Ri, nx:  0,            ny:  1 };
    }
    s -= L;
    if (s < pR) {                                         // ② east turn
      const α = Math.PI / 2 - s / Ro;
      return { x: cx + L + Ri * Math.cos(α), y: cy + Ri * Math.sin(α),
               nx: Math.cos(α),              ny: Math.sin(α) };
    }
    s -= pR;
    if (s < 2 * L) {                                      // ③ back stretch
      return { x: cx + L - s,          y: cy - Ri, nx:  0,            ny: -1 };
    }
    s -= 2 * L;
    if (s < pR) {                                         // ④ west turn
      const α = -Math.PI / 2 - s / Ro;
      return { x: cx - L + Ri * Math.cos(α), y: cy + Ri * Math.sin(α),
               nx: Math.cos(α),              ny: Math.sin(α) };
    }
    s -= pR;
    return { x: cx - L + s,            y: cy + Ri, nx:  0,            ny:  1 }; // ⑤ front left
  }

  /** Draw track surface: infield + dirt band + rail lines. */
  draw(ctx) {
    const { cx, cy, L, Ro, Ri } = this;

    ctx.beginPath(); this._path(ctx, L, Ro);
    ctx.fillStyle = '#2d6a2d'; ctx.fill();               // green infield

    ctx.beginPath(); this._path(ctx, L, Ro); this._path(ctx, L, Ri);
    ctx.fillStyle = 'rgba(175,135,75,0.58)';
    ctx.fill('evenodd');                                   // dirt band

    ctx.beginPath(); this._path(ctx, L, Ro);
    ctx.strokeStyle = '#c8a84b'; ctx.lineWidth = 2; ctx.stroke(); // outer rail

    ctx.beginPath(); this._path(ctx, L, Ri);
    ctx.strokeStyle = '#c8a84b55'; ctx.lineWidth = 1; ctx.stroke(); // inner rail
  }

  /** Build the closed stadium path.
   *  Both turns use anticlockwise=true:
   *    - East turn:  from π/2 (south) to −π/2 (north), decreasing → via east ✓
   *    - West turn:  from −π/2 (north) to π/2 (south), decreasing → via west ✓
   */
  _path(ctx, L, R) {
    const { cx, cy } = this;
    ctx.moveTo(cx, cy + R);
    ctx.lineTo(cx + L, cy + R);
    ctx.arc(cx + L, cy, R,  Math.PI / 2, -Math.PI / 2, true);  // east turn ✓
    ctx.lineTo(cx - L, cy - R);
    ctx.arc(cx - L, cy, R, -Math.PI / 2,  Math.PI / 2, true);  // west turn ✓
    ctx.lineTo(cx, cy + R);
    ctx.closePath();
  }

  /** Finish-line stripes at fraction=0 (bottom centre). */
  drawFinishLine(ctx) {
    const { cx, cy, Ro, Ri } = this;
    const outerY = cy + Ro, innerY = cy + Ri, h = outerY - innerY;
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#fff' : '#1c1c1c';
      ctx.fillRect(cx - 5, innerY + (i / 6) * h, 10, h / 6 + 0.5);
    }
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('FINISH', cx, outerY + 14);
  }

  /** Starting gate marker. */
  drawStartGate(ctx, startFrac) {
    const p = this.point(startFrac);
    const perp = { x: -p.ny, y: p.nx };
    ctx.strokeStyle = '#ff6b6b'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(p.x - perp.x * 15, p.y - perp.y * 15);
    ctx.lineTo(p.x + perp.x * 15, p.y + perp.y * 15);
    ctx.stroke();
    ctx.fillStyle = '#ff6b6b';
    ctx.font = 'bold 9px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('START', p.x + p.nx * 14, p.y + p.ny * 14);
    ctx.lineWidth = 1;
  }
}

/* ── Fractional-point markers ────────────────────────────────────────────── */

/**
 * Draw tick marks at every fractional call point.
 * currentFeet = how far into the race the leader currently is.
 *
 * For 2-lap races multiple fractionals share the same track position; we show
 * the label of the NEXT upcoming fractional at that spot, or dim the last one
 * once it's passed.
 */
function drawFractionalMarkers(ctx, currentFeet) {
  if (!replayFractionals || !replayFractionals.length || !replayTrack) return;

  // Group fractionals by approximate track position (5‰ resolution avoids fp drift)
  const groups = new Map();
  for (const f of replayFractionals) {
    if (!f.feet) continue;
    const rawFrac = ((replayStartFrac + f.feet / TRACK_FEET) % 1 + 1) % 1;
    const key = Math.round(rawFrac * 200); // 0.5 % resolution
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...f, trackFrac: rawFrac });
  }

  const { Ro, Ri } = replayTrack;
  const bandW = Ro - Ri;

  for (const fracs of groups.values()) {
    fracs.sort((a, b) => a.feet - b.feet);

    const upcoming = fracs.filter(f => f.feet > currentFeet);
    const active   = upcoming.length ? upcoming[0] : fracs[fracs.length - 1];
    const isPast   = active.feet <= currentFeet;

    const p = replayTrack.point(active.trackFrac);

    // Tick across the full dirt band (inner to outer rail)
    ctx.save();
    ctx.strokeStyle = isPast ? 'rgba(255,255,220,0.22)' : 'rgba(255,240,100,0.85)';
    ctx.lineWidth   = isPast ? 1 : 2;
    ctx.beginPath();
    ctx.moveTo(p.x,               p.y);
    ctx.lineTo(p.x + p.nx * bandW, p.y + p.ny * bandW);
    ctx.stroke();

    // Label just outside the outer rail
    const label = active.compact || (active.furlongs ? active.furlongs + 'f' : '');
    if (label) {
      const lx = p.x + p.nx * (bandW + 12);
      const ly = p.y + p.ny * (bandW + 12);
      ctx.font      = isPast ? '8px sans-serif' : 'bold 9px sans-serif';
      ctx.fillStyle = isPast ? 'rgba(255,255,220,0.28)' : '#ffe566';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx, ly);
      ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();
  }
}

/* ── Narrative text → lateral hints ────────────────────────────────────── */

const WORD_TO_NUM = { two:2, three:3, four:4, five:5, six:6, seven:7 };

function parseLateral(comment, footnoteEntry) {
  const result = { early: null, mid: null, late: null };
  const combined = ((comment || '') + ' ' + (footnoteEntry || '')).toLowerCase();
  if (!combined.trim()) return result;

  let wideN = null;
  const mNum = combined.match(/(\d+)\s*(?:wide|wd|path)/);
  if (mNum) wideN = Math.min(parseInt(mNum[1]), 7);
  if (wideN === null) {
    for (const [word, n] of Object.entries(WORD_TO_NUM)) {
      if (combined.includes(word + ' wide') || combined.includes(word + 'wide')) {
        wideN = n; break;
      }
    }
  }

  if (wideN !== null) {
    const n = wideN;
    if      (/turn|trn|around|corner/.test(combined))             result.mid  = n;
    else if (/stretch|strch|late|drive|final/.test(combined))     result.late = n;
    else if (/early|start|broke|gate/.test(combined))             result.early = n;
    else                                                           result.mid  = n;
  }

  if (result.mid === null && /outside|swung wide|went wide/.test(combined)) result.mid  = 2.5;
  if (/inside|ins |rail|saved ground|along the inside|hugged/.test(combined)) {
    if (result.early === null) result.early = 0.2;
    if (result.mid   === null) result.mid   = 0.2;
  }
  if (result.mid === null && /between/.test(combined))                         result.mid  = 1.0;
  if (/drifted out|lugged out|bore out/.test(combined) && result.late === null) result.late = 2.0;
  if (/blocked|steadied|checked|tight quarters/.test(combined) && result.mid === null) result.mid = 0.5;

  return result;
}

function buildLateralHints(footnotes, starters) {
  const footnoteBySentence = {};
  if (footnotes) {
    const nameList = starters.filter(s => s.horse)
      .map(s => ({ id: s.id, upper: s.horse.toUpperCase() }))
      .sort((a, b) => b.upper.length - a.upper.length);
    for (const sentence of footnotes.split(/\.(?:\s+|$)/)) {
      if (!sentence.trim()) continue;
      const up = sentence.toUpperCase();
      for (const { id, upper } of nameList) {
        if (up.includes(upper)) { footnoteBySentence[id] = (footnoteBySentence[id]||'') + ' ' + sentence; break; }
      }
    }
  }
  const hints = new Map();
  for (const s of starters) hints.set(s.id, parseLateral(s.comments, footnoteBySentence[s.id]||''));
  return hints;
}

/* ── Helpers ─────────────────────────────────────────────────────────────── */

function fmtLen(v) {
  if (v == null || isNaN(v)) return '';
  const n = parseFloat(v);
  if (n < 0.1) return 'ns'; if (n < 0.4) return 'hd'; if (n < 0.8) return '½';
  if (n < 1.3) return '1';
  const w = Math.floor(n), f = n - w;
  return w + (f >= 0.7 ? '¾' : f >= 0.4 ? '½' : f >= 0.15 ? '¼' : '');
}

function easeOutCubic(t)   { return 1 - Math.pow(1 - t, 3); }
function easeInOutCubic(t) { return t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2,3)/2; }

/* ── Module state ─────────────────────────────────────────────────────────── */

let animHandle      = null;
let animStart       = null;
let isPlaying       = false;
let replayStarters  = [];
let replayCalls     = [];
let replayTrack     = null;
let replayStartFrac = 0;
let replayRaceFeet  = 0;
let replayRace      = null;
let replayFractionals    = [];
let replayCallTimeFracs  = [];   // timeFrac[i] = fraction (0-1) of animation at frame i

// Drone camera
const cam = { x: 450, y: 232, scale: 1, tx: 450, ty: 232, ts: 1 };

// Accumulated fractional times (filled during animation)
let passedFractionals = [];  // [{ label, time }]

// Post-finish coast
let coastAnimHandle = null;
let coastAnimStart  = null;
let isCoasting      = false;
let finishHorses    = null;

/* ── Main entry ──────────────────────────────────────────────────────────── */

function initReplay(starters, fractionals, race) {
  stopReplay();
  replayRace        = race;
  replayFractionals = fractionals;
  passedFractionals = [];
  finishHorses      = null;
  isCoasting        = false;

  const canvas = document.getElementById('replay-canvas');
  const W = canvas.width, H = canvas.height;

  replayTrack = new Track(W / 2, H / 2 - 8, 210, 130, 88);

  const lastFrac = fractionals.filter(f => f.feet).sort((a,b) => b.feet - a.feet)[0];
  replayRaceFeet  = lastFrac ? lastFrac.feet : TRACK_FEET;
  replayStartFrac = ((TRACK_FEET - (replayRaceFeet % TRACK_FEET)) % TRACK_FEET) / TRACK_FEET;

  // Reset camera to full-track view
  cam.x = cam.tx = replayTrack.cx;
  cam.y = cam.ty = replayTrack.cy;
  cam.scale = cam.ts = 1;

  const lateralHints = buildLateralHints(race.footnotes, starters);

  const pocPointSet = new Set();
  for (const s of starters)
    for (const poc of (s.points_of_call||[]))
      if (poc.compact !== 'Start' && poc.feet) pocPointSet.add(poc.point);
  const pocPoints = [...pocPointSet].sort((a,b) => a - b);

  replayCalls    = buildFrames(starters, fractionals, pocPoints, lateralHints);
  replayStarters = starters.map((s,i) => ({ ...s, color: PALETTE[i % PALETTE.length] }));

  // Pre-compute per-frame time fractions proportional to race distance, so
  // each animation segment plays at consistent apparent speed.
  replayCallTimeFracs = replayCalls.map(f => f.feet / replayRaceFeet);

  buildLegend();

  const scrubber = document.getElementById('replay-scrubber');
  const ns = scrubber.cloneNode(true);
  ns.max = replayCalls.length - 1; ns.step = 0.05; ns.value = 0;
  scrubber.parentNode.replaceChild(ns, scrubber);
  ns.addEventListener('input', () => { stopReplay(); const t=parseFloat(ns.value); drawFrame(canvas,t); updateCallLabel(t); });

  const ob = document.getElementById('btn-play');
  const nb = ob.cloneNode(true);
  ob.parentNode.replaceChild(nb, ob);
  nb.addEventListener('click', () => {
    if (isPlaying) { stopReplay(); } else {
      const from = parseFloat(ns.value);
      if (from >= replayCalls.length - 1) passedFractionals = [];
      startReplay(canvas, from >= replayCalls.length - 1 ? 0 : from);
    }
  });

  drawFrame(canvas, 0);
}

/* ── Frame builder ───────────────────────────────────────────────────────── */

function buildFrames(starters, fractionals, pocPoints, lateralHints) {
  const pocMaps = {};
  for (const s of starters) {
    pocMaps[s.id] = {};
    for (const poc of (s.points_of_call||[])) pocMaps[s.id][poc.point] = poc;
  }
  const callFeetByPoint = {};
  for (const s of starters)
    for (const poc of (s.points_of_call||[]))
      if (poc.feet && !callFeetByPoint[poc.point]) callFeetByPoint[poc.point] = poc.feet;

  const fracByFurlongs = {};
  for (const f of fractionals) if (f.furlongs) fracByFurlongs[parseFloat(f.furlongs)] = f;

  // Max lateral offset: keep horses within the dirt band (inner→outer rail)
  const maxOff = replayTrack ? (replayTrack.Ro - replayTrack.Ri) * 0.88 : 36;

  // Gate frame: spread by post position on the inner rail
  const gateHorses = starters.map(s => ({
    id: s.id, program: s.program, name: s.horse,
    trackFrac: replayStartFrac,
    laneOffset: Math.min(((s.pp || 1) - 1) % 7 * LANE_WIDTH * 0.5, maxOff),
    position: s.pp || 1, totBehind: 0, official: s.official_position,
  }));
  const frames = [{ point:0, label:'Gate', feet:0, horses:gateHorses, fracLabel:null }];

  for (const pt of pocPoints) {
    const callFeet = callFeetByPoint[pt] || 0;
    if (!callFeet) continue;

    const racePhaseFrac = callFeet / replayRaceFeet;
    const phaseKey = racePhaseFrac < 0.35 ? 'early' : racePhaseFrac < 0.65 ? 'mid' : 'late';

    const horses = [];
    for (const s of starters) {
      const poc = pocMaps[s.id][pt];
      if (!poc) continue;

      const totBehind = poc.tot_len_bhd != null ? parseFloat(poc.tot_len_bhd) : 0;
      const horseFeet = callFeet - totBehind * FEET_PER_LENGTH;
      const trackFrac = ((replayStartFrac + horseFeet / TRACK_FEET) % 1 + 1) % 1;

      // Lateral offset: wide field is primary (inner rail = 0, each lane ≈ LANE_WIDTH px)
      // If no wide data, spread by (position-1) % 3 to keep pack compact but readable
      let wideLanes = poc.wide != null ? poc.wide
                    : (poc.position != null ? (poc.position - 1) % 3 * 0.4 : 0);

      const hint    = lateralHints ? lateralHints.get(s.id) : null;
      const hintVal = hint ? hint[phaseKey] : null;
      if (hintVal != null) {
        wideLanes = hintVal < 0.5 ? Math.min(wideLanes, hintVal)
                                  : Math.max(wideLanes, hintVal);
      }

      horses.push({
        id: s.id, program: s.program, name: s.horse,
        trackFrac,
        laneOffset: Math.min(wideLanes * LANE_WIDTH, maxOff),
        position: poc.position, totBehind, official: s.official_position,
      });
    }

    const callFurlongs = callFeet / 660;
    const fracLabel = fracByFurlongs[Math.round(callFurlongs*100)/100]
                   || fracByFurlongs[parseFloat(callFurlongs.toFixed(1))];
    let pocCompact = null;
    for (const s of starters) { const poc=pocMaps[s.id][pt]; if(poc&&poc.compact){pocCompact=poc.compact;break;} }
    const label = fracLabel
      ? `${fracLabel.compact}${fracLabel.time ? ' · '+fracLabel.time : ''}`
      : (pocCompact || `${callFurlongs.toFixed(1)}f`);

    frames.push({ point:pt, label, feet:callFeet, horses, fracLabel: fracLabel||null });
  }

  // Finish frame: winner at the line, others behind by their actual margin.
  // Preserve each horse's last-known laneOffset so they don't swerve sideways
  // as they cross the line.
  const lastFrameHorses = frames.length ? frames[frames.length - 1].horses : [];
  const lastLaneOff = {};
  for (const h of lastFrameHorses) lastLaneOff[h.id] = h.laneOffset;

  const finHorses = starters.map(s => {
    const pocs = Object.values(pocMaps[s.id] || {})
                       .filter(p => p.feet).sort((a, b) => b.feet - a.feet);
    const lastPoc   = pocs[0];
    const totBehind = lastPoc && lastPoc.tot_len_bhd != null
      ? parseFloat(lastPoc.tot_len_bhd)
      : Math.max(0, (s.official_position - 1) * 1.5);
    const horseFeet = replayRaceFeet - totBehind * FEET_PER_LENGTH;
    const trackFrac = ((replayStartFrac + horseFeet / TRACK_FEET) % 1 + 1) % 1;
    return {
      id: s.id, program: s.program, name: s.horse,
      trackFrac,
      laneOffset: lastLaneOff[s.id] != null ? lastLaneOff[s.id] : 0,
      position: s.official_position, totBehind, official: s.official_position,
    };
  });
  frames.push({ point:999, label:'Finish', feet:replayRaceFeet, horses:finHorses, fracLabel:null });
  return frames;
}

/* ── Interpolation ───────────────────────────────────────────────────────── */

function interpolateFrame(t) {
  const n = replayCalls.length;
  if (t <= 0) return replayCalls[0];
  if (t >= n-1) return replayCalls[n-1];
  const i0 = Math.floor(t), i1 = Math.min(i0+1, n-1);
  // Fully linear — any easing function that reaches derivative=0 at the
  // segment boundary causes a visible pause at that call point.
  const alpha = t - i0;
  const f0 = replayCalls[i0], f1 = replayCalls[i1];
  const horses = f0.horses.map(h0 => {
    const h1 = f1.horses.find(h => h.id === h0.id);
    if (!h1) return h0;
    let df = h1.trackFrac - h0.trackFrac;
    if (df < -0.3) df += 1;
    const trackFrac  = ((h0.trackFrac + df * alpha) % 1 + 1) % 1;
    const laneOffset =   h0.laneOffset + (h1.laneOffset - h0.laneOffset) * alpha;
    return { ...h0, trackFrac, laneOffset };
  });
  const feet = f0.feet + (f1.feet - f0.feet) * alpha;
  return { ...f0, horses, feet, label: alpha < 0.5 ? f0.label : f1.label };
}

/* ── Camera ──────────────────────────────────────────────────────────────── */

function updateCamera(horses, W, H, lerpAlpha) {
  if (!horses || !horses.length) return;

  // Compute pack bounding box from canvas positions
  let minX=Infinity, maxX=-Infinity, minY=Infinity, maxY=-Infinity;
  for (const h of horses) {
    const p = replayTrack.point(h.trackFrac);
    const x = p.x + p.nx * h.laneOffset;
    const y = p.y + p.ny * h.laneOffset;
    minX = Math.min(minX,x); maxX = Math.max(maxX,x);
    minY = Math.min(minY,y); maxY = Math.max(maxY,y);
  }

  const pad = 38;
  const packW = maxX - minX + pad*2;
  const packH = maxY - minY + pad*2;

  cam.tx = (minX + maxX) / 2;
  cam.ty = (minY + maxY) / 2;
  cam.ts = Math.min(7.0, Math.min(W / packW, H / packH) * 0.88);

  cam.x     += (cam.tx - cam.x)     * lerpAlpha;
  cam.y     += (cam.ty - cam.y)     * lerpAlpha;
  cam.scale += (cam.ts - cam.scale) * lerpAlpha;
}

/* ── Drawing ─────────────────────────────────────────────────────────────── */

function drawFrame(canvas, t) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#1a3a1a';
  ctx.fillRect(0, 0, W, H);

  // Get interpolated frame
  const frame = t > 0 ? interpolateFrame(t) : null;

  // Update camera
  if (frame && frame.horses.length > 0) {
    const lerpAlpha = isPlaying ? 0.08 : 1.0;
    updateCamera(frame.horses, W, H, lerpAlpha);
  } else {
    // Gate: full track view
    cam.tx = replayTrack.cx; cam.ty = replayTrack.cy; cam.ts = 1.0;
    cam.x += (cam.tx - cam.x) * 0.12;
    cam.y += (cam.ty - cam.y) * 0.12;
    cam.scale += (cam.ts - cam.scale) * 0.12;
  }

  // Apply camera transform for track + horses
  ctx.save();
  const tx = W/2 - cam.x * cam.scale;
  const ty = H/2 - cam.y * cam.scale;
  ctx.setTransform(cam.scale, 0, 0, cam.scale, tx, ty);

  replayTrack.draw(ctx);
  replayTrack.drawFinishLine(ctx);
  drawFractionalMarkers(ctx, frame ? frame.feet : 0);

  const fi = Math.floor(Math.max(t,0));
  const nearStart = replayCalls[fi] && replayCalls[fi].feet < replayRaceFeet * 0.15;
  if (t < 0.5 || nearStart) replayTrack.drawStartGate(ctx, replayStartFrac);

  if (!frame) {
    drawHorsesAtGate(ctx);
  } else {
    const isFinish = frame.label === 'Finish';
    for (const horse of frame.horses) {
      const si = replayStarters.find(s => s.id === horse.id);
      drawHorse(ctx, horse, si ? si.color : '#fff', isFinish);
    }
  }

  ctx.restore();  // back to screen space for UI overlays

  // ── UI overlays (not affected by camera zoom) ──
  if (frame) {
    // Update passed fractionals
    const curFi = Math.floor(t);
    if (curFi > 0 && curFi < replayCalls.length) {
      const kf = replayCalls[curFi];
      if (kf && kf.fracLabel && kf.fracLabel.time) {
        const alreadyAdded = passedFractionals.some(f => f.label === kf.fracLabel.compact);
        if (!alreadyAdded) {
          passedFractionals.push({ label: kf.fracLabel.compact, time: kf.fracLabel.time });
        }
      }
    }

    drawCallLabel(ctx, frame.label);
    drawFractionalBar(ctx, W, H);
    drawRunningOrder(ctx, frame, W, H);
  } else {
    drawCallLabel(ctx, 'Gate');
  }
}

function drawCallLabel(ctx, label) {
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(8, 8, 170, 26);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(label, 14, 26);
}

function drawFractionalBar(ctx, W, H) {
  if (passedFractionals.length === 0) return;
  const lineH = 17, padX = 8, startY = 40;
  for (let i = 0; i < passedFractionals.length; i++) {
    const { label, time } = passedFractionals[i];
    const text = `${label}: ${time}`;
    const tw = ctx.measureText(text).width + 12;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(padX, startY + i * lineH, tw, lineH - 2);
    ctx.fillStyle = '#e9c46a';
    ctx.font = '11px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(text, padX + 6, startY + i * lineH + 11);
  }
}

function drawRunningOrder(ctx, frame, W, H) {
  // Sort horses by their racing position, falling back to trackFrac if needed
  const ordered = [...frame.horses].sort((a, b) => {
    if (a.position != null && b.position != null) return a.position - b.position;
    // Approximate by distance from start
    const aD = ((a.trackFrac - replayStartFrac + 1) % 1);
    const bD = ((b.trackFrac - replayStartFrac + 1) % 1);
    return bD - aD;
  });

  const maxShow = Math.min(ordered.length, 9);
  const lineH   = 17;
  const panelW  = 148;
  const panelH  = maxShow * lineH + 8;
  const px = W - panelW - 6;
  const py = 6;

  ctx.fillStyle = 'rgba(0,0,0,0.58)';
  ctx.fillRect(px, py, panelW, panelH);

  for (let i = 0; i < maxShow; i++) {
    const h  = ordered[i];
    const si = replayStarters.find(s => s.id === h.id);
    const color = si ? si.color : '#fff';
    const ry = py + 5 + i * lineH;

    // Colour dot
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(px + 9, ry + 6, 4, 0, Math.PI*2); ctx.fill();

    // Name
    const name = (h.name || '?').slice(0, 12);
    ctx.fillStyle = '#fff';
    ctx.font = `${i === 0 ? 'bold ' : ''}11px sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText((i+1) + '. ' + name, px + 17, ry + 11);

    // Lengths behind (not for leader)
    if (i > 0 && h.totBehind != null && parseFloat(h.totBehind) > 0) {
      const txt = fmtLen(h.totBehind);
      if (txt) {
        ctx.fillStyle = '#aaa';
        ctx.font = '10px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(txt, px + panelW - 4, ry + 11);
      }
    }
  }
}

function drawHorsesAtGate(ctx) {
  const sorted = [...replayStarters].sort((a,b) => (a.pp||99)-(b.pp||99));
  sorted.forEach((s,i) => {
    const pt = replayTrack.point(replayStartFrac);
    const ox = pt.x + pt.nx * (i % 7) * LANE_WIDTH;
    const oy = pt.y + pt.ny * (i % 7) * LANE_WIDTH;
    const tx = pt.ny, ty = -pt.nx;
    const px = pt.nx, py =  pt.ny;
    ctx.fillStyle='rgba(0,0,0,0.3)'; ctx.beginPath(); horseShape(ctx,ox+2,oy+2,tx,ty,px,py); ctx.fill();
    ctx.fillStyle=s.color;            ctx.beginPath(); horseShape(ctx,ox,oy,tx,ty,px,py);     ctx.fill();
    ctx.strokeStyle='rgba(255,255,255,0.8)'; ctx.lineWidth=1.5; ctx.stroke();
    ctx.fillStyle='#fff';
    ctx.font=`bold ${s.program&&s.program.length>2?'7':'9'}px sans-serif`;
    ctx.textAlign='center'; ctx.textBaseline='middle';
    ctx.fillText(s.program,ox,oy); ctx.textBaseline='alphabetic';
  });
  ctx.fillStyle='rgba(0,0,0,0.5)';
  ctx.fillRect(replayTrack.cx-140, replayTrack.cy-15, 280, 28);
  ctx.fillStyle='#fff'; ctx.font='12px sans-serif'; ctx.textAlign='center';
  ctx.fillText('Press ▶ Play to start the race', replayTrack.cx, replayTrack.cy+3);
}

/**
 * Draw a horse as a pentagon pointing in the direction of travel.
 * tx,ty = tangent (direction of travel); px,py = perpendicular (outward normal).
 */
function horseShape(ctx, ox, oy, tx, ty, px, py) {
  // Compact 5-point hull: nose tip → shoulders → tail corners
  // Fits within ~9×11px so horses don't visually overlap at normal density.
  ctx.moveTo(ox + tx*5.5,              oy + ty*5.5);           // nose
  ctx.lineTo(ox + tx*0.5 + px*3.5,    oy + ty*0.5 + py*3.5);  // left shoulder
  ctx.lineTo(ox - tx*5   + px*2,      oy - ty*5   + py*2);    // left tail
  ctx.lineTo(ox - tx*5   - px*2,      oy - ty*5   - py*2);    // right tail
  ctx.lineTo(ox + tx*0.5 - px*3.5,    oy + ty*0.5 - py*3.5);  // right shoulder
  ctx.closePath();
}

function drawHorse(ctx, horse, color, isFinish) {
  const pt = replayTrack.point(horse.trackFrac);
  const ox = pt.x + pt.nx * horse.laneOffset;
  const oy = pt.y + pt.ny * horse.laneOffset;

  // Direction of travel = CCW tangent
  const tx = pt.ny, ty = -pt.nx;  // tangent
  const px = pt.nx, py = pt.ny;   // perpendicular (outward normal)

  // Drop shadow
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); horseShape(ctx, ox+2, oy+2, tx, ty, px, py); ctx.fill();

  // Body
  ctx.fillStyle = color;
  ctx.beginPath(); horseShape(ctx, ox, oy, tx, ty, px, py); ctx.fill();

  // Outline
  ctx.strokeStyle = isFinish && horse.official===1 ? '#ffd700' : 'rgba(255,255,255,0.8)';
  ctx.lineWidth   = isFinish && horse.official===1 ? 2.5 : 1.5;
  ctx.stroke();

  // Program number at centre
  ctx.fillStyle    = '#fff';
  ctx.font         = `bold ${horse.program && horse.program.length > 2 ? '7' : '9'}px sans-serif`;
  ctx.textAlign    = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(horse.program, ox, oy);
  ctx.textBaseline = 'alphabetic';

  // Name label (leader or finish)
  if (isFinish || horse.position === 1) {
    const lx = ox + pt.nx * (HORSE_R + 18);
    const ly = oy + pt.ny * (HORSE_R + 18);
    const txt = (horse.name || '').slice(0, 13);
    const tw  = ctx.measureText(txt).width;
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(lx - tw/2 - 3, ly - 8, tw + 6, 14);
    ctx.fillStyle = '#fff';
    ctx.font      = isFinish && horse.official===1 ? 'bold 9px sans-serif' : '9px sans-serif';
    ctx.fillText(txt, lx, ly + 1);
  }
}

/* ── Timing helpers (distance-proportional playback) ─────────────────────── */

// Convert frame-index t → animation time fraction (0-1).
function tToTimeFrac(t) {
  const tf = replayCallTimeFracs;
  const i0 = Math.floor(t), i1 = Math.min(i0 + 1, tf.length - 1);
  return tf[i0] + (tf[i1] - tf[i0]) * (t - i0);
}

// Convert animation time fraction (0-1) → frame-index t.
function timeFracToT(frac) {
  const tf = replayCallTimeFracs;
  if (frac <= 0) return 0;
  if (frac >= 1) return tf.length - 1;
  for (let i = 0; i < tf.length - 1; i++) {
    if (frac <= tf[i + 1]) {
      const segLen = tf[i + 1] - tf[i];
      return segLen > 0 ? i + (frac - tf[i]) / segLen : i + 1;
    }
  }
  return tf.length - 1;
}

/* ── Animation ───────────────────────────────────────────────────────────── */

function startReplay(canvas, fromT) {
  isPlaying = true;
  document.getElementById('btn-play').textContent = '⏸ Pause';
  const maxT  = replayCalls.length - 1;
  // Offset animStart so the current scrubber position maps to now
  animStart = performance.now() - tToTimeFrac(fromT) * ANIM_DURATION;

  function tick(now) {
    if (!isPlaying) return;
    const progress = Math.min((now - animStart) / ANIM_DURATION, 1);
    const t = timeFracToT(progress);
    drawFrame(canvas, t);
    document.getElementById('replay-scrubber').value = t;
    updateCallLabel(t);
    if (progress < 1) {
      animHandle = requestAnimationFrame(tick);
    } else {
      // Race scroll stops at finish; horses coast on visually
      stopReplay();
      drawFrame(canvas, maxT);
      updateCallLabel(maxT);
      startCoast(canvas);
    }
  }
  animHandle = requestAnimationFrame(tick);
}

function stopReplay() {
  if (animHandle)      cancelAnimationFrame(animHandle);
  if (coastAnimHandle) cancelAnimationFrame(coastAnimHandle);
  animHandle = coastAnimHandle = null;
  isPlaying = isCoasting = false;
  document.getElementById('btn-play').textContent = '▶ Play';
}

/**
 * After the race ends the horses coast ~2 furlongs past the finish
 * with ease-out deceleration. The scrubber stays pinned at finish.
 */
function startCoast(canvas) {
  if (!replayCalls.length) return;
  isCoasting     = true;
  coastAnimStart = performance.now();

  // Snapshot finish positions
  finishHorses = replayCalls[replayCalls.length - 1].horses.map(h => ({ ...h }));

  // Target camera: finish-line centred, gently zoomed in — camera does NOT
  // follow the coasting horses so they naturally run off screen.
  const finishCamX = replayTrack.cx;
  const finishCamY = replayTrack.cy + replayTrack.Ri;
  const finishCamS = 1.8;

  function tick(now) {
    if (!isCoasting) return;
    const p    = Math.min((now - coastAnimStart) / COAST_DURATION, 1);
    const ease = easeOutCubic(p);

    const coastHorses = finishHorses.map(h => ({
      ...h,
      trackFrac: ((h.trackFrac + ease * COAST_FRAC) % 1 + 1) % 1,
    }));

    // Smoothly return camera to finish-line view (no horse-following)
    const lerpA = 0.06;
    cam.x     += (finishCamX - cam.x)     * lerpA;
    cam.y     += (finishCamY - cam.y)     * lerpA;
    cam.scale += (finishCamS - cam.scale) * lerpA;

    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#1a3a1a';
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.setTransform(cam.scale, 0, 0, cam.scale,
                     W/2 - cam.x * cam.scale, H/2 - cam.y * cam.scale);

    replayTrack.draw(ctx);
    replayTrack.drawFinishLine(ctx);
    drawFractionalMarkers(ctx, replayRaceFeet);

    for (const horse of coastHorses) {
      const si = replayStarters.find(s => s.id === horse.id);
      drawHorse(ctx, horse, si ? si.color : '#fff', false);
    }
    ctx.restore();

    // UI frozen at finish state
    const finishFrame = replayCalls[replayCalls.length - 1];
    drawCallLabel(ctx, 'Finish');
    drawFractionalBar(ctx, W, H);
    drawRunningOrder(ctx, finishFrame, W, H);

    if (p < 1) {
      coastAnimHandle = requestAnimationFrame(tick);
    } else {
      isCoasting = false;
      coastAnimHandle = null;
    }
  }
  coastAnimHandle = requestAnimationFrame(tick);
}

function updateCallLabel(t) {
  const el = document.getElementById('replay-call-label');
  const i  = Math.min(Math.round(t), replayCalls.length-1);
  el.textContent = i <= 0 ? 'Gate' : (replayCalls[i] ? replayCalls[i].label : 'Finish');
}

/* ── Legend + narrative ──────────────────────────────────────────────────── */

function buildLegend() {
  const legend = document.getElementById('replay-legend');
  legend.innerHTML = '';
  for (const s of replayStarters) {
    const item=document.createElement('div'); item.className='legend-item';
    const dot=document.createElement('div'); dot.className='legend-dot'; dot.style.background=s.color;
    const lbl=document.createElement('span');
    lbl.textContent=`${s.program}. ${s.horse||'?'}${s.favorite?' ★':''}${s.winner?' 🏆':''}`;
    item.appendChild(dot); item.appendChild(lbl); legend.appendChild(item);
  }

  const old = document.getElementById('replay-narrative');
  if (old) old.remove();

  const footnotes = replayRace && replayRace.footnotes;
  if (!footnotes) return;

  const panel = document.createElement('div');
  panel.id = 'replay-narrative';
  panel.style.cssText = 'margin:6px 12px 10px;padding:8px 12px;background:rgba(255,255,255,0.05);border-radius:4px;border-left:3px solid #c8a84b;font-size:11px;line-height:1.55;color:#ccc;max-height:110px;overflow-y:auto;font-family:Georgia,serif;';

  let html = footnotes.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  for (const s of replayStarters) {
    if (!s.horse) continue;
    const esc = s.horse.toUpperCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    html = html.replace(new RegExp(`\\b${esc}\\b`,'g'),
      `<span style="color:${s.color};font-weight:bold">${s.horse.toUpperCase()}</span>`);
  }
  panel.innerHTML = html;
  legend.after(panel);
}

window.initReplay = initReplay;
window.stopReplay = stopReplay;
