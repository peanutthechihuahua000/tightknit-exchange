import { supabase } from './supabaseClient.js';

// Phone/email are no longer readable straight off profiles. The database
// only releases a neighbor's contact details when there is a real reason:
// they have a marketplace listing, or you are connected through an accepted
// job application. Returns a map: { [profileId]: {phone, contact_email} }.
export async function getContacts(ids) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (!unique.length) return {};
  const { data, error } = await supabase.rpc('get_contacts', { target_ids: unique });
  if (error || !Array.isArray(data)) return {};
  const map = {};
  data.forEach(r => { map[r.id] = { phone: r.phone, contact_email: r.contact_email }; });
  return map;
}
