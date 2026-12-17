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
// One transient exception (2026-12-16): a manage-save confirmation carries
// the token the attendee just authenticated with, so the send reuses it
// instead of rotating the link out from under the active page; the sender
// verifies it against the stored hash and clears it from the payload when
// the row is sent or permanently failed.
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
import { issueManageToken, hashManageToken, signQrToken } from './tokens.js';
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

// Branded HTML shell (organizer design, 2026-12-16, from the sponsor
// email template): navy #010415 header/footer, lime #c6f21a accents,
// white 600px container on a light page. Table layout + inline styles
// for mail-client compatibility; all interpolated content is escaped
// by the builders below.
const NAVY = '#010415';
const LIME = '#c6f21a';
const LOGO_URL = 'https://www.soli-ways.online/assets/img/logo-wordmark-dark.png';

function p(html, style = '') {
  return `<p style="margin:0 0 14px;${style}">${html}</p>`;
}

function infoBox(innerHtml) {
  return `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;"><tr><td style="background:#f4f8e6;border-left:4px solid ${LIME};padding:14px 16px;border-radius:6px;">${innerHtml}</td></tr></table>`;
}

function ctaButton(url, label) {
  return `<table cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;"><tr><td align="center" bgcolor="${LIME}" style="border-radius:10px;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;color:${NAVY};font-size:15px;text-decoration:none;font-weight:bold;">${escapeHtml(label)}</a></td></tr></table>`;
}

function qrBlock(locale) {
  const alt = locale === 'en' ? 'Your SOLIWAYS 2027 entry QR code' : 'Votre QR code d\'entrée SOLIWAYS 2027';
  return `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 14px;"><tr><td align="center" style="background:#ffffff;border:1px solid #e5e7eb;border-radius:10px;padding:16px;"><img src="cid:qr" alt="${escapeHtml(alt)}" width="220" height="220" style="display:block;border:0;outline:none;text-decoration:none;width:220px;height:220px;" /></td></tr></table>`;
}

// Hackathon team line (team registration, 2026-12-16): shown in the
// program box and the plain text when the registration belongs to a
// team. `team` is { name, isLeader }; the name is attendee-provided,
// so the HTML form escapes it like every interpolated value.
function teamLine(team, locale) {
  if (!team) return null;
  return locale === 'en'
    ? `Team: ${team.name} (${team.isLeader ? 'team leader' : 'member'})`
    : `Équipe : ${team.name} (${team.isLeader ? "chef d'équipe" : 'membre'})`;
}

function programBox({ locale, reference, sortedDays, orderedWorkshops, team }) {
  const en = locale === 'en';
  const dayItems = sortedDays
    .map((day) => `<div style="margin:2px 0;">📅 ${escapeHtml(dayLabel(day, locale))}</div>`)
    .join('');
  const workshopItems = orderedWorkshops
    .map((w) => `<div style="margin:2px 0;">🎓 ${escapeHtml(SLOT_LABELS[w.slot]?.[locale] ?? w.slot)} : ${escapeHtml(en ? w.title_en : w.title_fr)}</div>`)
    .join('');
  // Built from teamLine so the HTML and plain-text copies share one
  // set of label literals; only the attendee-provided name is
  // escaped, the surrounding copy is literal, like the rest of the box.
  const teamHtml = team
    ? `<div style="margin-top:10px;">👥 ${teamLine({ name: escapeHtml(team.name), isLeader: team.isLeader }, locale)}</div>`
    : '';
  return infoBox(
    `<div style="font-size:13px;color:#6b7280;letter-spacing:1px;">${en ? 'REFERENCE' : 'RÉFÉRENCE'}</div>` +
    `<div style="font-size:20px;font-weight:700;color:${NAVY};margin:2px 0 10px;">${escapeHtml(reference)}</div>` +
    `<strong style="color:${NAVY};">${en ? 'Your days' : 'Vos jours'}</strong>${dayItems}` +
    (orderedWorkshops.length ? `<div style="margin-top:10px;"><strong style="color:${NAVY};">${en ? 'Your workshops (Wednesday 14 April)' : 'Vos ateliers (mercredi 14 avril)'}</strong>${workshopItems}</div>` : '') +
    teamHtml +
    `<div style="margin-top:10px;">📍 ${en ? 'Venue: SOLICODE, Tangier' : 'Lieu : SOLICODE, Tanger'}</div>`,
  );
}

