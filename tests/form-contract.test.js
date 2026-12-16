// Form contract tests (Task 11): both registration pages must carry the
// exact field names the API consumes, the honeypot, Day-2 picker mount
// points, and the shared registration.js script; the EN page must be
// genuinely localized. Pure helpers in registration.js are unit-tested
// here too (payload building, client validation mirroring validate.js,
// check-in URL shape).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const fr = readFileSync(new URL('../frontend/inscription.html', import.meta.url), 'utf8');
const en = readFileSync(new URL('../frontend/en/registration.html', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);

const FIELD_NAMES = [
  'first_name',
  'last_name',
  'email',
  'phone',
  'city',
  'profile',
  'organization',
  'days[]',
  'consent',
  'website',
  'locale',
];

for (const [label, html] of [
  ['FR', fr],
  ['EN', en],
]) {
  test(`${label} page contains every API field name`, () => {
    for (const name of FIELD_NAMES) {
      assert.ok(html.includes(`name="${name}"`), `${label} missing field ${name}`);
    }
  });

  test(`${label} page has Day-2 picker mount points and day values`, () => {
    assert.ok(html.includes('id="workshop-am-options"'), `${label} missing am picker`);
    assert.ok(html.includes('id="workshop-pm-options"'), `${label} missing pm picker`);
    for (const day of ['2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16']) {
      assert.ok(html.includes(`value="${day}"`), `${label} missing day ${day}`);
    }
  });

  test(`${label} page loads registration.js; entry QR is email-only`, () => {
    assert.ok(html.includes('/assets/js/registration.js'), `${label} missing registration.js`);
    // Organizer decision 2026-12-16: no QR rendered on the page.
    assert.ok(!html.includes('id="qr-box"'), `${label} must not render a QR box`);
    assert.ok(html.includes('id="conf-qr-note"'), `${label} missing email-QR note`);
  });

  test(`${label} page keeps canonical + hreflang`, () => {
    assert.ok(html.includes('rel="canonical"'), `${label} missing canonical`);
    assert.ok(html.includes('hreflang="fr"'), `${label} missing hreflang fr`);
    assert.ok(html.includes('hreflang="en"'), `${label} missing hreflang en`);
  });
}

test('EN page labels differ from FR page labels', () => {
  assert.ok(fr.includes('Prénom'));
  assert.ok(en.includes('First name'));
  assert.ok(!en.includes('Prénom'));
  assert.ok(fr.includes('lang="fr"'));
  assert.ok(en.includes('lang="en"'));
});

// --- pure helpers from registration.js ---

function helpers() {
  return require('../frontend/assets/js/registration.js');
}

test('buildRegisterPayload maps form values to the API body', () => {
  const { buildRegisterPayload } = helpers();
  const payload = buildRegisterPayload({
    first_name: ' Amina ',
    last_name: 'El Amrani',
    email: 'AMINA@Example.MA',
    phone: '+212 600 000 000',
    city: 'Tanger',
    profile: 'student',
    organization: '',
    days: ['2027-04-14', '2027-04-13'],
    workshop_am: 'w-am-1',
    workshop_pm: '',
    consent: true,
    website: '',
    locale: 'fr',
  });
  assert.equal(payload.first_name, 'Amina');
  assert.equal(payload.email, 'amina@example.ma');
  assert.equal(payload.organization, null);
  assert.deepEqual(payload.days, ['2027-04-13', '2027-04-14']);
  assert.equal(payload.workshop_am, 'w-am-1');
  assert.equal(payload.workshop_pm, null);
  assert.equal(payload.consent, true);
  assert.equal(payload.website, '');
  assert.equal(payload.locale, 'fr');
});

test('buildRegisterPayload drops workshop picks when Day 2 is not selected', () => {
  const { buildRegisterPayload } = helpers();
  const payload = buildRegisterPayload({
    first_name: 'A',
    last_name: 'B',
    email: 'a@b.ma',
    phone: '0600000000',
    city: 'Tanger',
    profile: 'other',
    organization: 'Org',
    days: ['2027-04-13'],
    workshop_am: 'w-am-1',
    workshop_pm: 'w-pm-1',
    consent: true,
    website: '',
    locale: 'en',
  });
  assert.equal(payload.workshop_am, null);
  assert.equal(payload.workshop_pm, null);
});

test('validateClient mirrors server codes for the common failures', () => {
  const { validateClient } = helpers();
  const errors = validateClient({
    first_name: '',
    last_name: 'B',
    email: 'not-an-email',
    phone: '123',
    city: '',
    profile: '',
    days: [],
    consent: false,
  });
  const byField = Object.fromEntries(errors.map((e) => [e.field, e.code]));
  assert.equal(byField.first_name, 'first_name_required');
  assert.equal(byField.email, 'email_invalid');
  assert.equal(byField.phone, 'phone_invalid');
  assert.equal(byField.city, 'city_required');
  assert.equal(byField.profile, 'profile_required');
  assert.equal(byField.days, 'days_required');
  assert.equal(byField.consent, 'consent_required');
});

test('validateClient accepts a complete valid submission', () => {
  const { validateClient } = helpers();
  const errors = validateClient({
    first_name: 'Amina',
    last_name: 'El Amrani',
    email: 'amina@example.ma',
    phone: '+212600000000',
    city: 'Tanger',
    profile: 'developer',
    organization: '',
    days: ['2027-04-14'],
    workshop_am: 'w-am-1',
    workshop_pm: '',
    consent: true,
  });
  assert.deepEqual(errors, []);
});

test('checkinUrl builds the exact door URL', () => {
  const { checkinUrl } = helpers();
  assert.equal(
    checkinUrl('SLW-2027-ABC123', 'tok_en-1'),
    'https://www.soli-ways.online/checkin?t=SLW-2027-ABC123.tok_en-1',
  );
});

test('payloads omit workshop keys when availability never rendered', () => {
  const { buildRegisterPayload, buildManagePayload } = helpers();
  // Availability failed to load: picks were never visible, so the
  // keys must be absent — a manage save with {am:null,pm:null} would
  // silently clear the attendee's existing picks server-side.
  const register = buildRegisterPayload(
    {
      first_name: 'A',
      last_name: 'B',
      email: 'a@b.ma',
      phone: '0600000000',
      city: 'Tanger',
      profile: 'other',
      organization: '',
      days: ['2027-04-14'],
      workshop_am: '',
      workshop_pm: '',
      consent: true,
      website: '',
      locale: 'fr',
    },
    { workshopsReady: false },
  );
  assert.ok(!('workshop_am' in register));
  assert.ok(!('workshop_pm' in register));

  const manage = buildManagePayload(
    {
      phone: '0600000000',
      city: 'Tanger',
      profile: 'student',
      organization: '',
      days: ['2027-04-13', '2027-04-14'],
      workshop_am: '',
      workshop_pm: '',
    },
    { workshopsReady: false },
  );
  assert.ok(!('workshops' in manage));
  assert.deepEqual(manage.days, ['2027-04-13', '2027-04-14']);
});

test('buildManagePayload sends workshops as {am, pm} and omits identity fields', () => {
  const { buildManagePayload } = helpers();
  const payload = buildManagePayload({
    phone: '0600000000',
    city: 'Tanger',
    profile: 'student',
    organization: '',
    days: ['2027-04-13', '2027-04-14'],
    workshop_am: 'w-am-2',
    workshop_pm: '',
  });
  assert.deepEqual(payload.workshops, { am: 'w-am-2', pm: null });
  assert.equal(payload.organization, null);
  assert.ok(!('email' in payload));
  assert.ok(!('first_name' in payload));
});

// --- hackathon team mode (Task 8) ---

for (const [label, html] of [
  ['FR', fr],
  ['EN', en],
]) {
  test(`${label} page has the team section with member blocks`, () => {
    for (const id of ['team-section', 'member-1', 'member-2', 'f-team-name', 'conf-team', 'conf-team-name', 'manage-team']) {
      assert.ok(html.includes(`id="${id}"`), `${label} missing #${id}`);
    }
    assert.ok(html.includes('name="team_size"'), `${label} missing team_size radios`);
    for (const prefix of ['m1', 'm2']) {
      for (const field of ['first_name', 'last_name', 'email', 'phone', 'city', 'profile', 'organization']) {
        assert.ok(html.includes(`id="${prefix}-${field}"`), `${label} missing #${prefix}-${field}`);
      }
    }
  });

  test(`${label} page strings cover the team error codes`, () => {
    for (const code of [
      'team_required',
      'team_invalid',
      'team_without_day4',
      'team_name_invalid',
      'team_size_invalid',
      'member_email_duplicate',
      'team_name_leader_only',
    ]) {
      assert.ok(html.includes(`${code}:`), `${label} missing string for ${code}`);
    }
  });
}

const teamValues = (overrides = {}) => ({
  first_name: 'Amina',
  last_name: 'El Amrani',
  email: 'amina@example.ma',
  phone: '+212600000000',
  city: 'Tanger',
  profile: 'developer',
  organization: '',
  days: ['2027-04-16'],
  workshop_am: '',
  workshop_pm: '',
  consent: true,
  website: '',
  locale: 'fr',
  team: {
    name: '  Code Atlas  ',
    size: 3,
    members: [
      { first_name: 'Yassine', last_name: 'Bennani', email: 'YASSINE@Example.MA', phone: '+212611111111', city: 'Tanger', profile: 'student', organization: '' },
      { first_name: 'Sara', last_name: 'Idrissi', email: 'sara@example.ma', phone: '+212622222222', city: 'Rabat', profile: 'designer', organization: 'Studio' },
    ],
  },
  ...overrides,
});

test('buildRegisterPayload includes the team when Day 4 is selected', () => {
  const { buildRegisterPayload } = helpers();
  const payload = buildRegisterPayload(teamValues());
  assert.equal(payload.team.name, 'Code Atlas');
  assert.equal(payload.team.members.length, 2);
  assert.equal(payload.team.members[0].email, 'yassine@example.ma');
  assert.equal(payload.team.members[1].organization, 'Studio');
});

test('buildRegisterPayload slices members to the chosen team size', () => {
  const { buildRegisterPayload } = helpers();
  const values = teamValues();
  values.team.size = 2;
  const payload = buildRegisterPayload(values);
  assert.equal(payload.team.members.length, 1);
  assert.equal(payload.team.members[0].first_name, 'Yassine');
});

test('buildRegisterPayload omits the team without Day 4', () => {
  const { buildRegisterPayload } = helpers();
  const payload = buildRegisterPayload(teamValues({ days: ['2027-04-13'] }));
  assert.ok(!('team' in payload));
});

test('validateClient mirrors the team codes', () => {
  const { validateClient } = helpers();
  const codes = (errors) => errors.map((e) => `${e.field}:${e.code}`);

  const noName = teamValues();
  noName.team.name = '  ';
  assert.ok(codes(validateClient(noName)).includes('team.name:team_name_invalid'));

  const longName = teamValues();
  longName.team.name = 'x'.repeat(61);
  assert.ok(codes(validateClient(longName)).includes('team.name:team_name_invalid'));

  const missingMemberEmail = teamValues();
  missingMemberEmail.team.members[0].email = '';
  assert.ok(codes(validateClient(missingMemberEmail)).includes('team.members[0].email:email_required'));

  const dupMember = teamValues();
  dupMember.team.members[1].email = 'yassine@example.ma';
  assert.ok(codes(validateClient(dupMember)).includes('team.members[1].email:member_email_duplicate'));

  const dupLeader = teamValues();
  dupLeader.team.members[0].email = 'AMINA@example.ma';
  assert.ok(codes(validateClient(dupLeader)).includes('team.members[0].email:member_email_duplicate'));

  const oversize = teamValues();
  oversize.team.size = 4;
  assert.ok(codes(validateClient(oversize)).includes('team.members:team_size_invalid'));

  const teamWithoutDay4 = teamValues({ days: ['2027-04-13'] });
  assert.ok(codes(validateClient(teamWithoutDay4)).includes('team:team_without_day4'));
  const emptyTeamNoDay4 = teamValues({
    days: ['2027-04-13'],
    team: { name: '  ', size: 2, members: [{ first_name: '', last_name: '', email: '', phone: '', city: '', profile: '', organization: '' }] },
  });
  assert.ok(!codes(validateClient(emptyTeamNoDay4)).includes('team:team_without_day4'));

  const malformedTeam = teamValues({ team: 'Code Atlas' });
  assert.ok(codes(validateClient(malformedTeam)).includes('team:team_invalid'));
  assert.ok(!codes(validateClient(malformedTeam)).includes('team:team_required'));

  assert.deepEqual(validateClient(teamValues()), []);
});

test('validateClient requires a team only with Day 4 (register mode)', () => {
  const { validateClient } = helpers();
  const noTeam = teamValues({ team: null });
  assert.ok(validateClient(noTeam).some((e) => e.field === 'team' && e.code === 'team_required'));
  const noDay4 = teamValues({ days: ['2027-04-13'], team: null });
  assert.ok(!validateClient(noDay4).some((e) => e.code === 'team_required'));
});

test('buildManagePayload carries a leader team rename only when changed', () => {
  const { buildManagePayload } = helpers();
  const base = {
    phone: '0600000000',
    city: 'Tanger',
    profile: 'student',
    organization: '',
    days: ['2027-04-16'],
    workshop_am: '',
    workshop_pm: '',
    team_name: 'New Name',
  };
  const renamed = buildManagePayload(base, { teamLeader: true, currentTeamName: 'Old Name' });
  assert.equal(renamed.team_name, 'New Name');
  const unchanged = buildManagePayload(base, { teamLeader: true, currentTeamName: 'New Name' });
  assert.ok(!('team_name' in unchanged));
  const member = buildManagePayload(base, { teamLeader: false, currentTeamName: 'Old Name' });
  assert.ok(!('team_name' in member));
});

test('validateClient manage mode: Day 4 without a team and bad renames', () => {
  const { validateClient } = helpers();
  const base = {
    phone: '0600000000',
    city: 'Tanger',
    profile: 'student',
    organization: '',
    days: ['2027-04-16'],
  };
  const noTeam = validateClient(base, { manage: true, hasTeam: false });
  assert.ok(noTeam.some((e) => e.field === 'team' && e.code === 'team_required'));
  const badRename = validateClient(
    { ...base, team_name: 'x' },
    { manage: true, hasTeam: true, teamLeader: true },
  );
  assert.ok(badRename.some((e) => e.field === 'team_name' && e.code === 'team_name_invalid'));
});
