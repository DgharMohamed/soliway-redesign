-- SOLIWAYS 2027 — Day 2 (2027-04-14) workshops.
-- CONTENT FREEZE: the am/pm slot assignment below is PROVISIONAL (3 morning /
-- 3 afternoon). Final assignment is settled at content freeze; update the
-- slot values then. capacity stays NULL: choices are preferences, no seat
-- limits in phase 1.

insert into public.workshops (id, slug, title_fr, title_en, slot, capacity, sort_order)
values
  ('00000000-0000-4000-8000-000000000001', 'developpement-web', 'Développement Web', 'Web Development', 'am', null, 1),
  ('00000000-0000-4000-8000-000000000002', 'intelligence-artificielle', 'Intelligence Artificielle', 'Artificial Intelligence', 'am', null, 2),
  ('00000000-0000-4000-8000-000000000003', 'cybersecurite', 'Cybersécurité', 'Cybersecurity', 'am', null, 3),
  ('00000000-0000-4000-8000-000000000004', 'ai-agents', 'AI Agents', 'AI Agents', 'pm', null, 4),
  ('00000000-0000-4000-8000-000000000005', 'freelance-entrepreneuriat-it', 'Freelance & Entrepreneuriat IT', 'Freelance & IT Entrepreneurship', 'pm', null, 5),
  ('00000000-0000-4000-8000-000000000006', 'ai-automation-n8n', 'AI Automation — n8n', 'AI Automation — n8n', 'pm', null, 6)
on conflict (slug) do update set
  title_fr = excluded.title_fr,
  title_en = excluded.title_en,
  slot = excluded.slot,
  capacity = excluded.capacity,
  sort_order = excluded.sort_order;