function htmlShell({ locale, title, preheader, bodyHtml }) {
  const en = locale === 'en';
  const tagline = en ? 'Learn. Exchange. Succeed.' : 'Apprendre. Échanger. Réussir.';
  return `<!doctype html>
<html lang="${en ? 'en' : 'fr'}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="x-apple-disable-message-reformatting" />
<title>${escapeHtml(title)}</title>
<style>
@media only screen and (max-width: 620px) { .container { width:100% !important; } .content { padding:18px !important; } }
</style>
</head>
<body style="margin:0;padding:0;background:#eef1f6;font-family:Arial,Helvetica,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(preheader)}</div>
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef1f6;padding:18px 0;">
<tr><td align="center">
<table class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;border-radius:14px;overflow:hidden;max-width:600px;width:600px;box-shadow:0 6px 18px rgba(1,4,21,0.12);">
<tr><td style="background:${NAVY};padding:20px 18px 6px;" align="center"><img src="${LOGO_URL}" alt="SOLIWAYS — The Way to Success" width="240" height="52" style="display:block;border:0;outline:none;text-decoration:none;width:240px;height:52px;" /></td></tr>
<tr><td align="center" style="background:${NAVY};padding:6px 18px 18px;border-bottom:3px solid ${LIME};"><div style="color:#ffffff;font-size:16px;font-weight:700;letter-spacing:1px;">${escapeHtml(title)}</div><div style="color:${LIME};font-size:12px;margin-top:4px;letter-spacing:1px;">${tagline}</div></td></tr>
<tr><td class="content" style="padding:26px;color:#111827;font-size:15px;line-height:24px;">
${bodyHtml}
</td></tr>
<tr><td align="center" style="background:${NAVY};padding:16px 18px;font-size:12px;line-height:18px;color:#cbd5e1;">© <span style="font-weight:700;color:#ffffff;">SOLI<span style="color:${LIME};">WAYS</span> 2027</span> • The Way to Success<br /><span style="color:${LIME};letter-spacing:1px;">${tagline}</span><br /><a href="mailto:soli-ways@soli-ways.online" style="color:#cbd5e1;text-decoration:underline;">soli-ways@soli-ways.online</a> • <a href="https://www.soli-ways.online/" style="color:#cbd5e1;text-decoration:underline;">www.soli-ways.online</a></td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

export function renderConfirmationEmail({
  attendee,
  registration,
  days = [],
  workshops = [],
  team = null,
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
    const teamTextEn = teamLine(team, 'en');
    if (teamTextEn) lines.push('', teamTextEn);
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
      html: htmlShell({
        locale: 'en',
        title: 'SOLIWAYS 2027 • Registration confirmed',
        preheader: `Your SOLIWAYS 2027 registration ${registration.reference} is confirmed — your entry QR code is inside.`,
        bodyHtml:
          p(`Hello ${escapeHtml(name)},`) +
          p('Your registration for <strong>SOLIWAYS 2027</strong> is confirmed. 🎉') +
          programBox({ locale: 'en', reference: registration.reference, sortedDays, orderedWorkshops, team }) +
          (hasDay1 ? p('✨ Official opening: <strong>Tuesday 13 April 2027 at 14:00 GMT</strong>.') : '') +
          p('<strong>Your entry QR code</strong> — show it at the entrance and our team will scan it:') +
          qrBlock('en') +
          p('The QR code is also attached to this email (qr.png). Lost it? Get a fresh copy from the resend section of the <a href="https://www.soli-ways.online/en/registration" style="color:#010415;">registration page</a>.', 'font-size:13px;color:#6b7280;') +
          ctaButton(manageUrl, 'Manage my registration') +
          p('Change your days/workshops or cancel until <strong>11 April 2027 at 23:59 GMT</strong>.', 'font-size:13px;color:#6b7280;') +
          p('See you at SOLIWAYS 2027!', 'margin:0;'),
      }),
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
  const teamTextFr = teamLine(team, 'fr');
  if (teamTextFr) lines.push('', teamTextFr);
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
    html: htmlShell({
      locale: 'fr',
      title: 'SOLIWAYS 2027 • Inscription confirmée',
      preheader: `Votre inscription SOLIWAYS 2027 ${registration.reference} est confirmée — votre QR code d'entrée est dans cet e-mail.`,
      bodyHtml:
        p(`Bonjour ${escapeHtml(name)},`) +
        p('Votre inscription à <strong>SOLIWAYS 2027</strong> est confirmée. 🎉') +
        programBox({ locale: 'fr', reference: registration.reference, sortedDays, orderedWorkshops, team }) +
        (hasDay1 ? p('✨ Ouverture officielle : <strong>mardi 13 avril 2027 à 14:00 GMT</strong>.') : '') +
        p('<strong>Votre QR code d\'entrée</strong> — présentez-le à l\'entrée, notre équipe le scannera :') +
        qrBlock('fr') +
        p('Le QR code est aussi en pièce jointe (qr.png). QR perdu ? Recevez-en un nouvel exemplaire depuis la section de renvoi de la <a href="https://www.soli-ways.online/inscription" style="color:#010415;">page d\'inscription</a>.', 'font-size:13px;color:#6b7280;') +
        ctaButton(manageUrl, 'Gérer mon inscription') +
        p('Modifiez vos jours/ateliers ou annulez jusqu\'au <strong>11 avril 2027 à 23:59 GMT</strong>.', 'font-size:13px;color:#6b7280;') +
        p('À bientôt à SOLIWAYS 2027 !', 'margin:0;'),
    }),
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
  team = null,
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
    const teamTextEn = teamLine(team, 'en');
    if (teamTextEn) lines.push('', teamTextEn);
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
      html: htmlShell({
        locale: 'en',
        title: 'SOLIWAYS 2027 • Your entry badge',
        preheader: 'SOLIWAYS 2027 is almost here — your entry QR code is inside.',
        bodyHtml:
          p(`Hello ${escapeHtml(name)},`) +
          p('<strong>SOLIWAYS 2027</strong> is almost here — here is your entry badge. ✨') +
          programBox({ locale: 'en', reference: registration.reference, sortedDays, orderedWorkshops, team }) +
          p('Official opening: <strong>Tuesday 13 April 2027 at 14:00 GMT</strong>.') +
          p('<strong>Your entry QR code</strong> — show it at the entrance and our team will scan it:') +
          qrBlock('en') +
          p('The QR code is also attached to this email (qr.png). Lost it? Get a fresh copy from the resend section of the <a href="https://www.soli-ways.online/en/registration" style="color:#010415;">registration page</a>.', 'font-size:13px;color:#6b7280;') +
          ctaButton(manageUrl, 'Manage my registration') +
          p('Changes are possible until <strong>11 April 2027 at 23:59 GMT</strong>. After that, changes happen at the door with our team.', 'font-size:13px;color:#6b7280;') +
          p('See you at SOLIWAYS 2027!', 'margin:0;'),
      }),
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
  const teamTextFr = teamLine(team, 'fr');
  if (teamTextFr) lines.push('', teamTextFr);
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
    html: htmlShell({
      locale: 'fr',
      title: "SOLIWAYS 2027 • Votre badge d'entrée",
      preheader: "SOLIWAYS 2027 approche — votre QR code d'entrée est dans cet e-mail.",
      bodyHtml:
        p(`Bonjour ${escapeHtml(name)},`) +
        p('<strong>SOLIWAYS 2027</strong> approche — voici votre badge d\'entrée. ✨') +
        programBox({ locale: 'fr', reference: registration.reference, sortedDays, orderedWorkshops, team }) +
        p('Ouverture officielle : <strong>mardi 13 avril 2027 à 14:00 GMT</strong>.') +
        p('<strong>Votre QR code d\'entrée</strong> — présentez-le à l\'entrée, notre équipe le scannera :') +
        qrBlock('fr') +
        p('Le QR code est aussi en pièce jointe (qr.png). QR perdu ? Recevez-en un nouvel exemplaire depuis la section de renvoi de la <a href="https://www.soli-ways.online/inscription" style="color:#010415;">page d\'inscription</a>.', 'font-size:13px;color:#6b7280;') +
        ctaButton(manageUrl, 'Gérer mon inscription') +
        p('Modifications possibles jusqu\'au <strong>11 avril 2027 à 23:59 GMT</strong>. Après cette date, les changements se font à l\'entrée avec notre équipe.', 'font-size:13px;color:#6b7280;') +
        p('À bientôt à SOLIWAYS 2027 !', 'margin:0;'),
    }),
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
      html: htmlShell({
        locale: 'en',
        title: 'SOLIWAYS 2027 • Registration is open',
        preheader: 'Registration for SOLIWAYS 2027 (13–16 April 2027, SOLICODE Tangier) is now open.',
        bodyHtml:
          p('Hello,') +
          p('Registration for <strong>SOLIWAYS 2027</strong> is now open! 🎉') +
          infoBox('<div style="margin:2px 0;">📅 <strong>13–16 April 2027</strong></div><div style="margin:2px 0;">📍 SOLICODE, Tangier</div><div style="margin:2px 0;">🎓 Workshops, jobs &amp; internships forum, meetups, talks and a web hackathon</div>') +
          p('Choose your days and your Day 2 workshop preferences — your QR badge arrives by email.') +
          ctaButton('https://www.soli-ways.online/en/registration', 'Register now') +
          p('No price has been published. You can change your days or workshops until <strong>11 April 2027 at 23:59 GMT</strong>.', 'font-size:13px;color:#6b7280;') +
          p('See you at SOLIWAYS 2027!', 'margin:0;'),
      }),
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
    html: htmlShell({
      locale: 'fr',
      title: 'SOLIWAYS 2027 • Inscriptions ouvertes',
      preheader: 'Les inscriptions à SOLIWAYS 2027 (13–16 avril 2027, SOLICODE Tanger) sont ouvertes.',
      bodyHtml:
        p('Bonjour,') +
        p('Les inscriptions à <strong>SOLIWAYS 2027</strong> sont ouvertes ! 🎉') +
        infoBox('<div style="margin:2px 0;">📅 <strong>13–16 avril 2027</strong></div><div style="margin:2px 0;">📍 SOLICODE, Tanger</div><div style="margin:2px 0;">🎓 Ateliers, forum emploi et stages, meetups, conférences et hackathon web</div>') +
        p('Choisissez vos journées et vos préférences d\'ateliers du Jour 2 — votre badge QR arrive par e-mail.') +
        ctaButton('https://www.soli-ways.online/inscription', "Je m'inscris") +
        p('Aucun tarif n\'a été publié. Vous pouvez modifier vos journées ou vos ateliers jusqu\'au <strong>11 avril 2027 à 23:59 GMT</strong>.', 'font-size:13px;color:#6b7280;') +
        p('À bientôt à SOLIWAYS 2027 !', 'margin:0;'),
    }),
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
      html: htmlShell({
        locale: 'en',
        title: 'SOLIWAYS 2027 • Manage your registration',
        preheader: `Manage your SOLIWAYS 2027 registration ${registration.reference}.`,
        bodyHtml:
          p(`Hello ${escapeHtml(name)},`) +
          p(`Here is the link to manage your SOLIWAYS 2027 registration (reference <strong>${escapeHtml(registration.reference)}</strong>):`) +
          ctaButton(manageUrl, 'Manage my registration') +
          p('Changes are possible until <strong>11 April 2027 at 23:59 GMT</strong>.', 'font-size:13px;color:#6b7280;') +
          p('If you did not request this email, you can ignore it.', 'font-size:13px;color:#6b7280;margin:0;'),
      }),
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
    html: htmlShell({
      locale: 'fr',
      title: 'SOLIWAYS 2027 • Gérer votre inscription',
      preheader: `Gérez votre inscription SOLIWAYS 2027 ${registration.reference}.`,
      bodyHtml:
        p(`Bonjour ${escapeHtml(name)},`) +
        p(`Voici le lien pour gérer votre inscription à SOLIWAYS 2027 (référence <strong>${escapeHtml(registration.reference)}</strong>) :`) +
        ctaButton(manageUrl, 'Gérer mon inscription') +
        p('Modifications possibles jusqu\'au <strong>11 avril 2027 à 23:59 GMT</strong>.', 'font-size:13px;color:#6b7280;') +
        p("Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.", 'font-size:13px;color:#6b7280;margin:0;'),
    }),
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
    html: htmlShell({
      locale: 'en',
      title: 'SOLIWAYS 2027 • Registration backup',
      preheader: `Nightly registration backup for ${date}.`,
      bodyHtml:
        p(`Nightly SOLIWAYS 2027 registration backup for <strong>${escapeHtml(date)}</strong>.`) +
        p(`The attached file (<strong>${escapeHtml(filename)}</strong>) is the full registrations export: active and cancelled registrations, test rows excluded.`) +
        p('This email is the fallback copy sent when the Supabase Storage upload is unavailable. Keep it with the event records.', 'margin:0;'),
    }),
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
      ...(a.content_id ? { content_id: a.content_id } : {}),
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
      // A manage-save confirmation may carry the raw manage token
      // (transient keep-alive exception): a 429 reschedule can park
      // the row for days under a sustained quota wall, so the bearer
      // secret must not rest in the payload (audit M5). Dropping it
      // makes the next send rotate normally — the attendee's current
      // link dies only when that replacement actually sends.
      ...(row.payload?.manage_token ? { payload: payloadWithoutManageToken(row) } : {}),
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
      ...(row.kind === 'backup'
        ? { payload: {} }
        : row.payload?.manage_token
          ? { payload: payloadWithoutManageToken(row) }
          : {}),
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

