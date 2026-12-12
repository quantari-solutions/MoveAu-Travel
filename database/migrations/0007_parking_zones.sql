-- Where the spaces are: a car park's zones (levels, decks or areas) with their
-- own counts, as the provider reports them. TfNSW's Car Park API gives one
-- entry per zone; it never gives a single bay.
alter table parking_occupancy add column if not exists zones jsonb;
