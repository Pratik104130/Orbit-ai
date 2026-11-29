const $ = (id) => document.getElementById(id);

const STORAGE_KEY = "orbit-chats-v2";
const OLD_KEY = "orbit-ai-chat-v1";
const cfgKeys = (window.ORBIT_CONFIG && window.ORBIT_CONFIG.keys) || {};

const state = {
  keys: { groq: cfgKeys.groq || (String(cfgKeys.grok || "").startsWith("gsk_") ? cfgKeys.grok : ""), gemini: cfgKeys.gemini || "", openrouter: cfgKeys.openrouter || "", pollinations: cfgKeys.pollinations || "", horde: cfgKeys.horde || "", hf: cfgKeys.hf || "" },
  chats: [],
  activeId: null,
  busy: false,
  controller: null,
  errors: {}, // chatId -> message (not saved)
  pending: [], // files attached to the message being written
  cooldown: {} // image engine -> time until it is tried again (not saved)
};

const SETTINGS_KEY = "orbit-settings-v1";
const KEYS_STORAGE = "orbit-keys-v1";
const MODEL_NAMES = { groq: "Quin", gemini: "Winz", openrouter: "Broz", pixo: "Pixo" };
const TEXT_MODELS = ["groq", "gemini", "openrouter"];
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
state.settings = { persona: "balanced", custom: "", autoFallback: true, imageEngine: "auto", voiceLang: "auto", autoRead: false, autoSend: false, voiceRate: "1", safety: { harassment: "default", hate: "default", sexual: "default", dangerous: "default" } };

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
    if (saved) {
      state.settings.persona = PERSONAS[saved.persona] ? saved.persona : "balanced";
      state.settings.custom = saved.custom || "";
      state.settings.autoFallback = saved.autoFallback !== false;
      state.settings.imageEngine = saved.imageEngine || "auto";
      state.settings.voiceLang = saved.voiceLang || "auto";
      state.settings.autoRead = !!saved.autoRead;
      state.settings.autoSend = !!saved.autoSend;
      state.settings.voiceRate = saved.voiceRate || "1";
      Object.keys(state.settings.safety).forEach((k) => { state.settings.safety[k] = saved.safety?.[k] || "default"; });
    }
  } catch (e) { console.warn("Could not load settings:", e); }
}
// Keys from config.js win; keys typed in Settings are remembered in this browser so you're never asked twice.
function loadKeys() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEYS_STORAGE) || "null") || {};
    Object.keys(state.keys).forEach((id) => { if (!state.keys[id] && saved[id]) state.keys[id] = saved[id]; });
  } catch (e) { console.warn("Could not load keys:", e); }
}
function saveKeysToBrowser() {
  try { localStorage.setItem(KEYS_STORAGE, JSON.stringify(state.keys)); } catch (e) { console.warn(e); }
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
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ chats: state.chats, activeId: state.activeId }));
      return;
    } catch (e) {
      if (!dropOldestStoredImage()) { console.warn("Could not save chats:", e); return; }
    }
  }
}
// Browser storage is small. If it fills up, the oldest saved picture data is dropped (the prompt stays).
function dropOldestStoredImage() {
  let oldest = null;
  state.chats.forEach((c) => c.history.forEach((m) => {
    if (m.image && m.image.src && m.image.src.startsWith("data:") && (!oldest || c.updatedAt < oldest.t)) oldest = { m, t: c.updatedAt };
  }));
  if (!oldest) return false;
  delete oldest.m.image.src;
  return true;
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
  state.chats.filter((c) => c.id === id).forEach(dropChatFiles);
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

/* ---------- attachments (files live in IndexedDB, only small details are saved with the chat) ---------- */
const memFiles = new Map(); // used only if IndexedDB is unavailable
let filesDbPromise = null;
function filesDb() {
  if (!filesDbPromise) filesDbPromise = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open("orbit-files", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("files");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
  return filesDbPromise;
}
async function fileStore(mode, fn) {
  const db = await filesDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction("files", mode);
    const rq = fn(t.objectStore("files"));
    t.oncomplete = () => resolve(rq && rq.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
async function putFile(id, rec) {
  try { await fileStore("readwrite", (st) => st.put(rec, id)); } catch (e) { memFiles.set(id, rec); }
}
async function getFile(id) {
  try { const r = await fileStore("readonly", (st) => st.get(id)); if (r) return r; } catch (e) { /* ignore */ }
  return memFiles.get(id) || null;
}
async function delFile(id) {
  memFiles.delete(id);
  try { await fileStore("readwrite", (st) => st.delete(id)); } catch (e) { /* ignore */ }
}
function dropChatFiles(chat) { (chat.history || []).forEach((m) => (m.attachments || []).forEach((a) => delFile(a.id))); }

const MAX_ATTACH = 5;
const DEFAULT_ATTACH_TEXT = "Please look at the attached file(s) and tell me what is in them.";
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|ya?ml|log|ini|toml|sql|jsx?|mjs|tsx?|py|java|c|h|cpp|hpp|cs|go|rs|rb|php|swift|kt|sh|bat|html?|css|scss|vue|svelte)$/i;
function fileKind(f) {
  if (/^image\/(png|jpe?g|webp|gif|bmp)$/i.test(f.type)) return "image";
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) return "pdf";
  if (f.type.startsWith("text/") || /json|xml|javascript|yaml/.test(f.type) || TEXT_EXT.test(f.name)) return "text";
  return "";
}
const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const kindIcon = (k) => (k === "pdf" ? "📄" : k === "image" ? "🖼️" : "📝");

/* Shrinks a photo so it is quick to upload and store: max 1600px JPEG, plus a small thumbnail. */
function prepareImage(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const draw = (limit, type, q) => {
        const r = Math.min(1, limit / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.width * r));
        c.height = Math.max(1, Math.round(img.height * r));
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        return c;
      };
      const big = draw(max);
      const thumb = draw(160).toDataURL("image/jpeg", 0.7);
      big.toBlob((blob) => (blob ? resolve({ blob, thumb }) : reject(new Error("encode failed"))), "image/jpeg", 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("unreadable image")); };
    img.src = url;
  });
}

