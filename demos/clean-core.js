// Pure lead-list cleaning logic, shared by the CLI (clean.mjs) and the browser demo (static/cleaner.html). No dependencies.
// RFC 4180 CSV parser: quotes, escaped quotes, commas and newlines inside quotes, BOM.
export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim()));
}
// Spreadsheet-safe CSV: quote when needed and neutralise formula injection (=, +, -, @ at the start).
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^\+\d{8,15}$/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (header, rows) => [header, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

const ALIASES = {
  name: /^(full ?name|name|contact( name)?|person)$/i, email: /^(e-?mail( address)?|mail)$/i,
  phone: /^(phone|mobile|whatsapp|contact( no| number)?|ph|tel(ephone)?)$/i, company: /^(company|business|organisation|organization|firm)$/i,
  city: /^(city|town|location|place)$/i, source: /^(source|lead source|channel)$/i,
};
export function mapColumns(header) {
  const m = {};
  header.forEach((h, i) => { for (const [k, re] of Object.entries(ALIASES)) if (m[k] === undefined && re.test(h.trim())) m[k] = i; });
  return m;
}
const titleCase = s => s.toLowerCase().replace(/\s+/g, ' ').trim().replace(/(^|[\s'-])\p{L}/gu, x => x.toUpperCase());
export function cleanPhone(raw) {
  const d = String(raw || '').replace(/[^\d+]/g, ''), n = d.replace(/^\+/, '');
  if (/^91[6-9]\d{9}$/.test(n)) return '+' + n;
  if (/^0?[6-9]\d{9}$/.test(n)) return '+91' + n.replace(/^0/, '');
  if (d.startsWith('+') && /^\d{8,15}$/.test(n)) return '+' + n;
  return '';
}
const PLACEHOLDER = /^(test|asdf|n\/?a|none|null|xxx+|abc|-+|\.+)$/i;
const ROLE = /^(info|admin|noreply|no-reply|sales|support|contact|hello)@/i;
const fuzzyKey = (c, city) => (c + '|' + city).toLowerCase().replace(/\b(pvt|private|ltd|limited|llp|inc|co|the)\b/g, '').replace(/[^a-z0-9|]/g, '');

export function cleanRows(rows) {
  const [header, ...body] = rows, col = mapColumns(header);
  if (col.email === undefined && col.phone === undefined) throw new Error('No email or phone column found. Headers: ' + header.join(', '));
  const get = (r, k) => (col[k] === undefined ? '' : String(r[col[k]] ?? '').trim());
  const out = [], rejects = [], seen = new Map(), stats = { input: body.length, kept: 0, rejected: 0, merged: 0, fixedPhones: 0, roleEmails: 0, reasons: {} };
  const reject = (r, reason) => { rejects.push([...r, reason]); stats.rejected++; stats.reasons[reason] = (stats.reasons[reason] || 0) + 1; };
  for (const r of body) {
    const rawName = get(r, 'name'), rawEmail = get(r, 'email'), rawPhone = get(r, 'phone');
    const name = PLACEHOLDER.test(rawName) ? '' : titleCase(rawName);
    const email = rawEmail.toLowerCase().replace(/\s+/g, '');
    const emailOk = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email) && !PLACEHOLDER.test(email.split('@')[0]);
    const phone = cleanPhone(rawPhone);
    if (phone && phone !== rawPhone) stats.fixedPhones++;
    if (!emailOk && !phone) { reject(r, rawEmail || rawPhone ? 'invalid-contact' : 'no-contact'); continue; }
    const rec = { name, email: emailOk ? email : '', phone, company: titleCase(get(r, 'company')), city: titleCase(get(r, 'city')), source: get(r, 'source'), flags: [] };
    if (rec.email && ROLE.test(rec.email)) { rec.flags.push('role-email'); stats.roleEmails++; }
    if (!rec.name) rec.flags.push('no-name');
    const keys = [rec.email && 'e:' + rec.email, rec.phone && 'p:' + rec.phone, rec.company && 'c:' + fuzzyKey(rec.company, rec.city)].filter(Boolean);
    const hit = keys.map(k => seen.get(k)).find(Boolean);
    if (hit) { // merge: keep the first record, fill its blanks, remember every source
      for (const f of ['name', 'email', 'phone', 'company', 'city']) if (!hit[f] && rec[f]) hit[f] = rec[f];
      if (rec.source && !hit.source.split('; ').includes(rec.source)) hit.source = [hit.source, rec.source].filter(Boolean).join('; ');
      if (hit.name) hit.flags = hit.flags.filter(f => f !== 'no-name');
      if (hit.email && ROLE.test(hit.email) && !hit.flags.includes('role-email')) hit.flags.push('role-email');
      stats.merged++;
      [hit.email && 'e:' + hit.email, hit.phone && 'p:' + hit.phone].filter(Boolean).forEach(k => seen.set(k, hit));
      continue;
    }
    keys.forEach(k => seen.set(k, rec)); out.push(rec);
  }
  // same name + city but no shared contact: flag for a human, never auto-merge
  const byName = new Map();
  for (const o of out) if (o.name) { const k = (o.name + '|' + o.city).toLowerCase(); byName.set(k, [...(byName.get(k) || []), o]); }
  stats.possibleDuplicates = 0;
  for (const g of byName.values()) if (g.length > 1) g.forEach(o => { o.flags.push('possible-duplicate'); stats.possibleDuplicates++; });
  stats.kept = out.length;
  return { header: ['name', 'email', 'phone', 'company', 'city', 'source', 'flags'],
    rows: out.map(o => [o.name, o.email, o.phone, o.company, o.city, o.source, o.flags.join(' ')]),
    rejectHeader: [...header, 'reject_reason'], rejects, stats };
}
