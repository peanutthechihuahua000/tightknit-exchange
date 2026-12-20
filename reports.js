import { supabase } from './supabaseClient.js';

// Report button shown on other members' listings, posts, alerts, and jobs.
// Reports land in the `reports` table, which only admins/moderators can read
// (see schema-update-safety.txt). Until that update is run in Supabase,
// tapping Report will show a friendly "not set up yet" message instead of
// failing silently.

export function reportButtonHtml(kind, id) {
  return `<button class="btn sm" data-act="report" data-kind="${kind}" data-id="${id}">Report</button>`;
}

export function wireReportButtons(root) {
  root.querySelectorAll('[data-act=report]').forEach(b => {
    if (b.dataset.wired) return;
    b.dataset.wired = '1';
    b.addEventListener('click', async () => {
      const reason = prompt('Report this to the Tightknit Exchange team?\n\nBriefly say what is wrong (optional):');
      if (reason === null) return; // cancelled
      b.disabled = true;
      b.textContent = 'Sending…';
      try {
        const { data: { user } } = await supabase.auth.getUser();
        const { error } = await supabase.from('reports').insert({
          reporter_id: user.id,
          kind: b.dataset.kind,
          item_id: b.dataset.id,
          reason: (reason || '').trim().slice(0, 500)
        });
        if (error) throw error;
        b.textContent = 'Reported ✓';
      } catch (err) {
        b.disabled = false;
        b.textContent = 'Report';
        alert('Could not send that report yet. Please email lightoftheworldinitiative@gmail.com and tell us what you saw.');
      }
    });
  });
}
