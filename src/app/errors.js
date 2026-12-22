// Error codes raised by the database functions (public._fail) → text for the student.
const MESSAGES = {
  not_admin: 'Bu sahifa faqat tashkilotchilar uchun.',
  review_changed: 'Bu loyihani hozirgina boshqa tashkilotchi baholadi. Sahifani yangilab, uning bahosini ko‘ring.',
  entry_not_found: 'Loyiha topilmadi. Sahifani yangilang.',
  invalid_import: 'Bu USEF formasi javoblarining CSV fayli emas.',
  not_authenticated: 'Avval tizimga kiring.',
  registration_closed: 'Ro‘yxatdan o‘tish muddati tugagan.',
  profile_incomplete: 'Avval profilingizni to‘liq to‘ldiring.',
  already_in_team: 'Siz allaqachon jamoadasiz.',
  team_name_taken: 'Bunday nomli jamoa allaqachon bor. Boshqa nom tanlang.',
  team_full: 'Jamoada bo‘sh joy qolmagan.',
  team_not_found: 'Jamoa topilmadi.',
  invalid_code: 'Taklif havolasi noto‘g‘ri yoki yangilangan. Sardordan yangi havola so‘rang.',
  team_not_recruiting: 'Bu jamoa hozir a’zo qidirmayapti.',
  too_many_requests: 'Javob kutilayotgan so‘rovlar juda ko‘p. Avvalgilariga javob kuting yoki ularni bekor qiling.',
  already_requested: 'So‘rov allaqachon yuborilgan.',
  user_not_available: 'Bu o‘quvchi endi jamoa qidirmayapti.',
  request_not_found: 'So‘rov topilmadi yoki unga allaqachon javob berilgan.',
  not_captain: 'Bu amalni faqat jamoa sardori bajara oladi.',
  not_in_team: 'Siz jamoada emassiz.',
  cannot_remove_self: 'O‘zingizni chiqarib bo‘lmaydi — «Jamoadan chiqish» tugmasidan foydalaning.',
  rules_not_confirmed: 'Loyiha qoidalarga mosligini tasdiqlang.',
  answers_missing: 'Insonlar, hayvonlar va sun’iy intellekt haqidagi savollarga javob bering.',
  invalid_file: 'Fayl noto‘g‘ri.',
  file_too_large: 'Fayl hajmi 20 MB dan oshmasin.',
  upload_failed: 'Faylni yuklab bo‘lmadi. Internet aloqasini tekshirib, qayta urinib ko‘ring.',
  no_file: 'Yuklangan fayl topilmadi.',
  storage_not_configured: 'Fayl yuklash hali sozlanmagan. Tashkilotchilarga xabar bering.',
  invalid_signature: 'Telegram orqali kirish tasdiqlanmadi. Qayta urinib ko‘ring.',
  expired: 'Telegram orqali kirish muddati o‘tdi. Qayta urinib ko‘ring.',
  telegram_not_configured: 'Telegram orqali kirish hali sozlanmagan. Google orqali kiring.',
};

export function errorText(e) {
  const msg = String(e?.message || e || '');
  for (const code of Object.keys(MESSAGES)) if (msg.includes(code)) return MESSAGES[code];
  if (e?.code === '23505' && msg.includes('teams_name_unique')) return MESSAGES.team_name_taken;
  if (e?.code === '23514') return 'Ba’zi maydonlar noto‘g‘ri to‘ldirilgan.';
  if (e?.status === 429 || /rate limit|security purposes/i.test(msg)) return 'Juda ko‘p urinish. Birozdan so‘ng qayta urinib ko‘ring.';
  if (/expired|invalid/i.test(msg) && /token|otp/i.test(msg)) return 'Kod noto‘g‘ri yoki muddati o‘tgan.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'Internet aloqasini tekshiring.';
  if (/maximum allowed size|exceeded/i.test(msg)) return 'Fayl hajmi juda katta.';
  if (/mime type/i.test(msg)) return 'Faqat PDF fayl yuklash mumkin.';
  console.error(e);
  return 'Xatolik yuz berdi. Qayta urinib ko‘ring.';
}
