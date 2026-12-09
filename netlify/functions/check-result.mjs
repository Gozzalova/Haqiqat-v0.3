// Шаг 2: приложение спрашивает этот адрес каждые несколько секунд, пока проверка не закончится.
import { RD_API, RS_API, RS_PREFIX, json, getKey, getResembleKey, checkAccess } from "./_shared.mjs";

const DONE = new Set(["AUTHENTIC", "FAKE", "SUSPICIOUS", "NOT_APPLICABLE", "UNABLE_TO_EVALUATE", "DOWNLOAD_FAILED"]);

export default async (req) => {
  if (req.method !== "GET") return json(405, { error: "method" });
  const denied = checkAccess(req);
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get("id") || "";
  if (!/^[A-Za-z0-9._-]{4,128}$/.test(id)) return json(400, { error: "bad_id" });
  if (id.startsWith(RS_PREFIX)) return resembleResult(id.slice(RS_PREFIX.length));

  const key = getKey();
  if (!key) return json(500, { error: "no_key" });

  try {
    const r = await fetch(RD_API + "/media/users/" + encodeURIComponent(id), {
      headers: { "X-API-KEY": key, "Content-Type": "application/json" },
    });
    if (r.status === 404) return json(200, { status: "ANALYZING" }); // файл ещё обрабатывается
    if (!r.ok) return json(502, { error: "upstream", status: r.status });
    const d = await r.json();
    const status = d?.resultsSummary?.status || d?.overallStatus || "ANALYZING";
    let score = d?.resultsSummary?.metadata?.finalScore;
    if (typeof score !== "number") score = null;
    // Отдаём приложению итог (статус и оценку 0–100) и результаты отдельных детекторов,
    // чтобы показать, на чём основан вывод. Имя файла и прочие данные не передаём.
    return json(200, { status, score, done: DONE.has(status), models: pickModels(d) });
  } catch (e) {
    return json(502, { error: "network" });
  }
};

// Resemble AI: переводим ответ в тот же вид, что и у Reality Defender.
async function resembleResult(uuid) {
  const key = getResembleKey();
  if (!key) return json(500, { error: "no_key" });
  try {
    const r = await fetch(RS_API + "/detect/" + encodeURIComponent(uuid), {
      headers: { Authorization: "Bearer " + key },
    });
    if (r.status === 404) return json(200, { status: "ANALYZING" });
    if (!r.ok) return json(502, { error: "upstream", status: r.status });
    const it = (await r.json())?.item || {};
    if (it.status === "failed") return json(200, { status: "UNABLE_TO_EVALUATE", score: null, done: true, models: [] });
    if (it.status !== "completed") return json(200, { status: "ANALYZING" });
    const m = it.metrics || {};
    let score = Number(m.aggregated_score);
    if (!isFinite(score)) score = null;
    else score = Math.max(0, Math.min(100, score <= 1 ? score * 100 : score));
    const label = String(m.label || "").toLowerCase();
    const status = label === "fake" ? "FAKE" : label === "real" ? "AUTHENTIC" : "UNABLE_TO_EVALUATE";
    const models = score === null ? [] : [{ name: "resemble-detect", status, score }];
    // Оценки по отдельным фрагментам записи: сколько из них похожи на подделку.
    const parts = (Array.isArray(m.score) ? m.score : []).map(Number).filter(isFinite).map(v => v <= 1 ? v : v / 100);
    const chunks = parts.length ? { fake: parts.filter(v => v >= 0.5).length, total: parts.length } : null;
    // Вероятный источник поддельного голоса (например, elevenlabs). Передаём только короткую метку.
    const src = String(it.audio_source_tracing?.label || "").toLowerCase();
    const source = /^[a-z0-9_ -]{2,40}$/.test(src) && src !== "real" ? src : null;
    return json(200, { status, score, done: true, models, source, chunks, provider: "resemble" });
  } catch (e) {
    return json(502, { error: "network" });
  }
}

export const config = { path: "/api/check-result" };

// Из ответа Reality Defender берём только детекторы, которые дали оценку:
// имя детектора, его вывод и оценку. Общий итог (ensemble) и неприменимые детекторы пропускаем.
function pickModels(d) {
  const list = Array.isArray(d?.models) ? d.models : [];
  const out = [];
  for (const m of list) {
    const name = String(m?.name || m?.modelName || "");
    if (!/^[a-z0-9-]{2,40}$/i.test(name) || /ensemble/i.test(name)) continue;
    const st = String(m?.status || "");
    if (st === "NOT_APPLICABLE") continue;
    let sc = typeof m?.finalScore === "number" ? m.finalScore
      : typeof m?.predictionNumber === "number" ? m.predictionNumber : null;
    if (sc === null) continue;
    if (sc <= 1 && typeof m?.finalScore !== "number") sc = sc * 100; // predictionNumber бывает от 0 до 1
    out.push({ name, status: st, score: Math.max(0, Math.min(100, sc)) });
  }
  return out.slice(0, 16);
}
