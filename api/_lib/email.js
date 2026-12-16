// Transactional email for the registration system: FR/EN templates,
// Resend sending, and the outbox processor.
//
// Issue-at-send (Task 4 ruling): outbox payloads carry no secrets. When a
// confirmation or manage-link email is actually sent, this module issues a
// fresh manage token, puts the raw token only into the emailed link, and
// stores only its hash. The hash is persisted after Resend accepts the
// message, so a failed send never kills the attendee's previous link; the
// retry issues another token. The QR token is recomputed deterministically
// from the reference (HMAC), so re-sends produce the same QR.
//
// Send failures never touch registration rows: the outbox row stays pending
// with exponential backoff and is marked failed after 5 attempts. The
// confirmation page already showed the QR, so a delayed email never blocks
// entry.
//
// Every processor (inline after register/resend, plus the daily cron)
// claims a row before sending (db.claimEmail: status 'sending' with a
// 5-minute lease). Exactly one concurrent caller wins a row, so an email
// is never sent twice and manage-token issuance cannot race. A processor
// that dies mid-send leaves an expired lease, which pendingEmails surfaces
// again for re-claiming.
import { issueManageToken, signQrToken } from './tokens.js';
import { buildCheckinUrl, qrPngBuffer } from './qr.js';

const RESEND_URL = 'https://api.resend.com/emails';
const MANAGE_TOKEN_EXPIRES_AT = '2027-04-17T23:59:59Z';
const MAX_ATTEMPTS = 5;
const MAX_BACKOFF_MINUTES = 60;
const SENDABLE_KINDS = new Set(['confirmation', 'manage_link', 'backup', 'reminder', 'announcement']);
// A stuck Resend connection must never wedge the outbox: the claim
// lease is 5 minutes, so a send that hangs past it could be re-claimed
// and double-sent. 10s is generous for one REST call; deps may
// override (tests use a short timeout).
const RESEND_TIMEOUT_MS = 10_000;

const DAY_LABELS = {
  '2027-04-13': { fr: 'Mardi 13 avril 2027', en: 'Tuesday 13 April 2027' },
  '2027-04-14': { fr: 'Mercredi 14 avril 2027', en: 'Wednesday 14 April 2027' },
  '2027-04-15': { fr: 'Jeudi 15 avril 2027', en: 'Thursday 15 April 2027' },
  '2027-04-16': { fr: 'Vendredi 16 avril 2027', en: 'Friday 16 April 2027' },
};

