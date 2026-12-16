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
//   POST /api/register            -> 201 {reference, qr_token, days, workshops}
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
  // field, the leave-team hint and the payload/validation options.
  var currentTeamName = '';
  var currentTeamLeader = false;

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
  // stays hidden (the manage-team block carries team UI) and
  // unchecking Day 4 reveals the leave-team hint.
  function syncTeamSection() {
    var day4 = $('day-' + HACKATHON_DAY);
    var day4Checked = !!(day4 && day4.checked);
    var section = $('team-section');
    if (section) section.hidden = manageToken ? true : !day4Checked;
    var size3 = form.querySelector('input[name="team_size"][value="3"]');
    var member2 = $('member-2');
    if (member2) member2.hidden = !(size3 && size3.checked);
    var hint = $('leave-team-hint');
    if (hint) {
      hint.hidden = !(manageToken && manageSummary && manageSummary.team && !day4Checked);
    }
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
  }

  function renderWorkshopOptions(workshops) {
    ['am', 'pm'].forEach(function (slot) {
      var container = $('workshop-' + slot + '-options');
      if (!container) return;
      container.textContent = '';
      var none = document.createElement('label');
      none.className = 'choice';
      var noneInput = document.createElement('input');
      noneInput.type = 'radio';
      noneInput.name = 'workshop_' + slot;
      noneInput.value = '';
      noneInput.checked = true;
      none.appendChild(noneInput);
      none.appendChild(document.createTextNode(' ' + (S.noPreference || '—')));
      container.appendChild(none);
      workshops
        .filter(function (w) {
          return w.slot === slot;
        })
        .forEach(function (w) {
          workshopsById[w.id] = w;
          var label = document.createElement('label');
          label.className = 'choice';
          var input = document.createElement('input');
          input.type = 'radio';
          input.name = 'workshop_' + slot;
          input.value = w.id;
          label.appendChild(input);
          var title = locale === 'en' ? w.title_en : w.title_fr;
          var countText = (S.registeredCount || '{count}').replace('{count}', String(w.count));
          label.appendChild(document.createTextNode(' ' + title + ' '));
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
    // its picks now that the radios are in the DOM.
    if (manageSummary) applyWorkshopPicks(manageSummary);
  }

  function applyWorkshopPicks(summary) {
    ['am', 'pm'].forEach(function (slot) {
      var picked = summary.workshops ? summary.workshops[slot] : null;
      form.querySelectorAll('input[name="workshop_' + slot + '"]').forEach(function (el) {
        el.checked = picked ? el.value === picked : el.value === '';
      });
    });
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
  // {name, reference, status:'registered'|'already_registered'} with
  // the leader first; manage summaries list {name, is_leader,
  // status:'active'|'cancelled'}.
  function renderTeamOutcomes(team) {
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
      var parts = [member.name || ''];
      var isLeader = member.is_leader === true || (member.is_leader === undefined && i === 0);
      if (isLeader) parts.push('(' + (S.teamLeaderLabel || '') + ')');
      if (member.status === 'already_registered') {
        parts.push('— ' + (S.teamAlreadyRegistered || ''));
      } else if (member.status === 'cancelled') {
        parts.push('— ' + (S.teamMemberCancelled || ''));
      } else if (member.reference) {
        parts.push('— ' + member.reference);
      }
      li.textContent = parts.join(' ');
      list.appendChild(li);
    });
    block.hidden = false;
  }

  function showConfirmation(reference, qrToken, days, workshops, savedMode, team) {
    // The entry QR is delivered by email only (organizer decision
    // 2026-12-16); the page confirms with the reference and program.
    $('conf-reference').textContent = reference;
    show($('conf-qr-note'));
    $('conf-email-note').textContent = savedMode ? S.savedEmailNote || '' : S.emailNote || '';
    renderSummary(days, workshops);
    renderTeamOutcomes(team);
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

  function handleRegisterSubmit(event) {
    event.preventDefault();
    clearErrors();
    var values = gatherValues();
    var errors = validateClient(values);
    if (errors.length > 0) {
      showErrors(errors);
      return;
    }
    var btn = $('submit-btn');
    btn.disabled = true;
    btn.textContent = S.submitting || btn.textContent;
    var headers = {};
    if (testMode) headers['x-test-pin'] = testPin();
    postJson('/api/register', buildRegisterPayload(values, { workshopsReady: workshopsReady }), headers)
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
          showConfirmation(r.body.reference, r.body.qr_token, r.body.days, r.body.workshops, false, r.body.team);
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
          showErrors(r.body.errors);
        } else if (r.status === 429) {
          showSummaryError(S.rateLimited || msg('rate_limited'));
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
      });
  }

  function applyFrozen() {
    frozen = true;
    show($('frozen-note'));
    setFormDisabled(true);
    hide($('submit-btn'));
    hide($('cancel-btn'));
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
          manageSummary = r.body;
          showConfirmation(r.body.reference, null, r.body.days, r.body.workshops, true, r.body.team);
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
        if (!frozen) btn.disabled = false;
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
    (team.members || []).forEach(function (member) {
      var li = document.createElement('li');
      var parts = [member.name || ''];
      if (member.is_leader) parts.push('(' + (S.teamLeaderLabel || '') + ')');
      if (member.status === 'cancelled') parts.push('— ' + (S.teamMemberCancelled || ''));
      li.textContent = parts.join(' ');
      list.appendChild(li);
    });
    var renameRow = $('team-rename-row');
    if (renameRow) renameRow.hidden = !team.is_leader;
    var renameInput = $('f-team-name-manage');
    if (renameInput) renameInput.value = team.name || '';
    block.hidden = false;
  }

  function prefillManage(summary) {
    var a = summary.attendee || {};
    $('manage-identity-name').textContent = (a.first_name || '') + ' ' + (a.last_name || '');
    $('manage-identity-email').textContent = a.email || '';
    $('manage-reference').textContent = summary.reference || '';
    show($('manage-identity'));
    $('f-phone').value = a.phone || '';
    $('f-city').value = a.city || '';
    $('f-profile').value = a.profile || '';
    $('f-organization').value = a.organization || '';
    (summary.days || []).forEach(function (day) {
      var el = $('day-' + day);
      if (el) el.checked = true;
    });
    syncWorkshopFieldset();
    manageSummary = summary;
    applyWorkshopPicks(summary);
    renderManageTeam(summary);
    syncTeamSection();
    show($('cancel-btn'));
    $('submit-btn').textContent = S.saveLabel || $('submit-btn').textContent;
    if (!summary.editable) applyFrozen();
  }

  function initManage() {
    hide($('form-intro'));
    hide($('identity-fields'));
    hide($('consent-row'));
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
      var btn = $('resend-btn');
      if (btn) btn.disabled = true;
      postJson('/api/resend-qr', { email: email, reference: reference })
        .then(function () {
          message.textContent = S.resendDone || '';
        })
        .catch(function () {
          message.textContent = S.networkError || S.genericError || '';
        })
        .finally(function () {
          if (btn) btn.disabled = false;
        });
    });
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
    if (day4) day4.addEventListener('change', syncTeamSection);
    form.querySelectorAll('input[name="team_size"]').forEach(function (el) {
      el.addEventListener('change', syncTeamSection);
    });
    syncTeamSection();
    initResend();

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
