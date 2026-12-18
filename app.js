const API_URL = "https://krillion-api.jackhallinean.workers.dev";
const TIER_ICONS = {
  "Plankton": "⚪",
  "Too Clever": "🟡",
  "Schooler": "🔵",
  "Rare": "🟣",
  "Deep Cut": "🟠",
  "One in a Krillion": "👑"
};

const TIER_TAGLINES = {
  "Plankton": "The answer everyone blurts out.",
  "Too Clever": "A classic 'clever' pick that lots of players try.",
  "Schooler": "A solid pick past the basics.",
  "Rare": "Swimming into deeper waters.",
  "Deep Cut": "A serious deep-sea find.",
  "One in a Krillion": "An ultra-rare ocean gem!"
};

const DIVE_CATEGORIES = [
  "US States & Geography",
  "Movies & Animated Films",
  "TV Shows & Cartoons",
  "Animals & Dog Breeds",
  "Foods, Fruits & Snacks",
  "Video Games",
  "Books & Fairy Tales",
  "Science, Space & Elements",
  "US & World Sports Teams",
  "Car Brands & Landmarks",
  "Board Games & Toys",
  "Musical Instruments & Genres"
];

const bubbleContainer = document.getElementById("bubbles");
if (bubbleContainer) {
  for (let i = 0; i < 18; i++) {
    const b = document.createElement("div");
    b.className = "bubble";
    const size = 6 + Math.random() * 16;
    b.style.width = size + "px";
    b.style.height = size + "px";
    b.style.left = (Math.random() * 100) + "%";
    b.style.animationDuration = (7 + Math.random() * 10) + "s";
    b.style.animationDelay = (Math.random() * 8) + "s";
    bubbleContainer.appendChild(b);
  }
}

let prompts = [];
let current = 0;
let totalPoints = 0;
let startedAt = 0;
let timerId = null;
let history = [];
let currentMode = "daily";
let nextPrefetch = null;
let isChecking = false;
let pendingSuggestion = "";
let runTopics = [];
let hardPromptIndex = 5;

function shuffleArray(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function getSeenData() {
  try {
    return JSON.parse(localStorage.getItem("krillion_seen") || '{"ids":[],"questions":[]}');
  } catch (e) {
    return { ids: [], questions: [] };
  }
}

function markQuestionSeen(prompt) {
  if (!prompt) return;
  const seen = getSeenData();
  if (prompt.id && !seen.ids.includes(prompt.id)) seen.ids.push(prompt.id);
  if (prompt.question && !seen.questions.includes(prompt.question)) {
    seen.questions.push(prompt.question);
  }
  localStorage.setItem("krillion_seen", JSON.stringify(seen));
}

function showResultReveal(icon, tierName, answerText, pts, gemName) {
  document.getElementById("retry-hint").textContent = "";
  document.getElementById("prompt-stage").style.display = "none";

  const reveal = document.getElementById("result-reveal");
  document.getElementById("reveal-icon").textContent = icon;
  document.getElementById("reveal-tier").textContent = tierName.toUpperCase();
  document.getElementById("reveal-answer").textContent = answerText ? '"' + answerText + '"' : "No answer submitted";
  document.getElementById("reveal-pts").textContent = "+" + pts + " PTS  •  sink " + (pts * 10) + "m";
  document.getElementById("reveal-desc").textContent = TIER_TAGLINES[tierName] || "Out of oxygen before locking in.";
  document.getElementById("reveal-gem").textContent = gemName ? ("👑 One in a Krillion: " + gemName) : "";

  reveal.style.display = "block";
}

function updateOceanDepth(meters) {
  document.getElementById("depth").textContent = meters.toLocaleString() + " m";
  document.getElementById("meter-depth").textContent = totalPoints;
  const pct = Math.min(100, (meters / 7000) * 100);
  const diver = document.getElementById("diver-icon");
  if (diver) {
    if (window.innerWidth <= 560) {
      diver.style.left = pct + "%";
      diver.style.top = "50%";
    } else {
      diver.style.top = pct + "%";
      diver.style.left = "50%";
    }
    if (meters > 0) {
      diver.classList.remove("krill-hop");
      void diver.offsetWidth;
      diver.classList.add("krill-hop");
    }
  }

  const bgScrollPct = Math.min(100, Math.max(pct, ((current + 1) / 7) * 100));
  document.body.style.backgroundPosition = "center " + bgScrollPct + "%";

  const zone = document.getElementById("zone-pill");
  if (zone) {
    if (meters < 500) zone.textContent = "Sunlight Zone";
    else if (meters < 1500) zone.textContent = "Twilight Zone";
    else if (meters < 3500) zone.textContent = "Midnight Zone";
    else zone.textContent = "Abyssal Trench";
  }
}

function showError(msg) {
  const box = document.getElementById("error-msg");
  if (box) {
    box.textContent = msg;
    box.style.display = "block";
  }
  document.getElementById("guess-form").style.display = "none";
  document.getElementById("confirm-box").style.display = "none";
}

function hideConfirm() {
  pendingSuggestion = "";
  document.getElementById("confirm-box").style.display = "none";
}

function acceptSuggestion() {
  if (!pendingSuggestion) return;
  const chosen = pendingSuggestion;
  hideConfirm();
  submitGuess(chosen, true);
}

function denySuggestion() {
  hideConfirm();
  const input = document.getElementById("guess-input");
  document.getElementById("retry-hint").textContent = "Autocorrect denied — type another answer!";
  input.value = "";
  input.focus();
}

function showContinueButton() {
  document.getElementById("guess-form").style.display = "none";
  const nextBtn = document.getElementById("next-btn");
  if (nextBtn) {
    nextBtn.style.display = "block";
    nextBtn.focus();
  } else {
    current++;
    nextPrompt();
  }
}

function advanceToNext() {
  const nextBtn = document.getElementById("next-btn");
  if (nextBtn) nextBtn.style.display = "none";
  document.getElementById("guess-form").style.display = "block";
  current++;
  nextPrompt();
}

document.addEventListener("keydown", function(e) {
  if (!pendingSuggestion) return;
  if (e.key === "Enter") { e.preventDefault(); acceptSuggestion(); }
  if (e.key === "Escape") { e.preventDefault(); denySuggestion(); }
});

async function fetchOneAIQuestion(slotIndex) {
  const seen = getSeenData();
  const topicForSlot = runTopics[slotIndex % runTopics.length];
  const isHard = (slotIndex === hardPromptIndex);

  const res = await fetch(API_URL + "/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      seenIds: seen.ids,
      seenQuestions: seen.questions,
      topic: topicForSlot,
      hardRound: isHard
    })
  });
  const data = await res.json();
  if (!res.ok || !data.prompt) throw new Error(data.error || "Server returned an empty prompt");
  markQuestionSeen(data.prompt);
  return data.prompt;
}

