# Orbit AI — Multi-model chatbot

## Included
- `index.html` — app layout
- `style.css` — responsive dark UI
- `app.js` — model switching and API calls

## Models
1. **Quin** — Groq (free tier, fast open models)
2. **Winz** — Google Gemini API (free tier)
3. **Broz** — OpenRouter free-model router

## Run
Open `index.html` in a modern browser. For local development, you can also run a simple static server from this folder:
```bash
python -m http.server 8000
```
Then visit `http://localhost:8000`.

## Get your own API keys
- Quin (Groq, free): https://console.groq.com/keys  (keys start with `gsk_`)
- Winz (Gemini): https://aistudio.google.com/app/apikey
- Broz (OpenRouter): https://openrouter.ai/keys

No shared or public API keys are included. Groq, Gemini and OpenRouter free models all have free tiers with rate limits; OpenRouter free models are rate-limited and can change.

## Important security warning
This is a browser-only learning prototype. It sends API requests directly from the browser, so API keys can be exposed through browser developer tools and network traffic. Do not deploy this version publicly or use valuable keys in it. For a public app, create a backend (for example Node.js/Express), store keys in server environment variables, and have the browser call your backend. Never commit API keys to GitHub.

Provider model names and API behavior can change. If a model is unavailable, check the provider's current model list and update `app.js`.


## Keys: enter them once
- **Easiest:** open Settings, paste your keys, press Save. They are remembered in this browser.
- **In code:** copy `config.example.js` to `config.js` and fill in `groq`, `gemini`, `openrouter`. `config.js` takes priority over saved keys.
- Updates never include `config.js`, so extracting a new version will not erase your keys. Keep your own `config.js` in the project folder.
- Keys in `config.js` or browser storage are readable by anyone who can open this site on your device. Do not publish it publicly with real keys.

## Image generation (Pixo)
- Pick **Pixo · Images** in the model menu and describe what you want, or type `/image your idea` while using any model.
- Pixo uses up to **3 free image engines** and switches automatically when one hits its limit or is down (an engine that hit a limit is skipped for 10 minutes):
  1. **Hugging Face** (FLUX.1-schnell, fast, free monthly credits) — needs a free `hf_` token.
  2. **Pollinations** — needs a key from enter.pollinations.ai. Use a **secret `sk_` key**, because publishable `pk_` keys are often refused for image requests.
  3. **AI Horde** — works with no key as the last backup, but can queue for a minute or two.
- The older keyless Pollinations endpoint is not used: it returns a placeholder bee picture instead of your image.
- Images are saved in the browser with the chat. If browser storage fills up, the oldest picture data is dropped but the prompt stays.

## Attachments, voice and the image viewer
- **📎 Attach** (or paste / drag in) images, PDFs and text or code files, up to 5 per message. Photos are shrunk to 1600px first. Files are stored in the browser (IndexedDB) and are removed when you delete the chat.
- Text and code files are read by every model. **Images and PDFs are read by Winz (Gemini)** — Orbit switches to Winz automatically for those messages and needs a Winz key.
- **🎤 Mic** types what you say (Chrome, Edge, Safari; needs https or localhost). **🔊 Listen** reads a reply aloud. Settings has voice language, reading speed, auto-read and auto-send, so you can hold a spoken conversation.
- Tap any generated or attached image to open it full screen. Tap it again to zoom, then Download or Esc / ✕ to close.
