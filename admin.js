import { supabase } from './supabaseClient.js';
import { esc, guestBadgeHtml } from './auth.js';

// Admin / moderator panel, shown on the Me tab for admins and moderators.
//
// Powers:
//  - Admin (owner only): remove anything, suspend, ban/unban,
//    promote/demote moderators, resolve reports.
//  - Moderator: remove anything, suspend/unsuspend, resolve reports.
//    Moderators cannot ban and cannot promote anyone -- that is enforced
//    in the database too, not just hidden here.
// Every action is written to moderation_actions, which queues an email
// to the owner (see schema-update-safety.txt).

const KIND_TABLE = { listing: 'listings', post: 'posts', alert: 'alerts', job: 'jobs' };

export function adminPanelHtml(profile) {
  const role = profile.is_admin ? 'Admin' : 'Moderator';
  return `<div class="wrap" style="margin-top:22px">
    <h1>🛡️ ${role} panel</h1>
    <details style="margin-top:10px"><summary style="font-size:1.25em;font-weight:700;cursor:pointer">Open reports</summary><div id="adminReports" class="stack" style="margin-top:10px"><p class="muted small">Loading reports…</p></div></details>
    <details style="margin-top:20px"><summary style="font-size:1.25em;font-weight:700;cursor:pointer">All members</summary>
    <p class="small muted">Everyone with an account, whether or not they show a pin on the map. Street addresses and exact locations are never shown here.</p>
    <input id="adminMemberSearch" type="search" placeholder="Search name, username, email, city, service…" style="margin-bottom:10px">
    <div id="adminMembers" class="stack"><p class="muted small">Loading members…</p></div></details>
    <details style="margin-top:20px"><summary style="font-size:1.25em;font-weight:700;cursor:pointer">Bots</summary>
    <p class="small muted">[SAMPLE] profiles only. They are not real members and do not appear under All members.</p>
    <div id="adminBots" class="stack"><p class="muted small">Loading bots…</p></div></details>
    <details style="margin-top:20px"><summary style="font-size:1.25em;font-weight:700;cursor:pointer">Recent actions</summary>
    <div id="adminActions" class="stack" style="margin-top:10px"><p class="muted small">Loading…</p></div></details>
  </div>`;
}

async function logAction(me, action, targetId, details) {
  await supabase.from('moderation_actions').insert({
    actor_id: me.id, action, target_id: targetId || null, details: details || ''
  });
}

function memberStatus(m) {
  if (m.banned) return '<span class="pill alert">Banned</span>';
  if (m.suspended_until && new Date(m.suspended_until) > new Date())
    return `<span class="pill alert">Suspended until ${new Date(m.suspended_until).toLocaleDateString()}</span>`;
  if (m.is_guest) return guestBadgeHtml;
  if (m.is_admin) return '<span class="pill green">Admin (owner)</span>';
  if (m.is_moderator) return '<span class="pill green">Moderator</span>';
  return '<span class="pill">Member</span>';
}

