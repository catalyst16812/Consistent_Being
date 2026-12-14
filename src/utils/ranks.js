import { calculateE1RM } from './prUtils.js';
import { cleanExerciseName, normalizeExerciseKey } from './exerciseMatch.js';

export const RANK_TIERS = [
  'Iron Rookie',
  'Bronze Lifter',
  'Silver Grinder',
  'Gold Standard',
  'Platinum Titan',
  'Diamond Beast',
  'Consistent Legend',
];

const TIER_META = [
  {
    tierName: 'Iron Rookie',
    minScore: 0,
    color: '#94a3b8',
    icon: '🪨',
    borderClass: 'border-slate-500',
    ringClass: 'ring-slate-500/30',
  },
  {
    tierName: 'Bronze Lifter',
    minScore: 50,
    color: '#d97706',
    icon: '🥉',
    borderClass: 'border-amber-600',
    ringClass: 'ring-amber-600/35',
  },
  {
    tierName: 'Silver Grinder',
    minScore: 150,
    color: '#cbd5e1',
    icon: '🥈',
    borderClass: 'border-slate-300',
    ringClass: 'ring-slate-300/40',
  },
  {
    tierName: 'Gold Standard',
    minScore: 350,
    color: '#fbbf24',
    icon: '🥇',
    borderClass: 'border-amber-400',
    ringClass: 'ring-amber-400/50',
  },
  {
    tierName: 'Platinum Titan',
    minScore: 650,
    color: '#38bdf8',
    icon: '💎',
    borderClass: 'border-sky-400',
    ringClass: 'ring-sky-400/55',
  },
  {
    tierName: 'Diamond Beast',
    minScore: 1050,
    color: '#a78bfa',
    icon: '👑',
    borderClass: 'border-violet-400',
    ringClass: 'ring-violet-400/60',
  },
  {
    tierName: 'Consistent Legend',
    minScore: 1600,
    color: '#34d399',
    icon: '🔥',
    borderClass: 'border-emerald-400',
    ringClass: 'ring-emerald-400/70',
  },
];

const KG_TO_LBS = 2.20462;
const FRIEND_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function normalizeUnit(unit) {
  return String(unit || 'kg').trim().toLowerCase().startsWith('lb') ? 'lbs' : 'kg';
}

function convertWeight(weight, fromUnit, toUnit) {
  if (fromUnit === toUnit) return weight;
  if (fromUnit === 'kg' && toUnit === 'lbs') {
    return Math.round(weight * KG_TO_LBS * 10) / 10;
  }
  if (fromUnit === 'lbs' && toUnit === 'kg') {
    return Math.round((weight / KG_TO_LBS) * 10) / 10;
  }
  return weight;
}

/**
 * Compute consistency rank tier from userProfile (level, streakWeeks) and workoutHistory length.
 */
export function computeUserRank(userProfile, workoutHistory = []) {
  const rawLevel = Number(userProfile?.currentLevel);
  const level = Math.max(1, Number.isFinite(rawLevel) ? rawLevel : 1);

  const rawStreak = Number(userProfile?.streakWeeks);
  const streakWeeks = Math.max(0, Number.isFinite(rawStreak) ? rawStreak : 0);

  const sessionsCount = Array.isArray(workoutHistory)
    ? workoutHistory.filter(Boolean).length
    : 0;

  const score = Math.max(
    0,
    Math.round((level - 1) * 20 + streakWeeks * 25 + sessionsCount * 5)
  );

  let tierIndex = 0;
  for (let i = 0; i < TIER_META.length; i += 1) {
    if (score >= TIER_META[i].minScore) {
      tierIndex = i;
    }
  }

  const current = TIER_META[tierIndex];
  const next = tierIndex < TIER_META.length - 1 ? TIER_META[tierIndex + 1] : null;

  let progressPct = 100;
  if (next) {
    const span = next.minScore - current.minScore;
    const rawPct = span > 0 ? ((score - current.minScore) / span) * 100 : 100;
    progressPct = Math.max(0, Math.min(100, Math.round(rawPct)));
  }

  return {
    tierName: current.tierName,
    tierIndex,
    color: current.color,
    icon: current.icon,
    score,
    nextTierName: next ? next.tierName : null,
    progressPct,
  };
}

