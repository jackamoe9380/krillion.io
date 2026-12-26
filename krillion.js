// krillion.js: questions and listed answers come from the repo's JSON file.
// Only unlisted answers are sent to the Worker's AI judge.
// Data: Krillion Daily Dive Dataset by KrillionHQ, CC BY 4.0
// https://github.com/StruggleYang/krillion-dataset

const JUDGE_URL = "https://krillion-api.jackhallinean.workers.dev/api/judge";

const TIER_POINTS = {
  "Plankton": 10,
  "Too Clever": 15,
  "Schooler": 30,
  "Rare": 60,
  "Deep Cut": 85,
  "One in a Krillion": 100
};

// --------------------------------------------------
// TEXT NORMALIZATION
// --------------------------------------------------

function normalize(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(the|a|an) (?=\S)/, "");
}

// Also compare answers without spaces.
// This allows "NewZealand" to match "New Zealand".
function compactNormalize(str) {
  return normalize(str).replace(/\s/g, "");
}

// --------------------------------------------------
// SPELLING DISTANCE
// --------------------------------------------------

function editDistance(a, b) {
  if (a === b) return 0;

  if (Math.abs(a.length - b.length) > 4) {
    return Math.max(a.length, b.length);
  }

  let previous = Array.from(
    { length: b.length + 1 },
    (_, i) => i
  );

  let beforePrevious;

  for (let i = 1; i <= a.length; i++) {
    const current = [i];

    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;

      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost
      );

      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        current[j] = Math.min(current[j], beforePrevious[j - 2] + 1);
      }
    }

    beforePrevious = previous;
    previous = current;
  }

  return previous[b.length];
}

// Conservative thresholds for short answers,
// increasingly forgiving thresholds for longer ones.
function getMaxEditDistance(length) {
  if (length <= 3) return 0;
  if (length <= 5) return 1;
  if (length <= 9) return 2;
  if (length <= 14) return 3;
  return 4;
}

// Find a likely spelling correction.
// Ambiguous suggestions are deliberately rejected.
function findSpellingSuggestion(guess, answers) {
  const cleanGuess = compactNormalize(guess);

  if (cleanGuess.length <= 3) {
    return null;
  }

  const maxDistance = getMaxEditDistance(cleanGuess.length);
  const candidates = [];

  for (const answer of answers) {
    const cleanAnswer = compactNormalize(answer.canonical);

    if (!cleanAnswer || cleanAnswer.length <= 3) {
      continue;
    }

    const lengthDifference = Math.abs(
      cleanAnswer.length - cleanGuess.length
    );

    if (lengthDifference > maxDistance) {
      continue;
    }

    const distance = editDistance(cleanGuess, cleanAnswer);

    if (distance <= maxDistance) {
      candidates.push({
        answer,
        distance,
        length: cleanAnswer.length
      });
    }
  }

  candidates.sort((a, b) => {
    if (a.distance !== b.distance) {
      return a.distance - b.distance;
    }

    return a.length - b.length;
  });

  if (!candidates.length) {
    return null;
  }

  const best = candidates[0];
  const second = candidates[1];

  // If two different answers are equally close,
  // don't guess which one the player intended.
  if (
    second &&
    second.distance === best.distance &&
    second.answer.canonical !== best.answer.canonical
  ) {
    return null;
  }

  // Avoid aggressive corrections when the answer is very short.
  if (
    cleanGuess.length <= 5 &&
    best.distance > 1
  ) {
    return null;
  }

  return best.answer;
}

function mapKrillionTier(name) {
  const normalized = String(name || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

  const tiers = {
    "plankton": "Plankton",
    "too clever": "Too Clever",
    "schooler": "Schooler",
    "rare": "Rare",
    "deep cut": "Deep Cut",
    "one in a krillion": "One in a Krillion"
  };

  return tiers[normalized] || null;
}

// --------------------------------------------------
// GAME DATA
// --------------------------------------------------

let loading;

const LIVE_URL = "https://raw.githubusercontent.com/StruggleYang/krillion-dataset/main/data/krillion_dives.json";

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error("Could not load " + url);
  return res.json();
}

function load() {
  // Newest dives from the source; your repo's copy is the backup.
  loading ||= getJson(LIVE_URL)
    .catch(() => getJson(new URL("./data/krillion_dives.json", import.meta.url)))
    .then(dives => dives.flatMap(dive => dive.prompts.map((p, i) => ({
      id: `${dive.n}-${i}`,
      date: dive.date,
      question: p.q,
      answers: p.tiers.flatMap(t => {
        const tier = mapKrillionTier(t.name);
        if (!tier) return [];
        return t.picks.map(canonical => ({ canonical, tier, points: TIER_POINTS[tier] }));
      })
    }))));
  return loading;
}

const pick = list => list[Math.floor(Math.random() * list.length)];
const publicPrompt = ({ id, question }) => ({ id, question });

// A random question not in seenIds. Starts over once all have been played.
export async function nextQuestion(seenIds = []) {
  const all = await load();
  const unused = all.filter(p => !seenIds.includes(p.id));
  return publicPrompt(pick(unused.length ? unused : all));
}

// Turns text into a repeatable "random" number (FNV-1a hash).
function hash(text) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

// Daily mix: 7 past questions, the same for everyone on a date (YYYY-MM-DD, US Eastern).
export async function dailyQuestions(
  date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date())
) {
  const all = await load();
  return all
    .filter(p => p.date < date)
    .map(p => ({ p, order: hash(date + p.id) }))
    .sort((a, b) => a.order - b.order)
    .slice(0, 7)
    .map(x => publicPrompt(x.p));
}

// Exact match first, then ignoring a simple plural.
function findListed(answers, text) {
  const singular = s => s.replace(/ies$/, "y").replace(/([^s])s$/, "$1");
  const clean = compactNormalize(text);
  return answers.find(a => compactNormalize(a.canonical) === clean) ||
    answers.find(a => singular(compactNormalize(a.canonical)) === singular(clean));
}

// Returns an accepted answer, or null if rejected or the Worker is unreachable.
async function askJudge(prompt, guess) {
  const samples = prompt.answers
    .map(a => `${a.canonical} (${a.tier})`)
    .join(", ");

  try {
    const res = await fetch(JUDGE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: prompt.question, guess, samples }),
      signal: AbortSignal.timeout(8000)
    });
    const verdict = await res.json();
    if (verdict.valid !== true) return null;

    // If the judge means a listed answer, use the file's tier.
    const listed = findListed(prompt.answers, verdict.canonical);
    return listed || {
      canonical: verdict.canonical,
      tier: verdict.tier,
      points: TIER_POINTS[verdict.tier]
    };
  } catch (err) {
    console.error("AI judge unavailable:", err);
    return null;
  }
}

// Same result shape the Worker's /api/guess returned.
export async function checkGuess(promptId, guess) {
  const prompt = (await load()).find(p => p.id === promptId);
  if (!prompt) return { valid: false, reason: "Question not found", points: 0 };

  const bestGem = pick(prompt.answers.filter(a => a.points === 100))?.canonical || null;
  const clean = compactNormalize(guess);
  if (!clean) return { valid: false, reason: "No answer entered", points: 0, bestGem };

  let match = findListed(prompt.answers, guess);

  if (!match && guess.length <= 80) match = await askJudge(prompt, guess);

  if (match) return { valid: true, ...match, bestGem };

  const suggestion = findSpellingSuggestion(guess, prompt.answers);
  if (suggestion) {
    return { valid: false, needsConfirm: true, suggestion: suggestion.canonical, bestGem };
  }

  return { valid: false, reason: "Not recognized", points: 0, bestGem };
}
