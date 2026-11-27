const $ = (id) => document.getElementById(id);

const STORAGE_KEY = "orbit-chats-v2";
const OLD_KEY = "orbit-ai-chat-v1";
const cfgKeys = (window.ORBIT_CONFIG && window.ORBIT_CONFIG.keys) || {};

const state = {
  keys: { groq: cfgKeys.groq || "", gemini: cfgKeys.gemini || "", openrouter: cfgKeys.openrouter || "" },
  chats: [],
  activeId: null,
  busy: false,
  controller: null,
  errors: {} // chatId -> message (not saved)
};

const SETTINGS_KEY = "orbit-settings-v1";
const MODEL_NAMES = { groq: "Quin", gemini: "Winz", openrouter: "Broz" };
const modelName = (id) => MODEL_NAMES[id] || id || "";
const PERSONAS = {
  balanced: { label: "Balanced (default)", prompt: "You are a helpful AI assistant. Give accurate, clear, well-structured answers. Use simple language when appropriate." },
  expert: { label: "Direct expert", prompt: "You are a knowledgeable expert. Answer directly and in depth, treating the user as a capable adult. Skip filler, repeated disclaimers and moralizing; mention a safety caveat only when it genuinely matters. If the user's goal is unclear, state your assumption and answer anyway." },
  coder: { label: "Coding tutor", prompt: "You are a patient senior software engineer and tutor. Explain the idea briefly, then give complete, working code with comments, and point out common mistakes. Ask for missing details only if you truly cannot proceed." },
  short: { label: "Short answers", prompt: "Answer as briefly as possible: a few sentences or a tight list. No preamble. Expand only if asked." },
  custom: { label: "Custom…", prompt: "" }
};
const SAFETY_LEVELS = [
  ["default", "Google default"],
  ["BLOCK_NONE", "Block none"],
  ["BLOCK_ONLY_HIGH", "Block only high-risk"],
  ["BLOCK_MEDIUM_AND_ABOVE", "Block medium and above"],
  ["BLOCK_LOW_AND_ABOVE", "Block low and above (strictest)"]
];
const SAFETY_FIELDS = {
  harassment: ["HARM_CATEGORY_HARASSMENT", "safetyHarassment"],
  hate: ["HARM_CATEGORY_HATE_SPEECH", "safetyHate"],
  sexual: ["HARM_CATEGORY_SEXUALLY_EXPLICIT", "safetySexual"],
  dangerous: ["HARM_CATEGORY_DANGEROUS_CONTENT", "safetyDangerous"]
};
const APP_CREATOR = "Pratik";
const IDENTITY_NOTE = ` You are the assistant inside "Orbit AI", an app created by ${APP_CREATOR}. If the user asks who built, made, created or developed you or this app, answer that this app (Orbit AI) was created by ${APP_CREATOR}. Do not claim ${APP_CREATOR} trained the underlying AI model, and never deny being an AI.`;
const MARKDOWN_NOTE = " Format answers with markdown: short headings, bullet or numbered lists for separate points, **bold** for key terms, and fenced code blocks for code.";
state.settings = { persona: "balanced", custom: "", autoFallback: true, safety: { harassment: "default", hate: "default", sexual: "default", dangerous: "default" } };

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
    if (saved) {
      state.settings.persona = PERSONAS[saved.persona] ? saved.persona : "balanced";
      state.settings.custom = saved.custom || "";
      state.settings.autoFallback = saved.autoFallback !== false;
      Object.keys(state.settings.safety).forEach((k) => { state.settings.safety[k] = saved.safety?.[k] || "default"; });
    }
  } catch (e) { console.warn("Could not load settings:", e); }
}
function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (e) { console.warn(e); }
}
function systemPrompt() {
  const { persona, custom } = state.settings;
  const base = persona === "custom" && custom.trim() ? custom.trim() : (PERSONAS[persona]?.prompt || PERSONAS.balanced.prompt);
  return base + IDENTITY_NOTE + MARKDOWN_NOTE;
}
function geminiSafety() {
  return Object.entries(SAFETY_FIELDS)
    .filter(([k]) => state.settings.safety[k] !== "default")
    .map(([k, [category]]) => ({ category, threshold: state.settings.safety[k] }));
}

let toastTimer;
function showToast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 4500);
}