async function addFiles(list) {
  for (const f of [...list]) {
    if (state.pending.length >= MAX_ATTACH) { showToast(`You can attach up to ${MAX_ATTACH} files per message.`); break; }
    const kind = fileKind(f);
    if (!kind) { showToast(`${f.name || "That file"} isn't supported. Use images, PDFs, or text/code files.`); continue; }
    const name = f.name || "pasted-image.png";
    try {
      const id = uid();
      const meta = { id, name, kind, size: f.size };
      if (kind === "image") {
        const r = await prepareImage(f);
        await putFile(id, { kind, name, mime: "image/jpeg", blob: r.blob });
        Object.assign(meta, { mime: "image/jpeg", thumb: r.thumb, size: r.blob.size });
      } else if (kind === "pdf") {
        if (f.size > 10 * 1048576) { showToast(`${name} is over 10 MB. Try a smaller PDF.`); continue; }
        await putFile(id, { kind, name, mime: "application/pdf", blob: f });
        meta.mime = "application/pdf";
      } else {
        if (f.size > 300 * 1024) { showToast(`${name} is over 300 KB. Paste the important part instead.`); continue; }
        await putFile(id, { kind, name, mime: "text/plain", text: await f.text() });
        meta.mime = "text/plain";
      }
      state.pending.push(meta);
    } catch (e) { showToast(`Couldn't read ${name}.`); }
  }
  renderAttachBar();
}

function renderAttachBar() {
  const bar = $("attachBar");
  bar.innerHTML = "";
  bar.classList.toggle("hidden", !state.pending.length);
  state.pending.forEach((a) => {
    const chip = document.createElement("div");
    chip.className = "chip";
    if (a.thumb) { const im = new Image(); im.src = a.thumb; im.alt = ""; chip.appendChild(im); }
    else { const ic = document.createElement("span"); ic.textContent = kindIcon(a.kind); chip.appendChild(ic); }
    const nm = document.createElement("span");
    nm.className = "nm";
    nm.textContent = a.name;
    const x = document.createElement("button");
    x.type = "button";
    x.dataset.remove = a.id;
    x.title = "Remove";
    x.textContent = "✕";
    chip.append(nm, x);
    bar.appendChild(chip);
  });
}
$("attachBar").addEventListener("click", (e) => {
  const x = e.target.closest("[data-remove]");
  if (!x) return;
  delFile(x.dataset.remove);
  state.pending = state.pending.filter((a) => a.id !== x.dataset.remove);
  renderAttachBar();
});
$("attachBtn").addEventListener("click", () => $("fileInput").click());
$("fileInput").addEventListener("change", () => { addFiles($("fileInput").files); $("fileInput").value = ""; });
promptEl.addEventListener("paste", (e) => {
  const files = [...((e.clipboardData && e.clipboardData.files) || [])];
  if (files.length) { e.preventDefault(); addFiles(files); }
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => {
  e.preventDefault();
  if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
});

const blobToBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] || "");
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

function downloadBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

async function openAttachment(a) {
  const rec = await getFile(a.id);
  if (a.kind === "image") {
    const url = rec && rec.blob ? URL.createObjectURL(rec.blob) : a.thumb;
    openLightbox({ src: url, alt: a.name, revoke: rec && rec.blob ? url : "", onDownload: rec && rec.blob ? () => downloadBlob(rec.blob, a.name) : null });
  } else if (rec) {
    downloadBlob(rec.blob || new Blob([rec.text || ""], { type: "text/plain" }), a.name);
  } else showToast("That file is no longer stored on this device.");
}

/* ---------- full-size image viewer ---------- */
let lbDownload = null, lbRevoke = "";
function openLightbox({ src, alt, onDownload, revoke }) {
  const img = $("lbImg");
  img.classList.remove("zoomed");
  img.src = src;
  img.alt = alt || "";
  $("lbTitle").textContent = alt || "";
  lbDownload = onDownload || null;
  lbRevoke = revoke || "";
  $("lbDownload").classList.toggle("hidden", !onDownload);
  $("lightbox").classList.remove("hidden");
  document.body.classList.add("no-scroll");
}
function closeLightbox() {
  $("lightbox").classList.add("hidden");
  $("lbImg").removeAttribute("src");
  document.body.classList.remove("no-scroll");
  if (lbRevoke) URL.revokeObjectURL(lbRevoke);
  lbRevoke = "";
}
$("lbClose").addEventListener("click", closeLightbox);
$("lbDownload").addEventListener("click", () => { if (lbDownload) lbDownload(); });
$("lightbox").addEventListener("click", (e) => { if (e.target.id === "lightbox" || e.target.id === "lbStage") closeLightbox(); });
$("lbImg").addEventListener("click", () => $("lbImg").classList.toggle("zoomed"));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("lightbox").classList.contains("hidden")) closeLightbox(); });

