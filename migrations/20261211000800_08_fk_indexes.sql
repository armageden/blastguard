-- Migration 08: covering indexes for foreign keys flagged by db lint.
-- Purely additive — no table or policy changes.

create index if not exists disputes_supplier_idx on public.disputes (supplier_id);
create index if not exists flags_dispute_idx on public.flags (dispute_id);
create index if not exists invoice_lines_catalog_item_idx on public.invoice_lines (catalog_item_id);
create index if not exists invoices_supplier_idx on public.invoices (supplier_id);
create index if not exists invoices_uploaded_by_idx on public.invoices (uploaded_by);
create index if not exists processing_jobs_restaurant_idx on public.processing_jobs (restaurant_id);
create index if not exists restaurants_owner_idx on public.restaurants (owner_id);
create index if not exists share_links_created_by_idx on public.share_links (created_by);
create index if not exists share_links_dispute_idx on public.share_links (dispute_id);
create index if not exists share_links_restaurant_idx on public.share_links (restaurant_id);