/**
 * Return Tailwind border/ring/glow metadata for any rank object, tierIndex (0..6), or tierName.
 */
export function getRankAvatarBorder(rankOrTier) {
  let idx = 0;

  if (typeof rankOrTier === 'number' && Number.isFinite(rankOrTier)) {
    idx = Math.max(0, Math.min(TIER_META.length - 1, Math.floor(rankOrTier)));
  } else if (typeof rankOrTier === 'string') {
    const clean = rankOrTier.trim().toLowerCase();
    const found = TIER_META.findIndex((t) => t.tierName.toLowerCase() === clean);
    idx = found >= 0 ? found : 0;
  } else if (rankOrTier && typeof rankOrTier === 'object') {
    if (
      typeof rankOrTier.tierIndex === 'number' &&
      Number.isFinite(rankOrTier.tierIndex)
    ) {
      idx = Math.max(
        0,
        Math.min(TIER_META.length - 1, Math.floor(rankOrTier.tierIndex))
      );
    } else if (typeof rankOrTier.tierName === 'string') {
      const clean = rankOrTier.tierName.trim().toLowerCase();
      const found = TIER_META.findIndex((t) => t.tierName.toLowerCase() === clean);
      idx = found >= 0 ? found : 0;
    }
  }

  const meta = TIER_META[idx] || TIER_META[0];
  return {
    tierIndex: idx,
    tierName: meta.tierName,
    borderClass: meta.borderClass,
    ringClass: meta.ringClass,
    glowColor: meta.color,
    label: `${meta.icon} ${meta.tierName}`,
  };
}

function collectVisiblePRMap(workoutHistory = [], favoriteExercises = [], unit = 'kg') {
  const targetUnit = normalizeUnit(unit);
  const favIndexMap = new Map();
  if (Array.isArray(favoriteExercises)) {
    favoriteExercises.forEach((fav, idx) => {
      const cleaned = cleanExerciseName(fav);
      const key = normalizeExerciseKey(cleaned);
      if (key && !favIndexMap.has(key)) {
        favIndexMap.set(key, { index: idx, displayName: cleaned });
      }
    });
  }

  const bestByExercise = new Map();
  const sessions = Array.isArray(workoutHistory) ? workoutHistory : [];

  for (const session of sessions) {
    if (!session || session.hiddenFromFriends === true) continue;

    const exercises = Array.isArray(session.exercises) ? session.exercises : [];
    const sessionDate = typeof session.date === 'string' ? session.date : '';

    for (const ex of exercises) {
      if (!ex) continue;
      const rawName = cleanExerciseName(ex.name || ex.exerciseName || '');
      const key = normalizeExerciseKey(rawName);
      if (!key) continue;

      const sets = Array.isArray(ex.sets) ? ex.sets : [];
      for (const s of sets) {
        if (!s || s.completed === false) continue;

        const rawW = Number(s.weight) || 0;
        const reps = Number(s.reps) || 0;
        if (rawW <= 0 || reps <= 0) continue;

        const explicitUnit = s.unit || ex.unit || session.unit || null;
        const sourceUnit = explicitUnit ? normalizeUnit(explicitUnit) : targetUnit;
        const w = convertWeight(rawW, sourceUnit, targetUnit);
        const e1rm = calculateE1RM(w, reps);

        const favMeta = favIndexMap.get(key);
        const existing = bestByExercise.get(key);

        if (!existing) {
          bestByExercise.set(key, {
            exerciseName: favMeta ? favMeta.displayName : rawName,
            peakWeight: w,
            repsAtPeak: reps,
            bestE1RM: e1rm,
            unit: targetUnit,
            date: sessionDate,
            isFav: Boolean(favMeta),
            favIndex: favMeta ? favMeta.index : Number.MAX_SAFE_INTEGER,
          });
        } else {
          if (e1rm > existing.bestE1RM) {
            existing.bestE1RM = e1rm;
          }
          const isBetterPeak =
            w > existing.peakWeight ||
            (w === existing.peakWeight && reps > existing.repsAtPeak) ||
            (w === existing.peakWeight &&
              reps === existing.repsAtPeak &&
              sessionDate > existing.date);

          if (isBetterPeak) {
            existing.peakWeight = w;
            existing.repsAtPeak = reps;
            existing.date = sessionDate;
          }
        }
      }
    }
  }

  return bestByExercise;
}