/* ---------- voice: speech to text (mic) and text to speech (Listen) ---------- */
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
let recog = null, listening = false, speakBtn = null;
const voiceLang = () => (state.settings.voiceLang === "auto" ? navigator.language || "en-US" : state.settings.voiceLang);
function detectLang(text) {
  if (state.settings.voiceLang !== "auto") return state.settings.voiceLang;
  if (/[\u0900-\u097F]/.test(text)) return "hi-IN";
  if (/[\u0600-\u06FF]/.test(text)) return "ar-SA";
  if (/[\u3040-\u30FF]/.test(text)) return "ja-JP";
  if (/[\u4E00-\u9FFF]/.test(text)) return "zh-CN";
  return voiceLang();
}

function toggleMic() {
  if (!SpeechRec) { showToast("Voice input isn't supported in this browser. Try Chrome, Edge or Safari."); return; }
  if (listening) { recog.stop(); return; }
  stopSpeaking();
  recog = new SpeechRec();
  recog.lang = voiceLang();
  recog.interimResults = true;
  recog.continuous = !matchMedia("(pointer: coarse)").matches; // phones stop after you pause
  const base = promptEl.value ? promptEl.value.trimEnd() + " " : "";
  recog.onresult = (e) => {
    let t = "";
    for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
    promptEl.value = base + t;
    promptEl.dispatchEvent(new Event("input"));
  };
  recog.onerror = (e) => {
    if (e.error === "not-allowed" || e.error === "service-not-allowed") showToast("Microphone permission is blocked. Allow it in your browser settings. Voice also needs https or localhost.");
    else if (e.error === "audio-capture") showToast("No microphone found.");
    else if (e.error === "network") showToast("Voice input needs an internet connection.");
  };
  recog.onend = () => {
    listening = false;
    $("micBtn").classList.remove("on");
    $("micBtn").title = "Speak your message";
    if (state.settings.autoSend && promptEl.value.trim() && !state.busy) $("chatForm").requestSubmit();
  };
  try {
    recog.start();
    listening = true;
    $("micBtn").classList.add("on");
    $("micBtn").title = "Stop listening";
  } catch (e) { showToast("Couldn't start the microphone."); }
}
if (!SpeechRec) $("micBtn").classList.add("hidden");
$("micBtn").addEventListener("click", toggleMic);

function plainForSpeech(md) {
  return String(md)
    .replace(/```[\s\S]*?```/g, " (code block skipped). ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\|/g, " ")
    .replace(/[*_~#]+/g, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\s+/g, " ")
    .trim();
}
function stopSpeaking() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  if (speakBtn) { speakBtn.textContent = "🔊 Listen"; speakBtn = null; }
}
function speak(md, btn) {
  if (!("speechSynthesis" in window)) { showToast("Reading aloud isn't supported in this browser."); return; }
  const same = btn && btn === speakBtn;
  stopSpeaking();
  if (same) return;
  const text = plainForSpeech(md);
  if (!text) return;
  const lang = detectLang(text);
  const base = lang.slice(0, 2).toLowerCase();
  const voices = speechSynthesis.getVoices();
  const voice = voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) || voices.find((v) => v.lang.toLowerCase().startsWith(base));
  // long speech is cut off by some browsers, so it is read in short pieces
  const pieces = (text.match(/[^.!?।\n]+[.!?।]?\s*/g) || [text]).reduce((acc, p) => {
    if (acc.length && acc[acc.length - 1].length + p.length < 220) acc[acc.length - 1] += p; else acc.push(p);
    return acc;
  }, []);
  if (btn) { speakBtn = btn; btn.textContent = "■ Stop"; }
  pieces.forEach((piece, idx) => {
    const u = new SpeechSynthesisUtterance(piece.trim());
    u.lang = lang;
    u.rate = Number(state.settings.voiceRate) || 1;
    if (voice) u.voice = voice;
    if (idx === pieces.length - 1) {
      u.onend = u.onerror = () => { if (btn && speakBtn === btn) { btn.textContent = "🔊 Listen"; speakBtn = null; } };
    }
    speechSynthesis.speak(u);
  });
}
window.addEventListener("beforeunload", () => { if ("speechSynthesis" in window) speechSynthesis.cancel(); });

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
    meta.textContent = modelName(m.model).toUpperCase() + (m.image && m.image.engine ? ` · ${engineLabel(m.image.engine)}` : "") + (m.fallbackFrom ? ` · ${modelName(m.fallbackFrom)} was busy` : "");
    body.appendChild(meta);
    if (m.image) {
      const box = document.createElement("div");
      box.className = "gen-image";
      const img = new Image();
      img.alt = m.image.prompt;
      img.loading = "lazy";
      const srcUrl = imageUrl(m.image);
      if (srcUrl) img.src = srcUrl;
      img.title = "Tap to view full size";
      img.addEventListener("click", () => openLightbox({ src: img.src, alt: m.image.prompt, onDownload: () => downloadImage(m.image) }));
      img.addEventListener("error", () => {
        box.className = "gen-image broken";
        box.textContent = "This image couldn't be loaded. Use Regenerate to make a new one.";
      });
      if (srcUrl) box.appendChild(img);
      else {
        box.className = "gen-image broken";
        box.textContent = "This older image is no longer stored. Send the prompt again to make a new one.";
      }
      body.appendChild(box);
      const cap = document.createElement("div");
      cap.className = "gen-caption";
      cap.textContent = m.image.prompt;
      body.appendChild(cap);
    } else {
      const md = document.createElement("div");
      md.className = "md";
      md.innerHTML = renderMarkdown(m.content);
      body.appendChild(md);
    }
  } else {
    if (m.attachments && m.attachments.length) {
      const row = document.createElement("div");
      row.className = "att-row";
      m.attachments.forEach((a) => {
        if (a.kind === "image" && a.thumb) {
          const im = new Image();
          im.src = a.thumb;
          im.alt = a.name;
          im.title = `${a.name} — tap to view`;
          im.className = "att-thumb";
          im.addEventListener("click", () => openAttachment(a));
          row.appendChild(im);
        } else {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "att-chip";
          chip.textContent = `${kindIcon(a.kind)} ${a.name} · ${fmtSize(a.size || 0)}`;
          chip.title = "Download";
          chip.addEventListener("click", () => openAttachment(a));
          row.appendChild(chip);
        }
      });
      body.appendChild(row);
    }
    const text = document.createElement("div");
    text.className = "plain";
    text.textContent = m.content;
    body.appendChild(text);
  }
  const actions = document.createElement("div");
  actions.className = "actions";
  const last = history.length - 1;
  if (m.role === "assistant") {
    actions.appendChild(actionBtn(m.image ? "⬇ Download" : "Copy", m.image ? "download" : "copy", i));
    if (!m.image) actions.appendChild(actionBtn("🔊 Listen", "speak", i));
    if (i === last) actions.appendChild(actionBtn("↻ Regenerate", "regen", i));
  } else {
    const lastUser = history.map((x) => x.role).lastIndexOf("user");
    if (i === lastUser) actions.appendChild(actionBtn("✎ Edit", "edit", i));
  }
  if (actions.children.length) body.appendChild(actions);
  wrap.append(avatar, body);
  return wrap;
}

