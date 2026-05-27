const chatBox = document.getElementById("chatBox");
const chatForm = document.getElementById("chatForm");
const messageInput = document.getElementById("messageInput");
const sendBtn = document.getElementById("sendBtn");
const locationBtn = document.getElementById("locationBtn");
const locationNote = document.getElementById("locationNote");
const serviceStatus = document.getElementById("serviceStatus");
const sessionBadge = document.getElementById("sessionBadge");
const messageTemplate = document.getElementById("messageTemplate");

let userCoords = null;
let lastLocation = null;
let lastTimeText = "hari ini";
let locationSource = "none"; // none | browser | manual
let isSending = false;

const iconMap = {
  check: "✅",
  umbrella: "☔",
  sun: "☀️",
  wind: "💨",
  "cloud-rain": "🌧️",
  snow: "🧥",
  shield: "🛡️",
};

function scrollToBottom(behavior = "smooth") {
  requestAnimationFrame(() => {
    chatBox.scrollTo({ top: chatBox.scrollHeight, behavior });
  });
}

function setText(element, value) {
  element.textContent = value ?? "";
}

function appendFormattedSegment(parent, segment) {
  const pieces = String(segment).split(/(\*\*[^*]+\*\*)/g);
  for (const piece of pieces) {
    if (!piece) continue;
    if (piece.startsWith("**") && piece.endsWith("**")) {
      const strong = document.createElement("strong");
      strong.textContent = piece.slice(2, -2);
      parent.appendChild(strong);
    } else {
      parent.appendChild(document.createTextNode(piece));
    }
  }
}

function renderFormattedText(element, value = "") {
  element.textContent = "";
  const lines = String(value).split("\n");
  lines.forEach((line, index) => {
    const row = document.createElement("span");
    row.className = "formatted-line";

    if (/^\s*(✅|☔|🌡️|💨|💧|Rekomendasi:|Saran utama:)/i.test(line)) {
      row.classList.add("important-line");
    }

    if (/^\s*•/.test(line)) {
      row.classList.add("bullet-line");
    }

    appendFormattedSegment(row, line);
    element.appendChild(row);

    if (index < lines.length - 1) {
      element.appendChild(document.createElement("br"));
    }
  });
}

function updateLastTimeFromMessage(message) {
  const text = message.toLowerCase();

  if (text.includes("besok pagi")) {
    lastTimeText = "besok pagi";
  } else if (text.includes("besok sore")) {
    lastTimeText = "besok sore";
  } else if (text.includes("besok malam")) {
    lastTimeText = "besok malam";
  } else if (text.includes("besok")) {
    lastTimeText = "besok";
  } else if (text.includes("nanti sore") || text.includes("sore ini")) {
    lastTimeText = "sore ini";
  } else if (text.includes("malam ini")) {
    lastTimeText = "malam ini";
  } else if (text.includes("pagi ini")) {
    lastTimeText = "pagi ini";
  } else if (text.includes("sekarang")) {
    lastTimeText = "sekarang";
  } else if (text.includes("hari ini")) {
    lastTimeText = "hari ini";
  }
}