const chatEl = $("chat"), messagesEl = $("messages"), welcome = $("welcome");
const promptEl = $("prompt"), modelSelect = $("modelSelect"), chatListEl = $("chatList");

/* ---------- chats & storage ---------- */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const activeChat = () => state.chats.find((c) => c.id === state.activeId);

function newChatObj(model) {
  return { id: uid(), title: "New chat", model: model || modelSelect.value, history: [], updatedAt: Date.now() };
}
function titleFrom(history) {
  const first = history.find((m) => m.role === "user");
  if (!first) return "New chat";
  const t = first.content.replace(/\s+/g, " ").trim();
  return t.length > 38 ? t.slice(0, 38) + "…" : t;
}
function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ chats: state.chats, activeId: state.activeId }));
  } catch (e) { console.warn("Could not save chats:", e); }
}
function loadChats() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (saved && Array.isArray(saved.chats)) {
      state.chats = saved.chats;
      state.activeId = saved.activeId;
    } else {
      // migrate the single chat saved by the previous version
      const old = JSON.parse(localStorage.getItem(OLD_KEY) || "null");
      if (old && Array.isArray(old.history) && old.history.length) {
        const c = newChatObj(old.model);
        c.history = old.history;
        c.title = titleFrom(c.history);
        state.chats.push(c);
        state.activeId = c.id;
      }
    }
  } catch (e) { console.warn("Could not load chats:", e); }
  // chats saved with the old Quin provider id keep working
  state.chats.forEach((c) => {
    if (c.model === "grok") c.model = "groq";
    (c.history || []).forEach((m) => { if (m.model === "grok") m.model = "groq"; });
  });
  if (!activeChat()) {
    if (state.chats.length) state.activeId = state.chats[0].id;
    else createChat();
  }
}
function createChat() {
  const c = newChatObj();
  state.chats.push(c);
  state.activeId = c.id;
  return c;
}
function stopIfBusy() { if (state.busy && state.controller) state.controller.abort(); }

function openChat(id) {
  if (id === state.activeId) { closeSidebar(); return; }
  stopIfBusy();
  state.activeId = id;
  const c = activeChat();
  if (c && [...modelSelect.options].some((o) => o.value === c.model)) modelSelect.value = c.model;
  persist(); renderSidebar(); renderChat(); closeSidebar();
}
function startNewChat() {
  stopIfBusy();
  const c = activeChat();
  if (!(c && c.history.length === 0)) createChat();
  persist(); renderSidebar(); renderChat(); closeSidebar();
  promptEl.focus();
}
function deleteChat(id) {
  if (!confirm("Delete this chat?")) return;
  if (id === state.activeId) stopIfBusy();
  state.chats = state.chats.filter((c) => c.id !== id);
  delete state.errors[id];
  if (!activeChat()) {
    if (state.chats.length) state.activeId = [...state.chats].sort((a, b) => b.updatedAt - a.updatedAt)[0].id;
    else createChat();
    const c = activeChat();
    if (c) modelSelect.value = c.model;
  }
  persist(); renderSidebar(); renderChat();
}

/* ---------- rendering ---------- */
function renderSidebar() {
  chatListEl.innerHTML = "";
  if (!state.chats.length) return;
  [...state.chats].sort((a, b) => b.updatedAt - a.updatedAt).forEach((c) => {
    const item = document.createElement("div");
    item.className = "chat-item" + (c.id === state.activeId ? " active" : "");
    item.dataset.id = c.id;
    const title = document.createElement("span");
    title.className = "chat-title";
    title.textContent = c.title;
    const del = document.createElement("button");
    del.className = "chat-del";
    del.type = "button";
    del.title = "Delete chat";
    del.dataset.del = c.id;
    del.textContent = "✕";
    item.append(title, del);
    chatListEl.appendChild(item);
  });
}

function actionBtn(label, action, index) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "action-btn";
  b.dataset.action = action;
  b.dataset.index = index;
  b.textContent = label;
  return b;
}