const DEFAULT_PLACEHOLDER = promptEl.placeholder;
function updatePlaceholder() {
  promptEl.placeholder = modelSelect.value === "pixo" ? "Describe the image you want…" : DEFAULT_PLACEHOLDER;
}

function renderChat() {
  updatePlaceholder();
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

function addLive(text = "Thinking…", skeleton = false) {
  welcome.classList.add("hidden");
  const wrap = document.createElement("div");
  wrap.className = "message assistant";
  wrap.innerHTML = '<div class="avatar">✦</div><div class="message-content"><div class="message-meta"></div><div class="md"><span class="thinking"></span></div></div>';
  wrap.querySelector(".thinking").textContent = text;
  if (skeleton) wrap.querySelector(".md").insertAdjacentHTML("beforeend", '<div class="img-skeleton"></div>');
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
  $("pollKey").value = state.keys.pollinations;
  $("hordeKey").value = state.keys.horde;
  $("hfKey").value = state.keys.hf;
}
function updateKeyStatus() {
  const n = TEXT_MODELS.filter((id) => state.keys[id]).length;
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
  $("imageEngine").value = state.settings.imageEngine;
  $("voiceLang").value = state.settings.voiceLang;
  $("autoRead").checked = state.settings.autoRead;
  $("autoSend").checked = state.settings.autoSend;
  $("voiceRate").value = state.settings.voiceRate;
  Object.entries(SAFETY_FIELDS).forEach(([k, [, id]]) => { $(id).value = state.settings.safety[k]; });
  refreshPersonaUI();
}
$("saveKeys").addEventListener("click", () => {
  state.keys.groq = $("groqKey").value.trim();
  state.keys.gemini = $("geminiKey").value.trim();
  state.keys.openrouter = $("openrouterKey").value.trim();
  state.keys.pollinations = $("pollKey").value.trim();
  state.keys.horde = $("hordeKey").value.trim();
  state.keys.hf = $("hfKey").value.trim();
  state.settings.persona = $("personaSelect").value;
  state.settings.custom = $("customPrompt").value;
  state.settings.autoFallback = $("autoFallback").checked;
  state.settings.imageEngine = $("imageEngine").value;
  state.settings.voiceLang = $("voiceLang").value;
  state.settings.autoRead = $("autoRead").checked;
  state.settings.autoSend = $("autoSend").checked;
  state.settings.voiceRate = $("voiceRate").value;
  if (!state.settings.autoRead) stopSpeaking();
  Object.entries(SAFETY_FIELDS).forEach(([k, [, id]]) => { state.settings.safety[k] = $(id).value; });
  state.cooldown = {};
  saveSettings();
  saveKeysToBrowser();
  updateKeyStatus();
  closeSettings();
  showToast("Settings saved");
});
$("clearKeys").addEventListener("click", () => {
  state.keys = { groq: "", gemini: "", openrouter: "", pollinations: "", horde: "", hf: "" };
  try { localStorage.removeItem(KEYS_STORAGE); } catch (e) { /* ignore */ }
  fillKeyInputs();
  $("keyStatus").textContent = "All keys cleared.";
});

$("newChat").addEventListener("click", startNewChat);
$("clearChat").addEventListener("click", () => {
  const c = activeChat();
  if (!c || !c.history.length) return;
  stopIfBusy();
  dropChatFiles(c);
  c.history = [];
  c.title = "New chat";
  delete state.errors[c.id];
  persist(); renderSidebar(); renderChat();
});
$("modelSelect").addEventListener("change", () => {
  const c = activeChat();
  if (c) { c.model = modelSelect.value; persist(); }
  updatePlaceholder();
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
  } else if (action === "speak") {
    speak(chat.history[i].content, btn);
  } else if (action === "download") {
    downloadImage(chat.history[i].image);
  } else if (action === "regen") {
    const wasImage = !!chat.history[i].image;
    chat.history = chat.history.slice(0, i); // drop the old answer
    persist(); generate({ image: wasImage });
  } else if (action === "retry") {
    generate();
  } else if (action === "edit") {
    const edited = chat.history[i];
    promptEl.value = edited.attachments && edited.content === DEFAULT_ATTACH_TEXT ? "" : edited.content;
    state.pending = edited.attachments ? [...edited.attachments] : [];
    renderAttachBar();
    chat.history = chat.history.slice(0, i); // remove it and everything after
    chat.title = titleFrom(chat.history);
    delete state.errors[chat.id];
    persist(); renderSidebar(); renderChat();
    promptEl.dispatchEvent(new Event("input"));
    promptEl.focus();
  }
});