function hasExplicitLocationText(message = "") {
  const text = String(message).toLowerCase();
  if (/\b(lokasi saya|tempat saya|posisi saya|di sini|disini)\b/.test(text)) return false;
  return /\b(di|kota)\s+(?!sini\b|disini\b|lokasi\b|tempat\b|posisi\b|saya\b)[a-z0-9 .'-]{2,}/i.test(text)
    || /\buntuk\s+(?!menghadapi\b|aktivitas\b|cuaca\b|hari\b|besok\b|nanti\b|pagi\b|siang\b|sore\b|malam\b|sini\b|disini\b|lokasi\b|tempat\b|posisi\b|saya\b)[a-z0-9 .'-]{2,}/i.test(text);
}

function createMessage({
  sender = "bot",
  text = "",
  weather = null,
  inferences = null,
  recommendation = null,
  presentation = null,
  typing = false,
}) {
  const node = messageTemplate.content.firstElementChild.cloneNode(true);
  node.classList.add(sender);

  const textNode = node.querySelector(".message-text");
  const cardNode = node.querySelector(".weather-card");

  if (typing) {
    textNode.innerHTML = '<span class="typing" aria-label="CuacaCerdas sedang mengetik"><span></span><span></span><span></span></span>';
  } else if (sender === "bot") {
    renderFormattedText(textNode, text);
  } else {
    setText(textNode, text);
  }

  if (recommendation || presentation === "recommendation") {
    cardNode.hidden = false;
    cardNode.classList.add("recommendation-card");
    cardNode.appendChild(renderRecommendationCard(recommendation, text));
  } else if (weather) {
    cardNode.hidden = false;
    cardNode.appendChild(renderWeatherCard(weather, inferences || []));
  }

  chatBox.appendChild(node);
  scrollToBottom(weather || recommendation ? "auto" : "smooth");
  return node;
}

function renderRecommendationCard(recommendation, fallbackText = "") {
  const wrap = document.createElement("div");
  wrap.className = "recommendation-wrap";

  const badge = document.createElement("div");
  badge.className = "recommendation-badge";
  badge.textContent = "REKOMENDASI";

  const title = document.createElement("h3");
  title.className = "recommendation-title";
  title.textContent = recommendation?.title || "Rekomendasi Cuaca";

  const highlight = document.createElement("p");
  highlight.className = "recommendation-highlight";
  highlight.textContent = recommendation?.highlight || "Berikut saran utama yang bisa Anda ikuti.";

  const summary = document.createElement("p");
  summary.className = "recommendation-summary";
  summary.textContent = recommendation?.summary || "Saran disesuaikan dengan kondisi cuaca terbaru.";

  const list = document.createElement("ul");
  list.className = "recommendation-list";

  const tips = Array.isArray(recommendation?.tips) && recommendation.tips.length
    ? recommendation.tips
    : fallbackText
        .split("\n")
        .map((line) => line.replace(/^•\s*/, "").trim())
        .filter((line) => line && !/^✅|^Saran utama:?$/i.test(line));

  for (const tip of tips) {
    const item = document.createElement("li");
    item.textContent = tip;
    list.appendChild(item);
  }

  wrap.append(badge, title, highlight, summary, list);
  return wrap;
}

function metric(label, value) {
  const div = document.createElement("div");
  div.className = "metric";

  const span = document.createElement("span");
  setText(span, label);

  const strong = document.createElement("strong");
  setText(strong, value);

  div.append(span, strong);
  return div;
}

function renderWeatherCard(weather, inferences) {
  const wrap = document.createElement("div");

  const head = document.createElement("div");
  head.className = "weather-head";

  const title = document.createElement("div");
  title.className = "weather-title";

  const emoji = document.createElement("div");
  emoji.className = "weather-emoji";
  setText(emoji, weather.ikon || "🌤️");

  const titleCopy = document.createElement("div");
  const h3 = document.createElement("h3");
  setText(h3, weather.lokasi || "Lokasi tidak diketahui");
  const p = document.createElement("p");
  const mode = weather.data_source === "forecast" ? "Forecast" : "Real-time";
  setText(p, `${weather.kondisi_langit || "Cuaca"} • ${weather.waktu_label || "sekarang"} • ${mode}`);
  titleCopy.append(h3, p);
  title.append(emoji, titleCopy);

  const temp = document.createElement("div");
  temp.className = "temp-big";
  setText(temp, `${weather.suhu ?? "-"}°C`);

  head.append(title, temp);

  const grid = document.createElement("div");
  grid.className = "weather-grid";
  grid.append(
    metric("Terasa", `${weather.suhu_terasa ?? "-"}°C`),
    metric("Range", `${weather.suhu_min ?? "-"}–${weather.suhu_max ?? "-"}°C`),
    metric("Hujan", `${weather.peluang_hujan ?? 0}% • ${weather.potensi_hujan || "-"}`),
    metric("Angin", `${weather.kecepatan_angin ?? "-"} kph`),
    metric("Kelembapan", `${weather.kelembapan ?? "-"}%`),
    metric("UV", `${weather.uv ?? "-"}`),
    metric("Visibilitas", `${weather.visibilitas_km ?? "-"} km`),
    metric("Waktu data", weather.waktu_observasi || "-"),
  );

  wrap.append(head, grid);

  if (Array.isArray(inferences) && inferences.length) {
    const rules = document.createElement("div");
    rules.className = "rule-list";

    for (const rule of inferences) {
      const item = document.createElement("div");
      item.className = `rule-item ${rule.level || "info"}`;

      const badge = document.createElement("span");
      badge.className = "rule-badge";
      setText(badge, rule.ruleId || "R");

      const copy = document.createElement("div");
      copy.className = "rule-text";

      const strong = document.createElement("strong");
      setText(strong, `${iconMap[rule.icon] || "💡"} ${rule.ruleName || "Rekomendasi"}`);

      const message = document.createElement("p");
      setText(message, rule.pesan || "-");

      copy.append(strong, message);
      item.append(badge, copy);
      rules.appendChild(item);
    }

    wrap.appendChild(rules);
  }

  return wrap;
}

function setSending(value) {
  isSending = value;
  sendBtn.disabled = value;
  sendBtn.innerHTML = value ? "<span>Memproses...</span>" : "<span>Kirim</span><span aria-hidden=\"true\">➜</span>";
}

async function sendMessage(messageFromChip = null) {
  if (isSending) return;

  const message = (messageFromChip ?? messageInput.value).trim();
  if (!message) return;

  const hasExplicitLocation = hasExplicitLocationText(message);
  updateLastTimeFromMessage(message);

  createMessage({ sender: "user", text: message });
  messageInput.value = "";

  const loadingNode = createMessage({ sender: "bot", typing: true });
  setSending(true);

  try {
    const response = await fetch("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        coords: userCoords,
        lastLocation,
      }),
    });

    const data = await response.json();
    loadingNode.remove();

    if (data.resolvedLocation) {
      if (hasExplicitLocation) {
        lastLocation = data.resolvedLocation;
        locationSource = "manual";
        locationNote.textContent = `Lokasi aktif: ${data.resolvedLocation.label}`;
        sessionBadge.textContent = data.resolvedLocation.label;
      } else if (userCoords) {
        // Browser location tetap dipakai sebagai koordinat asli.
        // Jangan ubah shortcut menjadi teks seperti "Lokasi, North Sulawesi",
        // karena itu bisa membuat shortcut memakai nama tempat hasil reverse geocode.
        locationSource = "browser";
        locationNote.textContent = "Lokasi browser aktif.";
        sessionBadge.textContent = "Lokasi browser";
      } else {
        lastLocation = data.resolvedLocation;
        locationSource = "manual";
        locationNote.textContent = `Lokasi aktif: ${data.resolvedLocation.label}`;
        sessionBadge.textContent = data.resolvedLocation.label;
      }
    }

    createMessage({
      sender: "bot",
      text: data.reply || "Maaf, tidak ada respons dari server.",
      weather: data.weather || null,
      inferences: data.inferensi || null,
      recommendation: data.recommendation || null,
      presentation: data.presentation || null,
    });
  } catch (error) {
    console.error("Gagal mengirim pesan:", error);
    loadingNode.remove();
    createMessage({ sender: "bot", text: "Koneksi ke server bermasalah. Coba lagi." });
  } finally {
    setSending(false);
    messageInput.focus();
    scrollToBottom();
  }
}