const SLOT_LABELS = {
  am: { fr: 'Matin', en: 'Morning' },
  pm: { fr: 'Après-midi', en: 'Afternoon' },
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function manageUrlFor(locale, token) {
  return locale === 'en'
    ? `https://www.soli-ways.online/en/registration?manage=${token}`
    : `https://www.soli-ways.online/inscription?manage=${token}`;
}

function normalizeLocale(locale) {
  return locale === 'en' ? 'en' : 'fr';
}

function dayLabel(day, locale) {
  return DAY_LABELS[day]?.[locale] ?? day;
}

function attendeeName(attendee) {
  return [attendee?.first_name, attendee?.last_name].filter(Boolean).join(' ').trim();
}

// Renders the plain-text lines as simple HTML: "- " lines become list
// items, bare URLs become links, everything else becomes a paragraph.
// All interpolated content is escaped.
function htmlShell(lines) {
  const parts = [];
  let listItems = [];
  const flushList = () => {
    if (listItems.length) {
      parts.push(`<ul>\n${listItems.join('\n')}\n</ul>`);
      listItems = [];
    }
  };
  for (const line of lines) {
    if (line.startsWith('- ')) {
      listItems.push(`<li>${escapeHtml(line.slice(2))}</li>`);
      continue;
    }
    flushList();
    if (line === '') continue;
    if (line.startsWith('https://')) {
      const url = escapeHtml(line);
      parts.push(`<p><a href="${url}">${url}</a></p>`);
    } else {
      parts.push(`<p>${escapeHtml(line)}</p>`);
    }
  }
  flushList();
  return `<!doctype html>
<html><body style="font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;line-height:1.5">
<h1 style="font-size:20px">SOLIWAYS 2027</h1>
${parts.join('\n')}
</body></html>`;
}

export function renderConfirmationEmail({
  attendee,
  registration,
  days = [],
  workshops = [],
  locale,
  manageUrl,
  checkinUrl,
}) {
  const loc = normalizeLocale(locale);
  const name = attendeeName(attendee);
  const sortedDays = [...days].sort();
  const orderedWorkshops = [...workshops].sort((a, b) => (a.slot === 'am' ? 0 : 1) - (b.slot === 'am' ? 0 : 1));
  const hasDay1 = sortedDays.includes('2027-04-13');

  if (loc === 'en') {
    const lines = [
      `Hello ${name},`,
      '',
      'Your registration for SOLIWAYS 2027 is confirmed.',
      `Reference: ${registration.reference}`,
      '',
      'Your days:',
      ...sortedDays.map((day) => `- ${dayLabel(day, 'en')}`),
    ];
    if (hasDay1) lines.push('', 'Official opening: Tuesday 13 April 2027 at 14:00 GMT.');
    if (orderedWorkshops.length) {
      lines.push('', 'Your workshops (Wednesday 14 April):');
      for (const w of orderedWorkshops) {
        lines.push(`- ${SLOT_LABELS[w.slot]?.en ?? w.slot}: ${w.title_en}`);
      }
    }
    lines.push(
      '',
      'Venue: SOLICODE, Tangier.',
      '',
      'Show this QR code at the entrance: it is attached (qr.png) and our team will scan it. Lost it? Get a fresh copy from the resend section of the registration page:',
      'https://www.soli-ways.online/en/registration',
      '',
      'Manage your registration (change your days/workshops or cancel):',
      manageUrl,
      'Changes are possible until 11 April 2027 at 23:59 GMT.',
      '',
      'See you at SOLIWAYS 2027!',
    );
    return {
      subject: `SOLIWAYS 2027 — your registration ${registration.reference}`,
      html: htmlShell(lines),
      text: lines.join('\n'),
    };
  }

  const lines = [
    `Bonjour ${name},`,
    '',
    'Votre inscription à SOLIWAYS 2027 est confirmée.',
    `Référence : ${registration.reference}`,
    '',
    'Vos jours :',
    ...sortedDays.map((day) => `- ${dayLabel(day, 'fr')}`),
  ];
  if (hasDay1) lines.push('', 'Ouverture officielle : mardi 13 avril 2027 à 14:00 GMT.');
  if (orderedWorkshops.length) {
    lines.push('', 'Vos ateliers (mercredi 14 avril) :');
    for (const w of orderedWorkshops) {
      lines.push(`- ${SLOT_LABELS[w.slot]?.fr ?? w.slot} : ${w.title_fr}`);
    }
  }
  lines.push(
    '',
    'Lieu : SOLICODE, Tanger.',
    '',
    "Présentez ce QR code à l'entrée : il est en pièce jointe (qr.png) et notre équipe le scannera. QR perdu ? Recevez-en un nouvel exemplaire depuis la section de renvoi de la page d'inscription :",
    'https://www.soli-ways.online/inscription',
    '',
    'Gérer votre inscription (modifier vos jours/ateliers ou annuler) :',
    manageUrl,
    'Modifications possibles jusqu\'au 11 avril 2027 à 23:59 GMT.',
    '',
    'À bientôt à SOLIWAYS 2027 !',
  );
  return {
    subject: `SOLIWAYS 2027 — votre inscription ${registration.reference}`,
    html: htmlShell(lines),
    text: lines.join('\n'),
  };
}

// Reminder (sent 10 April 2027 via the admin batch action): the entry
// badge again, close to the event, so nobody has to dig out the
// original confirmation. Same QR + issue-at-send manage link as the
// confirmation; the processor skips cancelled and test registrations.
export function renderReminderEmail({
  attendee,
  registration,
  days = [],
  workshops = [],
  locale,
  manageUrl,
  checkinUrl,
}) {
  const loc = normalizeLocale(locale);
  const name = attendeeName(attendee);
  const sortedDays = [...days].sort();
  const orderedWorkshops = [...workshops].sort((a, b) => (a.slot === 'am' ? 0 : 1) - (b.slot === 'am' ? 0 : 1));

  if (loc === 'en') {
    const lines = [
      `Hello ${name},`,
      '',
      'SOLIWAYS 2027 is almost here — here is your entry badge.',
      `Reference: ${registration.reference}`,
      '',
      'Your days:',
      ...sortedDays.map((day) => `- ${dayLabel(day, 'en')}`),
    ];
    if (orderedWorkshops.length) {
      lines.push('', 'Your workshops (Wednesday 14 April):');
      for (const w of orderedWorkshops) {
        lines.push(`- ${SLOT_LABELS[w.slot]?.en ?? w.slot}: ${w.title_en}`);
      }
    }
    lines.push(
      '',
      'Venue: SOLICODE, Tangier.',
      'Official opening: Tuesday 13 April 2027 at 14:00 GMT.',
      '',
      'Show this QR code at the entrance: it is attached (qr.png) and our team will scan it. Lost it? Get a fresh copy from the resend section of the registration page:',
      'https://www.soli-ways.online/en/registration',
      '',
      'Need to change your days/workshops or cancel? Use your manage link:',
      manageUrl,
      'Changes are possible until 11 April 2027 at 23:59 GMT. After that, changes happen at the door with our team.',
      '',
      'See you at SOLIWAYS 2027!',
    );
    return {
      subject: 'SOLIWAYS 2027 — your entry badge (13–16 April)',
      html: htmlShell(lines),
      text: lines.join('\n'),
    };
  }

  const lines = [
    `Bonjour ${name},`,
    '',
    'SOLIWAYS 2027 approche — voici votre badge d\'entrée.',
    `Référence : ${registration.reference}`,
    '',
    'Vos jours :',
    ...sortedDays.map((day) => `- ${dayLabel(day, 'fr')}`),
  ];
  if (orderedWorkshops.length) {
    lines.push('', 'Vos ateliers (mercredi 14 avril) :');
    for (const w of orderedWorkshops) {
      lines.push(`- ${SLOT_LABELS[w.slot]?.fr ?? w.slot} : ${w.title_fr}`);
    }
  }
  lines.push(
    '',
    'Lieu : SOLICODE, Tanger.',
    'Ouverture officielle : mardi 13 avril 2027 à 14:00 GMT.',
    '',
    "Présentez ce QR code à l'entrée : il est en pièce jointe (qr.png) et notre équipe le scannera. QR perdu ? Recevez-en un nouvel exemplaire depuis la section de renvoi de la page d'inscription :",
    'https://www.soli-ways.online/inscription',
    '',
    'Besoin de modifier vos jours/ateliers ou d\'annuler ? Utilisez votre lien de gestion :',
    manageUrl,
    'Modifications possibles jusqu\'au 11 avril 2027 à 23:59 GMT. Après cette date, les changements se font à l\'entrée avec notre équipe.',
    '',
    'À bientôt à SOLIWAYS 2027 !',
  );
  return {
    subject: "SOLIWAYS 2027 — votre badge d'entrée (13–16 avril)",
    html: htmlShell(lines),
    text: lines.join('\n'),
  };
}

// Opening announcement (20 March 2027) to the notify-me addresses
// collected before opening. No registration exists yet for these
// recipients: no QR, no manage link, and no price claim — no price
// has been published.
export function renderAnnouncementEmail({ locale } = {}) {
  const loc = normalizeLocale(locale);
  if (loc === 'en') {
    const lines = [
      'Hello,',
      '',
      'Registration for SOLIWAYS 2027 is now open!',
      '',
      'SOLIWAYS 2027 runs from 13 to 16 April 2027 at SOLICODE, Tangier: workshops, a jobs and internships forum, meetups, talks and a web hackathon.',
      '',
      'Register here — choose your days and your Day 2 workshop preferences; your QR badge arrives by email:',
      'https://www.soli-ways.online/en/registration',
      '',
      'No price has been published. You can change your days or workshops until 11 April 2027 at 23:59 GMT.',
      '',
      'See you at SOLIWAYS 2027!',
    ];
    return {
      subject: 'SOLIWAYS 2027 — registration is now open',
      html: htmlShell(lines),
      text: lines.join('\n'),
    };
  }
  const lines = [
    'Bonjour,',
    '',
    'Les inscriptions à SOLIWAYS 2027 sont ouvertes !',
    '',
    'SOLIWAYS 2027 se tient du 13 au 16 avril 2027 à SOLICODE, Tanger : ateliers, forum emploi et stages, meetups, conférences et hackathon web.',
    '',
    'Inscrivez-vous ici — choisissez vos journées et vos préférences d\'ateliers du Jour 2 ; votre badge QR arrive par e-mail :',
    'https://www.soli-ways.online/inscription',
    '',
    'Aucun tarif n\'a été publié. Vous pouvez modifier vos journées ou vos ateliers jusqu\'au 11 avril 2027 à 23:59 GMT.',
    '',
    'À bientôt à SOLIWAYS 2027 !',
  ];
  return {
    subject: 'SOLIWAYS 2027 — les inscriptions sont ouvertes',
    html: htmlShell(lines),
    text: lines.join('\n'),
  };
}

export function renderManageLinkEmail({ attendee, registration, locale, manageUrl }) {
  const loc = normalizeLocale(locale);
  const name = attendeeName(attendee);
  if (loc === 'en') {
    const lines = [
      `Hello ${name},`,
      '',
      `Here is the link to manage your SOLIWAYS 2027 registration (reference ${registration.reference}):`,
      manageUrl,
      '',
      'Changes are possible until 11 April 2027 at 23:59 GMT.',
      'If you did not request this email, you can ignore it.',
    ];
    return {
      subject: 'SOLIWAYS 2027 — manage your registration',
      html: htmlShell(lines),
      text: lines.join('\n'),
    };
  }
  const lines = [
    `Bonjour ${name},`,
    '',
    `Voici le lien pour gérer votre inscription à SOLIWAYS 2027 (référence ${registration.reference}) :`,
    manageUrl,
    '',
    'Modifications possibles jusqu\'au 11 avril 2027 à 23:59 GMT.',
    "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.",
  ];
  return {
    subject: 'SOLIWAYS 2027 — gérer votre inscription',
    html: htmlShell(lines),
    text: lines.join('\n'),
  };
}

export function renderBackupEmail({ date, filename }) {
  const lines = [
    `Nightly SOLIWAYS 2027 registration backup for ${date}.`,
    '',
    `The attached file (${filename}) is the full registrations export:`,
    'active and cancelled registrations, test rows excluded.',
    '',
    'This email is the fallback copy sent when the Supabase Storage',
    'upload is unavailable. Keep it with the event records.',
  ];
  return {
    subject: `SOLIWAYS backup ${date}`,
    html: htmlShell(lines),
    text: lines.join('\n'),
  };
}

export async function sendEmail({ to, subject, html, text, attachments }, deps) {
  if (!deps?.resendApiKey) {
    const err = new Error('RESEND_API_KEY not configured');
    err.code = 'email_config';
    throw err;
  }
  const fetchImpl = deps.fetchImpl ?? fetch;
  const payload = { from: deps.emailFrom, to: [to], subject, html, text };
  if (attachments?.length) {
    payload.attachments = attachments.map((a) => ({
      filename: a.filename,
      content: Buffer.isBuffer(a.content) ? a.content.toString('base64') : a.content,
      ...(a.content_type ? { content_type: a.content_type } : {}),
    }));
  }
  const timeoutMs = deps.resendTimeoutMs ?? RESEND_TIMEOUT_MS;
  const res = await fetchImpl(RESEND_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${deps.resendApiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
    // Bound the call: a hung connection throws (AbortError) and the
    // outbox retry path applies, instead of wedging past the claim
    // lease and risking a duplicate send.
    ...(typeof AbortSignal?.timeout === 'function'
      ? { signal: AbortSignal.timeout(timeoutMs) }
      : {}),
  });
  if (!res.ok) {
    const err = new Error(`Resend send failed: HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  try {
    return await res.json();
  } catch {
    return {};
  }
}

// last_error (migration 006) keeps the most recent failure reason on
// the row so reminder-day failures are diagnosable from the database,
// not just counted. Truncated: error bodies can be long.
function truncateError(err) {
  return String(err?.message ?? err ?? 'unknown error').slice(0, 500);
}

function nextUtcDay005(now) {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5),
  ).toISOString();
}

async function retryOrFail(db, deps, row, err) {
  const lastError = truncateError(err);
  const now = deps.now ? deps.now() : new Date();
  if (err?.status === 429) {
    // Resend daily-cap rejection (free tier: 100/day). This is a
    // quota wall, not a bad message: reschedule to just after the
    // next UTC midnight WITHOUT consuming an attempt, so capped
    // confirmations queue across days (spec D10) instead of burning
    // all 5 attempts against the cap on opening afternoon.
    await db.markEmail(row.id, {
      status: 'pending',
      attempts: row.attempts ?? 0,
      next_attempt_at: nextUtcDay005(now),
      last_error: lastError,
    });
    return 'retried';
  }
  const attempts = (row.attempts ?? 0) + 1;
  if (attempts >= MAX_ATTEMPTS) {
    // A backup payload is the full registrations CSV: once the row is
    // permanently failed it will never be delivered, so clear the PII
    // instead of retaining it in the outbox indefinitely.
    await db.markEmail(row.id, {
      status: 'failed',
      attempts,
      last_error: lastError,
      ...(row.kind === 'backup' ? { payload: {} } : {}),
    });
    return 'failed';
  }
  const backoffMinutes = Math.min(2 ** attempts, MAX_BACKOFF_MINUTES);
  await db.markEmail(row.id, {
    status: 'pending',
    attempts,
    next_attempt_at: new Date(now.getTime() + backoffMinutes * 60 * 1000).toISOString(),
    last_error: lastError,
  });
  return 'retried';
}

async function processBackupRow(db, deps, row, summary) {
  // Nightly backup fallback (Task 10): no registration, no manage token —
  // the payload carries the CSV itself, base64-encoded. A malformed
  // payload can never succeed by retrying, so it fails outright; a send
  // failure throws and the caller's retry/backoff applies.
  const filename = typeof row.payload?.filename === 'string' ? row.payload.filename : '';
  const csvBase64 = typeof row.payload?.csv_base64 === 'string' ? row.payload.csv_base64 : '';
  const canonical = csvBase64 !== '' && Buffer.from(csvBase64, 'base64').toString('base64') === csvBase64;
  if (!filename || !canonical) {
    await db.markEmail(row.id, {
      status: 'failed',
      attempts: (row.attempts ?? 0) + 1,
      last_error: 'malformed backup payload',
      payload: {},
    });
    summary.failed += 1;
    return;
  }
  const date =
    typeof row.payload?.date === 'string'
      ? row.payload.date
      : (filename.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ??
        (deps.now ? deps.now() : new Date()).toISOString().slice(0, 10));
  const email = renderBackupEmail({ date, filename });
  await sendEmail(
    {
      to: row.to_email || deps.backupEmail || 'soli-ways@soli-ways.online',
      ...email,
      attachments: [{ filename, content: csvBase64, content_type: 'text/csv' }],
    },
    deps,
  );
  const now = deps.now ? deps.now() : new Date();
  // The payload is the full registrations CSV: once delivered it has no
  // further use, so clear it instead of retaining attendee PII in the
  // outbox row indefinitely.
  await db.markEmail(row.id, {
    status: 'sent',
    sent_at: now.toISOString(),
    last_error: null,
    payload: {},
  });
  summary.sent += 1;
}

async function processAnnouncementRow(db, deps, row, summary) {
  // Opening announcement to a notify-me address: no registration, no
  // QR, no manage token — just the localized template to to_email.
  const to = typeof row.to_email === 'string' ? row.to_email.trim() : '';
  if (!to) {
    await db.markEmail(row.id, {
      status: 'failed',
      attempts: (row.attempts ?? 0) + 1,
      last_error: 'missing recipient',
    });
    summary.failed += 1;
    return;
  }
  const email = renderAnnouncementEmail({ locale: row.payload?.locale });
  await sendEmail({ to, ...email }, deps);
  const now = deps.now ? deps.now() : new Date();
  await db.markEmail(row.id, { status: 'sent', sent_at: now.toISOString(), last_error: null });
  summary.sent += 1;
}

async function processRow(db, deps, row, summary) {
  if (!SENDABLE_KINDS.has(row.kind)) {
    // Kinds this build cannot render can never succeed by retrying:
    // fail them outright.
    await db.markEmail(row.id, {
      status: 'failed',
      attempts: (row.attempts ?? 0) + 1,
      last_error: `unknown email kind: ${row.kind}`,
    });
    summary.failed += 1;
    return;
  }

  if (row.kind === 'backup') {
    await processBackupRow(db, deps, row, summary);
    return;
  }

  if (row.kind === 'announcement') {
    await processAnnouncementRow(db, deps, row, summary);
    return;
  }

  const registration = row.registration_id
    ? await db.findRegistrationById(row.registration_id)
    : null;
  if (!registration) {
    await db.markEmail(row.id, {
      status: 'failed',
      attempts: (row.attempts ?? 0) + 1,
      last_error: 'registration not found',
    });
    summary.failed += 1;
    return;
  }
  if (registration.status !== 'active') {
    // Nothing to confirm for a cancelled registration; a cancellation
    // email is out of scope. Mark skipped (not sent — nothing was sent)
    // so the row leaves the queue.
    await db.markEmail(row.id, { status: 'skipped' });
    summary.skipped += 1;
    return;
  }
  if (row.kind === 'reminder' && registration.is_test) {
    // Test registrations do get confirmations (test mode rehearses the
    // real flow), but the 10 April reminder batch is for real
    // attendees only; test rows are purged before opening anyway.
    await db.markEmail(row.id, { status: 'skipped' });
    summary.skipped += 1;
    return;
  }
  const attendee = await db.findAttendeeById(registration.attendee_id);
  if (!attendee) {
    await db.markEmail(row.id, {
      status: 'failed',
      attempts: (row.attempts ?? 0) + 1,
      last_error: 'attendee not found',
    });
    summary.failed += 1;
    return;
  }

  const locale = normalizeLocale(row.payload?.locale ?? attendee.locale);
  const manage = issueManageToken();
  const manageUrl = manageUrlFor(locale, manage.token);

  let email;
  let attachments;
  if (row.kind === 'confirmation' || row.kind === 'reminder') {
    const [days, choices, workshops] = await Promise.all([
      db.listRegistrationDays(registration.id),
      db.listWorkshopChoices(registration.id),
      db.listWorkshops(),
    ]);
    const byId = new Map(workshops.map((w) => [w.id, w]));
    const resolved = choices
      .map((c) => {
        const w = byId.get(c.workshop_id);
        return w ? { slot: c.slot, title_fr: w.title_fr, title_en: w.title_en } : null;
      })
      .filter(Boolean);
    const checkinUrl = buildCheckinUrl(
      registration.reference,
      signQrToken(registration.reference, deps.qrSecret),
    );
    const render = row.kind === 'reminder' ? renderReminderEmail : renderConfirmationEmail;
    email = render({
      attendee,
      registration,
      days,
      workshops: resolved,
      locale,
      manageUrl,
      checkinUrl,
    });
    attachments = [
      { filename: 'qr.png', content: await qrPngBuffer(checkinUrl), content_type: 'image/png' },
    ];
  } else {
    email = renderManageLinkEmail({ attendee, registration, locale, manageUrl });
  }

  await sendEmail({ to: attendee.email, ...email, attachments }, deps);

  // Resend accepted the message: now persist the hash of the token that
  // was just emailed. If this write fails, the emailed link would be
  // dead, so treat the row as retryable — the next send issues a fresh
  // token and a working link.
  try {
    await db.updateRegistration(registration.id, {
      manage_token_hash: manage.hash,
      manage_token_expires_at: MANAGE_TOKEN_EXPIRES_AT,
    });
  } catch (err) {
    console.error(`manage token persist failed after send: ${err.message}`);
    summary[await retryOrFail(db, deps, row, err)] += 1;
    return;
  }

  const now = deps.now ? deps.now() : new Date();
  await db.markEmail(row.id, { status: 'sent', sent_at: now.toISOString(), last_error: null });
  summary.sent += 1;
}

// One drain round. The elapsed-time budget bounds how long a round
// may run: once spent, no NEW row is claimed (a row mid-send always
// completes), so a 200-row batch cannot run into the function
// timeout mid-claim. deps.nowMs is the monotonic clock seam (tests
// stub it); production uses Date.now.
export async function processOutbox(db, deps = {}, limit = 20, { budgetMs = 8000 } = {}) {
  const summary = { sent: 0, failed: 0, skipped: 0, retried: 0 };
  if (!db) return summary;
  const clockMs = deps.nowMs ?? (() => Date.now());
  const startedAt = clockMs();
  const rows = await db.pendingEmails(limit);
  for (const row of rows) {
    if (clockMs() - startedAt >= budgetMs) break;
    // Claim before sending: concurrent processors (inline fires racing the
    // cron, or two registrations in the same second) all fetch the same
    // due rows, but only the claim winner sends. Losers skip the row.
    let claimed;
    try {
      const now = deps.now ? deps.now() : new Date();
      claimed = await db.claimEmail(row.id, now.toISOString());
    } catch (err) {
      console.error(`outbox claim failed for row ${row.id}: ${err.message}`);
      continue;
    }
    if (!claimed) continue;
    try {
      await processRow(db, deps, row, summary);
    } catch (err) {
      console.error(`outbox row ${row.id} (${row.kind}) failed: ${err.message}`);
      try {
        summary[await retryOrFail(db, deps, row, err)] += 1;
      } catch (markErr) {
        console.error(`outbox retry marking failed: ${markErr.message}`);
      }
    }
  }
  return summary;
}

// Multi-round drain for the cron, batch sends, and the admin
// process-outbox button: keep running rounds while the previous one
// made progress (processed any row — sent, retried, failed, or
// skipped), up to maxRounds, under
// one overall time budget (sized to fit the function's maxDuration
// with headroom). Each round re-checks the remaining budget. This
// is what lets a 200-row reminder backlog drain in one invocation
// instead of 20 rows per day via cron.
export async function drainOutbox(
  db,
  deps = {},
  { limit = 100, maxRounds = 10, totalBudgetMs = 50_000 } = {},
) {
  const total = { sent: 0, failed: 0, skipped: 0, retried: 0 };
  if (!db) return total;
  const clockMs = deps.nowMs ?? (() => Date.now());
  const startedAt = clockMs();
  for (let round = 0; round < maxRounds; round += 1) {
    const remainingMs = totalBudgetMs - (clockMs() - startedAt);
    if (remainingMs <= 0) break;
    const summary = await processOutbox(db, deps, limit, { budgetMs: remainingMs });
    for (const key of Object.keys(total)) total[key] += summary[key] ?? 0;
    // Any processed row is progress: a round of only skips/failures
    // still shrank the due backlog, so keep draining. Termination
    // comes from an empty round, the round cap, or the budget.
    const progressed = summary.sent + summary.retried + summary.failed + summary.skipped;
    if (progressed <= 0) break;
  }
  return total;
}