function formatPRItem(item) {
  return {
    exerciseName: item.exerciseName,
    peakWeight: item.peakWeight,
    repsAtPeak: item.repsAtPeak,
    estimated1RM: Math.round(item.bestE1RM),
    unit: item.unit,
    date: item.date,
  };
}

/**
 * Extract top PRs from workoutHistory while strictly excluding sessions with hiddenFromFriends === true.
 * Prioritizes favoriteExercises (case-insensitive), then highest estimated 1RM.
 */
export function extractTopPRs(
  workoutHistory = [],
  favoriteExercises = [],
  unit = 'kg',
  limit = 4
) {
  const numericLimit = Number(limit);
  if (!Number.isFinite(numericLimit) || numericLimit <= 0) {
    return [];
  }

  const bestByExercise = collectVisiblePRMap(workoutHistory, favoriteExercises, unit);

  const sorted = Array.from(bestByExercise.values()).sort((a, b) => {
    if (a.isFav !== b.isFav) return a.isFav ? -1 : 1;
    const e1rmDiff = Math.round(b.bestE1RM) - Math.round(a.bestE1RM);
    if (e1rmDiff !== 0) return e1rmDiff;
    if (b.peakWeight !== a.peakWeight) return b.peakWeight - a.peakWeight;
    if (a.favIndex !== b.favIndex) return a.favIndex - b.favIndex;
    const dateCmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (dateCmp !== 0) return dateCmp;
    return a.exerciseName.localeCompare(b.exerciseName);
  });

  return sorted.slice(0, Math.floor(numericLimit)).map(formatPRItem);
}

/**
 * Resolve up to `limit` pinned PRs (default 3) excluding hiddenFromFriends sessions.
 * Matches `pinnedExerciseNames` case-insensitively; falls back to `extractTopPRs`
 * only when `pinnedExerciseNames` is empty.
 */
export function resolvePinnedPRs(
  workoutHistory = [],
  pinnedExerciseNames = [],
  favoriteExercises = [],
  unit = 'kg',
  limit = 3
) {
  const numericLimit = Number(limit);
  if (!Number.isFinite(numericLimit) || numericLimit <= 0) {
    return [];
  }
  const cap = Math.floor(numericLimit);

  const cleanedPinned = Array.isArray(pinnedExerciseNames)
    ? pinnedExerciseNames
        .map((n) => cleanExerciseName(n))
        .filter((n) => Boolean(normalizeExerciseKey(n)))
    : [];

  if (cleanedPinned.length === 0) {
    return extractTopPRs(workoutHistory, favoriteExercises, unit, cap);
  }

  const bestByExercise = collectVisiblePRMap(workoutHistory, favoriteExercises, unit);
  const seenKeys = new Set();
  const matched = [];

  for (const name of cleanedPinned) {
    const key = normalizeExerciseKey(name);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    const entry = bestByExercise.get(key);
    if (entry) {
      matched.push(formatPRItem(entry));
      if (matched.length >= cap) break;
    }
  }

  return matched;
}

const MALE_DOTS_COEFF = [
  -307.75076,
  24.0900756,
  -0.1918759221,
  0.0007391293,
  -0.000001093,
];
const FEMALE_DOTS_COEFF = [
  -57.96288,
  13.6175032,
  -0.1126655495,
  0.0005158568,
  -0.0000010706,
];

