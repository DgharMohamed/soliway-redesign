// SOLIWAYS 2027 organizer admin page logic (French UI).
//
// Pure helpers at the top are unit-tested (tests/pages.test.js); the
// DOM section only runs in a browser. API contract (delivered):
//   GET  /api/staff/list            -> {staff:[{id,name}]}
//   POST /api/staff/login           -> 200 {staff} + cookie | 401 | 423 | 429
//   GET  /api/staff/me              -> {staff} | 401
//   POST /api/staff/logout          -> 200
//   GET  /api/admin/stats           -> {total_active,total_cancelled,hackathon_teams,
//                                       by_day,workshops,checkins_by_day,emails,include_test}
//   GET  /api/admin/teams           -> {teams:[{id,name,leader,members,
//                                       active_count,below_minimum}]}
//   GET  /api/admin/attendees       -> {attendees:[...], total} (test rows
//                                       always included, flagged is_test)
//   GET  /api/admin/export.csv      -> CSV download
//   POST /api/admin/anonymize       -> {status:'anonymized', reference}
//   POST /api/admin/purge-test      -> {deleted}
//   POST /api/admin/process-outbox  -> {processed,sent,failed,skipped,retried}
//   POST /api/admin/send-reminders  -> {enqueued,skipped_existing,skipped_failed}
//   POST /api/admin/send-announcement {csv} -> {enqueued,skipped_existing,invalid}
// Admin endpoints require role admin: a checkin session gets 403 and
// this page answers with the "accès admin requis" view.
(function () {
  'use strict';

  // --- pure helpers (unit-tested) ---

  var DAY_LABELS = {
    '2027-04-13': 'Jour 1 — mardi 13 avril',
    '2027-04-14': 'Jour 2 — mercredi 14 avril',
    '2027-04-15': 'Jour 3 — jeudi 15 avril',
    '2027-04-16': 'Jour 4 — vendredi 16 avril',
  };

  function dayLabel(day) {
    return DAY_LABELS[day] || day;
  }

  // ['2027-04-13','2027-04-14'] -> '13, 14 avril' (all event days are
  // in April 2027).
  function formatDayList(days) {
    if (!days || !days.length) return '—';
    var numbers = days.map(function (d) {
      return String(parseInt(String(d).slice(8, 10), 10));
    });
    return numbers.join(', ') + ' avril';
  }

  // The attendees endpoint always returns test rows (organizers must
  // be able to inspect them); the page hides them client-side unless
  // the "inclure les tests" toggle is on.
  function visibleAttendees(rows, includeTest) {
    if (includeTest) return rows.slice();
    return rows.filter(function (r) {
      return r.is_test !== true;
    });
  }

  // Same test-row rule as the attendees table: the door log hides
  // test entries unless the toggle is on.
  function visibleCheckins(entries, includeTest) {
    if (includeTest) return (entries || []).slice();
    return (entries || []).filter(function (e) {
      return e.is_test !== true;
    });
  }

  function statsCards(stats) {
    var failed = (stats && stats.emails && stats.emails.failed) || 0;
    return [
      { label: 'Inscrits actifs', value: (stats && stats.total_active) || 0 },
      { label: 'Inscrits annulés', value: (stats && stats.total_cancelled) || 0 },
      { label: 'Équipes hackathon', value: (stats && stats.hackathon_teams) || 0 },
      // Failed e-mails need organizer action before the event, so
      // the card carries an alert flag the DOM turns into styling.
      { label: 'E-mails en échec', value: failed, alert: failed > 0 },
    ];
  }

  var EVENT_DAYS = ['2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16'];

  // Four mini day chips for an attendee row: teal when registered.
  function dayMiniChips(days) {
    var registered = days || [];
    return EVENT_DAYS.map(function (day) {
      return {
        day: day,
        label: String(parseInt(day.slice(8, 10), 10)),
        on: registered.indexOf(day) !== -1,
      };
    });
  }

  // Join index for the attendees table: registration reference ->
  // team membership. Built from the include_test=1 teams payload so
  // chips stay truthful whatever the include-test toggle shows.
  function teamsByReference(teams) {
    var byRef = {};
    (teams || []).forEach(function (team) {
      (team.members || []).forEach(function (member) {
        byRef[member.reference] = {
          teamName: team.name,
          is_leader: member.is_leader === true,
          status: member.status,
        };
      });
    });
    return byRef;
  }

  function teamChipFor(reference, teamsByRef) {
    if (!reference || !teamsByRef) return null;
    var membership = teamsByRef[reference];
    if (!membership) return null;
    return membership.is_leader
      ? { label: membership.teamName + ' · chef', role: 'leader' }
      : { label: membership.teamName, role: 'member' };
  }

  function belowMinimumCount(teams) {
    return (teams || []).filter(function (t) {
      return t.below_minimum === true;
    }).length;
  }

  function teamsCountLine(teams, includeTest) {
    var list = teams || [];
    var below = belowMinimumCount(list);
    return (
      list.length +
      ' équipe(s)' +
      (below > 0 ? ' · ' + below + ' sous le minimum' : '') +
      (includeTest ? ' (tests inclus).' : ' (tests masqués).')
    );
  }

  // Day-pill scope: the check-ins card value + the note line under
  // the pills. Counts come from the stats payload (already
  // include_test-scoped server-side); Day 4's note also names the
  // hackathon team count.
  function dayPillModel(day, stats, checkinsByDay) {
    var s = stats || {};
    var byDay = s.by_day || {};
    var checkins = checkinsByDay || s.checkins_by_day || {};
    if (!day) {
      var totalCheckins = EVENT_DAYS.reduce(function (sum, d) {
        return sum + (checkins[d] || 0);
      }, 0);
      return {
        checkinsCount: totalCheckins,
        checkinsLabel: 'Entrées (toutes journées)',
        note:
          'Toutes les journées : ' +
          (s.total_active || 0) +
          ' inscrit(s) actif(s), ' +
          totalCheckins +
          ' entrée(s) au total.',
      };
    }
    var count = checkins[day] || 0;
    var note =
      dayLabel(day) + ' : ' + (byDay[day] || 0) + ' inscrit(s), ' + count + ' entrée(s).';
    if (day === '2027-04-16') {
      note += ' Hackathon : ' + (s.hackathon_teams || 0) + ' équipe(s).';
    }
    return {
      checkinsCount: count,
      checkinsLabel: 'Entrées — ' + dayLabel(day),
      note: note,
    };
  }

  // One row of the teams table, pre-rendered as text so the DOM code
  // stays a dumb painter. Cancelled members stay visible (organizers
  // follow up on shrinking teams); below_minimum drives the warning.
  function teamRowModel(team) {
    var t = team || {};
    var members = t.members || [];
    var memberText = members
      .map(function (m) {
        var label = m.name + ' (' + m.reference + ')';
        if (m.is_leader) label += ' — chef';
        if (m.status === 'cancelled') label += ' — annulé';
        return label;
      })
      .join(' · ');
    var activeCount = t.active_count || 0;
    var statusChip =
      t.below_minimum === true
        ? { label: '⚠ Sous le minimum', tone: 'bad' }
        : activeCount === 2
          ? { label: 'À surveiller', tone: 'warn' }
          : { label: 'Complète', tone: 'ok' };
    return {
      name: t.name || '—',
      leaderText: t.leader ? t.leader.name + ' (' + t.leader.reference + ')' : '—',
      leaderName: t.leader ? t.leader.name : null,
      membersText: memberText || '—',
      members: members,
      activeText: activeCount + ' actif(s)',
      activeCount: activeCount,
      warning: t.below_minimum === true,
      statusChip: statusChip,
    };
  }

  function outboxSummaryText(summary) {
    var s = summary || {};
    return (
      'Emails : ' +
      (s.sent || 0) +
      ' envoyés, ' +
      (s.retried || 0) +
      ' à réessayer, ' +
      (s.failed || 0) +
      ' en échec, ' +
      (s.skipped || 0) +
      ' ignorés.'
    );
  }

  var EMAIL_STATUS_LABELS = {
    pending: 'En attente',
    sending: 'En cours d’envoi',
    sent: 'Envoyés',
    failed: 'Échecs',
    skipped: 'Ignorés',
  };

  function emailStatusLabel(status) {
    return EMAIL_STATUS_LABELS[status] || status;
  }

  function workshopLabel(workshopsById, id) {
    if (!id) return '—';
    var w = workshopsById && workshopsById[String(id)];
    return w ? w.title_fr : String(id);
  }

  function formatTime(iso) {
    if (typeof iso !== 'string') return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return (
      String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0')
    );
  }

  function remindersSummaryText(summary) {
    var s = summary || {};
    return (
      'Rappels : ' +
      (s.enqueued || 0) +
      ' mis en file, ' +
      (s.skipped_existing || 0) +
      ' déjà servis, ' +
      (s.skipped_failed || 0) +
      ' en échec définitif (à vérifier).'
    );
  }

  function announcementSummaryText(summary) {
    var s = summary || {};
    return (
      'Annonce : ' +
      (s.enqueued || 0) +
      ' adresses mises en file, ' +
      (s.skipped_existing || 0) +
      ' déjà servies ou en double, ' +
      (s.invalid || 0) +
      ' lignes invalides.'
    );
  }

  // Announcement failures: a 400 is about the FILE (empty, too
  // large), not the network — say so, or the operator retries the
  // same bad file while checking their connection.
  function announcementErrorMessage(status, body) {
    if (status === 400 && body && body.error === 'csv_too_large') {
      return 'Fichier trop volumineux (1 Mo max). Réduisez le fichier puis réessayez.';
    }
    if (status === 400 && body && body.error === 'csv_required') {
      return 'Le fichier choisi est vide. Choisissez un CSV contenant des adresses.';
    }
    if (status === 400) {
      return 'Le fichier n’a pas pu être lu comme un CSV d’adresses. Vérifiez son contenu puis réessayez.';
    }
    return 'Envoi de l’annonce impossible (réseau). Réessayez.';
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

  var helpers = {
    DAY_LABELS: DAY_LABELS,
    EVENT_DAYS: EVENT_DAYS,
    dayLabel: dayLabel,
    formatDayList: formatDayList,
    dayMiniChips: dayMiniChips,
    visibleAttendees: visibleAttendees,
    visibleCheckins: visibleCheckins,
    formatTime: formatTime,
    statsCards: statsCards,
    teamRowModel: teamRowModel,
    teamsByReference: teamsByReference,
    teamChipFor: teamChipFor,
    belowMinimumCount: belowMinimumCount,
    teamsCountLine: teamsCountLine,
    dayPillModel: dayPillModel,
    outboxSummaryText: outboxSummaryText,
    remindersSummaryText: remindersSummaryText,
    announcementSummaryText: announcementSummaryText,
    announcementErrorMessage: announcementErrorMessage,
    emailStatusLabel: emailStatusLabel,
    workshopLabel: workshopLabel,
    loginErrorMessage: loginErrorMessage,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = helpers;
  }
  if (typeof window !== 'undefined') {
    window.SWAdmin = helpers;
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

  var PAGE_SIZE = 50;
  var state = {
    staff: null,
    hadSession: false,
    staffListFailed: false,
    includeTest: false,
    workshopsById: {},
    stats: null,
    attendees: [],
    attendeesTotal: 0,
    attendeesLoaded: false,
    checkinEntries: [],
    auditEntries: [],
    teams: [],
    teamsAll: [],
    teamsByRef: {},
    teamsQuery: '',
    offset: 0,
    q: '',
    day: '',
    status: '',
  };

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
            if (res.status === 401 && state.hadSession) sessionExpired();
            if (res.status === 403 && state.staff && state.staff.role !== 'admin') {
              showAdminRequired();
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

  function sessionExpired() {
    state.staff = null;
    state.hadSession = false;
    showLogin('Session expirée. Reconnectez-vous pour continuer.');
  }

  function showAdminError(text) {
    var el = $('admin-error');
    if (text) {
      el.textContent = text;
      show(el);
    } else {
      el.textContent = '';
      hide(el);
    }
  }

  // --- views ---

  function showLogin(message) {
    hide($('main-view'));
    hide($('admin-required-view'));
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

  function showAdminRequired() {
    hide(loginView);
    hide($('main-view'));
    show($('admin-required-view'));
    show($('staff-chip'));
    show($('logout-btn'));
  }

  function showMain(staff) {
    state.staff = staff;
    state.hadSession = true;
    hide(loginView);
    hide($('admin-required-view'));
    show($('main-view'));
    show($('staff-chip'));
    show($('logout-btn'));
    $('staff-chip').textContent = staff.name + ' (admin)';
    showAdminError('');
    buildDayPills();
    loadStats();
    loadAttendees(true);
    loadCheckins();
    loadTeams();
    loadAudit();
  }

  function enterWithStaff(staff) {
    state.staff = staff;
    state.hadSession = true;
    $('staff-chip').textContent = staff.name + (staff.role === 'admin' ? ' (admin)' : ' (accueil)');
    if (staff.role === 'admin') {
      showMain(staff);
    } else {
      showAdminRequired();
    }
  }

  // --- login ---

  function loadStaffList() {
    return api('/api/staff/list')
      .then(function (body) {
        var picker = $('staff-picker');
        picker.innerHTML = '';
        // The public staff list carries id + name only (audit M7),
        // so the picker lists every staff account by name. A
        // checkin account signing in here still lands on the 403
        // admin-required view after login.
        (body.staff || []).forEach(function (s) {
          var opt = document.createElement('option');
          opt.value = s.id;
          opt.textContent = s.name;
          picker.appendChild(opt);
        });
        if (!picker.options.length) {
          var opt = document.createElement('option');
          opt.value = '';
          opt.textContent = 'Aucun compte staff configuré';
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
    var btn = $('login-btn');
    btn.disabled = true;
    hide($('login-error'));
    api('/api/staff/login', {
      method: 'POST',
      body: { staff_id: $('staff-picker').value, pin: $('pin-input').value },
    })
      .then(function (body) {
        $('pin-input').value = '';
        enterWithStaff(body.staff);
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

  function doLogout() {
    api('/api/staff/logout', { method: 'POST' }).catch(function () {});
    state.staff = null;
    state.hadSession = false;
    showLogin('');
  }

  // --- stats ---

  function renderCountList(el, entries) {
    el.innerHTML = '';
    entries.forEach(function (entry) {
      var li = document.createElement('li');
      var label = document.createElement('span');
      label.textContent = entry[0];
      var value = document.createElement('strong');
      value.textContent = String(entry[1]);
      li.appendChild(label);
      li.appendChild(value);
      el.appendChild(li);
    });
  }

  function renderStats(stats) {
    state.stats = stats;
    var cards = statsCards(stats);
    $('stat-active').textContent = String(cards[0].value);
    $('stat-cancelled').textContent = String(cards[1].value);
    $('stat-teams').textContent = String(cards[2].value);
    $('stat-emails-failed').textContent = String(cards[3].value);
    $('stat-emails-card').classList.toggle('card-alert', cards[3].alert);
    renderDayScope();
    state.workshopsById = {};
    (stats.workshops || []).forEach(function (w) {
      state.workshopsById[String(w.id)] = w;
    });
    renderCountList(
      $('stats-by-day'),
      Object.keys(stats.by_day || {}).map(function (day) {
        return [dayLabel(day), stats.by_day[day]];
      }),
    );
    renderCountList(
      $('stats-workshops'),
      (stats.workshops || []).map(function (w) {
        return [
          (w.slot === 'am' ? 'Matin — ' : 'Après-midi — ') + w.title_fr,
          w.count,
        ];
      }),
    );
    renderCountList(
      $('stats-checkins'),
      Object.keys(stats.checkins_by_day || {}).map(function (day) {
        return [dayLabel(day), stats.checkins_by_day[day]];
      }),
    );
    renderCountList(
      $('stats-emails'),
      Object.keys(stats.emails || {}).map(function (status) {
        return [emailStatusLabel(status), stats.emails[status]];
      }),
    );
  }

  function loadStats() {
    return api('/api/admin/stats' + (state.includeTest ? '?include_test=1' : ''))
      .then(function (stats) {
        renderStats(stats);
        renderAttendees();
      })
      .catch(function (err) {
        if (err.status !== 401 && err.status !== 403) {
          showAdminError('Statistiques indisponibles (réseau). Réessayez.');
        }
      });
  }

  // --- day pills ---

  var DAY_PILLS = [
    { day: '', label: 'Toutes' },
    { day: '2027-04-13', label: '13 · Ouverture' },
    { day: '2027-04-14', label: '14 · Ateliers' },
    { day: '2027-04-15', label: '15 · Conférences' },
    { day: '2027-04-16', label: '16 · Hackathon' },
  ];

  function buildDayPills() {
    var wrap = $('day-pills');
    if (!wrap || wrap.children.length) return;
    DAY_PILLS.forEach(function (pill) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill';
      btn.textContent = pill.label;
      btn.setAttribute('data-day', pill.day);
      btn.setAttribute('aria-pressed', pill.day === state.day ? 'true' : 'false');
      btn.addEventListener('click', function () {
        setDayFilter(pill.day);
      });
      wrap.appendChild(btn);
    });
  }

  // The pills and the #att-day select are two views of state.day;
  // both scope the attendees fetch (server day filter) and the
  // check-ins card + note.
  function setDayFilter(day) {
    state.day = day;
    $('att-day').value = day;
    renderDayScope();
    loadAttendees(true);
  }

  function renderDayScope() {
    var model = dayPillModel(state.day, state.stats, state.stats && state.stats.checkins_by_day);
    $('stat-checkins').textContent = String(model.checkinsCount);
    $('stat-checkins-label').textContent = model.checkinsLabel;
    $('day-note').textContent = model.note;
    var wrap = $('day-pills');
    if (wrap) {
      wrap.querySelectorAll('.pill').forEach(function (btn) {
        btn.setAttribute('aria-pressed', btn.getAttribute('data-day') === state.day ? 'true' : 'false');
      });
    }
  }

  // --- attendees ---

  function attendeesUrl() {
    var params = new URLSearchParams();
    if (state.q.trim().length >= 2) params.set('q', state.q.trim());
    if (state.day) params.set('day', state.day);
    if (state.status) params.set('status', state.status);
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String(state.offset));
    return '/api/admin/attendees?' + params.toString();
  }

  function loadAttendees(reset) {
    if (reset) {
      state.offset = 0;
      state.attendees = [];
    }
    return api(attendeesUrl())
      .then(function (body) {
        state.attendeesLoaded = true;
        state.attendees = state.attendees.concat(body.attendees || []);
        state.attendeesTotal = body.total || 0;
        state.offset = state.attendees.length;
        renderAttendees();
      })
      .catch(function (err) {
        if (err.status !== 401 && err.status !== 403) {
          showAdminError('Liste des inscrits indisponible (réseau). Réessayez.');
        }
      });
  }

  function chip(text, cls) {
    var el = document.createElement('span');
    el.className = 'chip ' + cls;
    el.textContent = text;
    return el;
  }

  function renderAttendees() {
    var visible = visibleAttendees(state.attendees, state.includeTest);
    var tbody = $('attendees-body');
    tbody.innerHTML = '';
    visible.forEach(function (row) {
      var tr = document.createElement('tr');
      function cell(label) {
        var td = document.createElement('td');
        td.setAttribute('data-label', label);
        tr.appendChild(td);
        return td;
      }
      var refCell = cell('Référence');
      var refChip = document.createElement('span');
      refChip.className = 'ref-chip';
      refChip.textContent = row.reference;
      refCell.appendChild(refChip);

      var nameCell = cell('Nom');
      var nameEl = document.createElement('span');
      nameEl.className = 'att-name';
      nameEl.textContent = row.first_name + ' ' + row.last_name;
      nameCell.appendChild(nameEl);
      var emailEl = document.createElement('span');
      emailEl.className = 'att-email';
      emailEl.textContent = row.email;
      nameCell.appendChild(emailEl);

      var daysCell = cell('Journées');
      dayMiniChips(row.days).forEach(function (mini) {
        var el = document.createElement('span');
        el.className = 'day-mini' + (mini.on ? ' is-on' : '');
        el.textContent = mini.label;
        el.title = dayLabel(mini.day);
        daysCell.appendChild(el);
      });

      var teamCell = cell('Équipe');
      var teamChip = teamChipFor(row.reference, state.teamsByRef);
      if (teamChip) {
        teamCell.appendChild(
          chip(teamChip.label, teamChip.role === 'leader' ? 'chip-team-leader' : 'chip-team'),
        );
      } else {
        teamCell.appendChild(chip('Sans équipe', 'chip-none'));
      }

      cell('Ateliers').textContent =
        workshopLabel(state.workshopsById, row.workshops && row.workshops.am) +
        ' / ' +
        workshopLabel(state.workshopsById, row.workshops && row.workshops.pm);
      cell('Entrées').textContent = formatDayList(row.checked_in_days);

      var statusCell = cell('Statut');
      statusCell.appendChild(
        row.status === 'cancelled' ? chip('Annulé', 'chip-cancelled') : chip('Actif', 'chip-active'),
      );
      if (row.is_test) statusCell.appendChild(chip('TEST', 'chip-test'));

      var actionCell = cell('Action');
      if (String(row.email || '').indexOf('anon-') === 0) {
        actionCell.textContent = 'Anonymisé';
      } else {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-danger anonymize-btn';
        btn.textContent = 'Anonymiser';
        btn.setAttribute('data-id', row.registration_id);
        btn.addEventListener('click', function () {
          anonymize(row, btn);
        });
        actionCell.appendChild(btn);
      }
      tbody.appendChild(tr);
    });
    // The empty state means "loaded, nothing matches" — never flash
    // it before the first attendees fetch resolves.
    if (state.attendeesLoaded && visible.length === 0) show($('att-empty'));
    else hide($('att-empty'));
    $('attendees-count').textContent =
      visible.length +
      ' inscrit(s) affiché(s) sur ' +
      state.attendeesTotal +
      ' au total' +
      (state.includeTest ? ' (tests inclus).' : ' (tests masqués).');
    if (state.attendees.length < state.attendeesTotal) show($('att-more'));
    else hide($('att-more'));
  }

  // --- check-in log ---

  function defaultCheckinsDay() {
    var today = new Date().toISOString().slice(0, 10);
    return DAY_LABELS[today] ? today : '2027-04-13';
  }

  function loadCheckins() {
    var day = $('checkins-day').value || defaultCheckinsDay();
    return api('/api/admin/checkins?day=' + encodeURIComponent(day))
      .then(function (body) {
        state.checkinEntries = body.checkins || [];
        renderCheckins();
      })
      .catch(function (err) {
        if (err.status !== 401 && err.status !== 403) {
          showAdminError('Journal des entrées indisponible (réseau). Réessayez.');
        }
      });
  }

  function renderCheckins() {
    var visible = visibleCheckins(state.checkinEntries, state.includeTest);
    var tbody = $('checkins-body');
    tbody.innerHTML = '';
    visible.forEach(function (entry) {
      var tr = document.createElement('tr');
      function cell(label, text) {
        var td = document.createElement('td');
        td.setAttribute('data-label', label);
        td.textContent = text;
        tr.appendChild(td);
        return td;
      }
      cell('Heure', formatTime(entry.first_entry_at));
      var nameCell = cell('Nom', entry.name || '—');
      if (entry.is_test) nameCell.appendChild(chip('TEST', 'chip-test'));
      var refCell = cell('Référence', '');
      if (entry.reference) {
        var refChip = document.createElement('span');
        refChip.className = 'ref-chip';
        refChip.textContent = entry.reference;
        refCell.appendChild(refChip);
      } else {
        refCell.textContent = '—';
      }
      cell('Contrôlé par', entry.staff_name || '—');
      cell('Réentrées', String(entry.reentries || 0));
      tbody.appendChild(tr);
    });
    $('checkins-count').textContent =
      visible.length +
      ' entrée(s) le ' +
      dayLabel($('checkins-day').value) +
      (state.includeTest ? ' (tests inclus).' : ' (tests masqués).');
  }

  // --- audit log (read-only, audit M6) ---

  function loadAudit() {
    return api('/api/admin/audit?limit=50')
      .then(function (body) {
        state.auditEntries = body.audit || [];
        renderAudit();
      })
      .catch(function (err) {
        if (err.status !== 401 && err.status !== 403) {
          showAdminError('Journal d\'audit indisponible (réseau). Réessayez.');
        }
      });
  }

  function renderAudit() {
    var tbody = $('audit-body');
    tbody.innerHTML = '';
    state.auditEntries.forEach(function (entry) {
      var tr = document.createElement('tr');
      function cell(label, text) {
        var td = document.createElement('td');
        td.setAttribute('data-label', label);
        td.textContent = text;
        tr.appendChild(td);
        return td;
      }
      var when = entry.created_at
        ? entry.created_at.slice(0, 10) + ' ' + formatTime(entry.created_at)
        : '—';
      cell('Heure', when);
      cell('Personnel', entry.staff_name || '—');
      cell('Action', entry.action || '—');
      cell('Détails', entry.detail ? JSON.stringify(entry.detail) : '—');
      tbody.appendChild(tr);
    });
    $('audit-count').textContent =
      state.auditEntries.length + ' action(s) récente(s) affichée(s).';
  }

  // --- hackathon teams ---

  function loadTeams() {
    // Two views of the same endpoint: the join index always uses
    // include_test=1 (chips stay truthful whatever the toggle
    // shows), the teams section follows the toggle (server-scoped
    // counts stay authoritative).
    var joinFetch = api('/api/admin/teams?include_test=1');
    var sectionFetch = state.includeTest
      ? joinFetch
      : api('/api/admin/teams');
    return Promise.all([joinFetch, sectionFetch])
      .then(function (bodies) {
        state.teamsAll = bodies[0].teams || [];
        state.teamsByRef = teamsByReference(state.teamsAll);
        state.teams = bodies[1].teams || [];
        renderTeams();
        renderAttendees();
      })
      .catch(function (err) {
        if (err.status !== 401 && err.status !== 403) {
          showAdminError('Liste des équipes indisponible (réseau). Réessayez.');
        }
      });
  }

  function memberPill(member) {
    var el = document.createElement('span');
    el.className = 'member-pill' + (member.status === 'cancelled' ? ' is-cancelled' : '');
    var dot = document.createElement('span');
    dot.className = 'member-dot';
    dot.setAttribute('aria-hidden', 'true');
    el.appendChild(dot);
    var label = document.createElement('span');
    label.textContent =
      member.name +
      (member.is_leader ? ' · chef' : '') +
      (member.status === 'cancelled' ? ' · annulé' : '');
    el.appendChild(label);
    el.title = member.reference;
    return el;
  }

  function renderTeams() {
    var query = state.teamsQuery.trim().toLowerCase();
    var visible = state.teams.filter(function (team) {
      return !query || String(team.name || '').toLowerCase().indexOf(query) !== -1;
    });
    var tbody = $('teams-body');
    tbody.innerHTML = '';
    visible.forEach(function (team) {
      var model = teamRowModel(team);
      var tr = document.createElement('tr');
      function cell(label) {
        var td = document.createElement('td');
        td.setAttribute('data-label', label);
        tr.appendChild(td);
        return td;
      }
      var nameCell = cell('Équipe');
      var nameEl = document.createElement('span');
      nameEl.className = 'team-name';
      nameEl.textContent = model.name;
      nameCell.appendChild(nameEl);

      var leaderCell = cell('Chef d’équipe');
      if (model.leaderName) {
        leaderCell.appendChild(chip('Chef : ' + model.leaderName, 'chip-team-leader'));
      } else {
        leaderCell.textContent = '—';
      }

      var membersCell = cell('Membres');
      if (model.members.length) {
        model.members.forEach(function (member) {
          membersCell.appendChild(memberPill(member));
        });
      } else {
        membersCell.textContent = '—';
      }

      cell('Actifs').textContent = model.activeText;

      var stateCell = cell('État');
      stateCell.appendChild(chip(model.statusChip.label, 'status-' + model.statusChip.tone));
      tbody.appendChild(tr);
    });
    $('teams-count-line').textContent = teamsCountLine(state.teams, state.includeTest);
    $('teams-count').textContent = query
      ? visible.length + ' équipe(s) affichée(s) sur ' + state.teams.length + '.'
      : '';
    var below = belowMinimumCount(state.teams);
    $('stat-teams-sub').textContent = below > 0 ? '· ' + below + ' sous le minimum' : '';
  }

  function anonymize(row, btn) {
    var name = row.first_name + ' ' + row.last_name;
    var ok = window.confirm(
      'Anonymiser définitivement ' +
        name +
        ' (' +
        row.reference +
        ') ?\n\nSes données personnelles seront effacées, son inscription annulée et son QR code désactivé. L’historique d’entrée reste compté dans les statistiques.',
    );
    if (!ok) return;
    btn.disabled = true;
    api('/api/admin/anonymize', { method: 'POST', body: { registration_id: row.registration_id } })
      .then(function () {
        showAdminError('');
        loadStats();
        loadAttendees(true);
        loadTeams();
        loadAudit();
      })
      .catch(function (err) {
        btn.disabled = false;
        if (err.status !== 401 && err.status !== 403) {
          showAdminError('Anonymisation impossible (réseau). Réessayez.');
        }
      });
  }

  // --- actions ---

  function exportCsv() {
    var btn = $('export-btn');
    btn.disabled = true;
    fetch('/api/admin/export.csv' + (state.includeTest ? '?include_test=1' : ''), {
      credentials: 'same-origin',
    })
      .then(function (res) {
        if (res.status === 401 && state.hadSession) sessionExpired();
        if (!res.ok) throw new ApiError(res.status, {});
        var disposition = res.headers.get('content-disposition') || '';
        var match = /filename="([^"]+)"/.exec(disposition);
        var filename = match ? match[1] : 'soliways-inscriptions.csv';
        return res.blob().then(function (blob) {
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(function () {
            URL.revokeObjectURL(url);
          }, 5000);
        });
      })
      .catch(function (err) {
        if (err.status !== 401) showAdminError('Export impossible (réseau). Réessayez.');
      })
      .then(function () {
        btn.disabled = false;
        loadAudit();
      });
  }

  function processOutbox() {
    var btn = $('outbox-btn');
    btn.disabled = true;
    api('/api/admin/process-outbox', { method: 'POST' })
      .then(function (summary) {
        $('outbox-result').textContent = outboxSummaryText(summary);
        showAdminError('');
        loadStats();
      })
      .catch(function (err) {
        if (err.status !== 401 && err.status !== 403) {
          showAdminError('Envoi des emails impossible (réseau). Réessayez.');
        }
      })
      .then(function () {
        btn.disabled = false;
      });
  }

  function purgeTest() {
    var ok = window.confirm(
      'Purger définitivement toutes les inscriptions de test ?\n\nCette action est irréversible. À faire avant l’ouverture des inscriptions.',
    );
    if (!ok) return;
    var btn = $('purge-btn');
    btn.disabled = true;
    api('/api/admin/purge-test', { method: 'POST' })
      .then(function (body) {
        $('purge-result').textContent = body.deleted + ' inscription(s) de test supprimée(s).';
        showAdminError('');
        loadStats();
        loadAttendees(true);
        loadTeams();
        loadAudit();
      })
      .catch(function (err) {
        if (err.status !== 401 && err.status !== 403) {
          showAdminError('Purge impossible (réseau). Réessayez.');
        }
      })
      .then(function () {
        btn.disabled = false;
      });
  }

  function sendReminders() {
    var ok = window.confirm(
      'Envoyer le rappel badge + QR à tous les inscrits actifs ?\n\nÀ faire le 10 avril 2027. Les personnes déjà servies ne recevront rien de plus.',
    );
    if (!ok) return;
    var btn = $('reminders-btn');
    btn.disabled = true;
    api('/api/admin/send-reminders', { method: 'POST' })
      .then(function (body) {
        $('reminders-result').textContent = remindersSummaryText(body);
        showAdminError('');
        loadStats();
        loadAudit();
      })
      .catch(function (err) {
        if (err.status !== 401 && err.status !== 403) {
          showAdminError('Envoi des rappels impossible (réseau). Réessayez.');
        }
      })
      .then(function () {
        btn.disabled = false;
      });
  }

  // Blob.text() is missing on older browsers; FileReader is the
  // universal fallback for reading the organizer's CSV locally.
  function readFileText(file) {
    if (typeof file.text === 'function') return file.text();
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        resolve(String(reader.result || ''));
      };
      reader.onerror = function () {
        reject(reader.error);
      };
      reader.readAsText(file);
    });
  }

  function sendAnnouncement() {
    var input = $('announcement-file');
    var file = input.files && input.files[0];
    if (!file) {
      showAdminError('Choisissez d’abord le fichier CSV des adresses « prévenez-moi ».');
      return;
    }
    var ok = window.confirm(
      'Envoyer l’annonce d’ouverture aux adresses du fichier « ' +
        file.name +
        ' » ?\n\nÀ faire le 20 mars 2027, après l’ouverture des inscriptions. Les adresses déjà servies sont ignorées.',
    );
    if (!ok) return;
    var btn = $('announcement-btn');
    btn.disabled = true;
    readFileText(file)
      .then(function (csv) {
        return api('/api/admin/send-announcement', { method: 'POST', body: { csv: csv } });
      })
      .then(function (body) {
        $('announcement-result').textContent = announcementSummaryText(body);
        showAdminError('');
        loadStats();
        loadAudit();
      })
      .catch(function (err) {
        if (err.status !== 401 && err.status !== 403) {
          showAdminError(announcementErrorMessage(err.status, err.body));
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
  $('admin-required-logout').addEventListener('click', doLogout);
  $('include-test').addEventListener('change', function (event) {
    state.includeTest = event.target.checked;
    loadStats();
    renderAttendees();
    renderCheckins();
    loadTeams();
  });
  $('stats-refresh').addEventListener('click', function () {
    loadStats();
    loadAttendees(true);
    loadCheckins();
    loadTeams();
    loadAudit();
  });
  $('audit-refresh').addEventListener('click', loadAudit);
  $('teams-refresh').addEventListener('click', loadTeams);
  $('checkins-day').value = defaultCheckinsDay();
  $('checkins-day').addEventListener('change', loadCheckins);
  $('checkins-refresh').addEventListener('click', loadCheckins);
  $('export-btn').addEventListener('click', exportCsv);
  $('outbox-btn').addEventListener('click', processOutbox);
  $('purge-btn').addEventListener('click', purgeTest);
  $('reminders-btn').addEventListener('click', sendReminders);
  $('announcement-btn').addEventListener('click', sendAnnouncement);
  $('att-more').addEventListener('click', function () {
    loadAttendees(false);
  });
  var searchTimer = null;
  $('att-search').addEventListener('input', function (event) {
    state.q = event.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      loadAttendees(true);
    }, 300);
  });
  $('att-day').addEventListener('change', function (event) {
    state.day = event.target.value;
    renderDayScope();
    loadAttendees(true);
  });
  $('teams-search').addEventListener('input', function (event) {
    state.teamsQuery = event.target.value;
    renderTeams();
  });
  $('att-status').addEventListener('change', function (event) {
    state.status = event.target.value;
    loadAttendees(true);
  });

  loadStaffList();
  api('/api/staff/me')
    .then(function (body) {
      enterWithStaff(body.staff);
    })
    .catch(function () {
      showLogin(
        state.staffListFailed
          ? 'Impossible de charger la liste du staff. Vérifiez le réseau puis rechargez la page.'
          : '',
      );
    });
})();