/* ---------- API calls ---------- */
// Turns the saved chat into a clean list of messages. Text files are pasted into the message for every model;
// images and PDFs are attached only for Winz (Gemini), the model that can read them.
async function buildMessages(history, withMedia) {
  const out = [];
  for (const m of history) {
    let content = m.content || "";
    const media = [];
    for (const a of m.attachments || []) {
      const rec = await getFile(a.id);
      if (a.kind === "text") {
        content += `\n\n[Attached file: ${a.name}]\n\`\`\`\n${rec ? rec.text : "(file no longer stored)"}\n\`\`\``;
      } else if (withMedia && rec && rec.blob) {
        media.push({ mime: rec.mime, data: await blobToBase64(rec.blob) });
      } else {
        content += `\n\n[Attached ${a.kind}: ${a.name}${rec ? "" : " (no longer stored)"}]`;
      }
    }
    const last = out[out.length - 1];
    if (last && last.role === m.role) { last.content += "\n\n" + content; last.media.push(...media); }
    else out.push({ role: m.role, content, media });
  }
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
  openrouter: cfgModels.openrouter || "openrouter/free",
  pixo: cfgModels.pixo || "flux"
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
  const mediaSize = messages.reduce((n, m) => n + (m.media || []).reduce((k, x) => k + x.data.length, 0), 0);
  if (mediaSize > 18e6) {
    const e = new Error("The attachments are too large for one request (limit about 13 MB in total). Remove some files and try again.");
    e.noFallback = true;
    throw e;
  }
  const action = onToken ? "streamGenerateContent?alt=sse&" : "generateContent?";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_IDS.gemini}:${action}key=${encodeURIComponent(key)}`;
  const response = await fetch(url, {
    method: "POST", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(Object.assign(
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => {
          const parts = [];
          if (m.content) parts.push({ text: m.content });
          (m.media || []).forEach((x) => parts.push({ inlineData: { mimeType: x.mime, data: x.data } }));
          return { role: m.role === "assistant" ? "model" : "user", parts: parts.length ? parts : [{ text: " " }] };
        })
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

/* ---------- image generation (Pixo, via Pollinations) ---------- */
function imageUrl(img) {
  if (img.src) return img.src; // picture saved with the message (AI Horde)
  if (img.mode !== "pollinations" && img.mode !== "keyed") return "";
  const q = new URLSearchParams({ model: MODEL_IDS.pixo, width: img.w || 1024, height: img.h || 1024, seed: img.seed, nologo: "true" });
  if (state.keys.pollinations) q.set("key", state.keys.pollinations);
  return `https://gen.pollinations.ai/image/${encodeURIComponent(img.prompt)}?${q}`;
}

function loadImage(url, signal, ms = 120000) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let done = false;
    const finish = (fn, v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
      fn(v);
    };
    const onAbort = () => { img.src = ""; finish(reject, new DOMException("Aborted", "AbortError")); };
    const timer = setTimeout(() => { img.src = ""; finish(reject, new Error("The image took too long.")); }, ms);
    if (signal) signal.addEventListener("abort", onAbort);
    img.onload = () => finish(resolve, img);
    img.onerror = () => finish(reject, new Error("The image could not be loaded."));
    img.src = url;
  });
}