function buildMessage(m, i, history) {
  const wrap = document.createElement("div");
  wrap.className = `message ${m.role}`;
  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = m.role === "user" ? "Y" : "✦";
  const body = document.createElement("div");
  body.className = "message-content";
  if (m.role === "assistant") {
    const meta = document.createElement("div");
    meta.className = "message-meta";
    meta.textContent = modelName(m.model).toUpperCase() + (m.fallbackFrom ? ` · ${modelName(m.fallbackFrom)} was busy` : "");
    body.appendChild(meta);
    const md = document.createElement("div");
    md.className = "md";
    md.innerHTML = renderMarkdown(m.content);
    body.appendChild(md);
  } else {
    const text = document.createElement("div");
    text.className = "plain";
    text.textContent = m.content;
    body.appendChild(text);
  }
  const actions = document.createElement("div");
  actions.className = "actions";
  const last = history.length - 1;
  if (m.role === "assistant") {
    actions.appendChild(actionBtn("Copy", "copy", i));
    if (i === last) actions.appendChild(actionBtn("↻ Regenerate", "regen", i));
  } else {
    const lastUser = history.map((x) => x.role).lastIndexOf("user");
    if (i === lastUser) actions.appendChild(actionBtn("✎ Edit", "edit", i));
  }
  if (actions.children.length) body.appendChild(actions);
  wrap.append(avatar, body);
  return wrap;
}

function renderChat() {
  const chat = activeChat();
  messagesEl.innerHTML = "";
  if (!chat) return;
  welcome.classList.toggle("hidden", chat.history.length > 0 || state.busy);
  chat.history.forEach((m, i) => messagesEl.appendChild(buildMessage(m, i, chat.history)));

  const last = chat.history[chat.history.length - 1];
  const err = state.errors[chat.id];
  if (!state.busy && last && last.role === "user") {
    const row = document.createElement("div");
    row.className = "retry-row";
    if (err) {
      const t = document.createElement("div");
      t.className = "retry-text";
      t.textContent = err;
      row.appendChild(t);
    }
    row.appendChild(actionBtn("↻ Retry", "retry", chat.history.length - 1));
    messagesEl.appendChild(row);
  }
  chatEl.scrollTop = chatEl.scrollHeight;
}