function startGame(mode) {
  currentMode = mode;
  clearInterval(timerId);
  hideConfirm();
  prompts = [];
  current = 0;
  totalPoints = 0;
  history = [];
  nextPrefetch = null;
  isChecking = false;
  runTopics = shuffleArray(DIVE_CATEGORIES);
  hardPromptIndex = 4 + Math.floor(Math.random() * 2);

  document.body.classList.add("on-title");
  document.getElementById("hud-bar").style.display = "none";
  document.getElementById("bottom-dock").style.display = "none";
  document.getElementById("title-subtitle").textContent = (mode === "daily") ? "THE DAILY DIVE" : "INFINITE AI DIVE";

  updateOceanDepth(0);
  document.body.style.backgroundPosition = "center 0%";
  document.getElementById("log").textContent = "";
  document.getElementById("progress").textContent = "Ready";
  document.getElementById("timer").textContent = "25s";
  document.getElementById("timer-fill").style.width = "100%";

  const errBox = document.getElementById("error-msg");
  if (errBox) errBox.style.display = "none";
  const nextBtn = document.getElementById("next-btn");
  if (nextBtn) nextBtn.style.display = "none";

  document.getElementById("retry-hint").textContent = "";
  document.getElementById("end-actions").style.display = "none";
  document.getElementById("guess-form").style.display = "block";
  document.getElementById("begin-screen").style.display = "block";
  document.getElementById("play-area").style.display = "none";
  document.getElementById("log").style.display = "none";

  document.getElementById("btn-daily").classList.toggle("active", mode === "daily");
  document.getElementById("btn-ai").classList.toggle("active", mode === "ai");
}