async function downloadImage(image) {
  const url = imageUrl(image);
  try {
    const blob = await (await fetch(url)).blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `orbit-image-${image.seed}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (e) {
    window.open(url, "_blank", "noopener"); // fall back to opening it so you can save it
  }
}

const HORDE = "https://aihorde.net/api/v2";
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  if (signal) signal.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
});

/* AI Horde: free, community-run image generation. Works with no key (anonymous), but may queue for a while. */
async function hordeGenerate(prompt, signal, onNote, userKey) {
  const headers = { "Content-Type": "application/json", "apikey": userKey || "0000000000", "Client-Agent": "orbit-ai:1.0:orbit" };
  const json = async (res) => {
    let data = null;
    try { data = await res.json(); } catch (e) { /* ignore */ }
    if (!res.ok) { const e = new Error(`AI Horde error (${res.status}): ${data?.message || "request failed"}`); e.status = res.status; throw e; }
    return data;
  };

  // choose a model that currently has workers online
  // Anonymous requests are limited to small pictures, so they use models that look good at 512px.
  const SD = [["Deliberate", "sd"], ["Dreamshaper", "sd"], ["Realistic Vision V6.0 B1", "sd"], ["stable_diffusion", "sd"]];
  const BIG = [["FLUX.1-Schnell fp8 (Compact)", "flux"], ["AlbedoBase XL (SDXL)", "xl"], ["SDXL 1.0", "xl"]];
  const PREFER = userKey ? BIG.concat(SD) : SD.concat(BIG);
  let model = null, family = "sd";
  try {
    const list = await json(await fetch(`${HORDE}/status/models?type=image`, { signal, headers: { "Client-Agent": headers["Client-Agent"] } }));
    const online = new Set(list.filter((m) => m.count > 0).map((m) => m.name));
    const hit = PREFER.find(([name]) => online.has(name));
    if (hit) { model = hit[0]; family = hit[1]; }
  } catch (e) { if (e.name === "AbortError") throw e; /* fall back to any model */ }

  const size = userKey ? 768 : 512;
  const params = family === "flux"
    ? { sampler_name: "k_euler", cfg_scale: 2, steps: 8 }
    : { sampler_name: "k_euler_a", cfg_scale: 7, steps: 25 };
  const body = {
    prompt: prompt.slice(0, 900),
    params: Object.assign({ width: size, height: size, n: 1, karras: true }, params),
    nsfw: false, censor_nsfw: true, trusted_workers: false, slow_workers: true, r2: false, shared: false
  };
  if (model) body.models = [model];

  const { id } = await json(await fetch(`${HORDE}/generate/async`, { method: "POST", signal, headers, body: JSON.stringify(body) }));
  const cancel = () => fetch(`${HORDE}/generate/status/${id}`, { method: "DELETE", headers }).catch(() => {});
  try {
    const started = Date.now();
    onNote("sending to the free queue…");
    for (;;) {
      await sleep(2500, signal);
      const check = await json(await fetch(`${HORDE}/generate/check/${id}`, { signal, headers: { "Client-Agent": headers["Client-Agent"] } }));
      if (check.faulted) throw new Error("AI Horde could not finish this image. Try again.");
      if (check.done) break;
      const wait = check.wait_time ? `about ${check.wait_time}s` : "waiting";
      onNote(check.processing ? "drawing…" : `in queue${check.queue_position ? " (#" + check.queue_position + ")" : ""}, ${wait}`);
      if (Date.now() - started > 6 * 60 * 1000) throw new Error("The free queue is too busy right now. Try again in a few minutes.");
    }
    const status = await json(await fetch(`${HORDE}/generate/status/${id}`, { signal, headers: { "Client-Agent": headers["Client-Agent"] } }));
    const gen = status.generations && status.generations[0];
    if (!gen || !gen.img) throw new Error("AI Horde returned no image.");
    if (gen.censored) throw new Error("The safety filter blocked that image. Try a different description.");
    const src = /^https?:/.test(gen.img) ? gen.img : `data:image/webp;base64,${gen.img}`;
    return { src, seed: Number(gen.seed) || 0, w: size, h: size, model: gen.model || model || "" };
  } catch (err) {
    if (err.name === "AbortError") cancel();
    throw err;
  }
}

const ENGINE_LABELS = { huggingface: "Hugging Face", pollinations: "Pollinations", horde: "AI Horde" };
const engineLabel = (id) => ENGINE_LABELS[id] || id;

/* Shrinks a picture to a compact webp data URL so it can be stored with the chat. */
function toSmallDataUrl(src, max = 768) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const r = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * r);
      c.height = Math.round(img.height * r);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve({ src: c.toDataURL("image/webp", 0.85), w: c.width, h: c.height });
    };
    img.onerror = () => reject(new Error("The picture could not be read."));
    img.src = src;
  });
}

/* Hugging Face: FLUX.1-schnell, free monthly credits. Token starts with hf_ (huggingface.co/settings/tokens). */
async function hfGenerate(prompt, signal, token) {
  const model = cfgModels.hf || "black-forest-labs/FLUX.1-schnell";
  const hint = token.startsWith("hf_") ? "" : " (Hugging Face tokens start with hf_)";
  const headers = { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" };
  const fail = async (res) => {
    let d = null;
    try { d = await res.json(); } catch (e) { /* ignore */ }
    const msg = (typeof d?.error === "string" ? d.error : d?.error?.message) || d?.message || "request failed";
    const e = new Error(`Hugging Face error (${res.status}): ${msg}${hint}`);
    e.status = res.status;
    throw e;
  };
  const fromBlob = async (blob) => {
    const url = URL.createObjectURL(blob);
    try { return await toSmallDataUrl(url); } finally { URL.revokeObjectURL(url); }
  };
  // route 1: Hugging Face's own inference
  let res = await fetch(`https://router.huggingface.co/hf-inference/models/${model}`, {
    method: "POST", signal, headers,
    body: JSON.stringify({ inputs: prompt, parameters: { num_inference_steps: 4, width: 768, height: 768 } })
  });
  if (res.ok) {
    const blob = await res.blob();
    if (blob.type.startsWith("image/")) return Object.assign(await fromBlob(blob), { model });
  } else if (![400, 404, 422].includes(res.status)) {
    await fail(res); // key, credits or server problem: don't retry the same account on another route
  }
  // route 2: the same model served by Together through the Hugging Face router
  res = await fetch("https://router.huggingface.co/together/v1/images/generations", {
    method: "POST", signal, headers,
    body: JSON.stringify({ model, prompt, width: 768, height: 768, steps: 4, n: 1, response_format: "base64_json" })
  });
  if (!res.ok) await fail(res);
  const data = await res.json();
  const b64 = data.data && data.data[0] && data.data[0].b64_json;
  if (!b64) throw new Error("Hugging Face returned no image.");
  return Object.assign(await toSmallDataUrl(`data:image/jpeg;base64,${b64}`), { model });
}