/**
 * Standard IPF DOTS relative strength formula (totalKg and bodyweightKg in kg).
 * Returns 0 when totalKg <= 0 or bodyweightKg <= 0.
 */
export function computeDotsScore(totalKg, bodyweightKg, sex = 'male') {
  const total = Number(totalKg);
  const rawBw = Number(bodyweightKg);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(rawBw) || rawBw <= 0) {
    return 0;
  }

  const bw = Math.min(210, Math.max(40, rawBw));
  const c =
    String(sex || 'male').trim().toLowerCase() === 'female'
      ? FEMALE_DOTS_COEFF
      : MALE_DOTS_COEFF;
  const bw2 = bw * bw;
  const bw3 = bw2 * bw;
  const bw4 = bw3 * bw;
  const denom = c[0] + c[1] * bw + c[2] * bw2 + c[3] * bw3 + c[4] * bw4;
  if (!Number.isFinite(denom) || denom <= 0) return 0;

  const dots = total * (500 / denom);
  return Math.round(dots * 10) / 10;
}

const BIG3_SLOT_MAP = {
  'flat barbell bench press': 'bench',
  'bench press': 'bench',
  'barbell squat': 'squat',
  squat: 'squat',
  'barbell deadlift': 'deadlift',
  deadlift: 'deadlift',
};

/**
 * Sum the best visible (hiddenFromFriends !== true) estimated 1RMs in kg across the Big 3
 * (Flat Barbell Bench Press, Barbell Squat, Barbell Deadlift).
 */
export function computeBestBig3TotalKg(workoutHistory = [], defaultUnit = 'kg') {
  const baseUnit = normalizeUnit(defaultUnit);
  const sessions = Array.isArray(workoutHistory) ? workoutHistory : [];
  const bestBySlot = { bench: 0, squat: 0, deadlift: 0 };

  for (const session of sessions) {
    if (!session || session.hiddenFromFriends === true) continue;
    const exercises = Array.isArray(session.exercises) ? session.exercises : [];

    for (const ex of exercises) {
      if (!ex) continue;
      const key = normalizeExerciseKey(ex.name || ex.exerciseName || '');
      const slot = BIG3_SLOT_MAP[key];
      if (!slot) continue;

      const sets = Array.isArray(ex.sets) ? ex.sets : [];
      for (const s of sets) {
        if (!s || s.completed === false) continue;
        const rawW = Number(s.weight) || 0;
        const reps = Number(s.reps) || 0;
        if (rawW <= 0 || reps <= 0) continue;

        const explicitUnit = s.unit || ex.unit || session.unit || null;
        const sourceUnit = explicitUnit ? normalizeUnit(explicitUnit) : baseUnit;
        const wKg = sourceUnit === 'lbs' ? rawW / KG_TO_LBS : rawW;
        const e1rm = calculateE1RM(wKg, reps);
        if (e1rm > bestBySlot[slot]) {
          bestBySlot[slot] = e1rm;
        }
      }
    }
  }

  const total = bestBySlot.bench + bestBySlot.squat + bestBySlot.deadlift;
  return total > 0 ? Math.round(total * 10) / 10 : 0;
}

