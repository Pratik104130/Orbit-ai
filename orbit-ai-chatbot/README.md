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