/* Pollinations (keyed gen.pollinations.ai). Uses fetch so the real error (bad key, no pollen, limit) can be shown. */
async function pollinationsGenerate(prompt, signal, key, seed) {
  const build = (withModel) => {
    const q = new URLSearchParams({ width: 1024, height: 1024, seed, nologo: "true", key });
    if (withModel) q.set("model", MODEL_IDS.pixo);
    return `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?${q}`;
  };
  const explain = async (res) => {
    let msg = "";
    try {
      const t = await res.text();
      try { const d = JSON.parse(t); msg = (typeof d.error === "string" ? d.error : d.error?.message) || d.message || ""; } catch (e) { msg = t.slice(0, 160); }
    } catch (e) { /* ignore */ }
    let hint = "";
    if (res.status === 401) hint = key.startsWith("pk_")
      ? " Publishable (pk_) keys are limited and often rejected here. Create a secret sk_ key at enter.pollinations.ai/keys for your own use."
      : " Check that the key is correct and still active.";
    if (res.status === 402) hint = " You are out of free Pollen for now. Wait for it to refill, or use another engine.";
    const e = new Error(`Pollinations error (${res.status}): ${msg || "request failed"}.${hint}`);
    e.status = res.status;
    throw e;
  };
  let res;
  try {
    res = await fetch(build(true), { signal });
    if ([400, 404, 422].includes(res.status)) res = await fetch(build(false), { signal }); // model name not accepted: use the default
  } catch (err) {
    if (err.name === "AbortError") throw err;
    // The browser blocked reading the reply (network/CORS): show it through an <img> tag instead.
    const image = { prompt, seed, w: 1024, h: 1024, mode: "pollinations", engine: "pollinations" };
    await loadImage(imageUrl(image), signal);
    return image;
  }
  if (!res.ok) await explain(res);
  const blob = await res.blob();
  if (!blob.type.startsWith("image/")) throw new Error("Pollinations did not return an image.");
  const url = URL.createObjectURL(blob);
  try {
    const r = await toSmallDataUrl(url, 1024);
    return { prompt, seed, w: r.w, h: r.h, mode: "pollinations", src: r.src, engine: "pollinations" };
  } finally { URL.revokeObjectURL(url); }
}

/* Order the image engines: your choice first, then the rest. Engines that just hit a limit are skipped for 10 minutes. */
function imageEngineOrder() {
  const avail = [];
  if (state.keys.hf) avail.push("huggingface");
  if (state.keys.pollinations) avail.push("pollinations");
  avail.push("horde");
  const pref = state.settings.imageEngine;
  const order = avail.includes(pref) ? [pref, ...avail.filter((e) => e !== pref)] : avail;
  const ready = order.filter((e) => !(state.cooldown[e] > Date.now()));
  return ready.length ? ready : order;
}

async function generateImage(chat, prompt) {
  prompt = String(prompt).trim().slice(0, 600);
  setBusy(true);
  renderChat();
  const live = addLive("Creating your image…", true);
  const controller = new AbortController();
  state.controller = controller;
  const seed = Math.floor(Math.random() * 1e9);
  const order = imageEngineOrder();
  const failed = [], reasons = [];
  let result = null, lastErr = null;
  for (const mode of order) {
    live.setModel("pixo", failed.length ? `${engineLabel(failed[failed.length - 1])} unavailable, trying ${engineLabel(mode)}…` : engineLabel(mode));
    try {
      if (mode === "huggingface") {
        const r = await hfGenerate(prompt, controller.signal, state.keys.hf);
        result = { prompt, seed, w: r.w, h: r.h, mode, src: r.src, engine: mode, model: r.model };
      } else if (mode === "pollinations") {
        result = await pollinationsGenerate(prompt, controller.signal, state.keys.pollinations, seed);
      } else {
        const r = await hordeGenerate(prompt, controller.signal, (note) => live.setModel("pixo", `${engineLabel(mode)}: ${note}`), state.keys.horde);
        result = { prompt, seed: r.seed, w: r.w, h: r.h, mode, src: r.src, engine: mode, model: r.model };
      }
      break;
    } catch (err) {
      lastErr = err;
      if (err.name === "AbortError") break;
      failed.push(mode);
      reasons.push(`${engineLabel(mode)}: ${err.message}`);
      if ([401, 402, 403, 429].includes(err.status)) state.cooldown[mode] = Date.now() + 10 * 60 * 1000; // limit reached or key rejected
    }
  }
  if (result) {
    chat.history.push({ role: "assistant", model: "pixo", content: `[Generated image: ${prompt}]`, image: result });
    chat.updatedAt = Date.now();
    if (failed.length) showToast(`${reasons[0].slice(0, 140)} — so ${engineLabel(result.engine)} drew it.`);
  } else {
    state.errors[chat.id] = lastErr && lastErr.name === "AbortError"
      ? "Stopped."
      : `Couldn't create the image.\n${reasons.join("\n")}\n\nPress Retry in a moment.`;
  }
  state.controller = null;
  setBusy(false);
  persist(); renderSidebar(); renderChat();
  promptEl.focus();
}

