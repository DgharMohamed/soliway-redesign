// Pure registration-input validation. No db, no env: the caller passes the
// workshop list in, so this module is unit-testable in isolation and the
// form (Task 11) can mirror the same rules client-side.
//
// Returns { ok: true, value } with a normalized value, or
// { ok: false, errors: [{ field, code }] } collecting every problem found
// (the form shows all field errors at once).

export const EVENT_DAYS = ['2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16'];
export const WORKSHOP_DAY = '2027-04-14';
export const HACKATHON_DAY = '2027-04-16';
export const PROFILES = ['student', 'developer', 'designer', 'startup', 'other'];
export const LOCALES = ['fr', 'en'];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_NAME = 100;
const MAX_CITY = 100;
const MAX_ORGANIZATION = 200;
const MAX_EMAIL = 254;
// Hackathon teams: the leader plus 1-2 members (2-3 people total).
const MIN_TEAM_NAME = 2;
const MAX_TEAM_NAME = 60;
const MIN_TEAM_MEMBERS = 1;
const MAX_TEAM_MEMBERS = 2;

const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const trimmed = (v) => (typeof v === 'string' ? v.trim() : null);

// Field helpers take a prefix so team-member errors namespace their field
// (team.members[0].email) while keeping the bare field's code.
function requiredString(errors, input, field, max, prefix = '') {
  const value = trimmed(input[field]);
  if (!value) {
    errors.push({ field: prefix + field, code: `${field}_required` });
    return null;
  }
  if (value.length > max) {
    errors.push({ field: prefix + field, code: `${field}_too_long` });
    return null;
  }
  return value;
}

function validateEmail(errors, input, prefix = '') {
  const value = trimmed(input.email);
  if (!value) {
    errors.push({ field: prefix + 'email', code: 'email_required' });
    return null;
  }
  if (value.length > MAX_EMAIL || !EMAIL_RE.test(value)) {
    errors.push({ field: prefix + 'email', code: 'email_invalid' });
    return null;
  }
  return value.toLowerCase();
}

function validatePhone(errors, input, prefix = '') {
  const value = trimmed(input.phone);
  if (!value) {
    errors.push({ field: prefix + 'phone', code: 'phone_required' });
    return null;
  }
  // Strip the separators people actually type, then require 8-15 digits
  // (15 is the E.164 maximum). Letters or other junk make it invalid.
  const digits = value.replace(/[\s+\-().]/g, '');
  if (!/^\d{8,15}$/.test(digits)) {
    errors.push({ field: prefix + 'phone', code: 'phone_invalid' });
    return null;
  }
  return value;
}

function validateProfile(errors, input, prefix = '') {
  const raw = trimmed(input.profile);
  if (!raw) {
    errors.push({ field: prefix + 'profile', code: 'profile_required' });
    return null;
  }
  if (!PROFILES.includes(raw)) {
    errors.push({ field: prefix + 'profile', code: 'profile_invalid' });
    return null;
  }
  return raw;
}

// Returns the normalized organization (null when absent/blank), or
// undefined when an error was pushed (callers that patch must skip).
function validateOrganization(errors, input, prefix = '') {
  if (input.organization == null || input.organization === '') return null;
  const value = trimmed(input.organization);
  if (value === null) {
    errors.push({ field: prefix + 'organization', code: 'organization_invalid' });
    return undefined;
  }
  if (value.length > MAX_ORGANIZATION) {
    errors.push({ field: prefix + 'organization', code: 'organization_too_long' });
    return undefined;
  }
  return value || null;
}

// The attendee identity fields shared by the registrant (team leader)
// and each team member: same rules, member errors namespaced by prefix.
function validateAttendeeFields(errors, input, prefix) {
  return {
    first_name: requiredString(errors, input, 'first_name', MAX_NAME, prefix),
    last_name: requiredString(errors, input, 'last_name', MAX_NAME, prefix),
    email: validateEmail(errors, input, prefix),
    phone: validatePhone(errors, input, prefix),
    city: requiredString(errors, input, 'city', MAX_CITY, prefix),
    profile: validateProfile(errors, input, prefix),
    organization: validateOrganization(errors, input, prefix) ?? null,
  };
}

