// Static demo shim (copied from demos/static/shim.js for the Kochi salon demo). Leads stay in this browser's localStorage.
// Change from the original: no simulated owner alert or auto-reply, because lead alerts are not live-tested.
// It intercepts fetch('/api/lead') and fetch('/api/owner/*') and keeps demo data in this browser's localStorage only.
import { assess } from './lead-core.js';

const BUSINESS = 'Demo Salon, Panampilly Nagar (demo)', KEY = 'demo';
const load = k => JSON.parse(localStorage.getItem('salondemo:' + k) || '[]');
const save = (k, v) => localStorage.setItem('salondemo:' + k, JSON.stringify(v));
const json = (code, body) => new Response(JSON.stringify(body), { status: code, headers: { 'Content-Type': 'application/json' } });
const realFetch = window.fetch.bind(window);

window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href);
  const p = url.pathname.replace(/.*\/api\//, '/api/');
  if (!p.startsWith('/api/')) return realFetch(input, init);
  let body = {}; try { body = JSON.parse(init.body || '{}'); } catch { return json(400, { error: 'Bad request' }); }
  if (p === '/api/lead' && init.method === 'POST') {
    const leads = load('leads'), r = assess(body, { recent: leads.slice(-500) });
    if (!r.ok) { save('rejected', [...load('rejected'), { at: new Date().toISOString(), reason: r.reason }]); return json(200, { ok: true }); }
    save('leads', [...leads, r.lead]);
    return json(200, { ok: true });
  }
  const headers = new Headers(init.headers || {});
  if (headers.get('x-owner-key') !== KEY) return json(401, { error: 'Owner key required (demo key: demo)' });
  if (p === '/api/owner/leads') {
    const rejected = load('rejected');
    return json(200, { business: BUSINESS, leads: load('leads').reverse(), outbox: load('outbox').reverse().slice(0, 50),
      stats: { leads: load('leads').length, rejected: rejected.length, byReason: rejected.reduce((a, r) => ({ ...a, [r.reason]: (a[r.reason] || 0) + 1 }), {}) } });
  }
  if (p === '/api/owner/status') {
    const leads = load('leads'), l = leads.find(x => x.id === body.id);
    if (!l || !['new', 'contacted', 'booked', 'lost'].includes(body.status)) return json(400, { error: 'bad request' });
    l.status = body.status; save('leads', leads); return json(200, { ok: true });
  }
  return json(404, { error: 'Not found' });
};
