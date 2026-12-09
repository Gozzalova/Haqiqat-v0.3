// Общие помощники для функций проверки.
export const RD_API = "https://api.prd.realitydefender.xyz/api";
export const RS_API = "https://app.resemble.ai/api/v2";
// Номера проверок Resemble помечаем этой приставкой, чтобы check-result знал, куда обращаться.
export const RS_PREFIX = "rsm_";

export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function getKey() {
  return process.env.REALITY_DEFENDER_API_KEY || "";
}

// Ключ Resemble AI. Если он задан, голосовые и аудио проверяются через Resemble
// (лучше работает с разными языками), иначе — через Reality Defender.
export function getResembleKey() {
  return process.env.RESEMBLE_API_KEY || "";
}

// Необязательный код доступа: если в Netlify задана переменная APP_ACCESS_CODE,
// проверка работает только у тех, кто ввёл этот код (например, у ваших тестировщиков).
export function checkAccess(req) {
  const need = process.env.APP_ACCESS_CODE || "";
  if (!need) return null;
  const got = req.headers.get("x-access-code") || "";
  if (got !== need) return json(401, { error: "need_code" });
  return null;
}
