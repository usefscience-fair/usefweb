export const TRACKS = {
  1: { name: 'Matematika', color: '#1cc4e0' },
  2: { name: 'Fizika va kimyo', color: '#ff5a1f' },
  3: { name: 'Biologiya va tibbiyot', color: '#78e02a' },
  4: { name: 'Muhandislik va energetika', color: '#ffad1a' },
  5: { name: 'Kompyuter fanlari va SI', color: '#8a5cff' },
  6: { name: 'Ijtimoiy fanlar va iqtisodiyot', color: '#ff3d9a' },
};

// Codes match the CHECK constraint on public.profiles.region
export const REGIONS = {
  ts: 'Toshkent shahri',
  tv: 'Toshkent viloyati',
  an: 'Andijon viloyati',
  bu: 'Buxoro viloyati',
  fa: 'Farg‘ona viloyati',
  ji: 'Jizzax viloyati',
  nm: 'Namangan viloyati',
  nv: 'Navoiy viloyati',
  qa: 'Qashqadaryo viloyati',
  qr: 'Qoraqalpog‘iston Respublikasi',
  sa: 'Samarqand viloyati',
  si: 'Sirdaryo viloyati',
  su: 'Surxondaryo viloyati',
  xo: 'Xorazm viloyati',
};

export const GRADES = [9, 10, 11];

export const PROJECT_TYPES = {
  research: 'Ilmiy-tadqiqot loyihasi',
  engineering: 'Muhandislik loyihasi',
};

export const MAX_PDF_MB = 20; // also MAX_BYTES in supabase/functions/submission-file