function requestLocation() {
  if (!navigator.geolocation) {
    locationNote.textContent = "Browser tidak mendukung fitur lokasi.";
    return;
  }

  locationBtn.disabled = true;
  locationBtn.innerHTML = "<span>📍</span><span>Mengambil lokasi...</span>";

  navigator.geolocation.getCurrentPosition(
    (position) => {
      userCoords = {
        lat: position.coords.latitude,
        lon: position.coords.longitude,
      };
      lastLocation = null;
      locationSource = "browser";
      locationBtn.disabled = false;
      locationBtn.classList.add("active");
      locationBtn.innerHTML = "<span>✅</span><span>Lokasi aktif</span>";
      locationNote.textContent = "Lokasi browser aktif.";
      sessionBadge.textContent = "Lokasi browser";
    },
    () => {
      locationSource = lastLocation ? "manual" : "none";
      userCoords = null;
      locationBtn.disabled = false;
      locationBtn.classList.remove("active");
      locationBtn.innerHTML = "<span>📍</span><span>Gunakan lokasi saya</span>";
      locationNote.textContent = "Izin lokasi ditolak. Gunakan nama kota manual.";
    },
    {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 300000,
    }
  );
}

async function checkHealth() {
  try {
    const response = await fetch("/health");
    const data = await response.json();
    const dot = document.querySelector(".pulse-dot");
    if (data.ok) {
      if (serviceStatus) serviceStatus.textContent = "Server online";
      dot?.classList.add("online");
    } else if (serviceStatus) {
      serviceStatus.textContent = "Server tidak siap";
    }
  } catch (_) {
    if (serviceStatus) serviceStatus.textContent = "Server belum aktif";
  }
}

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendMessage();
});

