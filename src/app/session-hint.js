// Cheap check used by the landing page, which does not load supabase-js:
// supabase-js keeps the session in localStorage under "sb-<project-ref>-auth-token".
export function hasSession() {
  try {
    return Object.keys(localStorage).some(k => k.startsWith('sb-') && k.endsWith('-auth-token'));
  } catch {
    return false;
  }
}
