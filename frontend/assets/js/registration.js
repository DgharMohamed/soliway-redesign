// SOLIWAYS 2027 registration form logic (FR + EN pages share this file).
//
// The pure helpers at the top mirror api/_lib/validate.js so the form
// can fail fast with the same error codes the API returns; they are
// exported for node:test (tests/form-contract.test.js). The DOM section
// below only runs in a browser.
//
// Page-specific copy lives in each page's window.SW_STRINGS object;
// this file holds logic only. API contract (delivered handlers):
//   GET  /api/availability        -> {registration_open, workshops:[...]}
//   POST /api/register            -> 201 {reference, days, workshops[, team]}
//                                    200 {status:'manage_link_sent'} (duplicate)
//                                    403 {error:'registration_closed'}
//                                    422 {error:'validation_failed', errors:[{field,code}]}
//                                    429 {error:'rate_limited'}
//   GET  /api/manage/:token       -> summary {reference,status,days,workshops,attendee,editable}
//   POST /api/manage/:token       -> 200 summary | 401 | 403 frozen/cancelled | 422
//   POST /api/manage/:token/cancel-> 200 {status:'cancelled'} | 403 checked_in/frozen
//   POST /api/resend-qr           -> always 200 {status:'ok'}
(function () {
  'use strict';

  // --- pure helpers (unit-tested) ---

  var EVENT_DAYS = ['2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16'];
  var WORKSHOP_DAY = '2027-04-14';
  var HACKATHON_DAY = '2027-04-16';
  var PROFILES = ['student', 'developer', 'designer', 'startup', 'other'];
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function trimOrEmpty(v) {
    return typeof v === 'string' ? v.trim() : '';
  }

  function sortedDays(days) {
    var valid = [];
    (days || []).forEach(function (d) {
      if (EVENT_DAYS.indexOf(d) !== -1 && valid.indexOf(d) === -1) valid.push(d);
    });
    return valid.sort();
  }

  // Mirrors validateRegistration's rules/codes for the fields the form
  // collects. Server validation stays authoritative; this only fails
  // fast so attendees see every problem at once.
  function validateClient(values, opts) {
    var manage = !!(opts && opts.manage);
    var errors = [];
    function required(field, max) {
      var v = trimOrEmpty(values[field]);
      if (!v) errors.push({ field: field, code: field + '_required' });
      else if (v.length > max) errors.push({ field: field, code: field + '_too_long' });
    }
    if (!manage) {
      required('first_name', 100);
      required('last_name', 100);
      var email = trimOrEmpty(values.email);
      if (!email) errors.push({ field: 'email', code: 'email_required' });
      else if (email.length > 254 || !EMAIL_RE.test(email)) {
        errors.push({ field: 'email', code: 'email_invalid' });
      }
    }
    var phone = trimOrEmpty(values.phone);
    if (!phone) errors.push({ field: 'phone', code: 'phone_required' });
    else if (!/^\d{8,15}$/.test(phone.replace(/[\s+\-().]/g, ''))) {
      errors.push({ field: 'phone', code: 'phone_invalid' });
    }
    required('city', 100);
    var profile = trimOrEmpty(values.profile);
    if (!profile) errors.push({ field: 'profile', code: 'profile_required' });
    else if (PROFILES.indexOf(profile) === -1) {
      errors.push({ field: 'profile', code: 'profile_invalid' });
    }
    if (trimOrEmpty(values.organization).length > 200) {
      errors.push({ field: 'organization', code: 'organization_too_long' });
    }
    if (sortedDays(values.days).length === 0) {
      errors.push({ field: 'days', code: 'days_required' });
    }
    if (!manage && values.consent !== true) {
      errors.push({ field: 'consent', code: 'consent_required' });
    }
    validateTeamClient(errors, values, opts);
    return errors;
  }

  // Identity-field checks for one team member, mirroring the leader's
  // rules with the server's namespaced field names
  // (team.members[i].email) and bare codes.
  function validateMemberClient(errors, member, index) {
    var prefix = 'team.members[' + index + '].';
    var m = member || {};
    function required(field, max) {
      var v = trimOrEmpty(m[field]);
      if (!v) errors.push({ field: prefix + field, code: field + '_required' });
      else if (v.length > max) errors.push({ field: prefix + field, code: field + '_too_long' });
    }
    required('first_name', 100);
    required('last_name', 100);
    var email = trimOrEmpty(m.email);
    if (!email) errors.push({ field: prefix + 'email', code: 'email_required' });
    else if (email.length > 254 || !EMAIL_RE.test(email)) {
      errors.push({ field: prefix + 'email', code: 'email_invalid' });
    }
    var phone = trimOrEmpty(m.phone);
    if (!phone) errors.push({ field: prefix + 'phone', code: 'phone_required' });
    else if (!/^\d{8,15}$/.test(phone.replace(/[\s+\-().]/g, ''))) {
      errors.push({ field: prefix + 'phone', code: 'phone_invalid' });
    }
    required('city', 100);
    var profile = trimOrEmpty(m.profile);
    if (!profile) errors.push({ field: prefix + 'profile', code: 'profile_required' });
    else if (PROFILES.indexOf(profile) === -1) {
      errors.push({ field: prefix + 'profile', code: 'profile_invalid' });
    }
    if (trimOrEmpty(m.organization).length > 200) {
      errors.push({ field: prefix + 'organization', code: 'organization_too_long' });
    }
  }

  // Team checks mirroring validateTeam / the manage team rules:
  // Day 4 requires a team (2-3 people, leader registers everyone);
  // in manage mode Day 4 requires an existing team, and only the
  // leader's rename is validated here (the server enforces the rest).
  function validateTeamClient(errors, values, opts) {
    var manage = !!(opts && opts.manage);
    var hasHackathonDay = sortedDays(values.days).indexOf(HACKATHON_DAY) !== -1;
    if (manage) {
      if (hasHackathonDay && !(opts && opts.hasTeam)) {
        errors.push({ field: 'team', code: 'team_required' });
      }
      if (opts && opts.teamLeader && typeof values.team_name === 'string') {
        var newName = trimOrEmpty(values.team_name);
        if (newName.length < 2 || newName.length > 60) {
          errors.push({ field: 'team_name', code: 'team_name_invalid' });
        }
      }
      return;
    }
    var team = values.team;
    if (team === null || team === undefined) {
      if (hasHackathonDay) {
        errors.push({ field: 'team', code: 'team_required' });
      }
      return;
    }
    if (typeof team !== 'object' || Array.isArray(team)) {
      errors.push({ field: 'team', code: 'team_invalid' });
      return;
    }
    if (!hasHackathonDay) {
      // Mirror the server: team data without Day 4 is an error, but
      // an untouched (empty) team section is not team data.
      var memberFields = ['first_name', 'last_name', 'email', 'phone', 'city', 'profile', 'organization'];
      var hasTeamData =
        trimOrEmpty(team.name) !== '' ||
        (Array.isArray(team.members) &&
          team.members.some(function (member) {
            return (
              member &&
              typeof member === 'object' &&
              memberFields.some(function (field) {
                return trimOrEmpty(member[field]) !== '';
              })
            );
          }));
      if (hasTeamData) {
        errors.push({ field: 'team', code: 'team_without_day4' });
      }
      return;
    }
    var name = trimOrEmpty(team.name);
    if (name.length < 2 || name.length > 60) {
      errors.push({ field: 'team.name', code: 'team_name_invalid' });
    }
    var size = team.size === 3 ? 3 : team.size === 2 ? 2 : 0;
    if (size === 0) {
      errors.push({ field: 'team.members', code: 'team_size_invalid' });
      return;
    }
    var members = (Array.isArray(team.members) ? team.members : []).slice(0, size - 1);
    var seen = {};
    var leaderEmail = trimOrEmpty(values.email).toLowerCase();
    if (leaderEmail) seen[leaderEmail] = true;
    members.forEach(function (member, i) {
      validateMemberClient(errors, member, i);
      var email = trimOrEmpty(member && member.email).toLowerCase();
      if (email && EMAIL_RE.test(email)) {
        if (seen[email]) {
          errors.push({ field: 'team.members[' + i + '].email', code: 'member_email_duplicate' });
        } else {
          seen[email] = true;
        }
      }
    });
  }

  function buildTeamPayload(values) {
    var team = values.team || {};
    var size = team.size === 3 ? 3 : 2;
    return {
      name: trimOrEmpty(team.name),
      members: (team.members || []).slice(0, size - 1).map(function (m) {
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

  // opts.workshopsReady === false means the availability options never
  // rendered (fetch failed or still in flight): the workshop keys are
  // OMITTED rather than sent as nulls, so a manage save cannot silently
  // clear picks the attendee never saw (the API keeps existing picks
  // when the key is absent) and a fresh registration simply carries
  // no preference.
  function buildRegisterPayload(values, opts) {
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
      website: typeof values.website === 'string' ? values.website : '',
      locale: values.locale === 'en' ? 'en' : 'fr',
    };
    if (opts && opts.workshopsReady === false) {
      delete payload.workshop_am;
      delete payload.workshop_pm;
    }
    if (days.indexOf(HACKATHON_DAY) !== -1 && values.team) {
      payload.team = buildTeamPayload(values);
    }
    // Turnstile token (audit H7), present only when the widget is
    // active; the server ignores it when Turnstile is unconfigured.
    if (opts && opts.turnstileToken) {
      payload.turnstile_token = opts.turnstileToken;
    }
    return payload;
  }

  function buildManagePayload(values, opts) {
    var days = sortedDays(values.days);
    var day2 = days.indexOf(WORKSHOP_DAY) !== -1;
    var payload = {
      phone: trimOrEmpty(values.phone),
      city: trimOrEmpty(values.city),
      profile: trimOrEmpty(values.profile),
      organization: trimOrEmpty(values.organization) || null,
      days: days,
      workshops: {
        am: day2 ? trimOrEmpty(values.workshop_am) || null : null,
        pm: day2 ? trimOrEmpty(values.workshop_pm) || null : null,
      },
    };
    if (opts && opts.workshopsReady === false) {
      delete payload.workshops;
    }
    // Leader-only rename, sent only when it actually changes the name
    // (an unchanged name would be a needless write server-side).
    if (opts && opts.teamLeader) {
      var newName = trimOrEmpty(values.team_name);
      if (newName && newName !== (opts.currentTeamName || '')) {
        payload.team_name = newName;
      }
    }
    return payload;
  }

  function checkinUrl(reference, qrToken) {
    return 'https://www.soli-ways.online/checkin?t=' + reference + '.' + qrToken;
  }

  // --- Direction C state model (pure; drives nav, recap, roster) ---

  var SECTION_ORDER = ['coords', 'days', 'workshops', 'team', 'recap'];
  var COORDS_FIELDS = ['first_name', 'last_name', 'email', 'phone', 'city', 'profile', 'organization'];

  // Which form section a validation error belongs to. Consent lives
  // with the recap/submit section; unknown fields fall back there too
  // so they still block submission visibly.
  function sectionForField(field) {
    if (field === 'days') return 'days';
    if (field === 'consent') return 'recap';
    if (field === 'workshop_am' || field === 'workshop_pm' || field === 'workshops') return 'workshops';
    if (field === 'team' || field === 'team_name' || (field && field.indexOf('team.') === 0)) return 'team';
    if (COORDS_FIELDS.indexOf(field) !== -1) return 'coords';
    return 'recap';
  }

  // Per-section completeness from a validation error list (client
  // errors by default; the DOM passes server 422 errors while they
  // stand). Workshops are optional preferences — complete whenever
  // Day 2 is on. Recap is complete only when nothing blocks submit.
  function sectionCompleteness(values, errors) {
    var errs = errors || validateClient(values);
    var days = sortedDays(values.days);
    function hasError(section) {
      return errs.some(function (e) {
        return sectionForField(e.field) === section;
      });
    }
    return {
      coords: !hasError('coords'),
      days: !hasError('days'),
      workshops: days.indexOf(WORKSHOP_DAY) === -1 ? true : !hasError('workshops'),
      team: !hasError('team'),
      recap: errs.length === 0,
    };
  }

  // Roster state: team size (the team_size radios stay the state of
  // record; values.team.size mirrors them) and whether each member
  // block is fully valid — required fields, formats, and no duplicate
  // e-mail against the leader or the other member.
  function rosterState(values) {
    var team = values && typeof values.team === 'object' && values.team !== null ? values.team : {};
    var size = team.size === 3 ? 3 : 2;
    var members = Array.isArray(team.members) ? team.members : [];
    var leaderEmail = trimOrEmpty(values && values.email).toLowerCase();
    function memberComplete(index) {
      var member = members[index] || {};
      var errs = [];
      validateMemberClient(errs, member, index);
      if (errs.length > 0) return false;
      var email = trimOrEmpty(member.email).toLowerCase();
      if (email && email === leaderEmail) return false;
      if (size === 3) {
        var other = members[1 - index] || {};
        if (email && email === trimOrEmpty(other.email).toLowerCase()) return false;
      }
      return true;
    }
    return {
      size: size,
      member1Complete: memberComplete(0),
      member2Complete: size === 3 ? memberComplete(1) : false,
    };
  }

  // Live recap model: identity line, chosen day keys, workshop picks
  // (null without Day 2), team summary (null without Day 4), and the
  // blocking error — first in section order, ties broken by the
  // error list's own order.
  function recapModel(values, errors) {
    var errs = errors || validateClient(values);
    var days = sortedDays(values.days);
    var name = [trimOrEmpty(values.first_name), trimOrEmpty(values.last_name)]
      .filter(Boolean)
      .join(' ');
    var identityParts = [];
    if (name) identityParts.push(name);
    if (trimOrEmpty(values.email)) identityParts.push(trimOrEmpty(values.email));
    var blocker = null;
    var blockerRank = SECTION_ORDER.length;
    errs.forEach(function (e) {
      var rank = SECTION_ORDER.indexOf(sectionForField(e.field));
      if (rank < blockerRank) {
        blockerRank = rank;
        blocker = { field: e.field, code: e.code };
      }
    });
    var team = values && typeof values.team === 'object' && values.team !== null ? values.team : {};
    return {
      identity: identityParts.join(' — '),
      days: days,
      workshops:
        days.indexOf(WORKSHOP_DAY) === -1
          ? null
          : { am: trimOrEmpty(values.workshop_am), pm: trimOrEmpty(values.workshop_pm) },
      team:
        days.indexOf(HACKATHON_DAY) === -1
          ? null
          : { name: trimOrEmpty(team.name), size: rosterState(values).size },
      blocker: blocker,
    };
  }

  // --- Manage-mode state model (pure; drives the save bar + leave gate) ---

  // A manage snapshot is the comparable slice of a registration:
  // chosen days, workshop picks, team name/membership, and the
  // editable contact fields. The save bar diffs the live snapshot
  // against the one taken when the summary loaded (or last saved).
  function manageSnapshotFromSummary(summary) {
    var a = (summary && summary.attendee) || {};
    var ws = (summary && summary.workshops) || {};
    return {
      days: sortedDays(summary && summary.days),
      workshop_am: trimOrEmpty(ws.am),
      workshop_pm: trimOrEmpty(ws.pm),
      team_name: summary && summary.team ? trimOrEmpty(summary.team.name) : '',
      inTeam: !!(summary && summary.team),
      phone: trimOrEmpty(a.phone),
      city: trimOrEmpty(a.city),
      profile: trimOrEmpty(a.profile),
      organization: trimOrEmpty(a.organization),
    };
  }

  function manageSnapshotFromValues(values, opts) {
    var v = values || {};
    return {
      days: sortedDays(v.days),
      workshop_am: trimOrEmpty(v.workshop_am),
      workshop_pm: trimOrEmpty(v.workshop_pm),
      team_name: trimOrEmpty(v.team_name),
      inTeam: !!(opts && opts.inTeam),
      phone: trimOrEmpty(v.phone),
      city: trimOrEmpty(v.city),
      profile: trimOrEmpty(v.profile),
      organization: trimOrEmpty(v.organization),
    };
  }

  // Pending manage changes as stable keys, in display order: days in
  // event order (Day 4 dropping out of a team also yields
  // day4_removed_leave), then workshops, rename, contact. Workshop
  // picks only count while Day 2 is on — dropping Day 2 already
  // covers the cleared picks.
  function manageDiff(initial, current) {
    var changes = [];
    var before = sortedDays(initial && initial.days);
    var after = sortedDays(current && current.days);
    EVENT_DAYS.forEach(function (day) {
      var was = before.indexOf(day) !== -1;
      var is = after.indexOf(day) !== -1;
      if (is && !was) changes.push('day_added:' + day);
      if (was && !is) {
        changes.push('day_removed:' + day);
        if (day === HACKATHON_DAY && initial && initial.inTeam) {
          changes.push('day4_removed_leave');
        }
      }
    });
    if (after.indexOf(WORKSHOP_DAY) !== -1) {
      if (trimOrEmpty(initial && initial.workshop_am) !== trimOrEmpty(current && current.workshop_am)) {
        changes.push('workshop_am_changed');
      }
      if (trimOrEmpty(initial && initial.workshop_pm) !== trimOrEmpty(current && current.workshop_pm)) {
        changes.push('workshop_pm_changed');
      }
    }
    if (
      initial &&
      initial.inTeam &&
      trimOrEmpty(initial.team_name) !== trimOrEmpty(current && current.team_name)
    ) {
      changes.push('team_renamed');
    }
    var contactChanged = ['phone', 'city', 'profile', 'organization'].some(function (field) {
      return trimOrEmpty(initial && initial[field]) !== trimOrEmpty(current && current[field]);
    });
    if (contactChanged) changes.push('contact_changed');
    return changes;
  }

  // What leaving the team would do, computed from the summary's
  // member list. The attendee is identified by name (the summary
  // builds member names from the same first/last pair), falling back
  // to the leader row for leaders. activeAfter counts active members
  // other than the attendee; aloneName is set only when exactly one
  // identified teammate would remain.
  function leaveGateModel(team, selfName) {
    var members = team && Array.isArray(team.members) ? team.members : [];
    var selfIndex = -1;
    members.forEach(function (member, i) {
      if (selfIndex === -1 && trimOrEmpty(member.name) === trimOrEmpty(selfName)) selfIndex = i;
    });
    if (selfIndex === -1 && team && team.is_leader) {
      members.forEach(function (member, i) {
        if (selfIndex === -1 && member.is_leader) selfIndex = i;
      });
    }
    var othersActive = [];
    members.forEach(function (member, i) {
      if (i !== selfIndex && member.status === 'active') othersActive.push(member.name || '');
    });
    var activeCount = members.filter(function (member) {
      return member.status === 'active';
    }).length;
    // The summary only exists for an active registration, so the
    // attendee is one of the active members even if the name match
    // missed; never report a negative remainder.
    var activeAfter = selfIndex === -1 ? Math.max(0, activeCount - 1) : othersActive.length;
    return {
      activeAfter: activeAfter,
      belowMinimum: activeAfter < 2,
      aloneName: activeAfter === 1 && othersActive.length === 1 ? othersActive[0] : null,
      othersActive: othersActive,
    };
  }

  // Workshop card count label with FR/EN pluralization: singular
  // template for exactly 1, plural otherwise (0 takes the plural).
  function registeredCountText(count, strings) {
    var s = strings || {};
    var tpl = count === 1 ? s.one || s.many || '{count}' : s.many || s.one || '{count}';
    return tpl.replace('{count}', String(count));
  }

  var helpers = {
    EVENT_DAYS: EVENT_DAYS,
    WORKSHOP_DAY: WORKSHOP_DAY,
    HACKATHON_DAY: HACKATHON_DAY,
    PROFILES: PROFILES,
    validateClient: validateClient,
    buildRegisterPayload: buildRegisterPayload,
    buildManagePayload: buildManagePayload,
    buildTeamPayload: buildTeamPayload,
    checkinUrl: checkinUrl,
    sectionCompleteness: sectionCompleteness,
    recapModel: recapModel,
    rosterState: rosterState,
    manageDiff: manageDiff,
    leaveGateModel: leaveGateModel,
    manageSnapshotFromSummary: manageSnapshotFromSummary,
    manageSnapshotFromValues: manageSnapshotFromValues,
    registeredCountText: registeredCountText,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = helpers;
  }
  if (typeof window !== 'undefined') {
    window.SWRegistration = helpers;
  }
  if (typeof document === 'undefined') return;

  // --- DOM section ---

  var S = window.SW_STRINGS || {};
  var ERRORS = S.errors || {};
  var locale = (document.documentElement.lang || 'fr').toLowerCase().indexOf('en') === 0 ? 'en' : 'fr';

  function $(id) {
    return document.getElementById(id);
  }
  function show(el) {
    if (el) el.hidden = false;
  }
  function hide(el) {
    if (el) el.hidden = true;
  }
  function msg(code) {
    return ERRORS[code] || S.genericError || code;
  }

  var form = $('registration-form');
  if (!form) return;

  var params = new URLSearchParams(window.location.search);
  var manageToken = params.get('manage');
  var testMode = params.get('test') === '1';
  // The manage token is a bearer secret (audit M4): keep it in JS
  // memory only and strip it from the address bar, so it does not
  // linger in browser history or leak via a copied/shared URL. The
  // emailed link still works — this runs after the token is read.
  if (manageToken && window.history && typeof window.history.replaceState === 'function') {
    params.delete('manage');
    var remaining = params.toString();
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (remaining ? '?' + remaining : ''),
    );
  }
  var workshopsById = {};
  var manageSummary = null;
  // Frozen (manage read-only after the 11 April freeze): once true,
  // every render path must keep inputs disabled — including workshop
  // radios created by a late availability response.
  var frozen = false;
  // True only after the availability options actually rendered; while
  // false, payloads omit the workshop keys (see build*Payload).
  var workshopsReady = false;
  // Manage-mode team state (from the summary): drives the rename
  // field, the leave-team gate and the payload/validation options.
  var currentTeamName = '';
  var currentTeamLeader = false;
  // Manage save-bar state: the snapshot the live form diffs against
  // (taken at prefill and after every successful save), whether the
  // last action was a save (drives the saved message), and the
  // leave-team gate's confirm latch (reset whenever Day 4 is back on).
  var manageInitial = null;
  var manageJustSaved = false;
  var manageSaving = false;
  var leaveGateConfirmed = false;
  // Direction C register-mode state: which fields the attendee has
  // interacted with (error display is gated on blur / submit attempt),
  // standing server 422 errors (cleared on the next edit), the
  // scroll-spy's active section, and collapsible-card state. All of
  // it stays inert in manage mode (Task 4 rebuilds manage).
  var touchedFields = {};
  var submitAttempted = false;
  var serverErrors = [];
  var activeSection = 'coords';
  var coordsCollapsed = false;
  var memberCollapsed = { 1: false, 2: false };
  var navDefaults = null;
  var lastNavState = null;

  // Field error display: one slot per field (id err-<field>), summary on top.
  var ERROR_SLOTS = {
    first_name: 'err-first_name',
    last_name: 'err-last_name',
    email: 'err-email',
    phone: 'err-phone',
    city: 'err-city',
    profile: 'err-profile',
    organization: 'err-organization',
    days: 'err-days',
    consent: 'err-consent',
    workshop_am: 'err-workshops',
    workshop_pm: 'err-workshops',
    workshops: 'err-workshops',
    team: 'err-team',
    'team.name': 'err-team_name',
    'team.members': 'err-team_size',
    team_name: 'err-team_name_manage',
  };

  // Server team-member errors namespace the field
  // (team.members[0].email); map them to the member block's slot and
  // input (m1-email, err-m1-email).
  function memberFieldParts(field) {
    var match = /^team\.members\[(\d+)\]\.(\w+)$/.exec(field || '');
    return match ? { index: Number(match[1]), name: match[2] } : null;
  }
  function slotForField(field) {
    var parts = memberFieldParts(field);
    if (parts) return $('err-m' + (parts.index + 1) + '-' + parts.name);
    var slotId = ERROR_SLOTS[field];
    return slotId ? $(slotId) : null;
  }
  function inputForField(field) {
    var parts = memberFieldParts(field);
    if (parts) return $('m' + (parts.index + 1) + '-' + parts.name);
    if (field === 'team.name') return $('f-team-name');
    if (field === 'team_name') return $('f-team-name-manage');
    if (field === 'team') return $('day-' + HACKATHON_DAY);
    return (
      form.querySelector('[name="' + field + '"]') ||
      form.querySelector('[name="' + field + '[]"]')
    );
  }

  function clearErrors() {
    Object.keys(ERROR_SLOTS).forEach(function (field) {
      var slot = $(ERROR_SLOTS[field]);
      if (slot) {
        slot.textContent = '';
        slot.hidden = true;
      }
    });
    form.querySelectorAll('.field-error').forEach(function (slot) {
      slot.textContent = '';
      slot.hidden = true;
    });
    var summary = $('form-error-summary');
    summary.textContent = '';
    summary.hidden = true;
    form.querySelectorAll('[aria-invalid="true"]').forEach(function (el) {
      el.removeAttribute('aria-invalid');
    });
  }

  function showErrors(errors, summaryText) {
    clearErrors();
    var summary = $('form-error-summary');
    var lines = [];
    errors.forEach(function (e) {
      var text = msg(e.code);
      var slot = slotForField(e.field);
      if (slot) {
        slot.textContent = slot.textContent ? slot.textContent + ' ' + text : text;
        slot.hidden = false;
      }
      lines.push(text);
      var input = inputForField(e.field);
      if (input) input.setAttribute('aria-invalid', 'true');
    });
    summary.textContent = summaryText || (S.fixErrors || '') + ' ' + lines.join(' ');
    summary.hidden = false;
    summary.focus();
    afterErrorDisplay(errors);
  }

  function showSummaryError(text) {
    clearErrors();
    var summary = $('form-error-summary');
    summary.textContent = text;
    summary.hidden = false;
    summary.focus();
  }

  function gatherValues() {
    var days = [];
    form.querySelectorAll('input[name="days[]"]:checked').forEach(function (el) {
      days.push(el.value);
    });
    function radioValue(name) {
      var el = form.querySelector('input[name="' + name + '"]:checked');
      return el ? el.value : '';
    }
    function memberValues(n) {
      function val(field) {
        var el = $('m' + n + '-' + field);
        return el ? el.value : '';
      }
      return {
        first_name: val('first_name'),
        last_name: val('last_name'),
        email: val('email'),
        phone: val('phone'),
        city: val('city'),
        profile: val('profile'),
        organization: val('organization'),
      };
    }
    var size = radioValue('team_size') === '3' ? 3 : 2;
    return {
      first_name: $('f-first_name') ? $('f-first_name').value : '',
      last_name: $('f-last_name') ? $('f-last_name').value : '',
      email: $('f-email') ? $('f-email').value : '',
      phone: $('f-phone').value,
      city: $('f-city').value,
      profile: $('f-profile').value,
      organization: $('f-organization').value,
      days: days,
      workshop_am: radioValue('workshop_am'),
      workshop_pm: radioValue('workshop_pm'),
      consent: $('f-consent') ? $('f-consent').checked : false,
      website: $('f-website') ? $('f-website').value : '',
      locale: locale,
      team: {
        name: $('f-team-name') ? $('f-team-name').value : '',
        size: size,
        members: [memberValues(1), memberValues(2)],
      },
      team_name: $('f-team-name-manage') ? $('f-team-name-manage').value : '',
    };
  }

  // Register mode: Day 4 reveals the team section; the size radios
  // toggle the second member block. Manage mode: the team section
  // stays hidden (the manage-team card carries team UI); Day 4
  // unchecks go through the leave-team gate (onDay4Change).
  function syncTeamSection() {
    var day4 = $('day-' + HACKATHON_DAY);
    var day4Checked = !!(day4 && day4.checked);
    var section = $('team-section');
    if (section) section.hidden = manageToken ? true : !day4Checked;
    // The section wrapper mirrors the fieldset so no empty gap is
    // left when the team section is hidden.
    var wrapper = $('sec-team');
    if (wrapper && section) wrapper.hidden = section.hidden;
    var size3 = form.querySelector('input[name="team_size"][value="3"]');
    var isSize3 = !!(size3 && size3.checked);
    // Roster visibility is toggled here in JS (the :has() CSS alone
    // would leave the card visible in engines without :has()).
    var member2Card = $('member-2-card');
    if (member2Card) member2Card.hidden = !isSize3;
    var addSlot = $('team-add-member');
    if (addSlot) addSlot.hidden = isSize3;
    var member1 = $('member-1');
    if (member1) member1.hidden = memberCollapsed[1];
    var member2 = $('member-2');
    if (member2) member2.hidden = !isSize3 || memberCollapsed[2];
    syncSegmentedTeamSize(isSize3);
  }

  // The segmented 2/3 control mirrors the team_size radios (the
  // state of record); every size change — segmented tap, add slot,
  // remove button — re-syncs the pressed state here.
  function syncSegmentedTeamSize(isSize3) {
    var seg2 = $('team-size-seg-2');
    var seg3 = $('team-size-seg-3');
    if (seg2) seg2.setAttribute('aria-pressed', isSize3 ? 'false' : 'true');
    if (seg3) seg3.setAttribute('aria-pressed', isSize3 ? 'true' : 'false');
  }

  function syncWorkshopFieldset() {
    var day2 = $('day-' + WORKSHOP_DAY);
    var day2Checked = !!(day2 && day2.checked);
    // Frozen wins over Day-2: the fieldset and every radio stay
    // disabled, but picks are NOT cleared (the frozen view must keep
    // showing the attendee's choices).
    var enabled = day2Checked && !frozen;
    var fieldset = $('workshops-fieldset');
    if (fieldset) fieldset.disabled = !enabled;
    ['workshop_am', 'workshop_pm'].forEach(function (name) {
      form.querySelectorAll('input[name="' + name + '"]').forEach(function (el) {
        el.disabled = !enabled;
        if (!day2Checked) el.checked = el.value === '';
      });
    });
    // Direction C: the Ateliers section exists only while Day 2 is
    // on, in both modes (manage included since the Task 4 rebuild).
    var wrapper = $('sec-workshops');
    if (wrapper) wrapper.hidden = !day2Checked;
    syncCardSelection();
  }

  function renderWorkshopOptions(workshops) {
    ['am', 'pm'].forEach(function (slot) {
      var container = $('workshop-' + slot + '-options');
      if (!container) return;
      container.textContent = '';
      var none = document.createElement('label');
      none.className = 'ws-card';
      var noneInput = document.createElement('input');
      noneInput.type = 'radio';
      noneInput.name = 'workshop_' + slot;
      noneInput.value = '';
      noneInput.checked = true;
      none.appendChild(noneInput);
      var noneTitle = document.createElement('span');
      noneTitle.className = 'ws-title';
      noneTitle.textContent = S.noPreference || '—';
      none.appendChild(noneTitle);
      container.appendChild(none);
      workshops
        .filter(function (w) {
          return w.slot === slot;
        })
        .forEach(function (w) {
          workshopsById[w.id] = w;
          var label = document.createElement('label');
          label.className = 'ws-card';
          var input = document.createElement('input');
          input.type = 'radio';
          input.name = 'workshop_' + slot;
          input.value = w.id;
          label.appendChild(input);
          var title = locale === 'en' ? w.title_en : w.title_fr;
          var countText = registeredCountText(w.count, {
            one: S.registeredCountOne,
            many: S.registeredCount,
          });
          var titleSpan = document.createElement('span');
          titleSpan.className = 'ws-title';
          titleSpan.textContent = title;
          label.appendChild(titleSpan);
          var count = document.createElement('span');
          count.className = 'count';
          count.textContent = '(' + countText + ')';
          label.appendChild(count);
          container.appendChild(label);
        });
    });
    workshopsReady = true;
    // syncWorkshopFieldset honors the frozen flag, so radios created
    // by a late availability response stay disabled in frozen mode.
    syncWorkshopFieldset();
    // Manage prefill may have run before the options existed; re-apply
    // its picks now that the radios are in the DOM, then refresh the
    // save bar (workshop picks are comparable only from here on).
    if (manageSummary) applyWorkshopPicks(manageSummary);
    if (manageToken) refreshManageState();
  }

  function applyWorkshopPicks(summary) {
    ['am', 'pm'].forEach(function (slot) {
      var picked = summary.workshops ? summary.workshops[slot] : null;
      form.querySelectorAll('input[name="workshop_' + slot + '"]').forEach(function (el) {
        el.checked = picked ? el.value === picked : el.value === '';
      });
    });
    syncCardSelection();
  }

  function workshopsUnavailable() {
    ['am', 'pm'].forEach(function (slot) {
      var container = $('workshop-' + slot + '-options');
      if (container) container.textContent = S.workshopsUnavailable || '';
    });
  }

  function setFormDisabled(disabled) {
    form.querySelectorAll('input, select, button').forEach(function (el) {
      el.disabled = disabled;
    });
    // Disable the fieldsets themselves too, so controls rendered later
    // (workshop radios) inherit the disabled state.
    form.querySelectorAll('fieldset').forEach(function (el) {
      el.disabled = disabled;
    });
    if (!disabled) {
      syncWorkshopFieldset();
      syncTeamSection();
    }
  }

  function hideAllPanels() {
    ['confirmation-panel', 'neutral-panel', 'cancelled-panel', 'invalid-link-panel'].forEach(
      function (id) {
        hide($(id));
      },
    );
  }

  function showPanel(id) {
    hideAllPanels();
    hide($('registration-form-wrap'));
    show($(id));
    var heading = $(id) ? $(id).querySelector('h2') : null;
    if (heading) {
      heading.setAttribute('tabindex', '-1');
      heading.focus();
    }
  }

  function dayLabel(day) {
    var el = $('day-' + day);
    if (el && el.dataset && el.dataset.label) return el.dataset.label;
    return day;
  }

  function workshopTitle(id) {
    var w = workshopsById[id];
    if (!w) return id;
    return locale === 'en' ? w.title_en : w.title_fr;
  }

  function renderSummary(days, workshops) {
    var list = $('conf-summary');
    list.textContent = '';
    (days || []).forEach(function (day) {
      var li = document.createElement('li');
      li.textContent = dayLabel(day);
      list.appendChild(li);
    });
    if (workshops) {
      ['am', 'pm'].forEach(function (slot) {
        if (workshops[slot]) {
          var li = document.createElement('li');
          li.textContent =
            (slot === 'am' ? S.morningWorkshop : S.afternoonWorkshop) +
            ' : ' +
            workshopTitle(workshops[slot]);
          list.appendChild(li);
        }
      });
    }
  }

  // Team outcomes on the confirmation panel. Register responses list
  // {name, reference?, status:'processed'} with the leader first;
  // manage summaries list {name, is_leader, status:'active'|
  // 'cancelled'}. Register rows are uniform by design (audit H2):
  // the leader keeps their reference chip + "QR envoyé ✓", and every
  // other member reads "E-mail envoyé ✓" — a freshly registered
  // member and one who already held a registration look identical,
  // so the panel cannot reveal a third party's registration status.
  // Manage saves keep today's rendering (only the saver's e-mail is
  // sent).
  function renderTeamOutcomes(team, savedMode) {
    var block = $('conf-team');
    if (!block) return;
    if (!team || !Array.isArray(team.members) || team.members.length === 0) {
      block.hidden = true;
      return;
    }
    var nameEl = $('conf-team-name');
    if (nameEl) nameEl.textContent = team.name || '';
    var list = $('conf-team-list');
    list.textContent = '';
    team.members.forEach(function (member, i) {
      var li = document.createElement('li');
      var isLeader = member.is_leader === true || (member.is_leader === undefined && i === 0);
      li.appendChild(document.createTextNode(member.name || ''));
      if (isLeader) {
        li.appendChild(document.createTextNode(' (' + (S.teamLeaderLabel || '') + ')'));
      } else if (!savedMode) {
        li.appendChild(document.createTextNode(' (' + (S.teamMemberLabel || '') + ')'));
      }
      if (member.status === 'cancelled') {
        li.appendChild(document.createTextNode(' — ' + (S.teamMemberCancelled || '')));
      } else if (member.reference) {
        li.appendChild(document.createTextNode(' — '));
        var chip = document.createElement('span');
        chip.className = 'ref-chip';
        chip.textContent = member.reference;
        li.appendChild(chip);
        if (!savedMode) li.appendChild(document.createTextNode(' — ' + (S.qrSent || '')));
      } else if (!savedMode) {
        li.appendChild(document.createTextNode(' — ' + (S.teamEmailSent || '')));
      }
      list.appendChild(li);
    });
    block.hidden = false;
  }

  function showConfirmation(reference, days, workshops, savedMode, team) {
    // The entry QR is delivered by email only (organizer decision
    // 2026-12-16); the page confirms with the reference and program.
    $('conf-reference').textContent = reference;
    show($('conf-qr-note'));
    $('conf-email-note').textContent = savedMode ? S.savedEmailNote || '' : S.emailNote || '';
    renderSummary(days, workshops);
    renderTeamOutcomes(team, savedMode);
    showPanel('confirmation-panel');
  }

  function showClosed() {
    hide($('registration-form-wrap'));
    hideAllPanels();
    show($('closed-panel'));
    // Nobody can have a confirmation email before opening day.
    hide($('resend-section'));
    document.body.classList.remove('reg-open');
  }

  function showForm() {
    hide($('closed-panel'));
    show($('registration-form-wrap'));
    show($('resend-section'));
    document.body.classList.add('reg-open');
  }

  function testPin() {
    if (!testMode) return null;
    var field = $('f-test-pin');
    var pin = field ? field.value.trim() : '';
    if (pin) {
      try {
        window.sessionStorage.setItem('sw-test-pin', pin);
      } catch (e) {
        /* sessionStorage unavailable: PIN lives for this page only */
      }
    }
    return pin;
  }

  function clearTestPin() {
    try {
      window.sessionStorage.removeItem('sw-test-pin');
    } catch (e) {
      /* nothing stored */
    }
    var field = $('f-test-pin');
    if (field) {
      field.value = '';
      field.focus();
    }
  }

  function postJson(url, body, extraHeaders) {
    var headers = { 'content-type': 'application/json' };
    if (extraHeaders) {
      Object.keys(extraHeaders).forEach(function (k) {
        headers[k] = extraHeaders[k];
      });
    }
    return fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(body) });
  }

  // --- Turnstile (audit H7; active only when /api/config returns a
  // site key — otherwise no script loads and payloads are unchanged)
  var turnstileSiteKey = null;
  var turnstileTokens = { register: '', resend: '' };
  var turnstileWidgetIds = { register: null, resend: null };

  function renderTurnstileWidgets() {
    if (!window.turnstile || !turnstileSiteKey) return;
    [
      ['register', 'turnstile-register'],
      ['resend', 'turnstile-resend'],
    ].forEach(function (pair) {
      var slot = $(pair[1]);
      if (!slot || turnstileWidgetIds[pair[0]] !== null) return;
      slot.hidden = false;
      turnstileWidgetIds[pair[0]] = window.turnstile.render(slot, {
        sitekey: turnstileSiteKey,
        theme: 'dark',
        language: locale,
        callback: function (token) {
          turnstileTokens[pair[0]] = token;
        },
        'expired-callback': function () {
          turnstileTokens[pair[0]] = '';
        },
        'error-callback': function () {
          turnstileTokens[pair[0]] = '';
        },
      });
    });
  }

  function resetTurnstile(which) {
    turnstileTokens[which] = '';
    if (window.turnstile && turnstileWidgetIds[which] !== null) {
      try {
        window.turnstile.reset(turnstileWidgetIds[which]);
      } catch (err) {
        // A reset failure only means the next submit asks for a
        // fresh tick; never block the form on it.
      }
    }
  }

  function initTurnstile() {
    fetch('/api/config')
      .then(function (res) {
        return res.ok ? res.json() : null;
      })
      .then(function (body) {
        if (!body || !body.turnstile_site_key) return;
        turnstileSiteKey = body.turnstile_site_key;
        var script = document.createElement('script');
        script.src =
          'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        script.onload = renderTurnstileWidgets;
        document.head.appendChild(script);
      })
      .catch(function () {
        // Config is an enhancement probe: without it the form works
        // exactly as before (the server enforces only when its own
        // secret is set, and keys are set together).
      });
  }

  function handleRegisterSubmit(event) {
    event.preventDefault();
    // A submit attempt lifts the error-display gate: from here on,
    // field errors and the recap blocker track live edits.
    submitAttempted = true;
    serverErrors = [];
    clearErrors();
    var values = gatherValues();
    var errors = validateClient(values);
    if (errors.length > 0) {
      showErrors(errors);
      return;
    }
    if (turnstileSiteKey && !turnstileTokens.register) {
      showSummaryError(S.captchaFailed || S.genericError || '');
      return;
    }
    var btn = $('submit-btn');
    btn.disabled = true;
    btn.textContent = S.submitting || btn.textContent;
    var headers = {};
    if (testMode) headers['x-test-pin'] = testPin();
    postJson(
      '/api/register',
      buildRegisterPayload(values, {
        workshopsReady: workshopsReady,
        turnstileToken: turnstileTokens.register,
      }),
      headers,
    )
      .then(function (res) {
        return res.json().then(
          function (body) {
            return { status: res.status, body: body };
          },
          function () {
            return { status: res.status, body: {} };
          },
        );
      })
      .then(function (r) {
        if (r.status === 201) {
          showConfirmation(r.body.reference, r.body.days, r.body.workshops, false, r.body.team);
        } else if (r.status === 200 && r.body.status === 'manage_link_sent') {
          showPanel('neutral-panel');
        } else if (r.status === 403 && testMode) {
          // A mistyped test PIN must not loop into the closed panel
          // forever: drop the stored PIN so the next submit re-prompts.
          clearTestPin();
          showSummaryError(S.testPinRejected || S.genericError || '');
        } else if (r.status === 403) {
          showClosed();
        } else if (r.status === 422 && Array.isArray(r.body.errors)) {
          // Standing server errors drive the nav/recap state until the
          // attendee edits something (then client validation takes over).
          serverErrors = r.body.errors;
          showErrors(r.body.errors);
        } else if (r.status === 429) {
          showSummaryError(S.rateLimited || msg('rate_limited'));
        } else if (r.status === 400 && r.body.error === 'captcha_failed') {
          showSummaryError(S.captchaFailed || S.genericError || '');
        } else {
          showSummaryError(S.genericError || '');
        }
      })
      .catch(function () {
        showSummaryError(S.networkError || S.genericError || '');
      })
      .finally(function () {
        btn.disabled = false;
        btn.textContent = S.submitLabel || btn.textContent;
        // Turnstile tokens are single-use: every attempt consumes
        // the tick, so re-arm the widget for the next one.
        resetTurnstile('register');
      });
  }

  function applyFrozen() {
    frozen = true;
    show($('frozen-note'));
    setFormDisabled(true);
    hide($('submit-btn'));
    hide($('cancel-btn'));
    hide($('manage-save-bar'));
    hide($('manage-danger'));
    closeLeaveGate();
  }

  function handleManageSubmit(event) {
    event.preventDefault();
    clearErrors();
    var values = gatherValues();
    var errors = validateClient(values, {
      manage: true,
      hasTeam: !!(manageSummary && manageSummary.team),
      teamLeader: currentTeamLeader,
    });
    if (errors.length > 0) {
      showErrors(errors);
      return;
    }
    var btn = $('submit-btn');
    btn.disabled = true;
    manageSaving = true;
    postJson(
      '/api/manage/' + encodeURIComponent(manageToken),
      buildManagePayload(values, {
        workshopsReady: workshopsReady,
        teamLeader: currentTeamLeader,
        currentTeamName: currentTeamName,
      }),
    )
      .then(function (res) {
        return res.json().then(
          function (body) {
            return { status: res.status, body: body };
          },
          function () {
            return { status: res.status, body: {} };
          },
        );
      })
      .then(function (r) {
        if (r.status === 200) {
          // Stay on the manage page: re-render from the returned
          // summary (identity/team cards, form state), re-snapshot
          // so the diff returns to empty, and let the save bar show
          // its saved state until the next edit.
          manageSummary = r.body;
          manageJustSaved = true;
          prefillManage(r.body);
        } else if (r.status === 401) {
          showPanel('invalid-link-panel');
        } else if (r.status === 403 && r.body.error === 'frozen') {
          applyFrozen();
          showSummaryError(S.frozenError || '');
        } else if (r.status === 403 && r.body.error === 'cancelled') {
          showPanel('cancelled-panel');
        } else if (r.status === 422 && r.body.error === 'day_checked_in') {
          showSummaryError(S.dayCheckedIn || '');
        } else if (r.status === 422 && Array.isArray(r.body.errors)) {
          showErrors(r.body.errors);
        } else if (r.status === 429) {
          showSummaryError(S.rateLimited || '');
        } else {
          showSummaryError(S.genericError || '');
        }
      })
      .catch(function () {
        showSummaryError(S.networkError || S.genericError || '');
      })
      .finally(function () {
        // The save bar owns the button state now: enabled exactly
        // when the diff is non-empty.
        manageSaving = false;
        if (!frozen) refreshManageState();
      });
  }

  function handleCancel() {
    // Inline two-step confirm (no native dialog): first click asks,
    // the explicit "yes" button performs the cancellation.
    hide($('cancel-btn'));
    show($('cancel-confirm'));
    var yes = $('cancel-yes-btn');
    if (yes) yes.focus();
  }

  function handleCancelNo() {
    hide($('cancel-confirm'));
    show($('cancel-btn'));
  }

  function handleCancelYes() {
    var btn = $('cancel-yes-btn');
    btn.disabled = true;
    postJson('/api/manage/' + encodeURIComponent(manageToken) + '/cancel', {})
      .then(function (res) {
        return res.json().then(
          function (body) {
            return { status: res.status, body: body };
          },
          function () {
            return { status: res.status, body: {} };
          },
        );
      })
      .then(function (r) {
        if (r.status === 200) {
          showPanel('cancelled-panel');
        } else if (r.status === 401) {
          showPanel('invalid-link-panel');
        } else if (r.status === 403 && r.body.error === 'checked_in') {
          showSummaryError(S.cancelCheckedIn || '');
        } else if (r.status === 403 && r.body.error === 'frozen') {
          applyFrozen();
          showSummaryError(S.frozenError || '');
        } else if (r.status === 403 && r.body.error === 'cancelled') {
          showPanel('cancelled-panel');
        } else {
          showSummaryError(S.genericError || '');
        }
      })
      .catch(function () {
        showSummaryError(S.networkError || S.genericError || '');
      })
      .finally(function () {
        if (!frozen) btn.disabled = false;
      });
  }

  // --- Manage save bar + leave-team gate ---

  function manageSelfName() {
    var a = (manageSummary && manageSummary.attendee) || {};
    return trimOrEmpty((a.first_name || '') + ' ' + (a.last_name || ''));
  }

  function currentManageSnapshot() {
    var snap = manageSnapshotFromValues(gatherValues(), {
      inTeam: !!(manageSummary && manageSummary.team),
    });
    // While the workshop options never rendered, the picks are not
    // comparable (and the payload omits them): diff against the
    // initial picks so the bar never invents a workshop change.
    if (!workshopsReady && manageInitial) {
      snap.workshop_am = manageInitial.workshop_am;
      snap.workshop_pm = manageInitial.workshop_pm;
    }
    return snap;
  }

  function changeWord(key) {
    if (key.indexOf('day_added:') === 0) {
      return (S.changeDayAdded || '').replace('{n}', String(EVENT_DAYS.indexOf(key.slice(10)) + 1));
    }
    if (key.indexOf('day_removed:') === 0) {
      return (S.changeDayRemoved || '').replace('{n}', String(EVENT_DAYS.indexOf(key.slice(12)) + 1));
    }
    if (key === 'day4_removed_leave') return S.changeDay4Leave || '';
    if (key === 'workshop_am_changed') return S.changeWorkshopAm || '';
    if (key === 'workshop_pm_changed') return S.changeWorkshopPm || '';
    if (key === 'team_renamed') return S.changeTeamRenamed || '';
    if (key === 'contact_changed') return S.changeContact || '';
    return key;
  }

  // The sticky save bar is manage mode's orientation anchor (no pill
  // bar / rail here): it names every pending change in plain words,
  // disables saving while clean, and shows the saved state after a
  // successful POST until the next edit.
  function renderManageSaveBar() {
    var bar = $('manage-save-bar');
    if (!bar || !manageInitial) return;
    var diff = manageDiff(manageInitial, currentManageSnapshot());
    // The leave line already says Day 4 was removed; listing the
    // plain removal too would say it twice. The headline count
    // must match the lines actually shown, so both read `visible`.
    var visible = diff.filter(function (key) {
      return !(key === 'day_removed:' + HACKATHON_DAY && diff.indexOf('day4_removed_leave') !== -1);
    });
    var summary = $('manage-changes-summary');
    var list = $('manage-changes-list');
    if (list) list.textContent = '';
    if (diff.length === 0) {
      if (summary) summary.textContent = manageJustSaved ? S.manageSaved || '' : S.manageNoChanges || '';
    } else {
      if (summary) {
        summary.textContent = (S.manageChangesCount || '{count}').replace('{count}', String(visible.length));
      }
      if (list) {
        visible.forEach(function (key) {
          var li = document.createElement('li');
          li.textContent = changeWord(key);
          list.appendChild(li);
        });
      }
    }
    var btn = $('submit-btn');
    if (btn && !frozen) btn.disabled = manageSaving || diff.length === 0;
  }

  function renderManageDaysState() {
    var el = $('manage-days-state');
    if (!el) return;
    var days = sortedDays(gatherValues().days);
    el.textContent = days.length > 0 ? daysShortText(days) : '—';
    el.hidden = false;
  }

  function refreshManageState() {
    if (!manageToken) return;
    renderManageDaysState();
    renderManageSaveBar();
  }

  function leaveGateText() {
    var team = manageSummary.team;
    var model = leaveGateModel(team, manageSelfName());
    var lead = (S.leaveGateLead || '').replace('{name}', team.name || '');
    var consequence;
    if (model.activeAfter === 0) {
      consequence = S.leaveGateSole || '';
    } else if (model.aloneName) {
      consequence = (S.leaveGateAlone || '').replace('{name}', model.aloneName);
    } else if (model.belowMinimum) {
      consequence = (S.teamBelowMinWarning || '').replace('{count}', String(model.activeAfter));
    } else {
      consequence = (S.leaveGateContinues || '').replace('{count}', String(model.activeAfter));
    }
    return lead + ' ' + consequence;
  }

  function openLeaveGate() {
    var text = $('leave-gate-text');
    if (text) text.textContent = leaveGateText();
    show($('leave-team-hint'));
    var keep = $('leave-gate-keep');
    if (keep) keep.focus();
  }

  function closeLeaveGate() {
    hide($('leave-team-hint'));
  }

  // Day 4 unchecks in a team are gated: the checkbox stays checked
  // until the attendee explicitly confirms leaving, so nothing
  // toggles before the consequence has been read.
  function onDay4Change() {
    var day4 = $('day-' + HACKATHON_DAY);
    if (
      manageToken &&
      manageSummary &&
      manageSummary.team &&
      day4 &&
      !day4.checked &&
      !leaveGateConfirmed &&
      !frozen
    ) {
      day4.checked = true;
      syncCardSelection();
      openLeaveGate();
      return;
    }
    if (day4 && day4.checked) {
      leaveGateConfirmed = false;
      closeLeaveGate();
    }
    syncTeamSection();
    refreshManageState();
  }

  function onLeaveGateKeep() {
    closeLeaveGate();
    var day4 = $('day-' + HACKATHON_DAY);
    if (day4) day4.focus();
  }

  function onLeaveGateConfirm() {
    leaveGateConfirmed = true;
    closeLeaveGate();
    var day4 = $('day-' + HACKATHON_DAY);
    if (day4) {
      day4.checked = false;
      day4.focus();
    }
    syncCardSelection();
    syncTeamSection();
    refreshManageState();
  }

  function renderManageTeam(summary) {
    var block = $('manage-team');
    if (!block) return;
    var team = summary.team;
    currentTeamLeader = !!(team && team.is_leader);
    currentTeamName = team ? team.name || '' : '';
    if (!team) {
      block.hidden = true;
      return;
    }
    var role = team.is_leader ? S.teamLeaderLabel || '' : S.teamMemberLabel || '';
    $('manage-team-line').textContent = (S.teamLineManage || '{name} {role}')
      .replace('{name}', team.name || '')
      .replace('{role}', role);
    var list = $('manage-team-members');
    list.textContent = '';
    var activeCount = 0;
    (team.members || []).forEach(function (member) {
      if (member.status === 'active') activeCount += 1;
      var li = document.createElement('li');
      if (member.status === 'cancelled') li.className = 'is-cancelled';
      var avatar = document.createElement('span');
      avatar.className = 'avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = initials(member.name || '');
      var name = document.createElement('span');
      name.className = 'member-name';
      name.textContent = member.name || '';
      var roleChip = document.createElement('span');
      roleChip.className = 'chip ' + (member.is_leader ? 'status-ok' : 'status-neutral');
      roleChip.textContent = member.is_leader ? S.teamLeaderLabel || '' : S.teamMemberLabel || '';
      var statusChip = document.createElement('span');
      if (member.status === 'cancelled') {
        statusChip.className = 'chip status-bad';
        statusChip.textContent = S.teamMemberCancelled || '';
      } else {
        statusChip.className = 'chip status-ok';
        statusChip.textContent = S.memberActive || '';
      }
      li.appendChild(avatar);
      li.appendChild(name);
      li.appendChild(roleChip);
      li.appendChild(statusChip);
      list.appendChild(li);
    });
    // Minimum warning: amber at exactly 2 active (the minimum),
    // stronger below it — the team cannot play under 2.
    var warning = $('manage-team-warning');
    if (warning) {
      if (activeCount <= 1) {
        warning.textContent = (S.teamBelowMinWarning || '').replace('{count}', String(activeCount));
        warning.className = 'manage-team-warning is-below';
        warning.hidden = false;
      } else if (activeCount === 2) {
        warning.textContent = (S.teamMinWarning || '').replace('{count}', String(activeCount));
        warning.className = 'manage-team-warning';
        warning.hidden = false;
      } else {
        warning.hidden = true;
      }
    }
    var renameRow = $('team-rename-row');
    if (renameRow) renameRow.hidden = !team.is_leader;
    var renameInput = $('f-team-name-manage');
    if (renameInput) renameInput.value = team.name || '';
    block.hidden = false;
  }

  function prefillManage(summary) {
    var a = summary.attendee || {};
    var fullName = trimOrEmpty((a.first_name || '') + ' ' + (a.last_name || ''));
    $('manage-identity-name').textContent = fullName;
    $('manage-identity-email').textContent = a.email || '';
    $('manage-reference').textContent = summary.reference || '';
    var avatar = $('manage-avatar');
    if (avatar) avatar.textContent = initials(fullName);
    var statusChip = $('manage-status-chip');
    if (statusChip) {
      var cancelled = summary.status === 'cancelled';
      statusChip.textContent = cancelled ? S.manageCancelledChip || '' : S.manageRegistered || '';
      statusChip.className = 'chip ' + (cancelled ? 'status-bad' : 'status-ok');
    }
    show($('manage-identity'));
    $('f-phone').value = a.phone || '';
    $('f-city').value = a.city || '';
    $('f-profile').value = a.profile || '';
    $('f-organization').value = a.organization || '';
    // Set every day explicitly (not just check the listed ones):
    // prefill also runs after a save, where a removed day must
    // actually uncheck.
    EVENT_DAYS.forEach(function (day) {
      var el = $('day-' + day);
      if (el) el.checked = (summary.days || []).indexOf(day) !== -1;
    });
    syncWorkshopFieldset();
    manageSummary = summary;
    applyWorkshopPicks(summary);
    renderManageTeam(summary);
    syncTeamSection();
    // Prefill sets checked/value without events: mirror the card and
    // chip selection visuals to match.
    syncCardSelection();
    syncProfileChips();
    show($('manage-danger'));
    hide($('cancel-confirm'));
    show($('cancel-btn'));
    $('submit-btn').textContent = S.saveLabel || $('submit-btn').textContent;
    // Snapshot the loaded (or just-saved) state: the save bar diffs
    // the live form against this until the next successful save.
    manageInitial = manageSnapshotFromSummary(summary);
    leaveGateConfirmed = false;
    closeLeaveGate();
    refreshManageState();
    if (!summary.editable) applyFrozen();
  }

  function initManage() {
    hide($('form-intro'));
    // The identity fieldset now also holds phone/city/profile/
    // organization (Task 2 layout). Manage mode hides only the
    // immutable name/e-mail rows so the contact fields stay editable,
    // as before the redesign; the manage-identity block above shows
    // the name and e-mail read-only.
    ['f-first_name', 'f-last_name', 'f-email'].forEach(function (id) {
      var el = $(id);
      var wrap = el && el.closest ? el.closest('.field') : null;
      if (wrap) wrap.hidden = true;
    });
    hide($('coords-collapse-btn'));
    hide($('consent-row'));
    // Manage mode has no pill bar / rail / recap (design resolution
    // 7): the sticky save bar is the orientation anchor, and the
    // submit button is rehomed into it (same ID, same form submit).
    hide($('section-nav'));
    hide($('progress-rail'));
    hide($('sec-recap'));
    var saveBar = $('manage-save-bar');
    var submitBtn = $('submit-btn');
    if (saveBar && submitBtn) saveBar.appendChild(submitBtn);
    show(saveBar);
    // The save bar owns submit enablement, but it only renders
    // once the summary prefill lands (renderManageSaveBar returns
    // early while manageInitial is null). Keep submit disabled
    // until then: a fast edit + save before prefill would POST a
    // partial payload over the real booking.
    if (submitBtn) submitBtn.disabled = true;
    var gateKeep = $('leave-gate-keep');
    if (gateKeep) gateKeep.addEventListener('click', onLeaveGateKeep);
    var gateConfirm = $('leave-gate-confirm');
    if (gateConfirm) gateConfirm.addEventListener('click', onLeaveGateConfirm);
    form.addEventListener('submit', handleManageSubmit);
    $('cancel-btn').addEventListener('click', handleCancel);
    var cancelYes = $('cancel-yes-btn');
    if (cancelYes) cancelYes.addEventListener('click', handleCancelYes);
    var cancelNo = $('cancel-no-btn');
    if (cancelNo) cancelNo.addEventListener('click', handleCancelNo);
    fetch('/api/manage/' + encodeURIComponent(manageToken))
      .then(function (res) {
        return res.json().then(
          function (body) {
            return { status: res.status, body: body };
          },
          function () {
            return { status: res.status, body: {} };
          },
        );
      })
      .then(function (r) {
        if (r.status === 200) {
          if (r.body.status === 'cancelled') {
            showPanel('cancelled-panel');
            return;
          }
          showForm();
          prefillManage(r.body);
        } else if (r.status === 401) {
          showPanel('invalid-link-panel');
        } else {
          showForm();
          showSummaryError(S.genericError || '');
        }
      })
      .catch(function () {
        showForm();
        showSummaryError(S.networkError || S.genericError || '');
      });
  }

  function initResend() {
    var resendForm = $('resend-form');
    if (!resendForm) return;
    resendForm.addEventListener('submit', function (event) {
      event.preventDefault();
      var message = $('resend-message');
      var email = $('resend-email').value.trim();
      var reference = $('resend-reference').value.trim();
      if (!email || !reference) {
        message.textContent = S.resendMissing || '';
        return;
      }
      if (turnstileSiteKey && !turnstileTokens.resend) {
        message.textContent = S.captchaFailed || S.genericError || '';
        return;
      }
      var btn = $('resend-btn');
      if (btn) btn.disabled = true;
      var resendBody = { email: email, reference: reference };
      if (turnstileTokens.resend) resendBody.turnstile_token = turnstileTokens.resend;
      postJson('/api/resend-qr', resendBody)
        .then(function () {
          message.textContent = S.resendDone || '';
        })
        .catch(function () {
          message.textContent = S.networkError || S.genericError || '';
        })
        .finally(function () {
          if (btn) btn.disabled = false;
          resetTurnstile('resend');
        });
    });
  }

  // --- Direction C behavior (register mode; inert in manage mode) ---
  //
  // One state model drives the pill bar, progress rail, recap and
  // roster: completeness recomputes on input/change, while error
  // DISPLAY stays gated on blur or a submit attempt so a pristine
  // form never opens covered in red. Standing server 422 errors take
  // precedence until the next edit.

  function mergedErrors(values) {
    return serverErrors.length > 0 ? serverErrors : validateClient(values);
  }

  // Map a form control to its validation field key (the names
  // validateClient/server errors use).
  function fieldKeyForInput(el) {
    if (!el) return null;
    var member = /^m([12])-(.+)$/.exec(el.id || '');
    if (member) return 'team.members[' + (Number(member[1]) - 1) + '].' + member[2];
    if (el.id === 'f-team-name') return 'team.name';
    if (el.id === 'f-team-name-manage') return 'team_name';
    if (el.name === 'days[]') return 'days';
    if (el.name === 'team_size') return 'team.members';
    if (el.name === 'workshop_am' || el.name === 'workshop_pm') return el.name;
    if (el.name === 'consent') return 'consent';
    if (COORDS_FIELDS.indexOf(el.name) !== -1) return el.name;
    return null;
  }

  function refreshFieldDisplay(field) {
    var errs = mergedErrors(gatherValues());
    // workshop_am / workshop_pm share one slot (err-workshops), so
    // either field's refresh must account for both half-days.
    var slotFields =
      field === 'workshop_am' || field === 'workshop_pm'
        ? ['workshop_am', 'workshop_pm', 'workshops']
        : [field];
    var fieldErrs = errs.filter(function (e) {
      return slotFields.indexOf(e.field) !== -1;
    });
    var slot = slotForField(field);
    if (slot) {
      slot.textContent = fieldErrs
        .map(function (e) {
          return msg(e.code);
        })
        .join(' ');
      slot.hidden = fieldErrs.length === 0;
    }
    var input = inputForField(field);
    if (input) {
      var ownError = errs.some(function (e) {
        return e.field === field;
      });
      if (ownError) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
    // An error inside a collapsed member card re-opens the card so
    // the attendee can see and fix it.
    var parts = memberFieldParts(field);
    if (parts && fieldErrs.length > 0 && memberCollapsed[parts.index + 1]) {
      memberCollapsed[parts.index + 1] = false;
      syncTeamSection();
      applyMemberCollapseLabels();
    }
  }

  // After a submit attempt every slot (and the summary) tracks live
  // edits, so fixing one field never leaves a stale message behind
  // on another (e.g. err-team after re-checking Day 4). The summary
  // text only rewrites when the error set actually changes, to avoid
  // re-announcing on every keystroke.
  var lastSummaryKey = '';
  function refreshAllFieldDisplays() {
    var fields = COORDS_FIELDS.concat([
      'days',
      'consent',
      'workshop_am',
      'workshop_pm',
      'team',
      'team.name',
      'team.members',
    ]);
    [0, 1].forEach(function (i) {
      ['first_name', 'last_name', 'email', 'phone', 'city', 'profile', 'organization'].forEach(
        function (f) {
          fields.push('team.members[' + i + '].' + f);
        },
      );
    });
    fields.forEach(refreshFieldDisplay);
    var errs = mergedErrors(gatherValues());
    var key = errs
      .map(function (e) {
        return e.field + ':' + e.code;
      })
      .join('|');
    if (key !== lastSummaryKey) {
      lastSummaryKey = key;
      var summary = $('form-error-summary');
      if (errs.length === 0) {
        summary.textContent = '';
        summary.hidden = true;
      } else {
        summary.textContent =
          (S.fixErrors || '') +
          ' ' +
          errs
            .map(function (e) {
              return msg(e.code);
            })
            .join(' ');
        summary.hidden = false;
      }
    }
  }

  // Card selection visuals mirror the wrapped controls' checked
  // state in JS too, not only via :has() CSS. Runs in both modes
  // (manage prefill sets checked without firing events).
  function syncCardSelection() {
    form.querySelectorAll('input[name="days[]"]').forEach(function (el) {
      var card = el.closest ? el.closest('.day-card') : null;
      if (card) card.classList.toggle('is-selected', el.checked);
    });
    ['workshop_am', 'workshop_pm'].forEach(function (name) {
      form.querySelectorAll('input[name="' + name + '"]').forEach(function (el) {
        var card = el.closest ? el.closest('.ws-card') : null;
        if (card) card.classList.toggle('is-selected', el.checked);
      });
    });
  }

  // Every profile field (leader + team members) is a chip group
  // driving a visually-hidden select (data-profile-for = select id).
  function syncProfileChips() {
    form.querySelectorAll('[data-profile-for]').forEach(function (container) {
      var select = $(container.getAttribute('data-profile-for'));
      if (!select) return;
      container.querySelectorAll('[data-profile]').forEach(function (btn) {
        var active = btn.getAttribute('data-profile') === select.value;
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.classList.toggle('is-selected', active);
      });
    });
  }

  function initials(name) {
    var parts = trimOrEmpty(name).split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '';
    return parts
      .slice(0, 2)
      .map(function (p) {
        return p.charAt(0).toUpperCase();
      })
      .join('');
  }

  function setText(id, text) {
    var el = $(id);
    if (el) el.textContent = text;
  }

  function dayShortText(day) {
    return (S.dayShort || '{day}').replace('{day}', String(Number(day.slice(8, 10))));
  }

  function daysShortText(days) {
    var nums = days.map(function (d) {
      return String(Number(d.slice(8, 10)));
    });
    var and = ' ' + (S.andWord || '&') + ' ';
    var joined =
      nums.length <= 2
        ? nums.join(and)
        : nums.slice(0, -1).join(', ') + and + nums[nums.length - 1];
    return (S.dayShort || '{day}').replace('{day}', joined);
  }

  function captureNavDefaults() {
    navDefaults = { subs: {}, dots: {}, leaderName: '', leaderInitial: '', member1Name: '', member2Name: '' };
    SECTION_ORDER.forEach(function (sec) {
      var sub = $('rail-' + sec + '-sub');
      navDefaults.subs[sec] = sub ? sub.textContent : '';
      var rail = $('rail-' + sec);
      var dot = rail ? rail.querySelector('.rail-dot') : null;
      navDefaults.dots[sec] = dot ? dot.textContent : '';
    });
    navDefaults.leaderName = $('leader-name') ? $('leader-name').textContent : '';
    navDefaults.leaderInitial = initials(navDefaults.leaderName);
    navDefaults.member1Name = $('m1-card-name') ? $('m1-card-name').textContent : '';
    navDefaults.member2Name = $('m2-card-name') ? $('m2-card-name').textContent : '';
  }

  // Pills and rail derive from the same state: a teal check when the
  // section is complete, active follows scroll position, and the
  // Ateliers/Équipe steps exist only while their day is on.
  function renderNav(state) {
    if (!state) return;
    var completeness = state.completeness;
    var days = sortedDays(state.values.days);
    var visible = {
      coords: true,
      days: true,
      workshops: days.indexOf(WORKSHOP_DAY) !== -1,
      team: days.indexOf(HACKATHON_DAY) !== -1,
      recap: true,
    };
    if (!visible[state.active]) {
      for (var i = SECTION_ORDER.indexOf(state.active) - 1; i >= 0; i--) {
        if (visible[SECTION_ORDER[i]]) {
          state.active = SECTION_ORDER[i];
          break;
        }
      }
      activeSection = state.active;
    }
    SECTION_ORDER.forEach(function (sec) {
      var pill = $('pill-' + sec);
      if (pill) {
        pill.hidden = !visible[sec];
        pill.classList.toggle('is-complete', !!completeness[sec]);
        pill.classList.toggle('is-active', state.active === sec);
      }
      var rail = $('rail-' + sec);
      if (rail) {
        rail.hidden = !visible[sec];
        rail.classList.toggle('is-done', !!completeness[sec]);
        rail.classList.toggle('is-now', state.active === sec && !completeness[sec]);
        var dot = rail.querySelector('.rail-dot');
        if (dot && navDefaults) dot.textContent = completeness[sec] ? '✓' : navDefaults.dots[sec];
      }
    });
    if (navDefaults) {
      var name = [trimOrEmpty(state.values.first_name), trimOrEmpty(state.values.last_name)]
        .filter(Boolean)
        .join(' ');
      setText('rail-coords-sub', name || navDefaults.subs.coords);
      setText('rail-days-sub', days.length > 0 ? daysShortText(days) : navDefaults.subs.days);
      var picks = [state.values.workshop_am, state.values.workshop_pm]
        .filter(function (id) {
          return trimOrEmpty(id) !== '';
        })
        .map(function (id) {
          return workshopTitle(id);
        });
      setText('rail-workshops-sub', picks.length > 0 ? picks.join(' · ') : navDefaults.subs.workshops);
      var teamSub = navDefaults.subs.team;
      if (state.model.team) {
        teamSub = state.model.team.name
          ? state.model.team.name + ' · ' + state.model.team.size
          : (S.railTeamSize || '').replace('{count}', String(state.model.team.size));
      }
      setText('rail-team-sub', teamSub);
      setText('rail-recap-sub', completeness.recap ? S.recapReady || navDefaults.subs.recap : navDefaults.subs.recap);
    }
  }

  function renderRecap(model, showBlocker) {
    setText('recap-identity', model.identity || '—');
    var daysEl = $('recap-days');
    if (daysEl) {
      daysEl.textContent = '';
      if (model.days.length === 0) daysEl.textContent = '—';
      model.days.forEach(function (day) {
        var chip = document.createElement('span');
        chip.className = 'chip';
        chip.textContent = dayShortText(day);
        daysEl.appendChild(chip);
      });
    }
    setText(
      'recap-workshops',
      model.workshops === null
        ? '—'
        : (S.recapMorning || '') +
            ' : ' +
            (model.workshops.am ? workshopTitle(model.workshops.am) : S.noPreference || '') +
            ' · ' +
            (S.recapAfternoon || '') +
            ' : ' +
            (model.workshops.pm ? workshopTitle(model.workshops.pm) : S.noPreference || ''),
    );
    setText(
      'recap-team',
      model.team === null
        ? S.recapNoTeam || '—'
        : (S.recapTeam || '')
            .replace('{name}', model.team.name || '—')
            .replace('{count}', String(model.team.size)),
    );
    var blocker = $('recap-blocker');
    if (blocker) {
      if (showBlocker && model.blocker) {
        blocker.textContent = msg(model.blocker.code);
        blocker.hidden = false;
      } else {
        blocker.hidden = true;
      }
    }
    // A Modifier jump to a section that does not currently exist
    // would scroll nowhere: hide those links with their sections.
    var wsEdit = form.querySelector('.recap-edit[href="#sec-workshops"]');
    if (wsEdit) wsEdit.hidden = model.workshops === null;
    var teamEdit = form.querySelector('.recap-edit[href="#sec-team"]');
    if (teamEdit) teamEdit.hidden = model.team === null;
  }

  function renderRoster(values) {
    var rs = rosterState(values);
    var leaderName = [trimOrEmpty(values.first_name), trimOrEmpty(values.last_name)]
      .filter(Boolean)
      .join(' ');
    setText('leader-name', leaderName || (navDefaults ? navDefaults.leaderName : ''));
    setText('leader-email', trimOrEmpty(values.email));
    setText('leader-avatar', initials(leaderName) || (navDefaults ? navDefaults.leaderInitial : ''));
    var members = (values.team && values.team.members) || [];
    [1, 2].forEach(function (n) {
      var m = members[n - 1] || {};
      var mName = [trimOrEmpty(m.first_name), trimOrEmpty(m.last_name)].filter(Boolean).join(' ');
      setText('m' + n + '-card-name', mName || (navDefaults ? navDefaults['member' + n + 'Name'] : ''));
      setText(
        'm' + n + '-card-status',
        (n === 1 ? rs.member1Complete : rs.member2Complete) ? S.memberComplete || '' : S.memberIncomplete || '',
      );
      setText('m' + n + '-avatar', initials(mName) || String(n + 1));
    });
    var nameInput = $('f-team-name');
    if (nameInput) setText('team-name-count', nameInput.value.length + '/60');
    applyMemberCollapseLabels();
  }

  function renderCoordsSummary(values) {
    var name = [trimOrEmpty(values.first_name), trimOrEmpty(values.last_name)].filter(Boolean).join(' ');
    setText('coords-summary-name', name);
    setText(
      'coords-summary-line',
      [trimOrEmpty(values.email), trimOrEmpty(values.phone), trimOrEmpty(values.city)]
        .filter(Boolean)
        .join(' · '),
    );
    setText('coords-summary-avatar', initials(name));
  }

  function refreshFormState() {
    if (manageToken) return;
    var values = gatherValues();
    var errs = mergedErrors(values);
    var completeness = sectionCompleteness(values, errs);
    var model = recapModel(values, errs);
    var touchedInvalid = Object.keys(touchedFields).some(function (k) {
      return errs.some(function (e) {
        return e.field === k;
      });
    });
    renderRecap(model, !!model.blocker && (submitAttempted || touchedInvalid));
    renderRoster(values);
    renderCoordsSummary(values);
    lastNavState = { completeness: completeness, active: activeSection, values: values, model: model };
    renderNav(lastNavState);
    syncCardSelection();
    syncProfileChips();
  }

  // After any error display (client or server): make sure the
  // offending fields are actually visible, then refresh the state
  // model so pills/recap reflect the errors.
  function afterErrorDisplay(errors) {
    if (manageToken) return;
    lastSummaryKey = errors
      .map(function (e) {
        return e.field + ':' + e.code;
      })
      .join('|');
    var needsCoords = errors.some(function (e) {
      return sectionForField(e.field) === 'coords';
    });
    if (needsCoords && coordsCollapsed) expandCoords(false);
    errors.forEach(function (e) {
      var parts = memberFieldParts(e.field);
      if (parts) memberCollapsed[parts.index + 1] = false;
    });
    syncTeamSection();
    refreshFormState();
  }

  function doCollapseCoords(focusEdit) {
    coordsCollapsed = true;
    hide($('identity-fields'));
    show($('coords-summary'));
    renderCoordsSummary(gatherValues());
    if (focusEdit) {
      var edit = $('coords-edit-btn');
      if (edit) edit.focus();
    }
  }

  // Spec: collapsing is auto-suggested (not forced) once coords is
  // complete — navigating to another section via the pills/recap
  // collapses it, unless focus is still inside the section.
  function autoCollapseCoords() {
    if (coordsCollapsed || manageToken) return;
    var fields = $('identity-fields');
    if (fields && document.activeElement && fields.contains(document.activeElement)) return;
    var values = gatherValues();
    if (!sectionCompleteness(values, mergedErrors(values)).coords) return;
    doCollapseCoords(false);
  }

  function collapseCoords() {
    var values = gatherValues();
    var errs = mergedErrors(values);
    if (!sectionCompleteness(values, errs).coords) {
      // Not valid yet: surface the coords errors instead of hiding
      // the section behind them.
      COORDS_FIELDS.forEach(function (f) {
        touchedFields[f] = true;
        refreshFieldDisplay(f);
      });
      refreshFormState();
      var firstBad = errs.filter(function (e) {
        return sectionForField(e.field) === 'coords';
      })[0];
      if (firstBad) {
        var input = inputForField(firstBad.field);
        if (input) input.focus();
      }
      return;
    }
    doCollapseCoords(true);
  }

  function expandCoords(focusFirst) {
    coordsCollapsed = false;
    show($('identity-fields'));
    hide($('coords-summary'));
    if (focusFirst) {
      var first = $('f-first_name');
      if (first) first.focus();
    }
  }

  function setTeamSize(n) {
    var radio = form.querySelector('input[name="team_size"][value="' + n + '"]');
    if (!radio) return;
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function applyMemberCollapseLabels() {
    [1, 2].forEach(function (n) {
      var btn = $('m' + n + '-toggle-btn');
      if (!btn) return;
      btn.textContent = memberCollapsed[n] ? S.memberExpand || '' : S.memberCollapse || '';
      btn.setAttribute('aria-expanded', memberCollapsed[n] ? 'false' : 'true');
    });
  }

  function createMemberToggles() {
    [1, 2].forEach(function (n) {
      var card = $('member-' + n + '-card');
      if (!card) return;
      var head = card.querySelector('.roster-head');
      if (!head) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ghost-btn';
      btn.id = 'm' + n + '-toggle-btn';
      btn.setAttribute('aria-controls', 'member-' + n);
      btn.addEventListener('click', function () {
        memberCollapsed[n] = !memberCollapsed[n];
        syncTeamSection();
        applyMemberCollapseLabels();
      });
      var actions = head.querySelector('.roster-actions');
      (actions || head).appendChild(btn);
    });
    applyMemberCollapseLabels();
  }

  function reducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) {
      return false;
    }
  }

  // Explicit pill / Modifier taps land the cursor on the first
  // field that still needs attention (mobile remark: inputs were
  // not auto-selected, so the keyboard never opened). Days and
  // workshops are card pickers — no focus target. The scrollspy
  // never calls this: it only repaints the active pill, so focus
  // is never stolen while typing or scrolling.
  var FOCUS_ORDER = {
    coords: ['first_name', 'last_name', 'email', 'phone', 'city', 'profile'],
    team: [
      'team.name',
      'team.members[0].first_name',
      'team.members[0].last_name',
      'team.members[0].email',
      'team.members[0].phone',
      'team.members[0].city',
      'team.members[0].profile',
      'team.members[1].first_name',
      'team.members[1].last_name',
      'team.members[1].email',
      'team.members[1].phone',
      'team.members[1].city',
      'team.members[1].profile',
    ],
  };

  function focusFirstIncomplete(section) {
    if (manageToken) return false;
    if (section === 'recap') {
      var consent = $('f-consent');
      var recapTarget = consent && !consent.checked ? consent : $('submit-btn');
      if (recapTarget) {
        recapTarget.focus();
        return true;
      }
      return false;
    }
    var order = FOCUS_ORDER[section];
    if (!order) return false;
    var wrapper = $('sec-' + section);
    if (wrapper && wrapper.hidden) return false;
    var bad = {};
    validateClient(gatherValues()).forEach(function (e) {
      bad[e.field] = true;
    });
    for (var i = 0; i < order.length; i++) {
      var field = order[i];
      if (!bad[field]) continue;
      var parts = memberFieldParts(field);
      if (parts && memberCollapsed[parts.index + 1]) {
        memberCollapsed[parts.index + 1] = false;
        syncTeamSection();
        applyMemberCollapseLabels();
      }
      // Profile selects are visually hidden behind their chips —
      // focus the first chip, the visible control.
      var el = null;
      if (field === 'profile') {
        el = form.querySelector('#profile-chips [data-profile]');
      } else if (parts && parts.name === 'profile') {
        el = form.querySelector('[data-profile-for="m' + (parts.index + 1) + '-profile"] [data-profile]');
      } else {
        el = inputForField(field);
      }
      if (el && !el.disabled) {
        el.focus();
        return true;
      }
    }
    return false;
  }

  function jumpToSection(section) {
    if (section === 'coords' && coordsCollapsed) expandCoords(false);
    if (section !== 'coords') autoCollapseCoords();
    activeSection = section;
    if (lastNavState) {
      lastNavState.active = section;
      renderNav(lastNavState);
    }
    var target = $('sec-' + section);
    if (target && typeof target.scrollIntoView === 'function') {
      try {
        target.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      } catch (e) {
        /* scrolling is best-effort (jsdom) */
      }
    }
    focusFirstIncomplete(section);
  }

  function initScrollSpy() {
    if (typeof IntersectionObserver !== 'undefined') {
      var observer = new IntersectionObserver(
        function (entries) {
          var intersecting = entries
            .filter(function (e) {
              return e.isIntersecting;
            })
            .map(function (e) {
              return e.target.id.replace('sec-', '');
            })
            .sort(function (a, b) {
              return SECTION_ORDER.indexOf(a) - SECTION_ORDER.indexOf(b);
            });
          if (intersecting.length > 0 && intersecting[0] !== activeSection) {
            activeSection = intersecting[0];
            if (lastNavState) {
              lastNavState.active = activeSection;
              renderNav(lastNavState);
            }
          }
        },
        { rootMargin: '-30% 0px -60% 0px' },
      );
      SECTION_ORDER.forEach(function (sec) {
        var el = $('sec-' + sec);
        if (el) observer.observe(el);
      });
    }
  }

  function onFormInput(event) {
    if (manageToken) {
      manageJustSaved = false;
      refreshManageState();
      return;
    }
    serverErrors = [];
    var key = fieldKeyForInput(event.target);
    refreshFormState();
    if (submitAttempted) refreshAllFieldDisplays();
    else if (key && touchedFields[key]) refreshFieldDisplay(key);
  }

  function onFormChange(event) {
    syncCardSelection();
    if (event.target && /^(f|m[12])-profile$/.test(event.target.id || '')) syncProfileChips();
    if (manageToken) {
      manageJustSaved = false;
      refreshManageState();
      return;
    }
    serverErrors = [];
    var key = fieldKeyForInput(event.target);
    refreshFormState();
    if (submitAttempted) refreshAllFieldDisplays();
    else if (key && touchedFields[key]) refreshFieldDisplay(key);
  }

  function onFormFocusOut(event) {
    if (manageToken) return;
    var key = fieldKeyForInput(event.target);
    if (!key) return;
    touchedFields[key] = true;
    refreshFieldDisplay(key);
    refreshFormState();
  }

  function onFormClick(event) {
    if (manageToken) return;
    var link = event.target && event.target.closest ? event.target.closest('a.pill, a.recap-edit') : null;
    if (!link) return;
    var href = link.getAttribute('href') || '';
    if (href.indexOf('#sec-') !== 0) return;
    event.preventDefault();
    jumpToSection(href.slice('#sec-'.length));
  }

  function onProfileChipClick(event) {
    var btn = event.target && event.target.closest ? event.target.closest('[data-profile]') : null;
    if (!btn) return;
    var container = btn.closest ? btn.closest('[data-profile-for]') : null;
    if (!container) return;
    var select = $(container.getAttribute('data-profile-for'));
    if (!select || select.disabled) return;
    select.value = btn.getAttribute('data-profile');
    var key = fieldKeyForInput(select);
    if (key) touchedFields[key] = true;
    syncProfileChips();
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function initDirectionC() {
    captureNavDefaults();
    createMemberToggles();
    form.addEventListener('input', onFormInput);
    form.addEventListener('change', onFormChange);
    form.addEventListener('focusout', onFormFocusOut);
    form.addEventListener('click', onFormClick);
    form.querySelectorAll('[data-profile-for]').forEach(function (group) {
      group.addEventListener('click', onProfileChipClick);
    });
    var collapseBtn = $('coords-collapse-btn');
    if (collapseBtn) collapseBtn.addEventListener('click', collapseCoords);
    var editBtn = $('coords-edit-btn');
    if (editBtn)
      editBtn.addEventListener('click', function () {
        expandCoords(false);
        if (!focusFirstIncomplete('coords')) {
          var first = $('f-first_name');
          if (first) first.focus();
        }
      });
    var seg2 = $('team-size-seg-2');
    if (seg2)
      seg2.addEventListener('click', function () {
        setTeamSize(2);
      });
    var seg3 = $('team-size-seg-3');
    if (seg3)
      seg3.addEventListener('click', function () {
        memberCollapsed[2] = false;
        setTeamSize(3);
        applyMemberCollapseLabels();
        var first = $('m2-first_name');
        if (first) first.focus();
      });
    var addBtn = $('team-add-member');
    if (addBtn)
      addBtn.addEventListener('click', function () {
        // Re-adding member 3 after a collapse + remove must reopen
        // the card expanded, or the focus below lands on a hidden
        // field and the roster looks empty.
        memberCollapsed[2] = false;
        setTeamSize(3);
        applyMemberCollapseLabels();
        var first = $('m2-first_name');
        if (first) first.focus();
      });
    var removeBtn = $('m2-remove-btn');
    if (removeBtn)
      removeBtn.addEventListener('click', function () {
        setTeamSize(2);
        var add = $('team-add-member');
        if (add) add.focus();
      });
    initScrollSpy();
    syncCardSelection();
    syncProfileChips();
    refreshFormState();
  }

  function init() {
    if (testMode) {
      show($('test-mode-banner'));
      show($('test-pin-row'));
      var storedPin = null;
      try {
        storedPin = window.sessionStorage.getItem('sw-test-pin');
      } catch (e) {
        storedPin = null;
      }
      if (storedPin && $('f-test-pin')) $('f-test-pin').value = storedPin;
    }
    var day2 = $('day-' + WORKSHOP_DAY);
    if (day2) day2.addEventListener('change', syncWorkshopFieldset);
    syncWorkshopFieldset();
    var day4 = $('day-' + HACKATHON_DAY);
    if (day4) day4.addEventListener('change', onDay4Change);
    form.querySelectorAll('input[name="team_size"]').forEach(function (el) {
      el.addEventListener('change', syncTeamSection);
    });
    syncTeamSection();
    initDirectionC();
    initResend();
    initTurnstile();

    fetch('/api/availability')
      .then(function (res) {
        if (!res.ok) throw new Error('availability ' + res.status);
        return res.json();
      })
      .then(function (body) {
        renderWorkshopOptions(body.workshops || []);
        if (manageToken) return; // manage init decides visibility
        if (body.registration_open === false && !testMode) {
          showClosed();
        } else {
          showForm();
        }
      })
      .catch(function () {
        // Never block registration on a counts failure: show the form;
        // the POST surfaces the real state.
        workshopsUnavailable();
        if (!manageToken) showForm();
      });

    if (manageToken) {
      initManage();
    } else {
      form.addEventListener('submit', handleRegisterSubmit);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
