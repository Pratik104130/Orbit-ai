// Copy this file to config.js, then put your API keys here. Leave a key as "" if you don't use that provider.
// WARNING: anyone who can open this site can read these keys.
// Only use this for personal/local use. Never upload this file to GitHub.
window.ORBIT_CONFIG = {
  keys: {
    groq: "",        // gsk_...  (free key from console.groq.com/keys)
    gemini: "",      // AIza...
    openrouter: "",  // sk-or-...
    pollinations: "sk_6OJRhzT06T0LWn3pEEyIPZ1Mj0EyDAYX", // optional, Pixo images: sk_... secret key from enter.pollinations.ai
    hf: "",           // optional, Pixo images: hf_... from huggingface.co/settings/tokens
    horde: ""         // optional, faster Pixo queue (free from aihorde.net/register)
  },
  // Optional: change which model each name uses. Leave out to use the defaults.
  models: {
    // groq: "openai/gpt-oss-120b",
    // gemini: "gemini-2.5-flash",
    // openrouter: "openrouter/free"
  }
};
