-- BlastGuard migration 15: rename the fictional demo suppliers.
--
-- The demo universe originally used supplier names that collide with real
-- companies — "Sysco Heartland" embeds the Sysco trademark, and both
-- "GreenFields Produce" and "Pacific Seafoods" match real firms. eval/
-- demo-dataset.mjs is the single source of truth and its names were changed
-- there; migration 07 was regenerated from it for FRESH backends.
--
-- Migration 07 is already applied on existing backends and is immutable by
-- name, so this migration renames the ALREADY-SEEDED demo supplier rows in
-- place. It is idempotent: scoped to the demo restaurant and the exact OLD
-- names, so a second run — or a fresh backend that already received the new
-- names from regenerated 07 — changes nothing. Amounts, ids, invoice numbers
-- and every other row are untouched; this is a names-only migration.

-- Sysco Heartland -> Heartland Broadline
update public.suppliers
   set name = 'Heartland Broadline',
       normalized_name = 'heartland broadline',
       contact_email = 'accounts@heartland-broadline.example.com'
 where restaurant_id = '00000000-b1a5-4647-9a11-de1000000001'
   and name = 'Sysco Heartland';

-- GreenFields Produce -> Meadowline Produce
update public.suppliers
   set name = 'Meadowline Produce',
       normalized_name = 'meadowline produce',
       contact_email = 'accounts@meadowline-produce.example.com'
 where restaurant_id = '00000000-b1a5-4647-9a11-de1000000001'
   and name = 'GreenFields Produce';

-- Pacific Seafoods -> Harborline Seafoods
update public.suppliers
   set name = 'Harborline Seafoods',
       normalized_name = 'harborline seafoods',
       contact_email = 'accounts@harborline-seafoods.example.com'
 where restaurant_id = '00000000-b1a5-4647-9a11-de1000000001'
   and name = 'Pacific Seafoods';

-- Italiano Imports -> Belmonte Imports
update public.suppliers
   set name = 'Belmonte Imports',
       normalized_name = 'belmonte imports',
       contact_email = 'accounts@belmonte-imports.example.com'
 where restaurant_id = '00000000-b1a5-4647-9a11-de1000000001'
   and name = 'Italiano Imports';

-- demo_dataset is a physical table whose supplier_name strings were copied at
-- seed time (migration 07 line rows, migration 12 invoice-level backfill). It
-- does not join back to suppliers, so the renames above do not propagate — the
-- anonymous copilot would keep answering with the old trademarked names.
-- Idempotent: scoped to the exact OLD strings, so a fresh backend seeded with
-- the new names is untouched.
update public.demo_dataset set supplier_name = 'Heartland Broadline'  where supplier_name = 'Sysco Heartland';
update public.demo_dataset set supplier_name = 'Meadowline Produce'   where supplier_name = 'GreenFields Produce';
update public.demo_dataset set supplier_name = 'Harborline Seafoods'  where supplier_name = 'Pacific Seafoods';
update public.demo_dataset set supplier_name = 'Belmonte Imports'     where supplier_name = 'Italiano Imports';
