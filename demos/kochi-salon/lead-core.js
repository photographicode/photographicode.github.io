// Shared lead logic: used by server.mjs (Node), the static browser demo (static/shim.js), the lead-capture-setup
// widget (pipeline.js) and the Google Apps Script backend (built by lead-capture-setup/apps-script/build.mjs).
// No dependencies. Keep it plain JS: the Apps Script build strips the `export` keywords.
const DISPOSABLE = new Set(['mailinator.com', 'tempmail.com', '10minutemail.com', 'guerrillamail.com', 'yopmail.com', 'trashmail.com']);
const SPAM_WORDS = /\b(seo services|backlinks|crypto|bitcoin|casino|loan offer|viagra|guest post|rank your website)\b/i;
export const COUNTRIES = ['IN', 'US', 'GB'];

// Normalise a phone number to E.164 (+<country><number>) using the client's country for local formats.
// A number that starts with + or 00 is treated as international whatever the country. Returns null if unparseable.
export function normalisePhone(raw, country = 'IN') {
  const s = String(raw || '').trim();
  let d = s.replace(/[^\d+]/g, '');
  if (d.startsWith('00')) d = '+' + d.slice(2);
  const intl = d.startsWith('+');
  let digits = d.replace(/\+/g, '');
  if (intl && /^440\d{9,10}$/.test(digits)) digits = '44' + digits.slice(3);   // +44 (0)20 ... written with the trunk 0
  const c = String(country || 'IN').toUpperCase();
  if (c === 'IN') {
    if (/^91[6-9]\d{9}$/.test(digits)) return '+' + digits;
    if (/^91[1-9]\d{9}$/.test(digits) && intl) return '+' + digits;                         // +91 landline
    if (!intl && /^0?[6-9]\d{9}$/.test(digits)) return '+91' + digits.replace(/^0/, '');  // mobile
    if (!intl && /^0[1-9]\d{9}$/.test(digits)) return '+91' + digits.slice(1);            // landline with STD code, e.g. 0484 ...
  } else if (c === 'US') {
    if (/^1[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return '+' + digits;
    if (!intl && /^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return '+1' + digits;
  } else if (c === 'GB') {
    if (/^44[1-9]\d{8,9}$/.test(digits)) return '+' + digits;
    if (!intl && /^0[1-9]\d{8,9}$/.test(digits)) return '+44' + digits.slice(1);
  }
  if (intl && /^[1-9]\d{7,14}$/.test(digits)) return '+' + digits;
  return null;
}

// Phone as the owner should see it: normalised if possible, otherwise the raw text (never dropped).
export function readPhone(raw, country) {
  const text = String(raw || '').trim().slice(0, 40);
  const e164 = normalisePhone(text, country);
  if (e164) return { phone: e164, phone_valid: true };
  return /\d/.test(text) ? { phone: text, phone_valid: false } : { phone: '', phone_valid: false };
}

export function scoreLead({ phone, phone_valid, email, service, message }) {
  const score = 40 + (phone ? (phone_valid ? 20 : 10) : 0) + (email ? 10 : 0) + (service ? 10 : 0) + (message.length > 30 ? 10 : 0)
    + (/\b(today|urgent|asap|pain|this week|appointment|book)\b/i.test(message) ? 10 : 0);
  return Math.min(score, 100);
}

const uuid = () => (globalThis.crypto && globalThis.crypto.randomUUID) ? globalThis.crypto.randomUUID()
  : (typeof Utilities !== 'undefined' ? Utilities.getUuid() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));

// Returns { ok, lead?, reason?, score, content? }. `content` = the cleaned submission, kept for every block reason
// except honeypot, so a real enquiry blocked by mistake can be recovered from the Junk-check list. Pure.
export function assess(input, { now = Date.now(), recent = [], country = 'IN' } = {}) {
  const name = String(input.name || '').replace(/\s+/g, ' ').trim().slice(0, 80); // one line: safe in email subjects
  const email = String(input.email || '').trim().toLowerCase().slice(0, 120);
  const { phone, phone_valid } = readPhone(input.phone, country);
  const message = String(input.message || '').trim().slice(0, 2000);
  const service = String(input.service || '').trim().slice(0, 60);
  const at = new Date(now).toISOString();
  const content = { at, name, email, phone, phone_valid, service, message };
  const block = reason => ({ ok: false, reason, score: 0, content });
  if (input.website) return { ok: false, reason: 'honeypot', score: 0 };                      // hidden field only bots fill
  if (input.t && now - Number(input.t) < 2500) return block('too-fast');                       // sent <2.5 s after page load
  if (!name || (!email && !phone)) return block('missing-contact');
  if (email && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email)) return block('bad-email');
  if (email && DISPOSABLE.has(email.split('@')[1])) return block('disposable-email');
  if (SPAM_WORDS.test(message) || (message.match(/https?:\/\//g) || []).length > 1) return block('spam-content');
  const dupe = recent.find(l => (email && l.email === email) || (phone && l.phone === phone));
  if (dupe && now - Date.parse(dupe.at) < 24 * 3600e3) return block('duplicate-24h');
  const score = scoreLead(content);
  return { ok: true, score, lead: { id: uuid(), ...content, score, status: 'new' } };
}

// Turn a Junk-check entry back into a lead (the owner decided it was real).
export function recover(content, { now = Date.now() } = {}) {
  const score = scoreLead({ ...content, message: content.message || '' });
  return { id: uuid(), ...content, score, status: 'recovered', recovered_at: new Date(now).toISOString() };
}

export const DEFAULT_REPLY = 'Hi {first_name},\n\nThanks for your message{about_service}. We have received it and will get back to you soon.\n\n{business}';

// Fill the auto-reply template. Only a cleaned first name goes in, so the form cannot be used to mail spam text.
export function fillReply(template, lead, business) {
  const first = (lead.name.split(/\s+/)[0] || '').replace(/[^\p{L}\p{M}'-]/gu, '').slice(0, 30) || 'there';
  return String(template || DEFAULT_REPLY).replace(/\{first_name\}/g, first).replace(/\{business\}/g, business)
    .replace(/\{about_service\}/g, lead.service ? ` about ${lead.service}` : '').replace(/\{service\}/g, lead.service || '');
}

export const ownerAlert = lead => ({ at: lead.at, channel: 'owner-alert', to: 'owner', lead: lead.id,
  text: `New lead (${lead.score}/100): ${lead.name}${lead.service ? ' - ' + lead.service : ''}${lead.phone ? ' - ' + lead.phone + (lead.phone_valid === false ? ' (check number)' : '') : ''}${lead.email ? ' - ' + lead.email : ''}` });
export const autoReply = (lead, business, template) => lead.email ? ({ at: lead.at, channel: 'email-auto-reply', to: lead.email, lead: lead.id,
  subject: `Thanks for contacting ${business}`, text: fillReply(template, lead, business) }) : null;