function parseISODateParts(iso) {
  if (typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function formatUTCISO(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getLocalTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysUTCISO(iso, deltaDays) {
  const parts = parseISODateParts(iso);
  if (!parts) return getLocalTodayISO();
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return formatUTCISO(d);
}

function getWeekStartUTCISO(iso) {
  const parts = parseISODateParts(iso);
  if (!parts) return getWeekStartUTCISO(getLocalTodayISO());
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const diff = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - diff);
  return formatUTCISO(d);
}

/**
 * Compute mean % e1RM improvement across exercises that have both a visible baseline
 * strictly before `startISO` and a visible session inside `[startISO, endISO]`.
 * Supports `'weekly'` / `'monthly'` shorthand (with optional `endISO` as referenceDateISO)
 * or explicit ISO `startISO` and `endISO`.
 */
export function computePeriodImprovementPct(
  workoutHistory = [],
  startISO = 'weekly',
  endISO = null
) {
  const sessions = Array.isArray(workoutHistory) ? workoutHistory : [];
  if (sessions.length === 0) return 0;

  let rangeStart;
  let rangeEnd;

  if (startISO === 'weekly' || !startISO) {
    const ref = parseISODateParts(endISO) ? endISO.trim() : getLocalTodayISO();
    rangeStart = getWeekStartUTCISO(ref);
    rangeEnd = addDaysUTCISO(rangeStart, 6);
  } else if (startISO === 'monthly') {
    const ref = parseISODateParts(endISO) ? endISO.trim() : getLocalTodayISO();
    rangeStart = addDaysUTCISO(ref, -30);
    rangeEnd = ref;
  } else if (parseISODateParts(startISO)) {
    rangeStart = startISO.trim();
    rangeEnd = parseISODateParts(endISO) ? endISO.trim() : '9999-12-31';
  } else {
    return 0;
  }

  const baselineByEx = new Map();
  const periodByEx = new Map();

  for (const session of sessions) {
    if (!session || session.hiddenFromFriends === true) continue;
    const date = typeof session.date === 'string' ? session.date.trim().slice(0, 10) : '';
    if (!parseISODateParts(date)) continue;

    const isBaseline = date < rangeStart;
    const isInPeriod = date >= rangeStart && date <= rangeEnd;
    if (!isBaseline && !isInPeriod) continue;

    const exercises = Array.isArray(session.exercises) ? session.exercises : [];
    for (const ex of exercises) {
      if (!ex) continue;
      const key = normalizeExerciseKey(ex.name || ex.exerciseName || '');
      if (!key) continue;

      const sets = Array.isArray(ex.sets) ? ex.sets : [];
      for (const s of sets) {
        if (!s || s.completed === false) continue;
        const rawW = Number(s.weight) || 0;
        const reps = Number(s.reps) || 0;
        if (rawW <= 0 || reps <= 0) continue;

        const explicitUnit = s.unit || ex.unit || session.unit || null;
        const sourceUnit = explicitUnit ? normalizeUnit(explicitUnit) : 'kg';
        const wKg = sourceUnit === 'lbs' ? rawW / KG_TO_LBS : rawW;
        const e1rm = calculateE1RM(wKg, reps);
        if (e1rm <= 0) continue;

        const targetMap = isBaseline ? baselineByEx : periodByEx;
        const prev = targetMap.get(key) || 0;
        if (e1rm > prev) {
          targetMap.set(key, e1rm);
        }
      }
    }
  }

  let sumPct = 0;
  let count = 0;
  for (const [key, periodBest] of periodByEx.entries()) {
    const baselineBest = baselineByEx.get(key);
    if (!baselineBest || baselineBest <= 0 || periodBest <= 0) continue;
    sumPct += ((periodBest - baselineBest) / baselineBest) * 100;
    count += 1;
  }

  if (count === 0) return 0;
  return Math.round((sumPct / count) * 10) / 10;
}

/**
 * Generate a deterministic readable CB-XXXXXX friend code from a user UID.
 */
export function generateFriendCode(uid = '') {
  const seed = String(uid ?? '').trim() || 'consistent-being-guest';

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i += 1) {
    const code = seed.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (code + i * 31) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }

  const len = FRIEND_CODE_ALPHABET.length;
  let out = '';
  let state = h1;
  for (let i = 0; i < 6; i += 1) {
    if (i === 3) {
      state = h2 ^ (h1 >>> 5);
    }
    const idx = Math.abs(state + i * 7) % len;
    out += FRIEND_CODE_ALPHABET[idx];
    state = Math.imul(state ^ (idx + 13), 0x45d9f3b) >>> 0;
  }

  return `CB-${out}`;
}
