require("dotenv").config();

const express = require("express");
const axios = require("axios");
const cors = require("cors");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const WIT_CONFIDENCE_THRESHOLD = Number(process.env.WIT_CONFIDENCE_THRESHOLD) || 0.55;
const WEATHER_API_BASE = "https://api.weatherapi.com/v1";
const OPENWEATHER_API_BASE = "https://api.openweathermap.org";

function getWeatherProvider() {
  const explicit = String(process.env.WEATHER_PROVIDER || "").trim().toLowerCase();
  if (["openweather", "openweathermap", "owm"].includes(explicit)) return "openweather";
  if (["weatherapi", "weatherapi.com"].includes(explicit)) return "weatherapi";
  // OpenWeather key biasanya 32 karakter hex, WeatherAPI biasanya formatnya berbeda.
  const key = String(process.env.WEATHER_API_KEY || "").trim();
  if (/^[a-f0-9]{32}$/i.test(key)) return "openweather";
  return "weatherapi";
}

app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

// =============================================================
// CUACACERDAS PROFESSIONAL EDITION
// Frame-based Knowledge Representation + Production Rules
// =============================================================
// Frame CuacaLokasi:
// lokasi, waktu_observasi, suhu, range_suhu, kelembapan, kecepatan_angin,
// kondisi_langit, potensi_hujan, uv, visibilitas, rekomendasi.
//
// Wit.ai dipakai untuk intent + entity extraction. Fallback lokal tetap ada
// supaya aplikasi tetap berjalan jika Wit.ai lambat atau belum aktif.
// =============================================================

const weatherClient = axios.create({
  baseURL: WEATHER_API_BASE,
  timeout: 12000,
});

const openWeatherClient = axios.create({
  baseURL: OPENWEATHER_API_BASE,
  timeout: 12000,
});

const witClient = axios.create({
  baseURL: "https://api.wit.ai",
  timeout: 10000,
});

const WEATHER_INTENTS = new Set([
  "tanya_cuaca",
  "tanya_hujan",
  "tanya_rekomendasi",
  "tanya_suhu",
  "tanya_angin",
  "tanya_kelembapan",
]);

// Intent ini hanya butuh jawaban singkat sesuai yang ditanyakan.
// Contoh: "berapa suhu hari ini" tidak perlu ikut menampilkan kartu cuaca lengkap.
const SPECIFIC_WEATHER_INTENTS = new Set([
  "tanya_suhu",
  "tanya_hujan",
  "tanya_angin",
  "tanya_kelembapan",
]);

const NON_WEATHER_INTENTS = new Set([
  "sapaan",
  "terima_kasih",
  "bantuan",
  "tidak_dikenali",
]);

const inferenceEngine = {
  rules: [
    {
      id: "R1",
      nama: "Aturan Potensi Hujan",
      kondisi: (w) => w.potensi_hujan === "tinggi" || /hujan|gerimis|badai|rain|drizzle|storm|shower/i.test(w.kondisi_langit_en || w.kondisi_langit),
      aksi: (w) => ({
        tipe: "rain",
        icon: "umbrella",
        level: "warning",
        pesan: `Potensi hujan ${w.peluang_hujan}% di ${w.lokasi}. Bawa payung atau jas hujan sebelum keluar.`,
      }),
    },
    {
      id: "R2",
      nama: "Aturan Suhu Panas",
      kondisi: (w) => w.suhu >= 33,
      aksi: (w) => ({
        tipe: "hot",
        icon: "sun",
        level: w.suhu >= 36 ? "danger" : "warning",
        pesan: `Suhu ${w.suhu}°C terasa panas. Kurangi aktivitas luar ruang dan perbanyak minum air putih.`,
      }),
    },
    {
      id: "R3",
      nama: "Aturan Angin Kencang",
      kondisi: (w) => w.kecepatan_angin >= 25,
      aksi: (w) => ({
        tipe: "wind",
        icon: "wind",
        level: w.kecepatan_angin >= 50 ? "danger" : "warning",
        pesan: `Angin ${w.kecepatan_angin} kph. Berhati-hati saat berkendara atau beraktivitas di luar.`,
      }),
    },
    {
      id: "R4",
      nama: "Aturan Kelembapan dan Berawan",
      kondisi: (w) => w.kelembapan >= 85 && /berawan|mendung|cloud|overcast/i.test(w.kondisi_langit),
      aksi: (w) => ({
        tipe: "humid-cloud",
        icon: "cloud-rain",
        level: "info",
        pesan: `Kelembapan ${w.kelembapan}% dan langit ${w.kondisi_langit.toLowerCase()}, sehingga kemungkinan hujan perlu diwaspadai.`,
      }),
    },
    {
      id: "R5",
      nama: "Aturan Suhu Sejuk",
      kondisi: (w) => w.suhu <= 20,
      aksi: (w) => ({
        tipe: "cold",
        icon: "snow",
        level: "info",
        pesan: `Suhu ${w.suhu}°C cukup sejuk. Gunakan jaket atau pakaian yang lebih hangat.`,
      }),
    },
    {
      id: "R6",
      nama: "Aturan UV Tinggi",
      kondisi: (w) => Number(w.uv) >= 7,
      aksi: (w) => ({
        tipe: "uv",
        icon: "shield",
        level: "info",
        pesan: `Indeks UV ${w.uv}. Gunakan pelindung seperti topi, sunscreen, atau hindari paparan matahari terlalu lama.`,
      }),
    },
  ],

  jalankan(frame) {
    const hasil = [];

    for (const rule of this.rules) {
      try {
        if (rule.kondisi(frame)) {
          hasil.push({
            ruleId: rule.id,
            ruleName: rule.nama,
            ...rule.aksi(frame),
          });
        }
      } catch (err) {
        console.warn(`[Inference] ${rule.id} dilewati: ${err.message}`);
      }
    }

    if (hasil.length === 0) {
      hasil.push({
        ruleId: "R0",
        ruleName: "Kondisi Aman",
        tipe: "ok",
        icon: "check",
        level: "ok",
        pesan: "Cuaca relatif kondusif untuk aktivitas harian. Tetap cek pembaruan cuaca jika akan bepergian jauh.",
      });
    }

    return hasil;
  },
};