async function beginDive() {
  document.getElementById("begin-screen").style.display = "none";
  document.getElementById("play-area").style.display = "block";
  document.body.classList.remove("on-title");
  document.getElementById("hud-bar").style.display = "flex";
  document.getElementById("bottom-dock").style.display = "flex";
  document.body.style.backgroundPosition = "center 28%";

  try {
    if (currentMode === "daily") {
      document.getElementById("question").textContent = "Loading Daily Dive...";
      const today = new Date().toISOString().slice(0, 10);
      const res = await fetch(API_URL + "/api/daily?date=" + today);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load Daily Dive");
      prompts = data.prompts || [];
      if (prompts.length === 0) {
        document.getElementById("question").textContent = "No saved prompts yet!";
        showError("Click '✨ Infinite AI Dive' above to auto-generate fresh questions!");
        return;
      }
      nextPrompt();
    } else {
      document.getElementById("question").textContent = "Charting new waters...";
      document.getElementById("guess-form").style.display = "none";
      const first = await fetchOneAIQuestion(0);
      prompts.push(first);
      document.getElementById("guess-form").style.display = "block";
      nextPrompt();
    }
  } catch (err) {
    document.getElementById("question").textContent = "Could not load question";
    showError("Error: " + err.message);
  }
}

async function nextPrompt() {
  clearInterval(timerId);
  hideConfirm();
  isChecking = false;
  const input = document.getElementById("guess-input");
  const btn = document.getElementById("submit-btn");
  const hint = document.getElementById("retry-hint");
  const fill = document.getElementById("timer-fill");

  document.getElementById("result-reveal").style.display = "none";
  document.getElementById("prompt-stage").style.display = "block";

  input.classList.remove("invalid-flash");
  hint.textContent = "";
  btn.disabled = false;
  btn.textContent = "DIVE";
  fill.style.width = "100%";
  fill.style.background = "linear-gradient(90deg, #00f5d4, #00bbf9)";

  if ((currentMode === "daily" && current >= prompts.length) || current >= 7) {
    finishDive();
    return;
  }

  try {
    if (currentMode === "ai" && !prompts[current]) {
      document.getElementById("question").textContent = "Charting next depth...";
      document.getElementById("guess-form").style.display = "none";
      const q = nextPrefetch ? await nextPrefetch : await fetchOneAIQuestion(current);
      prompts[current] = q;
      nextPrefetch = null;
      document.getElementById("guess-form").style.display = "block";
    }
    if (currentMode === "ai" && current + 1 < 7 && !nextPrefetch) {
      nextPrefetch = fetchOneAIQuestion(current + 1).catch(function() { return null; });
    }
    const activePrompt = prompts[current];
    if (!activePrompt) throw new Error("Prompt data was missing.");
    markQuestionSeen(activePrompt);

    const totalCount = currentMode === "daily" ? prompts.length : 7;
    document.getElementById("progress").textContent = "Prompt " + (current + 1) + " / " + totalCount;
    document.getElementById("zone-pill").textContent = "PROMPT " + (current + 1) + " OF " + totalCount;
    const pips = document.querySelectorAll(".pip");
    pips.forEach((pip, idx) => pip.classList.toggle("active", idx <= current));
    document.getElementById("question").textContent = activePrompt.question;
    input.value = "";
    input.focus();
    startedAt = Date.now();

    timerId = setInterval(function() {
      // Pause timer countdown while the autocorrect Accept/Deny box is open!
      if (pendingSuggestion) {
        startedAt += 100;
        return;
      }

      const remainingMs = Math.max(0, 25000 - (Date.now() - startedAt));
      const left = Math.ceil(remainingMs / 1000);
document.getElementById("timer").textContent = left;
fill.style.width = ((remainingMs / 25000) * 100) + "%";
if (left <= 6) fill.style.background = "#ff4d6d";
if (remainingMs === 0) {
clearInterval(timerId);
handleTimeout();
}
}, 100);
} catch (err) {
document.getElementById("question").textContent = "Generation stopped";
showError("Error: " + err.message);
}
}
function finishDive() {
  hideConfirm();
  document.getElementById("result-reveal").style.display = "none";
  document.getElementById("prompt-stage").style.display = "block";
  document.getElementById("zone-pill").textContent = "DIVE COMPLETE";
  document.getElementById("question").textContent = "Final Depth Reached: " + (totalPoints * 10).toLocaleString() + "m (" + totalPoints + " pts)";
  document.getElementById("guess-form").style.display = "none";
  document.getElementById("end-actions").style.display = "flex";
  document.getElementById("log").style.display = "flex";
}
function addLogCard(icon, title, badgeText, badgeClass, metersText, gemName) {
const row = document.createElement("div");
row.className = "log-item";
const top = document.createElement("div");
top.className = "log-top";
const leftSpan = document.createElement("span");
const strong = document.createElement("strong");
strong.textContent = title;
leftSpan.appendChild(document.createTextNode(icon + " "));
leftSpan.appendChild(strong);
const rightSpan = document.createElement("span");
if (badgeText) {
const badge = document.createElement("span");
badge.className = "tier-badge " + badgeClass;
badge.textContent = badgeText;
rightSpan.appendChild(badge);
rightSpan.appendChild(document.createTextNode(" "));
}
rightSpan.appendChild(document.createTextNode(metersText));
top.appendChild(leftSpan);
top.appendChild(rightSpan);
row.appendChild(top);
if (gemName) {
const gem = document.createElement("span");
gem.className = "gem-hint";
gem.textContent = "👑 One in a Krillion: " + gemName;
row.appendChild(gem);
}
document.getElementById("log").appendChild(row);
}
async function handleTimeout() {
// If an autocorrect suggestion was open when time expired, auto-accept it!
if (pendingSuggestion) {
const autoChosen = pendingSuggestion;
hideConfirm();
submitGuess(autoChosen, true);
return;
}
hideConfirm();
const prompt = prompts[current];
if (!prompt) return;
history.push("❌");
let gemName = "";
try {
const res = await fetch(API_URL + "/api/guess", {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ promptId: prompt.id, guess: "", startedAt: startedAt })
});
const data = await res.json();
if (data.bestGem) gemName = data.bestGem;
} catch (e) {}
addLogCard("❌", "Out of oxygen!", "", "", "0m", gemName);
updateOceanDepth(totalPoints * 10);
showResultReveal("💨", "OUT OF OXYGEN", "", 0, gemName);
showContinueButton();
}
async function submitGuess(guess, confirmed) {
document.getElementById("result-reveal").style.display = "none";
document.getElementById("prompt-stage").style.display = "block";
const prompt = prompts[current];
const trimmed = guess.trim();
if (!prompt || !trimmed || isChecking) return;
hideConfirm();
isChecking = true;
const input = document.getElementById("guess-input");
const btn = document.getElementById("submit-btn");
const hint = document.getElementById("retry-hint");
input.classList.remove("invalid-flash");
btn.disabled = true;
btn.textContent = "SCANNING...";
try {
const res = await fetch(API_URL + "/api/guess", {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ promptId: prompt.id, guess: trimmed, startedAt: startedAt, confirmed: Boolean(confirmed) })
});
const result = await res.json();
if (result.needsConfirm && result.suggestion) {
isChecking = false;
btn.disabled = false;
btn.textContent = "DIVE";
hint.textContent = "";
pendingSuggestion = result.suggestion;
const confirmText = document.getElementById("confirm-text");
confirmText.textContent = "Did you mean ";
const s = document.createElement("strong");
s.textContent = result.suggestion;
confirmText.appendChild(s);
confirmText.appendChild(document.createTextNode("?"));
document.getElementById("confirm-box").style.display = "block";
return;
}
if (!result.valid) {
isChecking = false;
btn.disabled = false;
btn.textContent = "DIVE";
void input.offsetWidth;
input.classList.add("invalid-flash");
hint.textContent = '❌ "' + trimmed + '" not recognized — keep guessing!';
input.value = "";
input.focus();
return;
}
clearInterval(timerId);
totalPoints += result.points || 0;
updateOceanDepth(totalPoints * 10);
const icon = TIER_ICONS[result.tier] || "✅";
const tierClass = "tier-" + result.tier.replace(/\s+/g, "");
const gemName = (result.bestGem && result.tier !== "One in a Krillion") ? result.bestGem : "";
history.push(icon);
addLogCard(icon, result.canonical, result.tier, tierClass, "+" + (result.points * 10) + "m", gemName);
showResultReveal(icon, result.tier, result.canonical, result.points, gemName);
showContinueButton();
} catch (err) {
isChecking = false;
btn.disabled = false;
btn.textContent = "DIVE";
hint.textContent = "⚠️ Sonar glitch — try submitting again!";
}
}
function copyShare() {
const label = currentMode === "daily" ? "Daily Dive" : "Infinite AI Dive";
const text = "🦐 KRILLION (" + label + ") — " + (totalPoints * 10).toLocaleString() + "m\n" + history.join(" ");
navigator.clipboard.writeText(text);
alert("Dive log copied to clipboard!");
}
document.getElementById("guess-form").addEventListener("submit", function(e) {
e.preventDefault();
submitGuess(document.getElementById("guess-input").value, false);
});
startGame("daily");
