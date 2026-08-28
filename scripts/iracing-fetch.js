// Standalone script: authenticates to the iRacing Data API and dumps raw
// JSON for recent races, lap data, and member/career stats to data/iracing/.
// Not wired into the app — run manually with `npm run iracing:fetch`.
import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import { writeFile, mkdir } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '..', 'data', 'iracing');

const AUTH_URL = 'https://members-ng.iracing.com/auth';
const API_BASE = 'https://members-ng.iracing.com/data';
const RECENT_RACE_LIMIT = parseInt(process.env.IRACING_RECENT_RACE_LIMIT || '10');

// iRating (1), road/oval TT rating (2), license/SR (3) chart types,
// crossed with each racing category.
const CATEGORY_IDS = [1, 2, 3, 4, 5, 6]; // oval, road, dirt oval, dirt road, sports car, formula car
const CHART_TYPES = [1, 2, 3];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function hashPassword(password, email) {
  return createHash('sha256').update(password + email.toLowerCase()).digest('base64');
}

// Resolves a credential from a 1Password reference (op://vault/item/field) if
// the *_OP_REF env var is set, shelling out to the `op` CLI; falls back to
// the plain env var otherwise.
function resolveCredential(directEnvVar, refEnvVar) {
  const ref = process.env[refEnvVar];
  if (!ref) return process.env[directEnvVar];

  try {
    return execFileSync('op', ['read', ref], { encoding: 'utf8' }).trim();
  } catch (err) {
    throw new Error(
      `Failed to resolve ${refEnvVar}=${ref} via the 1Password CLI: ${err.message}\n` +
      'Make sure `op` is installed and you are signed in (`op signin`).'
    );
  }
}

async function login(email, password) {
  const res = await fetch(AUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: hashPassword(password, email) }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.authcode === 0) {
    throw new Error(`iRacing login failed (${res.status}): ${JSON.stringify(body)}`);
  }

  const setCookie = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  const cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error('iRacing login succeeded but returned no session cookie');
  return cookie;
}

// Small/simple endpoints return JSON directly; large ones return
// { link: <signed S3 url> } that must be fetched separately (no auth needed).
async function getJson(url, cookie) {
  const res = await fetch(url, { headers: { Cookie: cookie } });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}: ${await res.text()}`);
  const body = await res.json();
  if (body && typeof body === 'object' && typeof body.link === 'string') {
    const linked = await fetch(body.link);
    if (!linked.ok) throw new Error(`GET ${body.link} -> ${linked.status}`);
    return linked.json();
  }
  return body;
}

async function save(relPath, data) {
  const full = join(OUT_DIR, relPath);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, JSON.stringify(data, null, 2));
  console.log(`  wrote data/iracing/${relPath}`);
}

async function main() {
  const email = resolveCredential('IRACING_EMAIL', 'IRACING_EMAIL_OP_REF');
  const password = resolveCredential('IRACING_PASSWORD', 'IRACING_PASSWORD_OP_REF');
  if (!email || !password) {
    console.error(
      'Set IRACING_EMAIL/IRACING_PASSWORD (or IRACING_EMAIL_OP_REF/IRACING_PASSWORD_OP_REF ' +
      'for 1Password CLI references) as env vars or in .env before running this script.'
    );
    process.exit(1);
  }

  console.log('Logging in to iRacing...');
  const cookie = await login(email, password);

  console.log('Fetching member info...');
  const memberInfo = await getJson(`${API_BASE}/member/info`, cookie);
  await save('member_info.json', memberInfo);
  const custId = memberInfo.cust_id;
  console.log(`  cust_id = ${custId}`);

  console.log('Fetching recent races...');
  const recentRaces = await getJson(`${API_BASE}/member/recent_races?cust_id=${custId}`, cookie);
  await save('recent_races.json', recentRaces);
  const races = (recentRaces.races || []).slice(0, RECENT_RACE_LIMIT);

  console.log('Fetching career & yearly stats...');
  await sleep(200);
  const careerStats = await getJson(`${API_BASE}/stats/member_career?cust_id=${custId}`, cookie);
  await save('career_stats.json', careerStats);
  await sleep(200);
  const yearlyStats = await getJson(`${API_BASE}/stats/member_yearly?cust_id=${custId}`, cookie);
  await save('yearly_stats.json', yearlyStats);

  console.log('Fetching iRating / license (SR) chart history...');
  for (const categoryId of CATEGORY_IDS) {
    for (const chartType of CHART_TYPES) {
      await sleep(200);
      try {
        const chart = await getJson(
          `${API_BASE}/member/chart_data?cust_id=${custId}&category_id=${categoryId}&chart_type=${chartType}`,
          cookie
        );
        if (chart?.data?.length) {
          await save(`chart_data/category_${categoryId}_type_${chartType}.json`, chart);
        }
      } catch (err) {
        console.warn(`  skipped category ${categoryId} chart ${chartType}: ${err.message}`);
      }
    }
  }

  console.log(`Fetching results + lap data for ${races.length} recent race(s)...`);
  for (const race of races) {
    const subsessionId = race.subsession_id;
    const simsessionNumber = race.simsession_number ?? 0;
    console.log(`  subsession ${subsessionId}...`);

    await sleep(200);
    try {
      const result = await getJson(`${API_BASE}/results/get?subsession_id=${subsessionId}&include_licenses=false`, cookie);
      await save(`results/${subsessionId}.json`, result);
    } catch (err) {
      console.warn(`    results failed: ${err.message}`);
    }

    await sleep(200);
    try {
      const laps = await getJson(
        `${API_BASE}/results/lap_data?subsession_id=${subsessionId}&cust_id=${custId}&simsession_number=${simsessionNumber}`,
        cookie
      );
      await save(`laps/${subsessionId}.json`, laps);
    } catch (err) {
      console.warn(`    lap data failed: ${err.message}`);
    }
  }

  console.log('Done.');
}

main().catch((err) => {
  console.error(err.stack || err.message);
  process.exit(1);
});
