const SOURCES = {
  live: (train) => `https://www.railyatri.in/live-train-status/${train}`,
  between: (from, to) =>
    `https://www.railyatri.in/trains-between-stations?from=${from}&to=${to}`,
};

const TTL_MS = 120 * 1000;
const cache = new Map();

function cleanText(html) {
  const next = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (next && next[1] && next[1].length > 200) return next[1].slice(0, 8000);
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 6000);
}

async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/json",
        "Accept-Language": "en-IN,en;q=0.9,hi;q=0.8",
      },
    });
    if (!r.ok) throw new Error("Source returned HTTP " + r.status);
    return cleanText(await r.text());
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();

  const { action, train, from, to } = req.query || {};
  let url;

  if (action === "live") {
    if (!/^\d{5}$/.test(String(train || ""))) {
      return res.status(400).json({ error: "train must be a 5-digit number" });
    }
    url = SOURCES.live(train);
  } else if (action === "between") {
    const f = String(from || "").toUpperCase();
    const t = String(to || "").toUpperCase();
    if (!/^[A-Z]{2,5}$/.test(f) || !/^[A-Z]{2,5}$/.test(t)) {
      return res.status(400).json({ error: "from/to must be station codes like NDLS" });
    }
    url = SOURCES.between(f, t);
  } else {
    return res.status(400).json({ error: "action must be 'live' or 'between'" });
  }

  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < TTL_MS) return res.status(200).json({ ...hit.v, cached: true });

  try {
    const text = await fetchText(url);
    if (!text || text.length < 150) {
      return res.status(502).json({ error: "Source returned no usable data for this request." });
    }
    const payload = {
      source: new URL(url).hostname,
      fetched_at: new Date().toISOString(),
      note: "Raw text from a public page. Extract running status / delay / stations from it. Do not invent missing values.",
      text,
    };
    cache.set(url, { t: Date.now(), v: payload });
    return res.status(200).json(payload);
  } catch (e) {
    return res.status(502).json({ error: "Could not fetch live railway data: " + (e.message || "unknown error") });
  }
};
