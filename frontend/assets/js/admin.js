// SOLIWAYS 2027 organizer admin page logic (French UI).
//
// Pure helpers at the top are unit-tested (tests/pages.test.js); the
// DOM section only runs in a browser. API contract (delivered):
//   GET  /api/staff/list            -> {staff:[{id,name,role}]}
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
    return [
      { label: 'Inscrits actifs', value: (stats && stats.total_active) || 0 },
      { label: 'Inscrits annulés', value: (stats && stats.total_cancelled) || 0 },
      { label: 'Équipes hackathon', value: (stats && stats.hackathon_teams) || 0 },
    ];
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
    return {
      name: t.name || '—',
      leaderText: t.leader ? t.leader.name + ' (' + t.leader.reference + ')' : '—',
      membersText: memberText || '—',
      activeText: (t.active_count || 0) + ' actif(s)',
      warning: t.below_minimum === true,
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
    dayLabel: dayLabel,
    formatDayList: formatDayList,
    visibleAttendees: visibleAttendees,
    visibleCheckins: visibleCheckins,
    formatTime: formatTime,
    statsCards: statsCards,
    teamRowModel: teamRowModel,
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
    attendees: [],
    attendeesTotal: 0,
    checkinEntries: [],
    teams: [],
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
      headers: options.body ? { 'content-type': 'application/json' } : undefined,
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
    loadStats();
    loadAttendees(true);
    loadCheckins();
    loadTeams();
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
        // Admin page: only admin accounts can use it, so the picker
        // lists admins only. A checkin session arriving anyway (e.g.
        // signed in on the check-in page) still hits the 403 view.
        (body.staff || [])
          .filter(function (s) {
            return s.role === 'admin';
          })
          .forEach(function (s) {
            var opt = document.createElement('option');
            opt.value = s.id;
            opt.textContent = s.name + ' — admin';
            picker.appendChild(opt);
          });
        if (!picker.options.length) {
          var opt = document.createElement('option');
          opt.value = '';
          opt.textContent = 'Aucun compte admin configuré';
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
    var cards = statsCards(stats);
    $('stat-active').textContent = String(cards[0].value);
    $('stat-cancelled').textContent = String(cards[1].value);
    $('stat-teams').textContent = String(cards[2].value);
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
      function cell(text) {
        var td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
        return td;
      }
      cell(row.reference);
      var nameCell = cell(row.first_name + ' ' + row.last_name);
      if (row.is_test) nameCell.appendChild(chip('TEST', 'chip-test'));
      cell(row.email);
      cell(formatDayList(row.days));
      cell(
        workshopLabel(state.workshopsById, row.workshops && row.workshops.am) +
          ' / ' +
          workshopLabel(state.workshopsById, row.workshops && row.workshops.pm),
      );
      cell(formatDayList(row.checked_in_days));
      var statusCell = cell('');
      statusCell.appendChild(
        row.status === 'cancelled' ? chip('Annulé', 'chip-cancelled') : chip('Actif', 'chip-active'),
      );
      var actionCell = cell('');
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
      function cell(text) {
        var td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
        return td;
      }
      cell(formatTime(entry.first_entry_at));
      var nameCell = cell(entry.name || '—');
      if (entry.is_test) nameCell.appendChild(chip('TEST', 'chip-test'));
      cell(entry.reference || '—');
      cell(entry.staff_name || '—');
      cell(String(entry.reentries || 0));
      tbody.appendChild(tr);
    });
    $('checkins-count').textContent =
      visible.length +
      ' entrée(s) le ' +
      dayLabel($('checkins-day').value) +
      (state.includeTest ? ' (tests inclus).' : ' (tests masqués).');
  }

  // --- hackathon teams ---

  function loadTeams() {
    return api('/api/admin/teams' + (state.includeTest ? '?include_test=1' : ''))
      .then(function (body) {
        state.teams = body.teams || [];
        renderTeams();
      })
      .catch(function (err) {
        if (err.status !== 401 && err.status !== 403) {
          showAdminError('Liste des équipes indisponible (réseau). Réessayez.');
        }
      });
  }

  function renderTeams() {
    var tbody = $('teams-body');
    tbody.innerHTML = '';
    state.teams.forEach(function (team) {
      var model = teamRowModel(team);
      var tr = document.createElement('tr');
      function cell(text) {
        var td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
        return td;
      }
      cell(model.name);
      cell(model.leaderText);
      cell(model.membersText);
      cell(model.activeText);
      var stateCell = cell('');
      stateCell.appendChild(
        model.warning ? chip('Incomplète', 'chip-cancelled') : chip('Complète', 'chip-active'),
      );
      tbody.appendChild(tr);
    });
    $('teams-count').textContent =
      state.teams.length +
      ' équipe(s)' +
      (state.includeTest ? ' (tests inclus).' : ' (tests masqués).');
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
  });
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
    loadAttendees(true);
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