locationBtn.addEventListener("click", requestLocation);

function getActiveLocationText() {
  if (locationSource === "manual" && lastLocation?.label) {
    return lastLocation.label;
  }

  return null;
}

function getActiveTimeText(shortcutType) {
  if (shortcutType === "hujan_besok") {
    return "besok";
  }

  return lastTimeText || "hari ini";
}

function buildShortcutPrompt(shortcutType) {
  const lokasi = getActiveLocationText();
  const waktu = getActiveTimeText(shortcutType);

  if (lokasi) {
    const prompts = {
      cuaca: `Bagaimana cuaca di ${lokasi} ${waktu}?`,
      hujan_besok: `Apakah besok hujan di ${lokasi}?`,
      suhu: `Berapa suhu di ${lokasi} ${waktu}?`,
      rekomendasi: `Apa rekomendasi untuk menghadapi cuaca di ${lokasi} ${waktu}?`,
    };

    return prompts[shortcutType] || `Bagaimana cuaca di ${lokasi} ${waktu}?`;
  }

  if (userCoords && locationSource === "browser") {
    const prompts = {
      cuaca: `Bagaimana cuaca ${waktu}?`,
      hujan_besok: "Apakah besok hujan?",
      suhu: `Berapa suhu ${waktu}?`,
      rekomendasi: `Apa rekomendasi untuk menghadapi cuaca ${waktu}?`,
    };

    return prompts[shortcutType] || `Bagaimana cuaca ${waktu}?`;
  }

  const examples = {
    cuaca: "Cuaca di Yogyakarta hari ini bagaimana?",
    hujan_besok: "Apakah besok hujan di Yogyakarta?",
    suhu: "Berapa suhu di Yogyakarta hari ini?",
    rekomendasi: "Apa rekomendasi untuk menghadapi cuaca di Yogyakarta hari ini?",
  };

  return examples[shortcutType] || "Cuaca di Yogyakarta hari ini bagaimana?";
}

for (const chip of document.querySelectorAll(".quick-chip")) {
  chip.addEventListener("click", () => {
    const shortcutType = chip.getAttribute("data-shortcut");
    const prompt = buildShortcutPrompt(shortcutType);
    sendMessage(prompt);
  });
}

createMessage({
  sender: "bot",
  text: "Halo! Mau cek cuaca, suhu, hujan, angin, atau butuh saran aktivitas? Tulis pertanyaanmu di sini.",
});

checkHealth();
messageInput.focus();
scrollToBottom("auto");