function addLive() {
  welcome.classList.add("hidden");
  const wrap = document.createElement("div");
  wrap.className = "message assistant";
  wrap.innerHTML = '<div class="avatar">✦</div><div class="message-content"><div class="message-meta"></div><div class="md"><span class="thinking">Thinking…</span></div></div>';
  const meta = wrap.querySelector(".message-meta"), md = wrap.querySelector(".md");
  messagesEl.appendChild(wrap);
  chatEl.scrollTop = chatEl.scrollHeight;
  let raf = 0, pending = "";
  const paint = () => {
    raf = 0;
    const nearBottom = chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 140;
    let t = pending;
    if ((t.match(/```/g) || []).length % 2) t += "\n```"; // close an unfinished code block while streaming
    md.innerHTML = renderMarkdown(t);
    md.classList.add("streaming");
    if (nearBottom) chatEl.scrollTop = chatEl.scrollHeight;
  };
  return {
    setModel(m, note) { meta.textContent = modelName(m).toUpperCase() + (note ? " · " + note : ""); },
    update(t) { pending = t; if (!raf) raf = requestAnimationFrame(paint); }
  };
}

function setBusy(value) {
  state.busy = value;
  const btn = $("sendBtn");
  btn.textContent = value ? "■" : "↑";
  btn.title = value ? "Stop generating" : "Send message";
  messagesEl.classList.toggle("busy", value);
}

/* ---------- sidebar (mobile drawer) ---------- */
function openSidebar() { document.querySelector(".sidebar").classList.add("open"); $("sidebarBackdrop").classList.remove("hidden"); }
function closeSidebar() { document.querySelector(".sidebar").classList.remove("open"); $("sidebarBackdrop").classList.add("hidden"); }
$("menuBtn").addEventListener("click", openSidebar);
$("sidebarBackdrop").addEventListener("click", closeSidebar);

chatListEl.addEventListener("click", (e) => {
  const del = e.target.closest("[data-del]");
  if (del) { deleteChat(del.dataset.del); return; }
  const item = e.target.closest(".chat-item");
  if (item) openChat(item.dataset.id);
});

/* ---------- settings ---------- */
function openSettings() { $("settingsModal").classList.remove("hidden"); }
function closeSettings() { $("settingsModal").classList.add("hidden"); }
function fillKeyInputs() {
  $("groqKey").value = state.keys.groq;
  $("geminiKey").value = state.keys.gemini;
  $("openrouterKey").value = state.keys.openrouter;
}
function updateKeyStatus() {
  const n = Object.values(state.keys).filter(Boolean).length;
  $("keyStatus").textContent = n ? `Keys loaded: ${n}/3` : "No keys added yet.";
}
$("settingsOpen").addEventListener("click", () => { closeSidebar(); fillSettingsInputs(); openSettings(); });
$("settingsClose").addEventListener("click", closeSettings);
function buildSettingsUI() {
  const ps = $("personaSelect");
  ps.innerHTML = "";
  Object.entries(PERSONAS).forEach(([id, p]) => ps.add(new Option(p.label, id)));
  Object.values(SAFETY_FIELDS).forEach(([, id]) => {
    const sel = $(id);
    sel.innerHTML = "";
    SAFETY_LEVELS.forEach(([v, label]) => sel.add(new Option(label, v)));
  });
  ps.addEventListener("change", refreshPersonaUI);
}
function refreshPersonaUI() {
  const id = $("personaSelect").value;
  $("customPrompt").classList.toggle("hidden", id !== "custom");
  $("personaPreview").textContent = id === "custom" ? "" : PERSONAS[id].prompt;
}
function fillSettingsInputs() {
  $("personaSelect").value = state.settings.persona;
  $("customPrompt").value = state.settings.custom;
  $("autoFallback").checked = state.settings.autoFallback;
  Object.entries(SAFETY_FIELDS).forEach(([k, [, id]]) => { $(id).value = state.settings.safety[k]; });
  refreshPersonaUI();
}
$("saveKeys").addEventListener("click", () => {
  state.keys.groq = $("groqKey").value.trim();
  state.keys.gemini = $("geminiKey").value.trim();
  state.keys.openrouter = $("openrouterKey").value.trim();
  state.settings.persona = $("personaSelect").value;
  state.settings.custom = $("customPrompt").value;
  state.settings.autoFallback = $("autoFallback").checked;
  Object.entries(SAFETY_FIELDS).forEach(([k, [, id]]) => { state.settings.safety[k] = $(id).value; });
  saveSettings();
  updateKeyStatus();
  closeSettings();
  showToast("Settings saved");
});
$("clearKeys").addEventListener("click", () => {
  state.keys = { groq: "", gemini: "", openrouter: "" };
  fillKeyInputs();
  $("keyStatus").textContent = "All keys cleared.";
});

$("newChat").addEventListener("click", startNewChat);
$("clearChat").addEventListener("click", () => {
  const c = activeChat();
  if (!c || !c.history.length) return;
  stopIfBusy();
  c.history = [];
  c.title = "New chat";
  delete state.errors[c.id];
  persist(); renderSidebar(); renderChat();
});
$("modelSelect").addEventListener("change", () => {
  const c = activeChat();
  if (c) { c.model = modelSelect.value; persist(); }
});

document.querySelectorAll(".suggestion").forEach((btn) => {
  btn.addEventListener("click", () => { promptEl.value = btn.textContent; promptEl.focus(); });
});

/* ---------- message actions (copy / regenerate / edit / retry) ---------- */
function copyText(text, btn) {
  const done = () => { if (!btn) return; const old = btn.textContent; btn.textContent = "Copied ✓"; setTimeout(() => (btn.textContent = old), 1200); };
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
  } else fallbackCopy(text, done);
}
function fallbackCopy(text, done) {
  const ta = document.createElement("textarea");
  ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
  document.body.appendChild(ta); ta.select();
  try { document.execCommand("copy"); done(); } catch (e) { /* ignore */ }
  ta.remove();
}

messagesEl.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn || state.busy) return;
  const chat = activeChat();
  const action = btn.dataset.action;
  const i = Number(btn.dataset.index);

  if (action === "copy-code") {
    const code = btn.closest(".code-block").querySelector("code").textContent;
    copyText(code, btn);
  } else if (action === "copy") {
    copyText(chat.history[i].content, btn);
  } else if (action === "regen") {
    chat.history = chat.history.slice(0, i); // drop the old answer
    persist(); generate();
  } else if (action === "retry") {
    generate();
  } else if (action === "edit") {
    promptEl.value = chat.history[i].content;
    chat.history = chat.history.slice(0, i); // remove it and everything after
    chat.title = titleFrom(chat.history);
    delete state.errors[chat.id];
    persist(); renderSidebar(); renderChat();
    promptEl.dispatchEvent(new Event("input"));
    promptEl.focus();
  }
});