function checkTeamName(errors, raw, field) {
  const name = trimmed(raw);
  if (!name || name.length < MIN_TEAM_NAME || name.length > MAX_TEAM_NAME) {
    errors.push({ field, code: 'team_name_invalid' });
    return null;
  }
  return name;
}

// Hackathon team (spec: participation requires a team of 2-3; the
// leader registers everyone). `days` is the validated day list (null
// when no valid day was given — the day errors already say why, so the
// Day-4 cross-checks stay silent, mirroring validateWorkshops).
// Returns { name, members } or null when no team was submitted.
function validateTeam(errors, input, days, leaderEmail) {
  const hasHackathonDay = days !== null && days.includes(HACKATHON_DAY);

  if (input.team == null) {
    if (hasHackathonDay) errors.push({ field: 'team', code: 'team_required' });
    return null;
  }
  if (!isPlainObject(input.team)) {
    errors.push({ field: 'team', code: 'team_invalid' });
    return null;
  }
  if (days !== null && !hasHackathonDay) {
    errors.push({ field: 'team', code: 'team_without_day4' });
  }

  const name = checkTeamName(errors, input.team.name, 'team.name');

  const rawMembers = input.team.members;
  if (
    !Array.isArray(rawMembers) ||
    rawMembers.length < MIN_TEAM_MEMBERS ||
    rawMembers.length > MAX_TEAM_MEMBERS
  ) {
    errors.push({ field: 'team.members', code: 'team_size_invalid' });
  }

  const members = [];
  const seenEmails = new Set(leaderEmail ? [leaderEmail] : []);
  if (Array.isArray(rawMembers)) {
    rawMembers.forEach((rawMember, i) => {
      const prefix = `team.members[${i}].`;
      const member = validateAttendeeFields(
        errors,
        isPlainObject(rawMember) ? rawMember : {},
        prefix,
      );
      if (member.email !== null) {
        if (seenEmails.has(member.email)) {
          errors.push({ field: prefix + 'email', code: 'member_email_duplicate' });
        } else {
          seenEmails.add(member.email);
        }
      }
      members.push(member);
    });
  }

  return { name, members };
}

function validateDays(errors, input) {
  if (!Array.isArray(input.days) || input.days.length === 0) {
    errors.push({ field: 'days', code: 'days_required' });
    return null;
  }
  const valid = [];
  let sawInvalid = false;
  for (const day of input.days) {
    if (typeof day === 'string' && EVENT_DAYS.includes(day)) {
      if (!valid.includes(day)) valid.push(day);
    } else {
      sawInvalid = true;
    }
  }
  if (sawInvalid) errors.push({ field: 'days', code: 'day_invalid' });
  if (valid.length === 0) {
    if (!sawInvalid) errors.push({ field: 'days', code: 'days_required' });
    return null;
  }
  return valid.sort();
}

// A slot field normally carries one workshop id (or null). An array means
// the client submitted several picks for one slot — the form uses radio
// buttons, so this only happens with a tampered request.
function slotValues(raw) {
  if (raw == null || raw === '') return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.filter((v) => v != null && v !== '').map((v) => String(v));
}

function validateWorkshops(errors, input, workshops, days) {
  const byId = new Map((workshops ?? []).map((w) => [String(w.id), w]));
  const choices = [];
  const picked = { am: null, pm: null };
  let anyRawChoice = false;

  for (const slot of ['am', 'pm']) {
    const field = `workshop_${slot}`;
    const values = slotValues(input[field]);
    if (values.length > 0) anyRawChoice = true;
    if (values.length > 1) {
      errors.push({ field, code: 'workshop_slot_limit' });
      continue;
    }
    if (values.length === 1) {
      const workshop = byId.get(values[0]);
      if (!workshop) {
        errors.push({ field, code: 'workshop_not_found' });
      } else if (workshop.slot !== slot) {
        errors.push({ field, code: 'workshop_slot_mismatch' });
      } else {
        choices.push({ workshop_id: values[0], slot });
        picked[slot] = values[0];
      }
    }
  }

  if (anyRawChoice && days && !days.includes(WORKSHOP_DAY)) {
    errors.push({ field: 'workshops', code: 'workshop_without_day2' });
  }
  return { choices, picked };
}

