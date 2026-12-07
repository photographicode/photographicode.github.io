// Shared lead logic: used by server.mjs (Node) and by the static browser demo (static/shim.js). No dependencies.
const DISPOSABLE = new Set(['mailinator.com', 'tempmail.com', '10minutemail.com', 'guerrillamail.com', 'yopmail.com', 'trashmail.com']);
const SPAM_WORDS = /\b(seo services|backlinks|crypto|bitcoin|casino|loan offer|viagra|guest post|rank your website)\b/i;

export function normalisePhone(raw) {
  const d = String(raw || '').replace(/[^\d+]/g, '');
  const digits = d.replace(/^\+/, '');
  if (/^91[6-9]\d{9}$/.test(digits)) return '+' + digits;
  if (/^0?[6-9]\d{9}$/.test(digits)) return '+91' + digits.replace(/^0/, '');
  if (d.startsWith('+') && /^\d{8,15}$/.test(digits)) return '+' + digits;
  return null;
}

// Returns { ok, lead?, reason?, score }. Pure: the tests drive it directly.
export function assess(input, { now = Date.now(), recent = [] } = {}) {
  const name = String(input.name || '').trim().slice(0, 80);
  const email = String(input.email || '').trim().toLowerCase().slice(0, 120);
  const phone = normalisePhone(input.phone);
  const message = String(input.message || '').trim().slice(0, 2000);
  const service = String(input.service || '').trim().slice(0, 60);
  if (input.website) return { ok: false, reason: 'honeypot', score: 0 };                       // hidden field only bots fill
  if (input.t && now - Number(input.t) < 2500) return { ok: false, reason: 'too-fast', score: 0 }; // sent <2.5 s after page load
  if (!name || (!email && !phone)) return { ok: false, reason: 'missing-contact', score: 0 };
  if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email)) return { ok: false, reason: 'bad-email', score: 0 };
  if (email && DISPOSABLE.has(email.split('@')[1])) return { ok: false, reason: 'disposable-email', score: 0 };
  if (SPAM_WORDS.test(message) || (message.match(/https?:\/\//g) || []).length > 1) return { ok: false, reason: 'spam-content', score: 0 };
  const dupe = recent.find(l => (email && l.email === email) || (phone && l.phone === phone));
  if (dupe && now - Date.parse(dupe.at) < 24 * 3600e3) return { ok: false, reason: 'duplicate-24h', score: 0 };
  let score = 40 + (phone ? 20 : 0) + (email ? 10 : 0) + (service ? 10 : 0) + (message.length > 30 ? 10 : 0)
    + (/\b(today|urgent|asap|pain|this week|appointment|book)\b/i.test(message) ? 10 : 0);
  score = Math.min(score, 100);
  return { ok: true, score, lead: { id: globalThis.crypto.randomUUID(), at: new Date(now).toISOString(), name, email, phone, service, message, score, status: 'new' } };
}

export const ownerAlert = lead => ({ at: lead.at, channel: 'owner-alert', to: 'owner', lead: lead.id,
  text: `New lead (${lead.score}/100): ${lead.name}${lead.service ? ' - ' + lead.service : ''}${lead.phone ? ' - ' + lead.phone : ''}` });
export const autoReply = (lead, business) => lead.email ? ({ at: lead.at, channel: 'email-auto-reply', to: lead.email, lead: lead.id, subject: `Thanks for contacting ${business}`,
  text: `Hi ${lead.name.split(' ')[0]},\n\nThanks for your message. We will call you back within 2 working hours${lead.service ? ` about ${lead.service}` : ''}.\n\n${business}` }) : null;
