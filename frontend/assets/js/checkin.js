// SOLIWAYS 2027 staff check-in page logic (French door UI).
//
// Pure helpers at the top are unit-tested (tests/pages.test.js); the
// DOM section only runs in a browser. API contract (delivered):
//   GET  /api/staff/list        -> {staff:[{id,name}]}
//   POST /api/staff/login       -> 200 {staff} + cookie | 401 | 423 | 429
//   GET  /api/staff/me          -> {staff} | 401
//   POST /api/staff/logout      -> 200
//   POST /api/checkin/scan      -> 200 outcome {result, registration_id, ...}
//   POST /api/checkin/manual    -> 200 outcome | 404
//   POST /api/checkin/reentry   -> 200 {result:'reentry_recorded', reentries} | 409
//   GET  /api/checkin/search    -> {results:[...]}
//   POST /api/checkin/walkin    -> 201 {result:'registered', reference, checkin[, team]}
//                                  200 {result:'already_registered', reference, checkin}
//                                  422 {errors:[{field,code}]}
//   GET  /api/availability      -> {registration_open, workshops:[...]}
// ?day=YYYY-MM-DD is honored by the API for admin sessions only
// (rehearsals); this page only sends it for admins.
(function () {
  'use strict';

  // --- pure helpers (unit-tested) ---

  var EVENT_DAYS = ['2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16'];
  var WORKSHOP_DAY = '2027-04-14';
  var HACKATHON_DAY = '2027-04-16';
  var PROFILES = ['student', 'developer', 'designer', 'startup', 'other'];
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var DAY_LABELS = {
    '2027-04-13': 'Jour 1 — mardi 13 avril',
    '2027-04-14': 'Jour 2 — mercredi 14 avril',
    '2027-04-15': 'Jour 3 — jeudi 15 avril',
    '2027-04-16': 'Jour 4 — vendredi 16 avril',
  };

  function trimOrEmpty(v) {
    return typeof v === 'string' ? v.trim() : '';
  }

  function dayLabel(day) {
    return DAY_LABELS[day] || day;
  }

  // The QR encodes the full check-in URL; the API wants the bare
  // "<reference>.<qr_token>" payload. Accept both (camera reads the
  // URL, staff may paste either form).
  function extractScanT(raw) {
    if (typeof raw !== 'string') return '';
    var text = raw.trim();
    if (!text) return '';
    var marker = 't=';
    var idx = text.indexOf(marker);
    if (idx !== -1 && /^https?:\/\//i.test(text)) {
      var rest = text.slice(idx + marker.length);
      var end = rest.search(/[&#\s]/);
      var t = end === -1 ? rest : rest.slice(0, end);
      try {
        return decodeURIComponent(t);
      } catch (e) {
        return t;
      }
    }
    if (/^[A-Za-z0-9-]+\.[A-Za-z0-9_-]+$/.test(text)) return text;
    return '';
  }

  // What a decoded string means depends on where it came from. The
  // camera sees every QR in frame (posters, other events' codes,
  // partial misreads): anything that does not extract to a t is
  // ignored silently — no panel, no beep, no debounce state. A
  // t-shaped payload still goes to the API, whose debounced
  // "invalid" is the correct door answer. The paste path is a
  // deliberate staff action, so unparseable input there renders the
  // invalid panel.
  function scanSourceAction(raw, source) {
    var t = extractScanT(raw);
    if (t) return { kind: 'scan', t: t };
    return source === 'camera' ? { kind: 'ignore' } : { kind: 'invalid' };
  }

  // Door debounce: the same QR held in front of the camera decodes
  // many times per second. Ignore an identical code for 3s, and any
  // code while a scan request is in flight.
  function shouldAcceptScan(state, t, nowMs) {
    if (!t) return false;
    if (state.inFlight) return false;
    if (t === state.lastT && nowMs - state.lastAt < 3000) return false;
    return true;
  }

  // Event time is UTC (Morocco is GMT year-round), so UTC HH:MM is
  // the wall-clock time at the door.
  function formatTime(iso) {
    if (typeof iso !== 'string') return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var hh = String(d.getUTCHours()).padStart(2, '0');
    var mm = String(d.getUTCMinutes()).padStart(2, '0');
    return hh + ':' + mm;
  }

  function loginErrorMessage(status, body) {
    if (status === 401) return 'PIN incorrect. Vérifiez le code et réessayez.';
    if (status === 423) {
      var until = formatTime(body && body.locked_until);
      return until
        ? 'Compte verrouillé après 5 échecs. Réessayez après ' + until + '.'
        : 'Compte verrouillé après 5 échecs. Réessayez dans 15 minutes.';
    }
    if (status === 429) return 'Trop de tentatives. Attendez quelques minutes puis réessayez.';
    return 'La connexion a échoué. Vérifiez le réseau puis réessayez.';
  }

  function daysLine(days) {
    if (!days || !days.length) return '';
    return 'Journées : ' + days.map(dayLabel).join(' · ');
  }

  var MONTHS_FR = [
    'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
    'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
  ];

  // "2 avril 2027" in event time (UTC, Morocco is GMT year-round).
  function formatDateFr(iso) {
    if (typeof iso !== 'string') return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getUTCDate() + ' ' + MONTHS_FR[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
  }

  // Avatar initials for search rows and roster cards.
  function initials(name) {
    var parts = trimOrEmpty(name).split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    var first = parts[0].charAt(0).toUpperCase();
    var second = parts.length > 1 ? parts[1].charAt(0).toUpperCase() : '';
    return first + second;
  }

  // Team line shared by outcome cards and search rows. Null when the
  // registration has no team (or the team row is gone).
  function teamLine(team) {
    if (!team || !team.name) return null;
    return 'Équipe ' + team.name + (team.is_leader ? ' · chef d’équipe' : ' · membre');
  }

  // Door day heading: the rehearsal override wins, then today when
  // it is an event day, else the generic title.
  function doorDayTitle(dayOverride, todayIso) {
    if (dayOverride) return dayLabel(dayOverride);
    if (EVENT_DAYS.indexOf(todayIso) !== -1) return dayLabel(todayIso);
    return 'Contrôle d’entrée';
  }

  // Maps a door outcome to its display model. Every outcome renders
  // through this so scan, manual, and walk-in answers look identical.
  // `kind` drives the outcome card; `tone`/`showReentry` are kept
  // for the existing panel classes and wiring.
  function resultView(outcome) {
    var o = outcome && typeof outcome === 'object' ? outcome : { result: 'invalid' };
    var name = (o.attendee && o.attendee.name) || '';
    var view = {
      kind: 'invalid',
      tone: 'invalid',
      title: 'Code invalide',
      name: name,
      lines: ['Ce code n’est pas reconnu. Vérifiez le QR code ou recherchez le participant par son nom.'],
      teamLine: null,
      actions: ['next'],
      showReentry: false,
      isTest: o.is_test === true,
      registrationId: o.registration_id || null,
    };
    if (o.result === 'loading') {
      view.kind = 'loading';
      view.tone = 'loading';
      view.title = 'Vérification…';
      view.name = '';
      view.lines = [];
      view.actions = [];
      view.isTest = false;
      return view;
    }
    view.teamLine = teamLine(o.team);
    if (o.result === 'welcome') {
      view.kind = 'welcome';
      view.tone = 'welcome';
      view.title = 'Bienvenue !';
      view.lines = [daysLine(o.days)].filter(Boolean);
      if (o.today_workshops) {
        view.lines.push(
          'Atelier du matin : ' + (o.today_workshops.am ? o.today_workshops.am.title_fr : 'sans préférence'),
        );
        view.lines.push(
          'Atelier de l’après-midi : ' + (o.today_workshops.pm ? o.today_workshops.pm.title_fr : 'sans préférence'),
        );
      }
    } else if (o.result === 'already_in') {
      view.kind = 'already_in';
      view.tone = 'already';
      view.title = 'Déjà entré';
      view.showReentry = true;
      view.actions = ['refuse', 'reentry'];
      view.lines = [
        'Première entrée à ' + formatTime(o.first_entry_at) + '.',
        'Réentrées enregistrées : ' + (o.reentries || 0) + '.',
      ];
    } else if (o.result === 'wrong_day') {
      view.kind = 'wrong_day';
      view.tone = 'wrong';
      view.title = 'Pas inscrit pour aujourd’hui';
      view.actions = ['close', 'walkin'];
      view.lines = [daysLine(o.days) || 'Aucune journée réservée.'];
    } else if (o.result === 'cancelled') {
      view.kind = 'cancelled';
      view.tone = 'cancelled';
      view.title = 'Inscription annulée';
      view.lines = ['Ce QR code ne donne pas accès à l’événement.'];
      var cancelledOn = formatDateFr(o.cancelled_at);
      if (cancelledOn) view.lines.push('Annulée le ' + cancelledOn + '.');
    }
    if (o.reference && view.kind !== 'invalid') {
      view.lines.push('Référence ' + o.reference);
    }
    return view;
  }

  // One walk-in result line per person. Labels are the spec's door
  // mapping (resolution 3): door e-mails are confirmations, so no
  // "lien envoyé" wording anywhere. `context` carries what the
  // response alone cannot say: the leader's name and whether a team
  // was submitted (a team-less already_registered answer to a team
  // submission means the leader already belongs to a team).
  function walkinPersonLine(name, status, checkin) {
    var result = checkin ? checkin.result : null;
    if (result === 'cancelled') return { name: name, label: 'Inscription annulée', tone: 'bad' };
    if (status === 'already_registered') {
      if (result === 'welcome') return { name: name, label: 'Déjà inscrit — entré ✓', tone: 'ok' };
      if (result === 'already_in') {
        return { name: name, label: 'Déjà entré à ' + formatTime(checkin.first_entry_at), tone: 'warn' };
      }
      return { name: name, label: 'Déjà inscrit — pas aujourd’hui', tone: 'warn' };
    }
    if (result === 'welcome') return { name: name, label: 'Entré ✓', tone: 'ok' };
    if (result === 'already_in') {
      return { name: name, label: 'Déjà entré à ' + formatTime(checkin.first_entry_at), tone: 'warn' };
    }
    return { name: name, label: 'Inscrit — pas d’entrée aujourd’hui', tone: 'warn' };
  }

  function walkinResultLines(response, context) {
    var body = response && typeof response === 'object' ? response : {};
    var ctx = context || {};
    if (body.team && body.team.members) {
      return body.team.members.map(function (member) {
        return walkinPersonLine(member.name, member.status, member.checkin);
      });
    }
    if (ctx.teamSubmitted && body.result === 'already_registered') {
      return [
        { name: ctx.leaderName || '', label: 'Déjà inscrit — équipe existante', tone: 'warn' },
        {
          name: '',
          label: 'Équipe existante : admettez les coéquipiers présents via la recherche.',
          tone: 'neutral',
        },
      ];
    }
    return [walkinPersonLine(ctx.leaderName || '', body.result, body.checkin)];
  }

  // The confirmation e-mail promise under a walk-in result. The
  // door only sends confirmations: a duplicate member who already
  // belongs to another team receives NO e-mail from this walk-in
  // (their manage link is never sent at the door), while new and
  // attached people do. The note therefore promises "chaque
  // personne" only when every person was newly registered.
  function walkinMailNote(body) {
    var b = body && typeof body === 'object' ? body : {};
    if (b.result !== 'registered') return null;
    var members = b.team && Array.isArray(b.team.members) ? b.team.members : null;
    var hasDuplicate =
      !!members &&
      members.some(function (m) {
        return m && m.status === 'already_registered';
      });
    return hasDuplicate
      ? 'Confirmation et QR code envoyés par e-mail aux personnes nouvellement inscrites ou rattachées à l’équipe.'
      : 'Confirmation et QR code envoyés par e-mail à chaque personne.';
  }

  // Title of the no-entry walk-in card (registered for other days,
  // no check-in today). A leader who was already registered — solo
  // duplicate, or a teamless duplicate attached to the new team —
  // reads "Déjà inscrit", matching their per-person line.
  function walkinNoEntryTitle(body) {
    var b = body && typeof body === 'object' ? body : {};
    if (b.result === 'already_registered') return 'Déjà inscrit';
    var members = b.team && Array.isArray(b.team.members) ? b.team.members : null;
    if (members && members[0] && members[0].status === 'already_registered') return 'Déjà inscrit';
    return 'Inscription créée';
  }

  function sortedDays(days) {
    var valid = [];
    (days || []).forEach(function (d) {
      if (EVENT_DAYS.indexOf(d) !== -1 && valid.indexOf(d) === -1) valid.push(d);
    });
    return valid.sort();
  }

  // Walk-in payload: same contract as the public register payload
  // minus the honeypot (the walk-in handler forces it empty).
  // opts.workshopsReady === false omits the workshop keys so a failed
  // availability load never invents "no preference" server-side.
  function buildWalkinPayload(values, opts) {
    var days = sortedDays(values.days);
    var day2 = days.indexOf(WORKSHOP_DAY) !== -1;
    var payload = {
      first_name: trimOrEmpty(values.first_name),
      last_name: trimOrEmpty(values.last_name),
      email: trimOrEmpty(values.email).toLowerCase(),
      phone: trimOrEmpty(values.phone),
      city: trimOrEmpty(values.city),
      profile: trimOrEmpty(values.profile),
      organization: trimOrEmpty(values.organization) || null,
      days: days,
      workshop_am: day2 ? trimOrEmpty(values.workshop_am) || null : null,
      workshop_pm: day2 ? trimOrEmpty(values.workshop_pm) || null : null,
      consent: values.consent === true,
      locale: 'fr',
    };
    if (opts && opts.workshopsReady === false) {
      delete payload.workshop_am;
      delete payload.workshop_pm;
    }
    // Hackathon team (Day 4): leader + members, same shape as the
    // public register payload. Only sent with Day 4 — the server
    // rejects a team without it.
    if (days.indexOf(HACKATHON_DAY) !== -1 && values.team) {
      var size = values.team.size === 3 ? 3 : 2;
      payload.team = {
        name: trimOrEmpty(values.team.name),
        members: (values.team.members || []).slice(0, size - 1).map(function (m) {
          return {
            first_name: trimOrEmpty(m.first_name),
            last_name: trimOrEmpty(m.last_name),
            email: trimOrEmpty(m.email).toLowerCase(),
            phone: trimOrEmpty(m.phone),
            city: trimOrEmpty(m.city),
            profile: trimOrEmpty(m.profile),
            organization: trimOrEmpty(m.organization) || null,
          };
        }),
      };
    }
    return payload;
  }

  // Mirrors validateRegistration's codes for the walk-in fields.
  // The same per-person rules apply to the leader and each team
  // member (the walk-in payload shares the public validation).
  function validateWalkinPerson(errors, person, prefix) {
    function required(field, max) {
      var v = trimOrEmpty(person[field]);
      if (!v) errors.push({ field: prefix + field, code: field + '_required' });
      else if (v.length > max) errors.push({ field: prefix + field, code: field + '_too_long' });
    }
    required('first_name', 100);
    required('last_name', 100);
    var email = trimOrEmpty(person.email);
    if (!email) errors.push({ field: prefix + 'email', code: 'email_required' });
    else if (email.length > 254 || !EMAIL_RE.test(email)) {
      errors.push({ field: prefix + 'email', code: 'email_invalid' });
    }
    var phone = trimOrEmpty(person.phone);
    if (!phone) errors.push({ field: prefix + 'phone', code: 'phone_required' });
    else if (!/^\d{8,15}$/.test(phone.replace(/[\s+\-().]/g, ''))) {
      errors.push({ field: prefix + 'phone', code: 'phone_invalid' });
    }
    required('city', 100);
    var profile = trimOrEmpty(person.profile);
    if (!profile) errors.push({ field: prefix + 'profile', code: 'profile_required' });
    else if (PROFILES.indexOf(profile) === -1) {
      errors.push({ field: prefix + 'profile', code: 'profile_invalid' });
    }
    if (trimOrEmpty(person.organization).length > 200) {
      errors.push({ field: prefix + 'organization', code: 'organization_too_long' });
    }
    return email ? email.toLowerCase() : null;
  }

  function validateWalkin(values) {
    var errors = [];
    var leaderEmail = validateWalkinPerson(errors, values, '');
    var days = sortedDays(values.days);
    if (days.length === 0) {
      errors.push({ field: 'days', code: 'days_required' });
    }
    if (days.indexOf(HACKATHON_DAY) !== -1) {
      var team = values.team;
      if (!team) {
        errors.push({ field: 'team', code: 'team_required' });
      } else {
        var name = trimOrEmpty(team.name);
        if (!name || name.length < 2 || name.length > 60) {
          errors.push({ field: 'team.name', code: 'team_name_invalid' });
        }
        var size = team.size === 3 ? 3 : 2;
        var members = (team.members || []).slice(0, size - 1);
        if (members.length !== size - 1) {
          errors.push({ field: 'team.members', code: 'team_size_invalid' });
        }
        var seen = {};
        if (leaderEmail) seen[leaderEmail] = true;
        members.forEach(function (member, i) {
          var prefix = 'team.members[' + i + '].';
          var email = validateWalkinPerson(errors, member, prefix);
          if (email) {
            if (seen[email]) {
              errors.push({ field: prefix + 'email', code: 'member_email_duplicate' });
            } else {
              seen[email] = true;
            }
          }
        });
      }
    }
    if (values.consent !== true) {
      errors.push({ field: 'consent', code: 'consent_required' });
    }
    return errors;
  }

  var WALKIN_ERRORS = {
    first_name_required: 'Le prénom est requis.',
    first_name_too_long: 'Le prénom est trop long (100 caractères maximum).',
    last_name_required: 'Le nom est requis.',
    last_name_too_long: 'Le nom est trop long (100 caractères maximum).',
    email_required: 'L’adresse e-mail est requise.',
    email_invalid: 'Cette adresse e-mail ne semble pas valide.',
    phone_required: 'Le numéro de téléphone / WhatsApp est requis.',
    phone_invalid: 'Ce numéro ne semble pas valide : 8 à 15 chiffres, indicatif pays accepté (par exemple +212…).',
    city_required: 'La ville est requise.',
    city_too_long: 'La ville est trop longue (100 caractères maximum).',
    profile_required: 'Choisissez le profil.',
    profile_invalid: 'Choisissez un profil dans la liste.',
    organization_invalid: 'L’organisation saisie n’est pas valide.',
    organization_too_long: 'L’organisation est trop longue (200 caractères maximum).',
    days_required: 'Choisissez au moins une journée.',
    day_invalid: 'Une des journées choisies n’est pas valide.',
    consent_required: 'Cochez la case de consentement (accord oral du participant).',
    workshop_slot_limit: 'Choisissez au plus un atelier par demi-journée.',
    workshop_not_found: 'Un des ateliers choisis n’existe plus : rechargez la page.',
    workshop_slot_mismatch: 'Un atelier ne correspond pas à sa demi-journée : rechargez la page.',
    workshop_without_day2: 'Les ateliers concernent le Jour 2 : cochez aussi le mercredi 14 avril.',
    workshops_invalid: 'Les choix d’ateliers ne sont pas valides : rechargez la page.',
    team_required: 'Le Jour 4 est le hackathon : inscrivez une équipe de 2 à 3 personnes.',
    team_invalid: 'Les informations de l’équipe ne sont pas valides.',
    team_without_day4: 'L’équipe concerne le Jour 4 : cochez aussi le vendredi 16 avril.',
    team_name_invalid: 'Le nom de l’équipe doit contenir entre 2 et 60 caractères.',
    team_size_invalid: 'Une équipe compte 2 ou 3 personnes (chef d’équipe inclus).',
    member_email_duplicate: 'Cette adresse e-mail est déjà utilisée dans cette inscription.',
  };

  // Door workshop count label: singular for exactly 1.
  function walkinCountText(count) {
    return count === 1 ? '1 inscrit' : count + ' inscrits';
  }

  var helpers = {
    EVENT_DAYS: EVENT_DAYS,
    WORKSHOP_DAY: WORKSHOP_DAY,
    DAY_LABELS: DAY_LABELS,
    dayLabel: dayLabel,
    extractScanT: extractScanT,
    scanSourceAction: scanSourceAction,
    shouldAcceptScan: shouldAcceptScan,
    formatTime: formatTime,
    formatDateFr: formatDateFr,
    initials: initials,
    teamLine: teamLine,
    doorDayTitle: doorDayTitle,
    loginErrorMessage: loginErrorMessage,
    resultView: resultView,
    walkinResultLines: walkinResultLines,
    walkinMailNote: walkinMailNote,
    walkinNoEntryTitle: walkinNoEntryTitle,
    walkinCountText: walkinCountText,
    buildWalkinPayload: buildWalkinPayload,
    validateWalkin: validateWalkin,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = helpers;
  }
  if (typeof window !== 'undefined') {
    window.SWCheckin = helpers;
  }
  if (typeof document === 'undefined') return;

  // --- DOM section ---

  function $(id) {
    return document.getElementById(id);
  }
  function show(el) {
    if (el) el.hidden = false;
  }
  function hide(el) {
    if (el) el.hidden = true;
  }

  var loginView = $('login-view');
  if (!loginView) return;

  var state = {
    staff: null,
    hadSession: false,
    dayOverride: '',
    scan: { lastT: '', lastAt: 0, inFlight: false },
    currentRegistrationId: null,
    workshopsReady: false,
    workshopsLoading: false,
    staffListFailed: false,
    soundOn: true,
  };
  try {
    state.soundOn = window.localStorage.getItem('sw-checkin-sound') !== 'off';
  } catch (e) {
    state.soundOn = true;
  }

  // --- API plumbing ---

  function ApiError(status, body) {
    this.status = status;
    this.body = body || {};
  }

  function api(path, opts) {
    var options = opts || {};
    return fetch(path, {
      method: options.method || 'GET',
      // x-sw-client marks first-party staff calls; the server
      // rejects staff POSTs without it (CSRF defense, audit M3).
      headers: options.body
        ? { 'content-type': 'application/json', 'x-sw-client': '1' }
        : { 'x-sw-client': '1' },
      body: options.body ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin',
    }).then(
      function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (body) {
            if (res.status === 401 && state.hadSession) {
              sessionExpired();
            }
            if (!res.ok) throw new ApiError(res.status, body);
            return body;
          });
      },
      function () {
        throw new ApiError(0, { error: 'network' });
      },
    );
  }

  function dayParam() {
    return state.dayOverride ? '?day=' + encodeURIComponent(state.dayOverride) : '';
  }

  // Event time is UTC, so the UTC date is the door's "today".
  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function effectiveDay() {
    return state.dayOverride || todayIso();
  }

  // Day heading + rehearsal chip: the chip is visible whenever a
  // ?day= override is active, naming the simulated day.
  function updateDoorDay() {
    $('door-day-title').textContent = doorDayTitle(state.dayOverride, todayIso());
    var chipEl = $('rehearsal-chip');
    if (state.dayOverride) {
      chipEl.textContent = 'Répétition · ' + dayLabel(state.dayOverride);
      show(chipEl);
    } else {
      chipEl.textContent = '';
      hide(chipEl);
    }
  }

  function sessionExpired() {
    state.staff = null;
    state.hadSession = false;
    stopCamera();
    showLogin('Session expirée. Reconnectez-vous pour continuer.');
  }

  // --- sound (best-effort; never blocks the door flow) ---

  var audioCtx = null;
  function beep(kind) {
    if (!state.soundOn) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var notes =
        kind === 'success'
          ? [
              [880, 0],
              [1318, 0.12],
            ]
          : kind === 'warn'
            ? [
                [659, 0],
                [659, 0.15],
              ]
            : [[196, 0]];
      notes.forEach(function (pair) {
        var osc = audioCtx.createOscillator();
        var gain = audioCtx.createGain();
        osc.frequency.value = pair[0];
        osc.type = 'sine';
        var start = audioCtx.currentTime + pair[1];
        gain.gain.setValueAtTime(0.15, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(start);
        osc.stop(start + 0.2);
      });
    } catch (e) {
      /* sound is decoration */
    }
  }

  // --- login ---

  function showLogin(message) {
    hide($('main-view'));
    hide($('staff-chip'));
    hide($('logout-btn'));
    show(loginView);
    var err = $('login-error');
    if (message) {
      err.textContent = message;
      show(err);
    } else {
      err.textContent = '';
      hide(err);
    }
  }

  function loadStaffList() {
    return api('/api/staff/list')
      .then(function (body) {
        var picker = $('staff-picker');
        picker.innerHTML = '';
        // The public staff list carries id + name only (audit M7):
        // names only in the picker, no role labels.
        (body.staff || []).forEach(function (s) {
          var opt = document.createElement('option');
          opt.value = s.id;
          opt.textContent = s.name;
          picker.appendChild(opt);
        });
        if (!picker.options.length) {
          var opt = document.createElement('option');
          opt.value = '';
          opt.textContent = 'Aucun membre du staff configuré';
          picker.appendChild(opt);
        }
      })
      .catch(function () {
        state.staffListFailed = true;
        // /api/staff/me races this fetch: never bounce an
        // established session back to the login view because the
        // picker list failed to load.
        if (!state.staff) {
          showLogin('Impossible de charger la liste du staff. Vérifiez le réseau puis rechargez la page.');
        }
      });
  }

  function doLogin() {
    var staffId = $('staff-picker').value;
    var pin = $('pin-input').value;
    var btn = $('login-btn');
    btn.disabled = true;
    hide($('login-error'));
    api('/api/staff/login', { method: 'POST', body: { staff_id: staffId, pin: pin } })
      .then(function (body) {
        $('pin-input').value = '';
        showMain(body.staff);
      })
      .catch(function (err) {
        $('pin-input').value = '';
        var el = $('login-error');
        el.textContent =
          err.status === 0
            ? 'La connexion a échoué. Vérifiez le réseau puis réessayez.'
            : loginErrorMessage(err.status, err.body);
        show(el);
      })
      .then(function () {
        btn.disabled = false;
      });
  }

  function showMain(staff) {
    state.staff = staff;
    state.hadSession = true;
    hide(loginView);
    show($('main-view'));
    show($('staff-chip'));
    show($('logout-btn'));
    $('staff-chip').textContent =
      staff.name + (staff.role === 'admin' ? ' (admin)' : ' (accueil)');
    if (staff.role === 'admin') {
      show($('day-override-wrap'));
    } else {
      hide($('day-override-wrap'));
      state.dayOverride = '';
    }
    updateDoorDay();
    startCamera();
    loadWalkinWorkshops();
  }

  function doLogout() {
    api('/api/staff/logout', { method: 'POST' }).catch(function () {});
    state.staff = null;
    state.hadSession = false;
    stopCamera();
    showLogin('');
  }

  // --- result panel ---

  var OUTCOME_ICONS = {
    welcome: '✓',
    already_in: '!',
    wrong_day: '✕',
    cancelled: '✕',
    invalid: '?',
    loading: '',
    network: '!',
  };
  var NEXT_LABELS = {
    welcome: 'Entrée enregistrée — suivant',
    cancelled: 'Compris — suivant',
    invalid: 'Compris — suivant',
    close: 'Fermer',
  };

  function renderOutcome(outcome) {
    var view = resultView(outcome);
    state.currentRegistrationId = view.registrationId;
    var panel = $('result-panel');
    panel.className = 'result tone-' + view.tone + ' kind-' + view.kind;
    $('result-icon').textContent = OUTCOME_ICONS[view.kind] || '';
    $('result-title').textContent = view.title;
    $('result-name').textContent = view.name;
    var teamEl = $('result-team');
    if (view.teamLine) {
      teamEl.textContent = view.teamLine;
      show(teamEl);
    } else {
      teamEl.textContent = '';
      hide(teamEl);
    }
    var list = $('result-lines');
    list.innerHTML = '';
    view.lines.forEach(function (line, index) {
      var li = document.createElement('li');
      li.textContent = line;
      if (view.kind === 'already_in' && index === 1) li.setAttribute('data-line', 'reentries');
      list.appendChild(li);
    });
    if (view.isTest) show($('result-test-badge'));
    else hide($('result-test-badge'));
    renderResultActions(view);
    show(panel);
    if (view.kind !== 'loading') {
      beep(view.tone === 'welcome' ? 'success' : view.tone === 'already' ? 'warn' : 'fail');
    }
    if (panel.scrollIntoView) panel.scrollIntoView({ block: 'nearest' });
    return view;
  }

  // Action buttons follow the outcome's action list: next/close
  // dismiss back to the scanner, refuse dismisses an already_in,
  // reentry records the return, walkin opens the on-site form.
  function renderResultActions(view) {
    var next = $('result-next-btn');
    var refuse = $('result-refuse-btn');
    var walkin = $('result-walkin-btn');
    var reentry = $('reentry-btn');
    hide(next);
    hide(refuse);
    hide(walkin);
    hide(reentry);
    view.actions.forEach(function (action) {
      if (action === 'next' || action === 'close') {
        next.textContent = NEXT_LABELS[action === 'close' ? 'close' : view.kind] || NEXT_LABELS.invalid;
        show(next);
      } else if (action === 'refuse') {
        show(refuse);
      } else if (action === 'walkin') {
        show(walkin);
      } else if (action === 'reentry' && view.registrationId) {
        show(reentry);
      }
    });
  }

  function renderLoading() {
    renderOutcome({ result: 'loading' });
  }

  function dismissResult() {
    hide($('result-panel'));
    var wrap = $('camera-wrap');
    if (wrap && wrap.focus) wrap.focus();
  }

  function renderNoticePanel(title, line) {
    var panel = $('result-panel');
    panel.className = 'result tone-network kind-network';
    $('result-icon').textContent = OUTCOME_ICONS.network;
    $('result-title').textContent = title;
    $('result-name').textContent = '';
    $('result-team').textContent = '';
    hide($('result-team'));
    var list = $('result-lines');
    list.innerHTML = '';
    var li = document.createElement('li');
    li.textContent = line;
    list.appendChild(li);
    hide($('result-test-badge'));
    renderResultActions({ kind: 'invalid', actions: ['next'], registrationId: null });
    show(panel);
    beep('fail');
  }

  function renderNetworkError() {
    renderNoticePanel(
      'Réseau indisponible',
      'La demande n’a pas abouti. Vérifiez la connexion puis scannez à nouveau.',
    );
  }

  // The row staff acted on changed under them (purged between
  // search and tap, no entry to re-enter): that is not a network
  // failure, so say so and point back at the search.
  function renderStaleError(title, line) {
    renderNoticePanel(title, line);
  }

  function isNetworkFailure(err) {
    return err.status === 0 || err.status >= 500;
  }

  // --- scanning ---

  function handleScanText(raw, source) {
    var action = scanSourceAction(raw, source);
    if (action.kind === 'ignore') return Promise.resolve();
    if (action.kind === 'invalid') {
      renderOutcome({ result: 'invalid' });
      return Promise.resolve();
    }
    var t = action.t;
    if (!shouldAcceptScan(state.scan, t, Date.now())) return Promise.resolve();
    state.scan.lastT = t;
    state.scan.lastAt = Date.now();
    state.scan.inFlight = true;
    renderLoading();
    return api('/api/checkin/scan' + dayParam(), { method: 'POST', body: { t: t } })
      .then(function (outcome) {
        renderOutcome(outcome);
        refreshSearchMarkers();
      })
      .catch(function (err) {
        if (err.status === 401) return; // sessionExpired already shown
        if (isNetworkFailure(err)) renderNetworkError();
        else {
          renderStaleError(
            'Demande refusée',
            'Le scan n’a pas été accepté. Recherchez le participant par son nom.',
          );
        }
      })
      .then(function () {
        state.scan.inFlight = false;
      });
  }

  // Camera decodes enter here: foreign QRs are ignored silently,
  // and nothing scans while the scan section is hidden (walk-in
  // form open) even if a stray loop tick slips through.
  function handleCameraDecode(raw) {
    if ($('scan-section').hidden) return Promise.resolve();
    return handleScanText(raw, 'camera');
  }

  var cameraStream = null;
  var cameraLoop = null;
  var barcodeDetector = null;
  var jsQrReady = null;
  // Bumped on every start/stop so an async getUserMedia (or jsQR
  // load) that resolves after logout, session expiry, or opening
  // the walk-in form can tell it is stale and shut itself down.
  var cameraGeneration = 0;
  var cameraStarting = false;

  function setCameraStatus(text) {
    $('camera-status').textContent = text;
  }

  function loadJsQr() {
    if (window.jsQR) return Promise.resolve(window.jsQR);
    if (!jsQrReady) {
      jsQrReady = new Promise(function (resolve, reject) {
        var script = document.createElement('script');
        script.src = '/assets/js/vendor/jsQR.js';
        script.onload = function () {
          resolve(window.jsQR);
        };
        script.onerror = reject;
        document.head.appendChild(script);
      });
    }
    return jsQrReady;
  }

  function cameraUnavailable(message) {
    setCameraStatus(message);
    show($('camera-btn'));
  }

  function startCamera() {
    if (cameraStream || cameraStarting) return;
    if ($('scan-section').hidden) return; // walk-in open: stay off
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cameraUnavailable(
        'Caméra non disponible sur cet appareil. Utilisez la recherche manuelle ci-dessous.',
      );
      return;
    }
    cameraStarting = true;
    var generation = ++cameraGeneration;
    setCameraStatus('Activation de la caméra…');
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(function (stream) {
        cameraStarting = false;
        if (generation !== cameraGeneration || !state.staff || $('scan-section').hidden) {
          // Stale: logged out, expired, or walk-in opened while the
          // permission prompt was up. Never start loops.
          stream.getTracks().forEach(function (track) {
            track.stop();
          });
          return;
        }
        cameraStream = stream;
        var video = $('camera-video');
        video.srcObject = stream;
        var play = video.play();
        if (play && play.catch) play.catch(function () {});
        hide($('camera-btn'));
        setCameraStatus('Caméra active : présentez le QR code du participant.');
        if ('BarcodeDetector' in window) {
          try {
            barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
          } catch (e) {
            barcodeDetector = null;
          }
        }
        if (barcodeDetector) {
          runBarcodeLoop(generation);
        } else {
          loadJsQr()
            .then(function (jsQR) {
              if (generation !== cameraGeneration || !cameraStream) return;
              runJsQrLoop(jsQR, generation);
            })
            .catch(function () {
              if (generation !== cameraGeneration) return;
              cameraUnavailable(
                'Le décodeur QR n’a pas pu être chargé. Utilisez la recherche manuelle ci-dessous.',
              );
            });
        }
      })
      .catch(function () {
        cameraStarting = false;
        if (generation !== cameraGeneration) return;
        cameraUnavailable(
          'Accès à la caméra refusé ou indisponible. Autorisez la caméra dans le navigateur, ou utilisez la recherche manuelle ci-dessous.',
        );
      });
  }

  function stopCamera() {
    cameraGeneration += 1;
    cameraStarting = false;
    if (cameraLoop) {
      cancelAnimationFrame(cameraLoop);
      cameraLoop = null;
    }
    if (cameraStream) {
      cameraStream.getTracks().forEach(function (track) {
        track.stop();
      });
      cameraStream = null;
    }
    var video = $('camera-video');
    if (video) video.srcObject = null;
  }

  function runBarcodeLoop(generation) {
    var video = $('camera-video');
    var lastDetectAt = 0;
    var detecting = false;
    var tick = function (now) {
      if (!cameraStream || generation !== cameraGeneration) return;
      // ~150 ms between detect() calls, never overlapping: the
      // door phone runs this loop all day.
      if (
        video.readyState >= 2 &&
        !state.scan.inFlight &&
        !detecting &&
        now - lastDetectAt >= 150
      ) {
        detecting = true;
        lastDetectAt = now;
        barcodeDetector
          .detect(video)
          .then(function (codes) {
            if (codes && codes.length) handleCameraDecode(codes[0].rawValue);
          })
          .catch(function () {})
          .then(function () {
            detecting = false;
          });
      }
      cameraLoop = requestAnimationFrame(tick);
    };
    cameraLoop = requestAnimationFrame(tick);
  }

  function runJsQrLoop(jsQR, generation) {
    var video = $('camera-video');
    var canvas = $('camera-canvas');
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    var lastFrame = 0;
    var tick = function (now) {
      if (!cameraStream || generation !== cameraGeneration) return;
      if (video.readyState >= 2 && now - lastFrame > 120 && !state.scan.inFlight) {
        lastFrame = now;
        try {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          var image = ctx.getImageData(0, 0, canvas.width, canvas.height);
          var code = jsQR(image.data, image.width, image.height);
          if (code && code.data) handleCameraDecode(code.data);
        } catch (e) {
          /* frame not ready yet */
        }
      }
      cameraLoop = requestAnimationFrame(tick);
    };
    cameraLoop = requestAnimationFrame(tick);
  }

  // --- manual search ---

  var searchTimer = null;
  var lastSearchQuery = '';

  function renderSearchResults(results) {
    var list = $('search-results');
    list.innerHTML = '';
    if (!results.length) {
      var empty = document.createElement('li');
      empty.className = 'search-empty';
      empty.textContent = 'Aucun participant trouvé pour cette recherche.';
      list.appendChild(empty);
      return;
    }
    results.forEach(function (r) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-result';
      var avatar = document.createElement('span');
      avatar.className = 'avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = initials(r.name);
      btn.appendChild(avatar);
      var main = document.createElement('span');
      main.className = 'search-main';
      var title = document.createElement('strong');
      title.textContent = r.name;
      main.appendChild(title);
      var meta = document.createElement('span');
      meta.className = 'search-meta';
      meta.textContent = r.email + ' · ' + (r.days || []).map(dayLabel).join(', ');
      main.appendChild(meta);
      var chips = document.createElement('span');
      chips.className = 'chips';
      chips.appendChild(chip(r.reference, 'ref-chip'));
      var team = teamLine(r.team);
      if (team) chips.appendChild(chip(team, 'chip-team'));
      if (r.status === 'cancelled') chips.appendChild(chip('Annulé', 'chip-cancelled'));
      else chips.appendChild(chip('Actif', 'chip-active'));
      if (r.checked_in_today) chips.appendChild(chip('Déjà entré', 'chip-entered'));
      if (r.is_test) chips.appendChild(chip('TEST', 'chip-test'));
      main.appendChild(chips);
      btn.appendChild(main);
      btn.addEventListener('click', function () {
        manualCheckin(r.registration_id, btn);
      });
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  function chip(text, cls) {
    var el = document.createElement('span');
    el.className = 'chip ' + cls;
    el.textContent = text;
    return el;
  }

  var searchSeq = 0;

  function runSearch(q) {
    lastSearchQuery = q;
    var seq = ++searchSeq;
    if (q.trim().length < 3) {
      $('search-results').innerHTML = '';
      return Promise.resolve();
    }
    var sep = state.dayOverride ? '&' : '?';
    var url =
      '/api/checkin/search?q=' +
      encodeURIComponent(q) +
      (state.dayOverride ? sep + 'day=' + encodeURIComponent(state.dayOverride) : '');
    var loadingList = $('search-results');
    loadingList.innerHTML = '';
    var loadingLi = document.createElement('li');
    loadingLi.className = 'search-empty';
    loadingLi.textContent = 'Recherche…';
    loadingList.appendChild(loadingLi);
    return api(url)
      .then(function (body) {
        if (seq !== searchSeq) return; // a newer query superseded this one
        renderSearchResults(body.results || []);
      })
      .catch(function (err) {
        if (seq !== searchSeq) return;
        if (err.status === 401) return;
        var list = $('search-results');
        list.innerHTML = '';
        var li = document.createElement('li');
        li.className = 'search-empty';
        li.textContent =
          err.status === 429
            ? 'Trop de recherches: patientez quelques minutes puis réessayez.'
            : 'Recherche impossible (réseau). Réessayez.';
        list.appendChild(li);
      });
  }

  // After a successful entry, refresh the visible search markers so
  // "Déjà entré" appears without staff retyping the query.
  function refreshSearchMarkers() {
    if (lastSearchQuery && lastSearchQuery.trim().length >= 3) runSearch(lastSearchQuery);
  }

  function manualCheckin(registrationId, btn) {
    if (btn) btn.disabled = true;
    renderLoading();
    api('/api/checkin/manual' + dayParam(), {
      method: 'POST',
      body: { registration_id: registrationId },
    })
      .then(function (outcome) {
        renderOutcome(outcome);
        refreshSearchMarkers();
      })
      .catch(function (err) {
        if (err.status === 401) return;
        if (err.status === 404) {
          renderStaleError(
            'Participant introuvable',
            'Cette inscription n’existe plus (peut-être purgée). Recherchez à nouveau.',
          );
        } else if (isNetworkFailure(err)) {
          renderNetworkError();
        } else {
          renderStaleError(
            'Demande refusée',
            'L’entrée n’a pas été enregistrée. Recherchez à nouveau puis réessayez.',
          );
        }
      })
      .then(function () {
        if (btn) btn.disabled = false;
      });
  }

  function doReentry() {
    if (!state.currentRegistrationId) return;
    var btn = $('reentry-btn');
    btn.disabled = true;
    api('/api/checkin/reentry' + dayParam(), {
      method: 'POST',
      body: { registration_id: state.currentRegistrationId },
    })
      .then(function (body) {
        var item = $('result-lines').querySelector('[data-line="reentries"]');
        if (item) {
          item.textContent = 'Réentrées enregistrées : ' + body.reentries + '.';
        }
        beep('warn');
      })
      .catch(function (err) {
        if (err.status === 401) return;
        if (err.status === 409 && err.body.error === 'cancelled') {
          renderOutcome({ result: 'cancelled', registration_id: state.currentRegistrationId });
          return;
        }
        if (err.status === 409 || err.status === 404) {
          renderStaleError(
            'Entrée introuvable',
            'Aucune entrée enregistrée aujourd’hui pour ce participant. Recherchez à nouveau puis touchez son nom.',
          );
          return;
        }
        if (isNetworkFailure(err)) renderNetworkError();
        else {
          renderStaleError(
            'Demande refusée',
            'La réentrée n’a pas été enregistrée. Recherchez à nouveau puis réessayez.',
          );
        }
      })
      .then(function () {
        btn.disabled = false;
      });
  }

  // --- walk-in ---

  function renderWalkinWorkshops(workshops) {
    ['am', 'pm'].forEach(function (slot) {
      var box = $('wi-workshop-' + slot + '-options');
      box.innerHTML = '';
      var noneLabel = document.createElement('label');
      noneLabel.className = 'choice';
      var none = document.createElement('input');
      none.type = 'radio';
      none.name = 'wi-workshop_' + slot;
      none.value = '';
      none.checked = true;
      noneLabel.appendChild(none);
      noneLabel.appendChild(document.createTextNode(' Sans préférence'));
      box.appendChild(noneLabel);
      workshops
        .filter(function (w) {
          return w.slot === slot;
        })
        .forEach(function (w) {
          var label = document.createElement('label');
          label.className = 'choice';
          var input = document.createElement('input');
          input.type = 'radio';
          input.name = 'wi-workshop_' + slot;
          input.value = w.id;
          label.appendChild(input);
          label.appendChild(document.createTextNode(' ' + w.title_fr + ' '));
          var count = document.createElement('span');
          count.className = 'count';
          count.textContent = '(' + walkinCountText(w.count || 0) + ')';
          label.appendChild(count);
          box.appendChild(label);
        });
    });
    state.workshopsReady = true;
    syncWalkinWorkshops();
  }

  function loadWalkinWorkshops() {
    if (state.workshopsReady || state.workshopsLoading) return;
    state.workshopsLoading = true;
    api('/api/availability')
      .then(function (body) {
        state.workshopsLoading = false;
        renderWalkinWorkshops(body.workshops || []);
      })
      .catch(function () {
        // Not latched: reopening the walk-in form retries the load.
        state.workshopsLoading = false;
        ['am', 'pm'].forEach(function (slot) {
          $('wi-workshop-' + slot + '-options').innerHTML =
            '<p class="hint">Liste des ateliers indisponible : l’inscription se fera sans préférence d’atelier.</p>';
        });
      });
  }

  function walkinDay2Checked() {
    var el = $('wi-day-2027-04-14');
    return !!(el && el.checked);
  }

  function syncWalkinWorkshops() {
    var fieldset = $('wi-workshops-fieldset');
    var enabled = walkinDay2Checked();
    // Pickers exist only while Day 2 is chosen (hidden, not dimmed);
    // disabled stays as a belt-and-braces guard for stray submits.
    fieldset.disabled = !enabled;
    if (enabled) show(fieldset);
    else hide(fieldset);
    if (!enabled) {
      fieldset.querySelectorAll('input[type="radio"]').forEach(function (radio) {
        radio.checked = radio.value === '';
      });
    }
  }

  function walkinValues() {
    var days = [];
    document.querySelectorAll('input[name="wi-days[]"]').forEach(function (el) {
      if (el.checked) days.push(el.value);
    });
    function pick(slot) {
      var checked = document.querySelector('input[name="wi-workshop_' + slot + '"]:checked');
      return checked ? checked.value : '';
    }
    function memberValues(i) {
      return {
        first_name: $('wi-m' + i + '-first_name').value,
        last_name: $('wi-m' + i + '-last_name').value,
        email: $('wi-m' + i + '-email').value,
        phone: $('wi-m' + i + '-phone').value,
        city: $('wi-m' + i + '-city').value,
        profile: $('wi-m' + i + '-profile').value,
        organization: $('wi-m' + i + '-organization').value,
      };
    }
    return {
      first_name: $('wi-first_name').value,
      last_name: $('wi-last_name').value,
      email: $('wi-email').value,
      phone: $('wi-phone').value,
      city: $('wi-city').value,
      profile: $('wi-profile').value,
      organization: $('wi-organization').value,
      days: days,
      workshop_am: pick('am'),
      workshop_pm: pick('pm'),
      consent: $('wi-consent').checked,
      team: {
        name: $('wi-team-name').value,
        size: $('wi-team-size-3').checked ? 3 : 2,
        members: [memberValues(0), memberValues(1)],
      },
    };
  }

  function walkinDay4Checked() {
    var el = $('wi-day-2027-04-16');
    return !!(el && el.checked);
  }

  // Roster view of the team section: the size radios stay the
  // state (payload slicing reads them); the add slot and the
  // remove button just drive them. Member cards report their own
  // completion from the same per-person validation as submit.
  function syncWalkinTeam() {
    var section = $('wi-team-section');
    var day4 = walkinDay4Checked();
    if (day4) show(section);
    else hide(section);
    // The "Chef d'équipe" tag only makes sense for a team walk-in.
    var tag = $('wi-leader-tag');
    if (tag) tag.hidden = !day4;
    var size3 = $('wi-team-size-3').checked;
    if (size3) {
      show($('wi-member-1'));
      hide($('wi-add-member'));
    } else {
      hide($('wi-member-1'));
      show($('wi-add-member'));
    }
    syncWalkinSegmented(size3);
    syncWalkinRoster();
  }

  // The segmented 2/3 control mirrors the wi-team-size radios
  // (the state the payload slicing reads); segmented taps, the
  // add slot and the remove button all re-sync through here.
  function syncWalkinSegmented(size3) {
    var seg2 = $('wi-team-size-seg-2');
    var seg3 = $('wi-team-size-seg-3');
    if (seg2) seg2.setAttribute('aria-pressed', size3 ? 'false' : 'true');
    if (seg3) seg3.setAttribute('aria-pressed', size3 ? 'true' : 'false');
  }

  function walkinMemberComplete(i) {
    var errors = [];
    validateWalkinPerson(
      errors,
      {
        first_name: $('wi-m' + i + '-first_name').value,
        last_name: $('wi-m' + i + '-last_name').value,
        email: $('wi-m' + i + '-email').value,
        phone: $('wi-m' + i + '-phone').value,
        city: $('wi-m' + i + '-city').value,
        profile: $('wi-m' + i + '-profile').value,
        organization: $('wi-m' + i + '-organization').value,
      },
      '',
    );
    return errors.length === 0;
  }

  function syncWalkinRoster() {
    var leaderName = ($('wi-first_name').value + ' ' + $('wi-last_name').value).trim();
    $('wi-leader-name').textContent = leaderName || 'Chef d’équipe';
    $('wi-leader-avatar').textContent = initials(leaderName);
    [0, 1].forEach(function (i) {
      var status = $('wi-m' + i + '-card-status');
      var name = ($('wi-m' + i + '-first_name').value + ' ' + $('wi-m' + i + '-last_name').value).trim();
      $('wi-m' + i + '-card-name').textContent = name || 'Membre ' + (i + 2);
      $('wi-m' + i + '-avatar').textContent = initials(name);
      var complete = walkinMemberComplete(i);
      status.textContent = complete ? 'Membre · complet ✓' : 'Membre · à compléter';
      status.className = 'chip ' + (complete ? 'status-ok' : 'status-warn');
    });
  }

  var WALKIN_SLOTS = {
    first_name: 'wi-err-first_name',
    last_name: 'wi-err-last_name',
    email: 'wi-err-email',
    phone: 'wi-err-phone',
    city: 'wi-err-city',
    profile: 'wi-err-profile',
    organization: 'wi-err-organization',
    days: 'wi-err-days',
    consent: 'wi-err-consent',
    workshop_am: 'wi-err-workshops',
    workshop_pm: 'wi-err-workshops',
    workshops: 'wi-err-workshops',
  };

  function walkinErrorSlot(field) {
    if (WALKIN_SLOTS[field]) return $(WALKIN_SLOTS[field]);
    var m = /^team\.members\[(\d+)\]\.(.+)$/.exec(field);
    if (m) return $('wi-err-m' + m[1] + '-' + m[2]);
    if (field === 'team.name') return $('wi-err-team-name');
    if (field === 'team' || field === 'team.members') return $('wi-err-team');
    return null;
  }

  function showWalkinErrors(errors) {
    document.querySelectorAll('#walkin-form .field-error').forEach(function (slot) {
      slot.textContent = '';
      hide(slot);
    });
    var summary = $('walkin-error-summary');
    if (!errors.length) {
      hide(summary);
      return;
    }
    var messages = [];
    errors.forEach(function (e) {
      var text = WALKIN_ERRORS[e.code] || 'Valeur invalide.';
      messages.push(text);
      var slot = walkinErrorSlot(e.field);
      if (slot) {
        slot.textContent = text;
        show(slot);
      }
    });
    summary.textContent = 'Veuillez corriger : ' + messages.join(' ');
    show(summary);
    summary.focus();
  }

  // Walk-in profile fields are chip groups driving hidden selects
  // (same pattern as the public form).
  function syncWalkinProfileChips() {
    document.querySelectorAll('[data-profile-for]').forEach(function (group) {
      var select = $(group.getAttribute('data-profile-for'));
      if (!select) return;
      group.querySelectorAll('[data-profile]').forEach(function (btn) {
        var active = btn.getAttribute('data-profile') === select.value;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-selected', active);
      });
    });
  }

  function resetWalkinForm() {
    $('walkin-form').reset();
    syncWalkinProfileChips();
    showWalkinErrors([]);
    syncWalkinWorkshops();
    syncWalkinTeam();
  }


  // Per-person walk-in results under the leader's outcome: one row
  // per person (name + status chip) from walkinResultLines, plus
  // the reference note. The reset action is the panel's next
  // button ("Scanner le suivant").
  function appendWalkinResults(body, values, payload, outcomeRendered) {
    var list = $('result-lines');
    var note = document.createElement('li');
    // The outcome card already carries the reference line; repeating
    // it here showed the reference twice.
    note.textContent = outcomeRendered
      ? body.result === 'already_registered'
        ? 'Déjà inscrit.'
        : 'Inscription créée.'
      : (body.result === 'already_registered'
          ? 'Déjà inscrit — référence '
          : 'Inscription créée — référence ') + body.reference + '.';
    list.appendChild(note);
    if (body.team && body.team.name) {
      var head = document.createElement('li');
      head.className = 'walkin-team-head';
      head.textContent = 'Équipe « ' + body.team.name + ' »';
      list.appendChild(head);
    }
    var lines = walkinResultLines(body, {
      leaderName: (values.first_name + ' ' + values.last_name).trim(),
      teamSubmitted: !!payload.team,
    });
    lines.forEach(function (line) {
      var li = document.createElement('li');
      li.className = 'walkin-result-line';
      if (line.name) {
        var who = document.createElement('span');
        who.className = 'walkin-result-name';
        who.textContent = line.name;
        li.appendChild(who);
      }
      var chipEl = document.createElement('span');
      chipEl.className = 'chip status-' + line.tone;
      chipEl.textContent = line.label;
      li.appendChild(chipEl);
      list.appendChild(li);
    });
    var mailNote = walkinMailNote(body);
    if (mailNote) {
      var mail = document.createElement('li');
      mail.textContent = mailNote;
      list.appendChild(mail);
    }
    var next = $('result-next-btn');
    next.textContent = 'Scanner le suivant';
    show(next);
  }

  function submitWalkin(event) {
    event.preventDefault();
    var values = walkinValues();
    var errors = validateWalkin(values);
    if (errors.length) {
      showWalkinErrors(errors);
      return;
    }
    showWalkinErrors([]);
    var btn = $('walkin-submit');
    btn.disabled = true;
    var payload = buildWalkinPayload(values, { workshopsReady: state.workshopsReady });
    api('/api/checkin/walkin' + dayParam(), { method: 'POST', body: payload })
      .then(function (body) {
        resetWalkinForm();
        hide($('walkin-section'));
        show($('scan-section'));
        startCamera();
        if (body.checkin) {
          renderOutcome(body.checkin);
          appendWalkinResults(body, values, payload, true);
        } else {
          var panel = $('result-panel');
          panel.className = 'result tone-welcome kind-welcome';
          $('result-icon').textContent = OUTCOME_ICONS.welcome;
          $('result-title').textContent = walkinNoEntryTitle(body);
          $('result-name').textContent = values.first_name + ' ' + values.last_name;
          $('result-team').textContent = '';
          hide($('result-team'));
          var list = $('result-lines');
          list.innerHTML = '';
          var li = document.createElement('li');
          li.textContent =
            'Référence ' + body.reference + '. Pas d’entrée aujourd’hui (journée non réservée).';
          list.appendChild(li);
          if (body.is_test) show($('result-test-badge'));
          else hide($('result-test-badge'));
          renderResultActions({ kind: 'welcome', actions: [], registrationId: null });
          appendWalkinResults(body, values, payload, true);
          show(panel);
          beep('success');
          if (panel.scrollIntoView) panel.scrollIntoView({ block: 'nearest' });
        }
        refreshSearchMarkers();
      })
      .catch(function (err) {
        if (err.status === 422 && err.body.errors) {
          showWalkinErrors(err.body.errors);
        } else if (err.status !== 401) {
          var summary = $('walkin-error-summary');
          summary.textContent =
            err.status === 0
              ? 'La connexion a échoué. Vérifiez le réseau puis réessayez : les réponses sont conservées.'
              : 'Une erreur est survenue. Réessayez dans un instant.';
          show(summary);
          summary.focus();
        }
      })
      .then(function () {
        btn.disabled = false;
      });
  }

  // --- wiring ---

  $('login-btn').addEventListener('click', doLogin);
  $('pin-input').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') doLogin();
  });
  $('logout-btn').addEventListener('click', doLogout);
  $('camera-btn').addEventListener('click', startCamera);
  $('reentry-btn').addEventListener('click', doReentry);
  $('code-btn').addEventListener('click', function () {
    var raw = $('code-input').value;
    $('code-input').value = '';
    // A pasted code is a deliberate staff action: bypass the camera
    // debounce window for this one submission.
    state.scan.lastAt = 0;
    handleScanText(raw);
  });
  $('search-input').addEventListener('input', function (event) {
    var q = event.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      runSearch(q);
    }, 300);
  });
  $('day-select').addEventListener('change', function (event) {
    state.dayOverride = event.target.value;
    updateDoorDay();
    hide($('result-panel'));
    refreshSearchMarkers();
  });
  $('sound-toggle').checked = state.soundOn;
  $('sound-toggle').addEventListener('change', function (event) {
    state.soundOn = event.target.checked;
    try {
      window.localStorage.setItem('sw-checkin-sound', state.soundOn ? 'on' : 'off');
    } catch (e) {
      /* storage unavailable */
    }
  });
  // Opens the walk-in form. From a wrong_day outcome, only today's
  // day is pre-checked and the e-mail field takes focus: staff type
  // the e-mail and the walk-in duplicate-attach resolves identity
  // (no name prefill, no guessing).
  function openWalkin(fromWrongDay) {
    // Stop scanning while staff type: a QR presented now must not
    // check someone in behind the form.
    stopCamera();
    hide($('scan-section'));
    show($('walkin-section'));
    loadWalkinWorkshops();
    if (fromWrongDay) {
      var day = effectiveDay();
      document.querySelectorAll('input[name="wi-days[]"]').forEach(function (el) {
        el.checked = el.value === day;
      });
      syncWalkinWorkshops();
      syncWalkinTeam();
      $('wi-email').focus();
    }
  }

  $('walkin-toggle').addEventListener('click', function () {
    openWalkin(false);
  });
  $('result-next-btn').addEventListener('click', dismissResult);
  $('result-refuse-btn').addEventListener('click', dismissResult);
  $('result-walkin-btn').addEventListener('click', function () {
    openWalkin(true);
  });
  $('wi-team-size-seg-2').addEventListener('click', function () {
    $('wi-team-size-2').checked = true;
    syncWalkinTeam();
  });
  $('wi-team-size-seg-3').addEventListener('click', function () {
    $('wi-team-size-3').checked = true;
    syncWalkinTeam();
    $('wi-m1-first_name').focus();
  });
  $('wi-add-member').addEventListener('click', function () {
    $('wi-team-size-3').checked = true;
    syncWalkinTeam();
    $('wi-m1-first_name').focus();
  });
  $('wi-m1-remove').addEventListener('click', function () {
    $('wi-team-size-2').checked = true;
    syncWalkinTeam();
  });
  $('walkin-form').addEventListener('input', syncWalkinRoster);
  $('walkin-back').addEventListener('click', function () {
    hide($('walkin-section'));
    show($('scan-section'));
    startCamera();
  });
  document.querySelectorAll('[data-profile-for]').forEach(function (group) {
    group.addEventListener('click', function (event) {
      var btn = event.target && event.target.closest ? event.target.closest('[data-profile]') : null;
      if (!btn) return;
      var select = $(group.getAttribute('data-profile-for'));
      if (!select) return;
      select.value = btn.getAttribute('data-profile');
      syncWalkinProfileChips();
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
  $('walkin-form').addEventListener('submit', submitWalkin);
  document.querySelectorAll('input[name="wi-days[]"]').forEach(function (el) {
    el.addEventListener('change', function () {
      syncWalkinWorkshops();
      syncWalkinTeam();
    });
  });
  document.querySelectorAll('input[name="wi-team-size"]').forEach(function (el) {
    el.addEventListener('change', syncWalkinTeam);
  });

  // Test hook (smoke): drive the scan pipeline without a camera.
  // Loopback hosts only (audit L8): the production door page must
  // carry no extra surface, and a ?test=1 query param is not a
  // boundary anyone should rely on.
  var testHookEnabled =
    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  if (testHookEnabled) {
    window.__swCheckin = {
      handleScanText: handleScanText,
      handleCameraDecode: handleCameraDecode,
      getState: function () {
        return {
          staff: state.staff,
          dayOverride: state.dayOverride,
          cameraActive: !!cameraStream,
          cameraStarting: cameraStarting,
          scanInFlight: state.scan.inFlight,
        };
      },
    };
  }

  loadStaffList();
  api('/api/staff/me')
    .then(function (body) {
      showMain(body.staff);
    })
    .catch(function () {
      showLogin(
        state.staffListFailed
          ? 'Impossible de charger la liste du staff. Vérifiez le réseau puis rechargez la page.'
          : '',
      );
    });
})();
