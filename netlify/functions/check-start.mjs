// Шаг 1: принимает фото или аудио от приложения, отправляет его в Reality Defender и возвращает номер проверки.
// Фото не сохраняется на нашей стороне: оно только пересылается и сразу забывается.
import { RD_API, RS_API, RS_PREFIX, json, getKey, getResembleKey, checkAccess } from "./_shared.mjs";

const MAX_BYTES = 4 * 1024 * 1024; // 4 МБ после декодирования (лимит запроса Netlify — около 6 МБ)
const TYPES = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  // Голосовые и аудио: форматы, которые принимает Reality Defender.
  "audio/ogg": "ogg", "audio/opus": "opus", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a",
  "audio/aac": "aac", "audio/wav": "wav", "audio/x-wav": "wav", "audio/flac": "flac",
};

export default async (req) => {
  if (req.method !== "POST") return json(405, { error: "method" });
  const denied = checkAccess(req);
  if (denied) return denied;
  let body;
  try { body = await req.json(); } catch { return json(400, { error: "bad_json" }); }
  const type = String(body.type || "");
  const ext = TYPES[type];
  if (!ext) return json(400, { error: "bad_type" });
  if (typeof body.data !== "string") return json(400, { error: "no_data" });

  let bytes;
  try { bytes = Buffer.from(body.data, "base64"); } catch { return json(400, { error: "bad_data" }); }
  if (!bytes.length) return json(400, { error: "no_data" });
  if (bytes.length > MAX_BYTES) return json(413, { error: "too_big" });

  // Имя файла не несёт данных пользователя.
  const fileName = "haqiqat-" + Date.now() + "." + ext;

  // Аудио отправляем в Resemble AI, если его ключ задан.
  if (type.startsWith("audio/") && getResembleKey()) return startResemble(bytes, type, ext);

  const key = getKey();
  if (!key) return json(500, { error: "no_key" });

  try {
    const pre = await fetch(RD_API + "/files/aws-presigned", {
      method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json" },
      body: JSON.stringify({ fileName }),
    });
    const preJson = await pre.json().catch(() => ({}));
    if (pre.status === 401 || pre.status === 403) return json(502, { error: "bad_key" });
    if (pre.status === 429) return json(429, { error: "limit" });
    if (!pre.ok) return json(502, { error: "upstream", status: pre.status });

    const signedUrl = preJson?.response?.signedUrl || preJson?.signedUrl;
    const requestId = preJson?.requestId || preJson?.response?.requestId || preJson?.mediaId || preJson?.response?.mediaId;
    if (!signedUrl || !requestId) return json(502, { error: "upstream_shape" });

    // Загрузка: только сами байты файла, без дополнительных заголовков (так требует документация).
    const put = await fetch(signedUrl, { method: "PUT", body: bytes });
    if (!put.ok) return json(502, { error: "upload_failed", status: put.status });

    return json(200, { requestId });
  } catch (e) {
    return json(502, { error: "network" });
  }
};

// Resemble AI: отправляем файл и сразу получаем номер проверки, результат забираем в check-result.
async function startResemble(bytes, type, ext) {
  // Голосовые WhatsApp (.opus) — это тот же контейнер Ogg, Resemble принимает его как .ogg.
  const name = "haqiqat-" + Date.now() + "." + (ext === "opus" ? "ogg" : ext);
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: type === "audio/opus" ? "audio/ogg" : type }), name);
  form.append("audio_source_tracing", "true"); // определить, какой сервис, вероятно, создал голос
  try {
    const r = await fetch(RS_API + "/detect", {
      method: "POST",
      headers: { Authorization: "Bearer " + getResembleKey() },
      body: form,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 || r.status === 403) return json(502, { error: "bad_key" });
    if (r.status === 402) return json(429, { error: "limit" }); // закончились средства на счёте
    if (r.status === 429) return json(429, { error: "limit" });
    if (r.status === 400 || r.status === 415 || r.status === 422) return json(400, { error: "bad_type" });
    if (!r.ok) return json(502, { error: "upstream", status: r.status });
    const uuid = j?.item?.uuid;
    if (!uuid || !/^[A-Za-z0-9-]{4,100}$/.test(uuid)) return json(502, { error: "upstream_shape" });
    return json(200, { requestId: RS_PREFIX + uuid });
  } catch (e) {
    return json(502, { error: "network" });
  }
}

export const config = { path: "/api/check-start" };
