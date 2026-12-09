// Сообщает приложению, какой сервис проверяет голос, чтобы показать верные ограничения и подсказки.
// Ключи не передаются — только название сервиса.
import { json, getKey, getResembleKey } from "./_shared.mjs";

export default async () => {
  const audio = getResembleKey() ? "resemble" : getKey() ? "rd" : null;
  return json(200, { audio });
};

export const config = { path: "/api/config" };