// =============================================================
// TEXT, INTENT, ENTITY HELPERS
// =============================================================
function normalizeText(text = "") {
  return String(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function detectIntentFallback(text = "") {
  const lower = normalizeText(text);

  if (!lower) return "tidak_dikenali";

  if (/\b(cara menggunakan|cara memakai|cara pakai|bagaimana cara|fitur kamu|fitur apa|kamu bisa apa|bisa bantu apa|help|bantuan|panduan)\b/.test(lower)) {
    return "bantuan";
  }

  if (/\b(terima kasih|makasih|thanks|thank you|thx)\b/.test(lower)) {
    return "terima_kasih";
  }

  if (/^(halo|hai|hi|hello|pagi|siang|sore|malam|selamat pagi|selamat siang|selamat sore|selamat malam)$/.test(lower)) {
    return "sapaan";
  }

  if (/\b(payung|jas hujan|aman|rekomendasi|saran|perlu|sebaiknya|naik motor|berkendara|keluar rumah|aktivitas luar)\b/.test(lower)) {
    return "tanya_rekomendasi";
  }

  if (/\b(suhu|temperatur|berapa derajat|panas|dingin|sejuk)\b/.test(lower)) {
    return "tanya_suhu";
  }

  if (/\b(hujan|gerimis|bakal hujan|turun hujan|mendung)\b/.test(lower)) {
    return "tanya_hujan";
  }

  if (/\b(angin|kencang|arah angin|wind)\b/.test(lower)) {
    return "tanya_angin";
  }

  if (/\b(kelembapan|lembap|humidity|humid)\b/.test(lower)) {
    return "tanya_kelembapan";
  }

  if (/\b(cuaca|iklim|kondisi langit|cerah|berawan)\b/.test(lower)) {
    return "tanya_cuaca";
  }

  if (/\b(di|untuk|kota)\s+[a-z0-9 .'-]{2,}/.test(lower)) {
    return "tanya_cuaca";
  }

  return "tidak_dikenali";
}

function cleanExtractedLocation(raw = "") {
  let text = String(raw)
    .trim()
    .replace(/[?!.;,]+$/g, "")
    .replace(/\s+/g, " ");

  // Hapus ekor kalimat setelah kata waktu/pertanyaan supaya lokasi tidak ikut
  // terbaca sebagai "hari ini", "besok", "gimana", dan sejenisnya.
  text = text.replace(
    /\s+\b(hari ini|sekarang|saat ini|besok|lusa|nanti|tadi|pagi|siang|sore|malam|bagaimana|gimana|apakah|berapa|tidak|nggak|gak|ya|dong|nih|sih)\b.*$/i,
    ""
  );

  text = text.replace(
    /\b(sekarang|saat ini|hari|ini|besok|lusa|nanti|pagi|siang|sore|malam|tadi|bagaimana|gimana|ya|dong|nih|sih|cuacanya|cuaca|suhu|temperatur|hujan|gerimis|tidak|nggak|gak|apakah|perlu|membawa|bawa|payung|jas hujan|untuk|menghadapi|rekomendasi|saran|saya|lokasi|tempat|posisi|disini|di sini|aman|bisa|tolong|cek|lihat|info|informasi|kondisi|berapa|derajat|angin|kelembapan|aktivitas|keluar|rumah)\b/gi,
    ""
  );

  return text.replace(/\s{2,}/g, " ").trim() || null;
}

function isLikelyBadLocation(value = "") {
  const text = normalizeText(value);
  if (!text || text.length < 2) return true;

  const blocked = new Set([
    "lokasi",
    "lokasi saya",
    "tempat",
    "tempat saya",
    "posisi",
    "posisi saya",
    "di sini",
    "disini",
    "saya",
    "membawa",
    "bawa payung",
    "payung",
    "jas hujan",
    "apakah",
    "perlu",
    "cuaca",
    "cuacanya",
    "bagaimana",
    "hujan",
    "suhu",
    "gimana",
    "kondisi",
    "aman",
    "bisa",
    "tidak",
    "nggak",
    "gak",
    "sekarang",
    "hari ini",
    "hari",
    "ini",
    "besok",
    "lusa",
    "pagi",
    "siang",
    "sore",
    "malam",
    "menghadapi",
    "rekomendasi",
    "saran",
    "aktivitas",
    "keluar rumah",
  ]);

  return blocked.has(text) || /^(menghadapi|untuk|cuaca|suhu|hujan|angin|kelembapan)\b/.test(text);
}

function wantsBrowserLocation(text = "") {
  return /\b(lokasi saya|tempat saya|posisi saya|di sini|disini)\b/i.test(String(text));
}

function extractLocationFromText(text = "") {
  const source = String(text);
  const boundary = String.raw`(?=\s+(?:hari\s+ini|sekarang|saat\s+ini|besok|lusa|nanti|tadi|pagi|siang|sore|malam|bagaimana|gimana|apakah|berapa|tidak|nggak|gak|ya|dong|nih|sih)\b|[?!.;,]|$)`;
  const patterns = [
    new RegExp(String.raw`\bdi\s+(?:kota|kabupaten)\s+([A-Za-zÀ-ÿ0-9 .'-]{2,}?)${boundary}`, "i"),
    new RegExp(String.raw`\bkota\s+([A-Za-zÀ-ÿ0-9 .'-]{2,}?)${boundary}`, "i"),
    new RegExp(String.raw`\bkabupaten\s+([A-Za-zÀ-ÿ0-9 .'-]{2,}?)${boundary}`, "i"),
    new RegExp(String.raw`\bdi\s+([A-Za-zÀ-ÿ0-9 .'-]{2,}?)${boundary}`, "i"),
    new RegExp(String.raw`\buntuk\s+(?!menghadapi\b|aktivitas\b|cuaca\b|hari\b|besok\b|nanti\b|pagi\b|siang\b|sore\b|malam\b)([A-Za-zÀ-ÿ0-9 .'-]{2,}?)${boundary}`, "i"),
  ];

  for (const pat of patterns) {
    const match = source.match(pat);
    if (match?.[1]) {
      const location = cleanExtractedLocation(match[1]);
      if (location && !isLikelyBadLocation(location)) return location;
    }
  }

  return null;
}

function extractTimeFromText(text = "") {
  const lower = normalizeText(text);
  const context = {
    label: "sekarang",
    dateOffset: 0,
    hour: null,
    mode: "current",
    raw: null,
  };

  if (/\blusa\b/.test(lower)) {
    context.dateOffset = 2;
    context.mode = "forecast";
    context.label = "lusa";
  } else if (/\bbesok\b/.test(lower)) {
    context.dateOffset = 1;
    context.mode = "forecast";
    context.label = "besok";
  } else if (/\b(hari ini|nanti|tadi)\b/.test(lower)) {
    context.dateOffset = 0;
    context.mode = /\btadi\b/.test(lower) ? "current" : "forecast";
    context.label = /\bhari ini\b/.test(lower) ? "hari ini" : "nanti";
  }

  const timeMap = [
    { re: /\bpagi\b/, hour: 7, label: "pagi" },
    { re: /\bsiang\b/, hour: 12, label: "siang" },
    { re: /\bsore\b/, hour: 16, label: "sore" },
    { re: /\bmalam\b/, hour: 20, label: "malam" },
  ];

  for (const item of timeMap) {
    if (item.re.test(lower)) {
      context.hour = item.hour;
      context.mode = "forecast";
      context.label = context.label === "sekarang" ? item.label : `${context.label} ${item.label}`;
      break;
    }
  }

  const hourMatch = lower.match(/\b(?:jam|pukul)\s*(\d{1,2})(?:[:.](\d{2}))?\b/);
  if (hourMatch) {
    const hour = Number(hourMatch[1]);
    if (Number.isFinite(hour) && hour >= 0 && hour <= 23) {
      context.hour = hour;
      context.mode = "forecast";
      context.label = context.label === "sekarang" ? `jam ${hour}` : `${context.label} jam ${hour}`;
    }
  }

  context.raw = context.label;
  return context;
}

function getEntityValue(item) {
  if (!item) return null;
  return (
    item.value ||
    item.body ||
    item.name ||
    item.resolved?.values?.[0]?.name ||
    item.resolved?.values?.[0]?.value ||
    item.resolved?.values?.[0]
  );
}

function extractLocationFromWitEntities(entities = {}) {
  const keys = ["lokasi:lokasi", "wit$location:location", "location:location", "lokasi"];

  for (const key of keys) {
    const data = entities[key];
    if (Array.isArray(data) && data.length > 0) {
      const value = getEntityValue(data[0]);
      if (value) {
        const cleaned = cleanExtractedLocation(String(value));
        if (cleaned && !isLikelyBadLocation(cleaned)) return cleaned;
      }
    }
  }

  return null;
}

function extractTimeFromWitEntities(entities = {}, fallbackContext) {
  const keys = ["waktu_diminta:waktu_diminta", "wit$datetime:datetime", "datetime:datetime", "waktu_diminta"];

  for (const key of keys) {
    const data = entities[key];
    if (Array.isArray(data) && data.length > 0) {
      const item = data[0];
      const value = getEntityValue(item);
      const body = item.body || value;
      if (body) {
        const fromText = extractTimeFromText(String(body));
        if (fromText.label !== "sekarang" || fromText.mode !== "current") {
          return { ...fallbackContext, ...fromText, raw: String(body) };
        }
      }
    }
  }

  return fallbackContext;
}

async function analyzeWithWit(message) {
  if (!process.env.WIT_TOKEN) {
    return { used: false, reason: "WIT_TOKEN belum diatur" };
  }

  const { data } = await witClient.get("/message", {
    params: { v: "20240304", q: message },
    headers: { Authorization: `Bearer ${process.env.WIT_TOKEN}` },
  });

  const topIntent = data.intents?.[0] || null;

  return {
    used: true,
    intent: topIntent?.name || null,
    confidence: Number(topIntent?.confidence || 0),
    entities: data.entities || {},
  };
}

// =============================================================
// WEATHER HELPERS
// =============================================================
function translateCondition(condition = "") {
  const text = normalizeText(condition);

  const dictionary = [
    ["blowing snow", "Badai salju"],
    ["blizzard", "Badai salju lebat"],
    ["thundery outbreaks", "Badai petir"],
    ["moderate or heavy rain with thunder", "Hujan lebat disertai petir"],
    ["patchy light rain with thunder", "Hujan ringan disertai petir"],
    ["torrential rain shower", "Hujan sangat lebat"],
    ["heavy rain at times", "Hujan lebat sesekali"],
    ["moderate rain at times", "Hujan sedang sesekali"],
    ["heavy rain", "Hujan lebat"],
    ["moderate rain", "Hujan sedang"],
    ["light rain shower", "Hujan ringan"],
    ["light rain", "Hujan ringan"],
    ["patchy rain nearby", "Hujan ringan di sekitar"],
    ["patchy light drizzle", "Gerimis ringan"],
    ["light drizzle", "Gerimis ringan"],
    ["drizzle", "Gerimis"],
    ["overcast", "Mendung"],
    ["partly cloudy", "Cerah berawan"],
    ["cloudy", "Berawan"],
    ["clear", "Cerah"],
    ["sunny", "Cerah"],
    ["mist", "Berkabut"],
    ["fog", "Kabut"],
    ["haze", "Berkabut tipis"],
    ["smoke", "Berasap"],
    ["dust", "Berdebu"],
  ];

  for (const [en, id] of dictionary) {
    if (text.includes(en)) return id;
  }

  return condition || "Tidak diketahui";
}

function getWeatherIcon(kondisi = "") {
  const k = normalizeText(kondisi);
  if (/lebat|badai|petir|thunder|storm/.test(k)) return "⛈️";
  if (/hujan|gerimis|rain|drizzle|shower/.test(k)) return "🌧️";
  if (/salju|snow/.test(k)) return "❄️";
  if (/mendung|overcast|cloudy/.test(k)) return "☁️";
  if (/berawan|partly/.test(k)) return "⛅";
  if (/berkabut|kabut|fog|mist|haze/.test(k)) return "🌫️";
  if (/cerah|clear|sunny/.test(k)) return "☀️";
  return "🌤️";
}

function scoreLocationResult(query, result) {
  const userQ = normalizeText(query);
  const name = normalizeText(result.name || "");
  const region = normalizeText(result.region || "");
  const country = normalizeText(result.country || "");

  let score = 0;
  if (name === userQ) score += 100;
  if (name.startsWith(userQ)) score += 60;
  if (name.includes(userQ)) score += 40;
  if (region.includes(userQ)) score += 20;
  if (country === "indonesia") score += 80;
  if (name.length > userQ.length + 8 && !name.startsWith(userQ)) score -= 20;
  return score;
}

async function resolveLocation(locationText) {
  if (!locationText) return null;

  if (getWeatherProvider() === "openweather") {
    const { data } = await openWeatherClient.get("/geo/1.0/direct", {
      params: {
        q: locationText,
        limit: 5,
        appid: process.env.WEATHER_API_KEY,
      },
    });

    if (!Array.isArray(data) || data.length === 0) return null;

    const top = [...data]
      .map((item) => ({
        name: item.name,
        region: item.state || "",
        country: item.country === "ID" ? "Indonesia" : item.country,
        lat: item.lat,
        lon: item.lon,
      }))
      .sort((a, b) => scoreLocationResult(locationText, b) - scoreLocationResult(locationText, a))[0];

    return {
      name: top.name,
      region: top.region,
      country: top.country,
      lat: top.lat,
      lon: top.lon,
      label: top.region ? `${top.name}, ${top.region}` : top.name,
      query: `${top.lat},${top.lon}`,
    };
  }

  const { data } = await weatherClient.get("/search.json", {
    params: {
      key: process.env.WEATHER_API_KEY,
      q: locationText,
    },
  });

  if (!Array.isArray(data) || data.length === 0) return null;

  const top = [...data].sort((a, b) => scoreLocationResult(locationText, b) - scoreLocationResult(locationText, a))[0];

  return {
    name: top.name,
    region: top.region,
    country: top.country,
    lat: top.lat,
    lon: top.lon,
    label: top.region ? `${top.name}, ${top.region}` : top.name,
    query: `${top.lat},${top.lon}`,
  };
}

function getCoordsQuery(coords) {
  if (!coords) return null;
  const lat = Number(coords.lat);
  const lon = Number(coords.lon);
  if (Number.isFinite(lat) && Number.isFinite(lon)) return `${lat},${lon}`;
  return null;
}

function closestHour(hours = [], targetHour = 12) {
  if (!hours.length) return null;
  return hours.reduce((best, hour) => {
    const hourValue = Number(String(hour.time || "").slice(11, 13));
    const bestValue = Number(String(best.time || "").slice(11, 13));
    return Math.abs(hourValue - targetHour) < Math.abs(bestValue - targetHour) ? hour : best;
  }, hours[0]);
}

function chanceToPotential(chance = 0, condition = "") {
  if (chance >= 60 || /rain|drizzle|shower|storm|hujan|gerimis/i.test(condition)) return "tinggi";
  if (chance >= 35) return "sedang";
  return "rendah";
}


function openWeatherConditionLabel(weather = {}) {
  const main = normalizeText(weather.main || "");
  const desc = weather.description || weather.main || "";
  const translated = translateCondition(desc);
  if (translated && translated !== desc) return translated;
  if (main.includes("rain")) return "Hujan ringan";
  if (main.includes("thunder")) return "Badai petir";
  if (main.includes("drizzle")) return "Gerimis";
  if (main.includes("cloud")) return "Berawan";
  if (main.includes("clear")) return "Cerah";
  if (main.includes("mist") || main.includes("fog") || main.includes("haze")) return "Berkabut";
  return desc || "Tidak diketahui";
}

function chooseOpenWeatherForecast(list = [], timeContext = {}) {
  if (!Array.isArray(list) || list.length === 0) return null;
  const offset = Number(timeContext?.dateOffset || 0);
  const target = new Date(Date.now() + offset * 24 * 60 * 60 * 1000);
  const targetDate = target.toISOString().slice(0, 10);
  const candidates = list.filter((item) => String(item.dt_txt || "").startsWith(targetDate));
  const bucket = candidates.length ? candidates : list;
  const targetHour = Number(timeContext?.hour ?? 12);
  return bucket.reduce((best, item) => {
    const hour = Number(String(item.dt_txt || "").slice(11, 13));
    const bestHour = Number(String(best.dt_txt || "").slice(11, 13));
    return Math.abs(hour - targetHour) < Math.abs(bestHour - targetHour) ? item : best;
  }, bucket[0]);
}

function summarizeOpenWeatherDay(list = [], selected = {}) {
  const date = String(selected.dt_txt || "").slice(0, 10);
  const bucket = list.filter((item) => String(item.dt_txt || "").startsWith(date));
  const source = bucket.length ? bucket : [selected];
  const temps = source.map((item) => Number(item.main?.temp)).filter(Number.isFinite);
  const rainChances = source.map((item) => Number(item.pop || 0) * 100).filter(Number.isFinite);
  return {
    min: temps.length ? Math.round(Math.min(...temps)) : Math.round(selected.main?.temp || 0),
    max: temps.length ? Math.round(Math.max(...temps)) : Math.round(selected.main?.temp || 0),
    chance: rainChances.length ? Math.round(Math.max(...rainChances)) : 0,
  };
}

async function fetchWeatherFrame(query, timeContext, lokasiFinal = null) {
  if (getWeatherProvider() === "openweather") {
    let lat;
    let lon;
    let label = lokasiFinal;
    let country = "";

    if (/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(String(query || ""))) {
      [lat, lon] = String(query).split(",").map(Number);
    } else {
      const resolved = await resolveLocation(query);
      if (!resolved) return null;
      lat = Number(resolved.lat);
      lon = Number(resolved.lon);
      label = resolved.label;
      country = resolved.country;
    }

    const wantsForecast = timeContext?.mode === "forecast" || (timeContext?.dateOffset || 0) > 0;
    const endpoint = wantsForecast ? "/data/2.5/forecast" : "/data/2.5/weather";
    const { data } = await openWeatherClient.get(endpoint, {
      params: {
        lat,
        lon,
        units: "metric",
        lang: "id",
        appid: process.env.WEATHER_API_KEY,
      },
    });

    let source;
    let daySummary;
    let dataSource;
    let locationName;

    if (wantsForecast) {
      source = chooseOpenWeatherForecast(data.list || [], timeContext) || data.list?.[0];
      daySummary = summarizeOpenWeatherDay(data.list || [], source || {});
      dataSource = "forecast";
      locationName = data.city?.name || label || query;
      country = country || data.city?.country || "";
    } else {
      source = data;
      daySummary = {
        min: Math.round(data.main?.temp_min ?? data.main?.temp ?? 0),
        max: Math.round(data.main?.temp_max ?? data.main?.temp ?? 0),
        chance: Number(data.rain?.["1h"] || data.rain?.["3h"] || 0) > 0 ? 70 : 0,
      };
      dataSource = "current";
      locationName = data.name || label || query;
      country = country || data.sys?.country || "";
    }

    const main = source?.main || {};
    const wind = source?.wind || {};
    const weather = source?.weather?.[0] || {};
    const conditionText = weather.description || weather.main || "";
    const translatedCondition = openWeatherConditionLabel(weather);
    const chanceOfRain = wantsForecast
      ? Math.round(Number(source?.pop || 0) * 100)
      : daySummary.chance;
    const cloud = Number(source?.clouds?.all ?? 0);
    const weatherTime = source?.dt_txt || new Date(Number(source?.dt || Date.now() / 1000) * 1000).toISOString().replace("T", " ").slice(0, 16);

    return {
      lokasi: lokasiFinal || label || locationName,
      negara: country,
      waktu_observasi: weatherTime,
      waktu_label: timeContext?.label || "sekarang",
      data_source: dataSource,
      suhu: Math.round(main.temp ?? 0),
      suhu_terasa: Math.round(main.feels_like ?? main.temp ?? 0),
      suhu_min: daySummary.min,
      suhu_max: daySummary.max,
      kelembapan: Math.round(main.humidity ?? 0),
      kecepatan_angin: Math.round(Number(wind.speed || 0) * 3.6),
      arah_angin: wind.deg != null ? `${wind.deg}°` : null,
      kondisi_langit: translatedCondition,
      kondisi_langit_en: conditionText,
      ikon: getWeatherIcon(translatedCondition || conditionText),
      cloud,
      uv: null,
      visibilitas_km: Number(source?.visibility ? source.visibility / 1000 : 10),
      peluang_hujan: chanceOfRain || (cloud > 75 ? 45 : 0),
      potensi_hujan: chanceToPotential(chanceOfRain || (cloud > 75 ? 45 : 0), conditionText),
      is_day: 1,
      lat,
      lon,
    };
  }

  const days = Math.min(Math.max((timeContext?.dateOffset || 0) + 1, 1), 3);
  const { data } = await weatherClient.get("/forecast.json", {
    params: {
      key: process.env.WEATHER_API_KEY,
      q: query,
      days,
      aqi: "no",
      alerts: "no",
    },
  });

  const location = data.location;
  const forecastDays = data.forecast?.forecastday || [];
  const dateIndex = Math.min(timeContext?.dateOffset || 0, forecastDays.length - 1);
  const forecastDay = forecastDays[dateIndex] || forecastDays[0];
  const wantsForecast = timeContext?.mode === "forecast" || (timeContext?.dateOffset || 0) > 0;

  let source;
  let dataSource;

  if (!wantsForecast) {
    source = data.current;
    dataSource = "current";
  } else {
    source = closestHour(forecastDay?.hour || [], timeContext?.hour ?? 12) || data.current;
    dataSource = "forecast";
  }

  const dayInfo = forecastDay?.day || {};
  const conditionText = source?.condition?.text || data.current?.condition?.text || "";
  const translatedCondition = translateCondition(conditionText);
  const chanceOfRain = Number(source?.chance_of_rain ?? dayInfo.daily_chance_of_rain ?? 0);
  const cloud = Number(source?.cloud ?? data.current?.cloud ?? 0);
  const weatherTime = source?.time || location.localtime;

  return {
    lokasi: lokasiFinal || (location.region ? `${location.name}, ${location.region}` : location.name),
    negara: location.country,
    waktu_observasi: weatherTime,
    waktu_label: timeContext?.label || "sekarang",
    data_source: dataSource,
    suhu: Math.round(source?.temp_c ?? data.current?.temp_c),
    suhu_terasa: Math.round(source?.feelslike_c ?? data.current?.feelslike_c ?? source?.temp_c ?? data.current?.temp_c),
    suhu_min: Math.round(dayInfo.mintemp_c ?? source?.temp_c ?? data.current?.temp_c),
    suhu_max: Math.round(dayInfo.maxtemp_c ?? source?.temp_c ?? data.current?.temp_c),
    kelembapan: Math.round(source?.humidity ?? data.current?.humidity),
    kecepatan_angin: Math.round(source?.wind_kph ?? data.current?.wind_kph),
    arah_angin: source?.wind_dir || data.current?.wind_dir || null,
    kondisi_langit: translatedCondition,
    kondisi_langit_en: conditionText,
    ikon: getWeatherIcon(translatedCondition || conditionText),
    cloud,
    uv: Number(source?.uv ?? dayInfo.uv ?? data.current?.uv ?? 0),
    visibilitas_km: Number(source?.vis_km ?? data.current?.vis_km ?? 0),
    peluang_hujan: chanceOfRain,
    potensi_hujan: chanceToPotential(chanceOfRain || (cloud > 75 ? 45 : 0), conditionText),
    is_day: Number(source?.is_day ?? data.current?.is_day ?? 1),
    lat: location.lat,
    lon: location.lon,
  };
}

// =============================================================
// RESPONSE BUILDERS
// =============================================================
function buildNonWeatherReply(intent) {
  if (intent === "sapaan") {
    return "Halo! Tanya saja cuaca, suhu, hujan, angin, kelembapan, atau saran aktivitas. Contoh: **Cuaca di Yogyakarta sore ini gimana?**";
  }

  if (intent === "terima_kasih") {
    return "Sama-sama. Semoga aktivitasmu lancar hari ini.";
  }

  if (intent === "bantuan") {
    return [
      "Kamu bisa tanya seperti ini:",
      "• **Cuaca di Bandung hari ini gimana?**",
      "• **Berapa suhu di Jogja sekarang?**",
      "• **Apakah besok hujan di Jakarta?**",
      "• **Perlu bawa payung hari ini?**",
      "",
      "Aktifkan lokasi browser kalau ingin tanya tanpa menulis nama kota.",
    ].join("\n");
  }

  return "Maaf, saya belum menangkap maksudnya. Coba tulis nama kota dan info yang ingin dicek, misalnya: **Apakah besok pagi hujan di Jogja?**";
}

function recommendationBullets(inferences) {
  return inferences.map((r) => `${r.pesan}`);
}

function timePhrase(frame, withPrefix = true) {
  const label = frame.waktu_label || "sekarang";
  if (label === "sekarang") return withPrefix ? "saat ini" : "sekarang";
  return withPrefix ? `untuk ${label}` : label;
}

function buildRecommendationTips(frame, inferences = []) {
  const tips = [];
  const hujan = Number(frame.peluang_hujan || 0);
  const suhu = Number(frame.suhu || 0);
  const suhuTerasa = Number(frame.suhu_terasa || frame.suhu || 0);
  const angin = Number(frame.kecepatan_angin || 0);
  const uv = Number(frame.uv || 0);
  const kondisi = normalizeText(frame.kondisi_langit || "");

  if (hujan >= 60 || /hujan|gerimis|badai|rain|drizzle|storm|shower/.test(kondisi)) {
    tips.push("Bawa payung atau jas hujan, biar aman kalau hujan turun tiba-tiba.");
    tips.push("Pakai alas kaki yang tidak licin, terutama kalau banyak jalan kaki.");
    tips.push("Kalau naik motor, siapin jas hujan dan kurangi kecepatan saat jalanan basah.");
  }

  if (suhu >= 32 || suhuTerasa >= 34) {
    tips.push("Pakai baju yang ringan dan nyaman supaya tidak gampang gerah.");
    tips.push("Bawa air minum, apalagi kalau banyak aktivitas di luar ruangan.");
  }

  if (angin >= 25) {
    tips.push("Hati-hati saat berkendara, karena anginnya cukup terasa.");
  }

  if (uv >= 7) {
    tips.push("Gunakan sunscreen, topi, atau pelindung lain kalau keluar agak lama.");
  }

  if (tips.length === 0) {
    tips.push("Cuacanya cukup aman untuk aktivitas harian.");
    tips.push("Tetap pakai pakaian yang nyaman dan bawa air minum.");
    tips.push("Cek lagi sebelum pergi jauh, karena cuaca bisa berubah.");
  }

  return [...new Set(tips)];
}

function buildRecommendationPayload(frame, inferences = [], timeContext = {}) {
  const waktu = frame.waktu_label || timeContext.label || "hari ini";
  const lokasi = frame.lokasi || "lokasimu";
  const kondisi = frame.kondisi_langit || "cuaca saat ini";
  const tips = buildRecommendationTips(frame, inferences);

  let highlight = "Aktivitas masih bisa jalan, asal tetap menyesuaikan kondisi cuaca.";
  if (Number(frame.peluang_hujan || 0) >= 60) {
    highlight = "Prioritas utama: siapin perlengkapan hujan dulu.";
  } else if (Number(frame.uv || 0) >= 7) {
    highlight = "Prioritas utama: lindungi kulit dari panas matahari.";
  } else if (Number(frame.suhu_terasa || frame.suhu || 0) >= 34) {
    highlight = "Prioritas utama: jangan sampai kurang minum.";
  }

  return {
    title: `Saran buat ${waktu}`,
    lokasi,
    kondisi,
    highlight,
    summary: `Di ${lokasi}, cuacanya ${kondisi.toLowerCase()} dengan suhu sekitar ${frame.suhu}°C dan peluang hujan ${frame.peluang_hujan}%.`,
    tips,
  };
}

function buildFriendlyRecommendation(frame, inferences = [], timeContext = {}) {
  const recommendation = buildRecommendationPayload(frame, inferences, timeContext);

  return [
    `Oke, ini saran yang paling pas buat **${recommendation.lokasi} ${frame.waktu_label || timeContext.label || "hari ini"}**:`,
    `**${recommendation.highlight}**`,
    recommendation.summary,
  ].join("\n");
}

function buildWeatherReply(intent, frame, inferences) {
  const waktu = timePhrase(frame, true);
  const labelWaktu = timePhrase(frame, false);
  const lokasi = frame.lokasi;
  const conditionLine = `${frame.ikon} Cuaca di ${lokasi} ${waktu}: **${frame.kondisi_langit}**.`;
  const bullets = recommendationBullets(inferences);
  const mainRecommendation = bullets.length ? bullets.join("\n• ") : "Tetap pantau pembaruan cuaca sebelum beraktivitas.";

  if (intent === "tanya_suhu") {
    return `🌡️ **Suhu di ${lokasi} ${waktu}: ${frame.suhu}°C.** Terasa seperti ${frame.suhu_terasa}°C, dengan rentang ${frame.suhu_min}–${frame.suhu_max}°C.`;
  }

  if (intent === "tanya_hujan") {
    const hujanText = frame.potensi_hujan === "tinggi"
      ? `peluang hujannya cukup tinggi, sekitar **${frame.peluang_hujan}%**`
      : frame.potensi_hujan === "sedang"
        ? `ada kemungkinan hujan sedang, sekitar **${frame.peluang_hujan}%**`
        : `peluang hujannya rendah, sekitar **${frame.peluang_hujan}%**`;
    return `☔ Di ${lokasi} ${waktu}, ${hujanText}. Kondisinya ${frame.kondisi_langit.toLowerCase()}.`;
  }

  if (intent === "tanya_angin") {
    const arah = frame.arah_angin ? ` dari arah ${frame.arah_angin}` : "";
    return `💨 **Angin di ${lokasi} ${waktu}: ${frame.kecepatan_angin} kph${arah}.**`;
  }

  if (intent === "tanya_kelembapan") {
    return `💧 **Kelembapan udara di ${lokasi} ${waktu}: ${frame.kelembapan}%.**`;
  }

  if (intent === "tanya_rekomendasi") {
    return buildFriendlyRecommendation(frame, inferences, { label: labelWaktu });
  }

  return [
    conditionLine,
    `Suhu ${frame.suhu}°C, terasa ${frame.suhu_terasa}°C, rentang ${frame.suhu_min}–${frame.suhu_max}°C.`,
    `Kelembapan ${frame.kelembapan}%, angin ${frame.kecepatan_angin} kph, peluang hujan ${frame.peluang_hujan}%.`,
    "",
    `Rekomendasi:\n• ${mainRecommendation}`,
  ].join("\n");
}

function safeClientLocation(lastLocation) {
  if (!lastLocation || typeof lastLocation !== "object") return null;
  if (!lastLocation.query || !lastLocation.label) return null;
  return {
    query: String(lastLocation.query),
    label: String(lastLocation.label),
  };
}

// =============================================================
// ROUTES
// =============================================================
app.get("/health", (req, res) => {
  res.json({
    ok: true,
    app: "CuacaCerdas",
    version: "2.1.0",
    services: {
      wit: Boolean(process.env.WIT_TOKEN),
      weatherApi: Boolean(process.env.WEATHER_API_KEY),
    },
  });
});

app.post("/chat", async (req, res) => {
  try {
    if (!process.env.WEATHER_API_KEY) {
      return res.status(500).json({
        success: false,
        reply: "WEATHER_API_KEY belum diatur. Salin .env.example menjadi .env lalu isi API key OpenWeather atau WeatherAPI.",
      });
    }

    const userMessage = String(req.body.message || "").trim();
    const coords = req.body.coords || null;
    const lastLocation = safeClientLocation(req.body.lastLocation || null);

    if (!userMessage) {
      return res.status(400).json({
        success: false,
        reply: "Pesan tidak boleh kosong.",
      });
    }

    const localIntent = detectIntentFallback(userMessage);
    let intent = localIntent;
    let lokasiTeks = extractLocationFromText(userMessage);
    let timeContext = extractTimeFromText(userMessage);
    const useBrowserLocation = wantsBrowserLocation(userMessage);

    if (useBrowserLocation) {
      lokasiTeks = null;
    }
    let nlp = {
      source: "fallback-lokal",
      confidence: null,
      witUsed: false,
      threshold: WIT_CONFIDENCE_THRESHOLD,
    };

    try {
      const wit = await analyzeWithWit(userMessage);
      if (wit.used) {
        const witLocation = extractLocationFromWitEntities(wit.entities);
        timeContext = extractTimeFromWitEntities(wit.entities, timeContext);

        if (wit.intent && wit.confidence >= WIT_CONFIDENCE_THRESHOLD) {
          intent = wit.intent;
        }

        if (witLocation && !useBrowserLocation) lokasiTeks = witLocation;

        nlp = {
          source: "wit.ai",
          confidence: wit.confidence,
          witUsed: true,
          threshold: WIT_CONFIDENCE_THRESHOLD,
        };
      }
    } catch (err) {
      console.warn(`[Wit.ai] fallback lokal dipakai: ${err.message}`);
    }

    // Intent non-weather dari fallback diberi prioritas supaya ucapan seperti
    // "makasih" tidak salah dibaca sebagai intent cuaca.
    if (["bantuan", "terima_kasih", "sapaan"].includes(localIntent)) {
      intent = localIntent;
    }

    if (intent === "sapaan" && localIntent !== "sapaan") {
      intent = localIntent;
    }

    // Jika fallback lokal menangkap pertanyaan spesifik seperti suhu/hujan/angin,
    // pertahankan intent itu agar jawaban tidak terlalu panjang.
    if (SPECIFIC_WEATHER_INTENTS.has(localIntent)) {
      intent = localIntent;
    }

    if (NON_WEATHER_INTENTS.has(intent)) {
      return res.json({
        success: true,
        intent,
        nlp,
        reply: buildNonWeatherReply(intent),
      });
    }

    if (!WEATHER_INTENTS.has(intent)) {
      intent = "tanya_cuaca";
    }

    let queryLokasi = null;
    let lokasiFinal = null;

    if (lokasiTeks) {
      const resolved = await resolveLocation(lokasiTeks);
      if (!resolved) {
        return res.json({
          success: true,
          intent: "butuh_lokasi_spesifik",
          nlp,
          reply: `Maaf, saya belum menemukan lokasi "${lokasiTeks}". Coba tulis nama kota yang lebih spesifik, misalnya "Jayapura, Papua".`,
        });
      }
      queryLokasi = resolved.query;
      lokasiFinal = resolved.label;
    } else if (useBrowserLocation) {
      queryLokasi = getCoordsQuery(coords);
    } else if (lastLocation) {
      queryLokasi = lastLocation.query;
      lokasiFinal = lastLocation.label;
    } else {
      queryLokasi = getCoordsQuery(coords);
    }

    if (!queryLokasi) {
      return res.json({
        success: true,
        intent: "butuh_lokasi",
        nlp,
        reply: "Saya belum tahu lokasi yang ingin dicek. Sebutkan nama kota, misalnya: 'Cuaca di Makassar besok pagi bagaimana?' atau klik tombol 'Gunakan lokasi saya'.",
      });
    }

    const frame = await fetchWeatherFrame(queryLokasi, timeContext, lokasiFinal);
    const inferences = inferenceEngine.jalankan(frame);
    const isRecommendationIntent = intent === "tanya_rekomendasi";
    const isSpecificIntent = SPECIFIC_WEATHER_INTENTS.has(intent);
    const recommendation = isRecommendationIntent
      ? buildRecommendationPayload(frame, inferences, timeContext)
      : null;
    const reply = isRecommendationIntent
      ? buildFriendlyRecommendation(frame, inferences, timeContext)
      : buildWeatherReply(intent, frame, inferences);
    const presentation = isRecommendationIntent
      ? "recommendation"
      : isSpecificIntent
        ? "text"
        : "weather";

    return res.json({
      success: true,
      intent,
      nlp,
      timeContext,
      weather: presentation === "weather" ? frame : null,
      inferensi: presentation === "weather" ? inferences : [],
      rekomendasi: isRecommendationIntent ? recommendation.tips : inferences.map((r) => r.pesan),
      recommendation,
      presentation,
      reply,
      resolvedLocation: {
        label: frame.lokasi,
        query: `${frame.lat},${frame.lon}`,
      },
    });
  } catch (error) {
    console.error("=== ERROR /chat ===", error.response?.data || error.message);

    if (error.response?.status === 400) {
      return res.json({
        success: false,
        reply: "Lokasi tidak ditemukan. Coba tulis nama kota yang lebih spesifik.",
      });
    }

    if (error.response?.status === 401 || error.response?.status === 403) {
      return res.status(500).json({
        success: false,
        reply: "API key WeatherAPI tidak valid atau sudah tidak aktif. Periksa kembali file .env.",
      });
    }

    return res.status(500).json({
      success: false,
      reply: "Maaf, terjadi kesalahan pada server. Coba lagi sebentar.",
    });
  }
});

app.use((req, res) => {
  res.status(404).json({
    success: false,
    reply: "Endpoint tidak ditemukan.",
  });
});

app.listen(PORT, () => {
  console.log(`CuacaCerdas Professional berjalan di http://localhost:${PORT}`);
  console.log(`Wit.ai: ${process.env.WIT_TOKEN ? "aktif" : "belum diatur"}`);
  console.log(`Weather provider: ${getWeatherProvider()} | API key: ${process.env.WEATHER_API_KEY ? "aktif" : "belum diatur"}`);
});
