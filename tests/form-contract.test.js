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

  test(`${label} page loads registration.js and the vendored QR encoder`, () => {
    assert.ok(html.includes('/assets/js/registration.js'), `${label} missing registration.js`);
    assert.ok(html.includes('/assets/js/vendor/qrcode.js'), `${label} missing qrcode.js`);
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