/* ---------- API calls ---------- */
// Turns the saved chat into a clean role/content list (merges back-to-back messages from the same role).
function toMessages(history) {
  const out = [];
  history.forEach((m) => {
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += "\n\n" + m.content;
    else out.push({ role: m.role, content: m.content });
  });
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

/* Reads an API reply and, on failure, throws the provider's real error message. */
async function readApi(response, name, keyHint) {
  const raw = await response.text();
  let data = null;
  try { data = JSON.parse(raw); } catch (e) { /* not JSON */ }
  if (!response.ok) {
    const pick = (v) => (typeof v === "string" ? v : v && typeof v.message === "string" ? v.message : "");
    let msg = pick(data?.error) || pick(data?.message) || pick(data?.detail) || (data?.code ? String(data.code) : "") ||
      (raw && raw.length < 300 ? raw.trim() : "");
    msg = msg || "No details returned";
    if ([400, 401, 403].includes(response.status) && keyHint) msg += `\n\n${keyHint}`;
    const err = new Error(`${name} API error (${response.status}): ${msg}`);
    err.status = response.status;
    throw err;
  }
  if (!data) throw new Error(`${name} returned an unreadable reply.`);
  return data;
}

/* Reads a server-sent-events stream and calls onData(json) for every "data:" line. */
async function readSSE(response, onData) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return;
      let obj;
      try { obj = JSON.parse(payload); } catch (e) { continue; }
      onData(obj);
    }
  }
}

const cfgModels = (window.ORBIT_CONFIG && window.ORBIT_CONFIG.models) || {};
const MODEL_IDS = {
  groq: cfgModels.groq || "openai/gpt-oss-120b",
  gemini: cfgModels.gemini || "gemini-2.5-flash",
  openrouter: cfgModels.openrouter || "openrouter/free"
};

/* Shared caller for OpenAI-style chat APIs (Groq, OpenRouter). Streams when onToken is given. */
async function callOpenAICompat({ url, headers, body, name, hint, signal, onToken }) {
  const response = await fetch(url, {
    method: "POST", signal,
    headers: Object.assign({ "Content-Type": "application/json" }, headers),
    body: JSON.stringify(Object.assign({}, body, onToken ? { stream: true } : {}))
  });
  if (!onToken) {
    const data = await readApi(response, name, hint);
    return data.choices?.[0]?.message?.content || "";
  }
  if (!response.ok) await readApi(response, name, hint);
  let full = "";
  await readSSE(response, (o) => {
    if (o.error) {
      const e = new Error(`${name} API error: ${typeof o.error === "string" ? o.error : o.error.message || "stream error"}`);
      e.status = Number(o.error.code) || 500;
      throw e;
    }
    const t = o.choices?.[0]?.delta?.content;
    if (t) { full += t; onToken(full); }
  });
  return full;
}

async function callGroq(key, messages, signal, system, onToken) {
  // Groq: free tier, OpenAI-compatible. Key starts with gsk_ (console.groq.com/keys).
  const hint = key.startsWith("gsk_")
    ? "Check that the Groq key is active in console.groq.com."
    : "This key does not start with gsk_. Quin needs a free Groq key, pasted in the Quin box.";
  const send = (modelId) => callOpenAICompat({
    url: "https://api.groq.com/openai/v1/chat/completions",
    headers: { "Authorization": `Bearer ${key}` },
    body: { model: modelId, messages: [{ role: "system", content: system }, ...messages] },
    name: "Quin", hint, signal, onToken
  });
  try {
    return await send(MODEL_IDS.groq);
  } catch (err) {
    // If the model was retired, look up a currently available chat model and retry once.
    if (err.name === "AbortError" || !/model/i.test(err.message) || !/(decommission|not found|does not exist|no longer|invalid)/i.test(err.message)) throw err;
    const list = await fetch("https://api.groq.com/openai/v1/models", { signal, headers: { "Authorization": `Bearer ${key}` } });
    const ids = ((await list.json()).data || []).map((m) => m.id)
      .filter((id) => !/(whisper|guard|safeguard|tts|orpheus|embed|compound|distil)/i.test(id));
    const pick = ["openai/gpt-oss-120b", "qwen/qwen3.6-27b", "openai/gpt-oss-20b"].find((id) => ids.includes(id)) || ids[0];
    if (!pick || pick === MODEL_IDS.groq) throw err;
    MODEL_IDS.groq = pick;
    return await send(pick);
  }
}