// Manage-link update validation (Task 7). Partial updates: a field that
// is absent keeps its current value; the rules are checked against the
// effective post-update state, so e.g. workshop picks are validated
// against the days the registration will have after the update.
// `current` = { days, workshops: {am, pm}, email, first_name, last_name }.
// Name and email are immutable: presenting a different value is a 422
// (silent ignore would hide client bugs); presenting the same value
// (email case-insensitively) is a no-op. Removing Day 2 without
// explicitly sending workshops clears the choices (spec D7 door policy:
// choices only exist for Day 2).
export function validateManageUpdate(input, workshops, current) {
  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ field: 'body', code: 'invalid_body' }] };
  }
  const errors = [];

  for (const field of ['email', 'first_name', 'last_name']) {
    if (field in input) {
      const presented = trimmed(input[field]);
      const same =
        presented !== null &&
        (field === 'email'
          ? presented.toLowerCase() === String(current[field]).toLowerCase()
          : presented === current[field]);
      if (!same) errors.push({ field, code: 'immutable' });
    }
  }

  const days = 'days' in input ? validateDays(errors, input) : [...current.days];

  let choices;
  let picked;
  if ('workshops' in input) {
    if (!isPlainObject(input.workshops)) {
      errors.push({ field: 'workshops', code: 'workshops_invalid' });
      choices = [];
      picked = { am: null, pm: null };
    } else {
      ({ choices, picked } = validateWorkshops(
        errors,
        { workshop_am: input.workshops.am, workshop_pm: input.workshops.pm },
        workshops,
        days,
      ));
    }
  } else if (days && days.includes(WORKSHOP_DAY)) {
    picked = { am: current.workshops.am ?? null, pm: current.workshops.pm ?? null };
    choices = ['am', 'pm']
      .filter((slot) => picked[slot])
      .map((slot) => ({ workshop_id: picked[slot], slot }));
  } else {
    choices = [];
    picked = { am: null, pm: null };
  }

  const attendeePatch = {};
  if ('phone' in input) {
    const phone = validatePhone(errors, input);
    if (phone !== null) attendeePatch.phone = phone;
  }
  if ('city' in input) {
    const city = requiredString(errors, input, 'city', MAX_CITY);
    if (city !== null) attendeePatch.city = city;
  }
  if ('profile' in input) {
    const profile = validateProfile(errors, input);
    if (profile !== null) attendeePatch.profile = profile;
  }
  if ('organization' in input) {
    const organization = validateOrganization(errors, input);
    if (organization !== undefined) attendeePatch.organization = organization;
  }

  // Team rename (leader-only is enforced by the handler, which knows
  // the registration's role): absent means no rename requested.
  let teamName = null;
  if ('team_name' in input) {
    teamName = checkTeamName(errors, input.team_name, 'team_name');
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { days, choices, workshops: picked, attendeePatch, teamName } };
}

export function validateRegistration(input, workshops) {
  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ field: 'body', code: 'invalid_body' }] };
  }
  const errors = [];

  // Honeypot: a real browser leaves this hidden field empty.
  if (input.website != null && String(input.website).trim() !== '') {
    errors.push({ field: 'website', code: 'honeypot' });
  }

  const { first_name, last_name, email, phone, city, profile, organization } =
    validateAttendeeFields(errors, input, '');

  let locale = 'fr';
  if (input.locale != null && input.locale !== '') {
    if (LOCALES.includes(input.locale)) {
      locale = input.locale;
    } else {
      errors.push({ field: 'locale', code: 'locale_invalid' });
    }
  }

  if (input.consent !== true) {
    errors.push({ field: 'consent', code: 'consent_required' });
  }

  const days = validateDays(errors, input);
  const { choices, picked } = validateWorkshops(errors, input, workshops, days);
  const team = validateTeam(errors, input, days, email);

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      first_name,
      last_name,
      email,
      phone,
      city,
      profile,
      organization,
      locale,
      days,
      choices,
      workshops: picked,
      team,
    },
  };
}