export async function renderAdminPanel(root, me) {
  const reportsEl = root.querySelector('#adminReports');
  const membersEl = root.querySelector('#adminMembers');
  const actionsEl = root.querySelector('#adminActions');
  const botsEl = root.querySelector('#adminBots');
  if (!reportsEl) return;

  const memberCols = 'id,username,display_name,about,avatar_url,neighborhood,city,state,professions,delivery_driver,price_from,show_pin,radius_miles,is_admin,is_moderator,banned,suspended_until,created_at';
  const [{ data: reports, error: rErr }, membersRes, { data: actions }, botsRes] = await Promise.all([
    supabase.from('reports').select('*').eq('resolved', false).order('created_at', { ascending: false }).limit(50),
    // is_guest arrives with v118 SQL; fall back so the panel never breaks.
    supabase.from('profiles').select(memberCols + ',is_guest')
      .order('created_at', { ascending: true }).limit(1000)
      .then(r => r.error
        ? supabase.from('profiles').select(memberCols).order('created_at', { ascending: true }).limit(1000)
        : r),
    supabase.from('moderation_actions').select('*').order('created_at', { ascending: false }).limit(20),
    supabase.from('sample_profiles').select('id,display_name,city,state,professions,delivery_driver').order('state').order('city').limit(5000)
  ]);
  const members = membersRes.data, mErr = membersRes.error;

  if (rErr || mErr) {
    reportsEl.innerHTML = '<div class="card err">Admin tables not found yet — run schema-update-safety.txt in Supabase first.</div>';
    membersEl.innerHTML = '';
    actionsEl.innerHTML = '';
    return;
  }

  // Email / phone / last sign-in come from a database function that only
  // admins and moderators can call. Street address and exact coordinates
  // are deliberately not included.
  const detailsRpc = await supabase.rpc('admin_member_details');
  const detailsById = {};
  if (!detailsRpc.error && Array.isArray(detailsRpc.data)) {
    detailsRpc.data.forEach(d => { detailsById[d.id] = d; });
  }
  (members || []).forEach(m => Object.assign(m, detailsById[m.id] || {}));

  const nameOf = id => {
    const m = (members || []).find(x => x.id === id);
    return m ? (m.display_name || m.username) : 'a member';
  };

  reportsEl.innerHTML = (reports && reports.length
    ? reports.map(r => `<div class="card stack">
        <div class="row between"><b>${esc(r.kind)} reported</b><span class="small muted">${new Date(r.created_at).toLocaleString()}</span></div>
        <div class="small">By ${esc(nameOf(r.reporter_id))}${r.reason ? ` — “${esc(r.reason)}”` : ''}</div>
        <div class="row">
          <button class="btn sm danger" data-admin="remove-reported" data-kind="${r.kind}" data-item="${r.item_id}" data-report="${r.id}">Remove the ${esc(r.kind)}</button>
          <button class="btn sm" data-admin="resolve-report" data-report="${r.id}">Dismiss report</button>
        </div>
      </div>`).join('')
    : '<div class="card muted">No open reports. 🎉</div>');

  const renderMembers = (filterText) => {
    const q = (filterText || '').trim().toLowerCase();
    const visible = (members || []).filter(m => !q || [
      m.display_name, m.username, m.email, m.phone, m.city, m.state,
      m.neighborhood, m.about, m.is_guest ? 'guest' : '',
      (m.professions || []).map(x => x.profession).join(' ')
    ].join(' ').toLowerCase().includes(q));
    const guestCount = (members || []).filter(m => m.is_guest).length;
    membersEl.innerHTML = `<p class="small muted">${visible.length} of ${(members || []).length} member${(members || []).length === 1 ? '' : 's'}${guestCount ? ` · ${guestCount} guest${guestCount === 1 ? '' : 's'} (search "guest" to see only guests)` : ''}</p>` +
      (visible.length ? visible.map(m => {
    const isSelf = m.id === me.id;
    const suspended = m.suspended_until && new Date(m.suspended_until) > new Date();
    const buttons = [];
    if (!isSelf && !m.is_admin) {
      if (suspended) buttons.push(`<button class="btn sm" data-admin="unsuspend" data-id="${m.id}">Unsuspend</button>`);
      else buttons.push(
        `<select data-suspend-days="${m.id}" style="width:auto"><option value="1">1 day</option><option value="7" selected>7 days</option><option value="30">30 days</option></select>
         <button class="btn sm" data-admin="suspend" data-id="${m.id}">Suspend</button>`);
      if (me.is_admin) {
        buttons.push(m.banned
          ? `<button class="btn sm" data-admin="unban" data-id="${m.id}">Unban</button>`
          : `<button class="btn sm danger" data-admin="ban" data-id="${m.id}">Ban</button>`);
        if (!m.is_guest) buttons.push(m.is_moderator
          ? `<button class="btn sm" data-admin="demote" data-id="${m.id}">Remove moderator</button>`
          : `<button class="btn sm" data-admin="promote" data-id="${m.id}">Make moderator</button>`);
      }
    }
    const profs = (m.professions || []).map(x => x.profession).filter(Boolean).join(', ');
    const place = [m.neighborhood, m.city, m.state].filter(Boolean).join(', ');
    const detailLines = [
      m.email ? `✉️ ${esc(m.email)}` : '',
      m.phone ? `📞 ${esc(m.phone)}` : '',
      (m.contact_email && m.contact_email !== m.email) ? `Contact email: ${esc(m.contact_email)}` : '',
      place ? `📍 ${esc(place)}` : '',
      profs ? `Services: ${esc(profs)}${m.price_from != null ? ` · from $${esc(String(m.price_from))}` : ''}` : '',
      m.delivery_driver ? 'Delivers for neighbors' : '',
      m.about ? esc(m.about) : '',
      `Map pin: ${m.show_pin ? 'shown (approximate)' : 'hidden'} · radius ${m.radius_miles || 25} mi`,
      m.last_sign_in_at ? `Last signed in ${new Date(m.last_sign_in_at).toLocaleString()}` : 'Never signed in yet'
    ].filter(Boolean);
    return `<div class="card stack" data-member-card="${m.id}">
      <div class="row between"><b class="notranslate">${esc(m.display_name || m.username)}</b>${memberStatus(m)}</div>
      <div class="small muted">@${esc(m.username)} · joined ${new Date(m.created_at).toLocaleDateString()}</div>
      <div class="small">${detailLines.join('<br>')}</div>
      ${buttons.length ? `<div class="row">${buttons.join('')}</div>` : ''}
    </div>`;
    }).join('') : '<div class="card muted">No members match that search.</div>');
    wireAdminButtons();
  };

  if(botsEl) botsEl.innerHTML = botsRes && !botsRes.error && botsRes.data
    ? `<p class="small muted">${botsRes.data.length} sample bots</p>` + botsRes.data.slice(0,200).map(b=>`<div class="card small"><b style="color:#b45309">[SAMPLE]</b> <b class="notranslate">${esc(b.display_name)}</b> · ${esc([b.city,b.state].filter(Boolean).join(', '))}${(b.professions||[]).length?` · ${esc(b.professions.map(x=>x.profession).join(', '))}`:''}${b.delivery_driver?' · Delivers':''}</div>`).join('') + (botsRes.data.length>200?'<p class="small muted">Showing first 200.</p>':'')
    : '<div class="card muted">No sample bots yet — run schema-update-v141-samples.txt in Supabase.</div>';
  actionsEl.innerHTML = actions && actions.length
    ? actions.map(a => `<div class="card small">${esc(nameOf(a.actor_id))} — <b>${esc(a.action)}</b>${a.target_id ? ` · ${esc(nameOf(a.target_id))}` : ''}${a.details ? ` · ${esc(a.details)}` : ''}<div class="muted">${new Date(a.created_at).toLocaleString()}</div></div>`).join('')
    : '<div class="card muted">No moderation actions yet.</div>';

  function wireAdminButtons() {
  root.querySelectorAll('[data-admin]').forEach(b => {
    if (b.dataset.wired) return;
    b.dataset.wired = '1';
    b.addEventListener('click', async () => {
    const act = b.dataset.admin;
    const targetId = b.dataset.id || null;
    const targetName = targetId ? nameOf(targetId) : '';
    try {
      if (act === 'remove-reported') {
        if (!confirm(`Remove this ${b.dataset.kind}? This cannot be undone.`)) return;
        const { error } = await supabase.from(KIND_TABLE[b.dataset.kind]).delete().eq('id', b.dataset.item);
        if (error) throw error;
        await supabase.from('reports').update({ resolved: true }).eq('id', b.dataset.report);
        await logAction(me, `removed reported ${b.dataset.kind}`, null, `item ${b.dataset.item}`);
      } else if (act === 'resolve-report') {
        const { error } = await supabase.from('reports').update({ resolved: true }).eq('id', b.dataset.report);
        if (error) throw error;
        await logAction(me, 'dismissed a report', null, `report ${b.dataset.report}`);
      } else if (act === 'suspend') {
        const days = Number(root.querySelector(`[data-suspend-days="${targetId}"]`).value);
        if (!confirm(`Suspend ${targetName} for ${days} day(s)? They can read but not post.`)) return;
        const until = new Date(Date.now() + days * 86400000).toISOString();
        const { error } = await supabase.from('profiles').update({ suspended_until: until }).eq('id', targetId);
        if (error) throw error;
        await logAction(me, `suspended for ${days} day(s)`, targetId, `until ${until.slice(0, 10)}`);
      } else if (act === 'unsuspend') {
        const { error } = await supabase.from('profiles').update({ suspended_until: null }).eq('id', targetId);
        if (error) throw error;
        await logAction(me, 'lifted suspension', targetId, '');
      } else if (act === 'ban') {
        if (!confirm(`Ban ${targetName}? They lose all access until you unban them.`)) return;
        const { error } = await supabase.from('profiles').update({ banned: true }).eq('id', targetId);
        if (error) throw error;
        await logAction(me, 'banned', targetId, '');
      } else if (act === 'unban') {
        const { error } = await supabase.from('profiles').update({ banned: false }).eq('id', targetId);
        if (error) throw error;
        await logAction(me, 'unbanned', targetId, '');
      } else if (act === 'promote') {
        if (!confirm(`Make ${targetName} a moderator? They can remove content and suspend members, but cannot ban or promote anyone. You will be emailed about their actions.`)) return;
        const { error } = await supabase.from('profiles').update({ is_moderator: true }).eq('id', targetId);
        if (error) throw error;
        await logAction(me, 'promoted to moderator', targetId, '');
      } else if (act === 'demote') {
        const { error } = await supabase.from('profiles').update({ is_moderator: false }).eq('id', targetId);
        if (error) throw error;
        await logAction(me, 'removed moderator role', targetId, '');
      }
      renderAdminPanel(root, me);
    } catch (err) {
      alert(err.message || 'That action failed.');
    }
    });
  });
  }
  wireAdminButtons();
  const searchInput = root.querySelector('#adminMemberSearch');
  if (searchInput) searchInput.addEventListener('input', () => renderMembers(searchInput.value));
  renderMembers('');
}