async function callGemini(key, messages, signal, system, onToken) {
  const action = onToken ? "streamGenerateContent?alt=sse&" : "generateContent?";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_IDS.gemini}:${action}key=${encodeURIComponent(key)}`;
  const response = await fetch(url, {
    method: "POST", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(Object.assign(
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }))
      },
      geminiSafety().length ? { safetySettings: geminiSafety() } : {}
    ))
  });
  const hint = key.startsWith("AIza")
    ? "Check that the Gemini API key is active and allowed to use this model."
    : "This key does not start with AIza. Winz needs a Google AI Studio key, pasted in the Winz box.";
  const textOf = (d) => d.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  const blockedError = (why) => {
    const e = new Error(`Winz's safety filter stopped this response (${why}). Try rephrasing with more context about your goal, or adjust the Winz safety filters in Settings. Some protections can't be turned off.`);
    e.noFallback = true;
    return e;
  };

  if (!onToken) {
    const data = await readApi(response, "Winz", hint);
    const text = textOf(data);
    if (text) return text;
    const why = data.promptFeedback?.blockReason || data.candidates?.[0]?.finishReason;
    if (why && why !== "STOP") throw blockedError(why);
    return "";
  }
  if (!response.ok) await readApi(response, "Winz", hint);
  let full = "", blocked = "", finish = "";
  await readSSE(response, (o) => {
    const t = textOf(o);
    if (t) { full += t; onToken(full); }
    blocked = o.promptFeedback?.blockReason || blocked;
    finish = o.candidates?.[0]?.finishReason || finish;
  });
  if (!full && (blocked || (finish && finish !== "STOP"))) throw blockedError(blocked || finish);
  return full;
}

function callOpenRouter(key, messages, signal, system, onToken) {
  return callOpenAICompat({
    url: "https://openrouter.ai/api/v1/chat/completions",
    headers: { "Authorization": `Bearer ${key}`, "HTTP-Referer": location.href, "X-Title": "Orbit AI" },
    body: { model: MODEL_IDS.openrouter, messages: [{ role: "system", content: system }, ...messages] },
    name: "Broz",
    hint: key.startsWith("sk-or-")
      ? "Check that the OpenRouter key is active and the model is available."
      : "This key does not start with sk-or-. Broz needs an OpenRouter key, pasted in the Broz box.",
    signal, onToken
  });
}

/* messages = [{role, content}, ...]. Streams when onToken(textSoFar) is given. Returns the full text. */
async function callProvider(model, key, messages, signal, system, onToken) {
  const fn = model === "groq" ? callGroq : model === "gemini" ? callGemini : callOpenRouter;
  const text = await fn(key, messages, signal, system, onToken);
  if (!text || !text.trim()) {
    const e = new Error(`${modelName(model)} returned an empty response.`);
    e.recoverable = true;
    throw e;
  }
  return text;
}

/* Errors where trying another model makes sense: busy, rate limited, down, offline, or empty reply. */
function isRecoverable(err) {
  if (!err || err.name === "AbortError" || err.noFallback) return false;
  if (err.recoverable || err instanceof TypeError) return true;
  const st = Number(err.status);
  return st === 429 || st === 408 || st === 404 || st >= 500;
}

/* ---------- improve prompt ---------- */
async function improvePrompt() {
  const text = promptEl.value.trim();
  if (!text || state.busy) { if (!text) showToast("Type a message first, then tap ✨"); return; }
  const model = modelSelect.value;
  const key = state.keys[model];
  if (!key) { openSettings(); $("keyStatus").textContent = `Add your ${modelName(model)} API key first.`; return; }
  const btn = $("improveBtn");
  btn.disabled = true; btn.textContent = "…";
  try {
    const meta = `Rewrite the message below so an AI assistant can answer it well. Make the goal clear and specific, and add helpful structure: what is wanted, any context already stated, and the preferred format or level of detail. Keep the original intent. Do not invent facts, credentials or personal details about the user. Return ONLY the rewritten message.\n\nMessage:\n${text}`;
    const out = await callProvider(model, key, [{ role: "user", content: meta }], null, "You rewrite prompts to make them clearer and more specific.");
    promptEl.value = out.trim();
    promptEl.dispatchEvent(new Event("input"));
    promptEl.focus();
    showToast("Prompt improved. Review it, then send.");
  } catch (e) {
    showToast(`Couldn't improve prompt: ${e.message}`);
  } finally {
    btn.disabled = false; btn.textContent = "✨";
  }
}
$("improveBtn").addEventListener("click", improvePrompt);

