import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const configured = Boolean(url && key);

// Implicit flow on purpose: the e-mail link often opens in a different browser (Gmail / Telegram
// in-app browser) than the one that asked for it, and PKCE would fail there.
export const supabase = configured
  ? createClient(url, key, { auth: { flowType: 'implicit', persistSession: true, detectSessionInUrl: true } })
  : null;

export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}

/** Call an Edge Function; on failure throw Error(<code>) with the function's own error code when it sent one. */
export async function invoke(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let code = '';
    try { code = (await error.context.json()).error; } catch { /* not json */ }
    throw new Error(code || error.message);
  }
  return data;
}
