-- New journeys may omit the departure checklist; preserve previous confirmations.
alter table public.logistics_shifts
 drop constraint logistics_shifts_departure_checklist_check,
 add constraint logistics_shifts_departure_checklist_check
 check (jsonb_typeof(departure_checklist) = 'object' and (departure_checklist = '{}'::jsonb or departure_checklist @> '{"tires":true,"lights":true,"cargo":true}'::jsonb));