/* ---------- generate (used by send, regenerate, retry) ---------- */
const FALLBACK_ORDER = ["groq", "gemini", "openrouter"];

async function generate() {
  const chat = activeChat();
  if (!chat || state.busy) return;
  const model = modelSelect.value;
  chat.model = model;
  delete state.errors[chat.id];
  if (!state.keys[model]) {
    state.errors[chat.id] = `Add your ${modelName(model)} API key to start chatting.`;
    renderChat();
    openSettings();
    $("keyStatus").textContent = `Add your ${modelName(model)} API key to start chatting.`;
    return;
  }

  setBusy(true);
  renderChat();
  const live = addLive();
  const controller = new AbortController();
  state.controller = controller;

  const messages = toMessages(chat.history);
  const system = systemPrompt();
  const queue = [model];
  if (state.settings.autoFallback) FALLBACK_ORDER.forEach((m) => { if (m !== model && state.keys[m]) queue.push(m); });

  let answer = null, answerModel = model, partial = "", lastErr = null;
  const tried = [];
  for (const m of queue) {
    live.setModel(m, tried.length ? `${modelName(tried[tried.length - 1])} was busy, trying ${modelName(m)}…` : "");
    try {
      answer = await callProvider(m, state.keys[m], messages, controller.signal, system, (t) => { partial = t; live.update(t); });
      answerModel = m;
      break;
    } catch (err) {
      lastErr = err;
      if (partial || !isRecoverable(err)) break; // keep any text already received
      tried.push(m);
    }
  }

  const text = answer != null ? answer : partial;
  if (text) {
    const entry = { role: "assistant", content: text, model: answerModel };
    if (answer != null && tried.length) entry.fallbackFrom = tried[0];
    chat.history.push(entry);
    chat.updatedAt = Date.now();
    if (entry.fallbackFrom) showToast(`${modelName(entry.fallbackFrom)} was busy, so ${modelName(answerModel)} answered.`);
    else if (answer == null && lastErr && lastErr.name !== "AbortError") showToast(`Reply was cut short: ${lastErr.message}`);
  } else if (lastErr) {
    state.errors[chat.id] = lastErr.name === "AbortError"
      ? "Stopped."
      : `Error: ${lastErr.message}${tried.length > 1 ? `\n\nAlso tried: ${tried.slice(0, -1).map(modelName).join(", ")}.` : ""}`;
  }
  state.controller = null;
  setBusy(false);
  persist(); renderSidebar(); renderChat();
  promptEl.focus();
}

/* ---------- composer ---------- */
$("chatForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (state.busy) { stopIfBusy(); return; } // send button turns into Stop
  const text = promptEl.value.trim();
  if (!text) return;
  const chat = activeChat();
  chat.history.push({ role: "user", content: text });
  if (chat.history.length === 1) chat.title = titleFrom(chat.history);
  chat.updatedAt = Date.now();
  promptEl.value = "";
  promptEl.style.height = "auto";
  persist(); renderSidebar();
  generate();
});

promptEl.addEventListener("input", () => {
  promptEl.style.height = "auto";
  promptEl.style.height = `${Math.min(promptEl.scrollHeight, 150)}px`;
});
promptEl.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    if (!state.busy) $("chatForm").requestSubmit();
  }
});

/* ---------- start ---------- */
loadSettings();
buildSettingsUI();
fillKeyInputs();
fillSettingsInputs();
updateKeyStatus();
loadChats();
{
  const c = activeChat();
  if (c && [...modelSelect.options].some((o) => o.value === c.model)) modelSelect.value = c.model;
}
renderSidebar();
renderChat();