// A manage-save confirmation payload transiently carries the raw
// manage token (see handlers/manage.js); once the row leaves the
// queue the secret must not linger in the outbox.
function payloadWithoutManageToken(row) {
  const payload = { ...(row.payload ?? {}) };
  delete payload.manage_token;
  return payload;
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
    await db.markEmail(row.id, {
      status: 'skipped',
      ...(row.payload?.manage_token ? { payload: payloadWithoutManageToken(row) } : {}),
    });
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
      ...(row.payload?.manage_token ? { payload: payloadWithoutManageToken(row) } : {}),
    });
    summary.failed += 1;
    return;
  }

  const locale = normalizeLocale(row.payload?.locale ?? attendee.locale);
  // Manage-save confirmations carry the token the attendee just used:
  // reuse it (after verifying it still matches the stored hash) so
  // sending this email does not invalidate the link in active use.
  // Anything else — no payload token, or a stale one — rotates as
  // before (issue-at-send).
  const keptToken =
    typeof row.payload?.manage_token === 'string' &&
    row.payload.manage_token !== '' &&
    hashManageToken(row.payload.manage_token) === registration.manage_token_hash
      ? row.payload.manage_token
      : null;
  const manage = keptToken ? null : issueManageToken();
  const manageUrl = manageUrlFor(locale, keptToken ?? manage.token);

  let email;
  let attachments;
  if (row.kind === 'confirmation' || row.kind === 'reminder') {
    const [days, choices, workshops, teamRow] = await Promise.all([
      db.listRegistrationDays(registration.id),
      db.listWorkshopChoices(registration.id),
      db.listWorkshops(),
      // Hackathon team line: load the team when the registration has
      // one. A missing row (the FK is on delete set null, so this is
      // only a race) degrades to no line instead of failing the send.
      registration.team_id ? db.findTeamById(registration.team_id) : Promise.resolve(null),
    ]);
    const team = teamRow
      ? { name: teamRow.name, isLeader: registration.is_team_leader === true }
      : null;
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
      team,
      locale,
      manageUrl,
      checkinUrl,
    });
    const qrPng = await qrPngBuffer(checkinUrl);
    attachments = [
      // Inline copy for the HTML body (cid:qr) plus a regular
      // attachment: mail clients hide inline parts from the
      // attachment list, and the copy promises both.
      { filename: 'qr.png', content: qrPng, content_type: 'image/png', content_id: 'qr' },
      { filename: 'qr.png', content: qrPng, content_type: 'image/png' },
    ];
  } else {
    email = renderManageLinkEmail({ attendee, registration, locale, manageUrl });
  }

  await sendEmail({ to: attendee.email, ...email, attachments }, deps);

  // Resend accepted the message: now persist the hash of the token that
  // was just emailed. If this write fails, the emailed link would be
  // dead, so treat the row as retryable — the next send issues a fresh
  // token and a working link. A kept token needs no persist: its hash
  // is already stored (that is how it was verified above).
  if (manage) {
    try {
      await db.updateRegistration(registration.id, {
        manage_token_hash: manage.hash,
        // Dual-token window (audit H6): the replaced hash becomes
        // prev, so the previously emailed link keeps working until
        // the replacement is first used (then it promotes).
        manage_token_prev_hash: registration.manage_token_hash ?? null,
        manage_token_expires_at: MANAGE_TOKEN_EXPIRES_AT,
      });
    } catch (err) {
      console.error(`manage token persist failed after send: ${err.message}`);
      summary[await retryOrFail(db, deps, row, err)] += 1;
      return;
    }
  }

  const now = deps.now ? deps.now() : new Date();
  await db.markEmail(row.id, {
    status: 'sent',
    sent_at: now.toISOString(),
    last_error: null,
    ...(row.payload?.manage_token ? { payload: payloadWithoutManageToken(row) } : {}),
  });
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