/* ---------- improve prompt ---------- */
async function improvePrompt() {
  const text = promptEl.value.trim();
  if (!text || state.busy) { if (!text) showToast("Type a message first, then tap ✨"); return; }
  const forImage = modelSelect.value === "pixo";
  const model = forImage ? TEXT_MODELS.find((m) => state.keys[m]) : modelSelect.value;
  const key = model && state.keys[model];
  if (!key) {
    if (forImage) { showToast("To use ✨ for images, add a Quin, Winz or Broz key in Settings."); }
    else { openSettings(); $("keyStatus").textContent = `Add your ${modelName(modelSelect.value)} API key first.`; }
    return;
  }
  const btn = $("improveBtn");
  btn.disabled = true; btn.textContent = "…";
  try {
    const meta = forImage
      ? `Rewrite the idea below as one vivid image-generation prompt: subject, setting, art style, lighting and composition, in under 60 words. Keep the original idea and invent nothing unrelated. Return ONLY the prompt.\n\nIdea:\n${text}`
      : `Rewrite the message below so an AI assistant can answer it well. Make the goal clear and specific, and add helpful structure: what is wanted, any context already stated, and the preferred format or level of detail. Keep the original intent. Do not invent facts, credentials or personal details about the user. Return ONLY the rewritten message.\n\nMessage:\n${text}`;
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

async function generate(opts = {}) {
  const chat = activeChat();
  if (!chat || state.busy) return;
  const model = modelSelect.value;
  chat.model = model;
  delete state.errors[chat.id];
  const lastUser = [...chat.history].reverse().find((m) => m.role === "user");
  const slash = lastUser && /^\/(image|img|imagine)\s+([\s\S]+)/i.exec(lastUser.content.trim());
  if (opts.image || model === "pixo" || slash) {
    const prompt = slash ? slash[2] : lastUser ? lastUser.content : "";
    return generateImage(chat, prompt);
  }
  stopSpeaking();
  const mediaNow = !!(lastUser && (lastUser.attachments || []).some((a) => a.kind !== "text"));
  const useModel = mediaNow ? "gemini" : model;
  if (!state.keys[useModel]) {
    const why = mediaNow ? " Winz reads images and PDFs." : "";
    state.errors[chat.id] = `Add your ${modelName(useModel)} API key to start chatting.${why}`;
    renderChat();
    openSettings();
    $("keyStatus").textContent = `Add your ${modelName(useModel)} API key to start chatting.${why}`;
    return;
  }
  if (mediaNow && model !== "gemini") showToast("Using Winz to read your attachment.");

  setBusy(true);
  renderChat();
  const live = addLive();
  const controller = new AbortController();
  state.controller = controller;

  const system = systemPrompt();
  const msgCache = {};
  const msgsFor = async (m) => {
    const k = m === "gemini" ? "media" : "plain";
    return msgCache[k] || (msgCache[k] = await buildMessages(chat.history, m === "gemini"));
  };
  const queue = [useModel];
  if (!mediaNow && state.settings.autoFallback) FALLBACK_ORDER.forEach((m) => { if (m !== useModel && state.keys[m]) queue.push(m); });

  let answer = null, answerModel = model, partial = "", lastErr = null;
  const tried = [];
  for (const m of queue) {
    live.setModel(m, tried.length ? `${modelName(tried[tried.length - 1])} was busy, trying ${modelName(m)}…` : "");
    try {
      answer = await callProvider(m, state.keys[m], await msgsFor(m), controller.signal, system, (t) => { partial = t; live.update(t); });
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
  if (state.settings.autoRead && text) {
    const btn = [...messagesEl.querySelectorAll('[data-action="speak"]')].pop();
    speak(text, btn || null);
  }
}

/* ---------- composer ---------- */
$("chatForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (state.busy) { stopIfBusy(); return; } // send button turns into Stop
  if (listening && recog) recog.stop();
  const text = promptEl.value.trim();
  const atts = state.pending;
  if (!text && !atts.length) return;
  if (atts.length && (modelSelect.value === "pixo" || /^\/(image|img|imagine)\s/i.test(text))) {
    showToast("Attachments work with chat models (Quin, Winz, Broz), not Pixo image mode.");
    return;
  }
  const chat = activeChat();
  const msg = { role: "user", content: text || DEFAULT_ATTACH_TEXT };
  if (atts.length) msg.attachments = atts;
  state.pending = [];
  renderAttachBar();
  chat.history.push(msg);
  if (chat.history.length === 1) chat.title = text ? titleFrom(chat.history) : atts[0].name;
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
loadKeys();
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
