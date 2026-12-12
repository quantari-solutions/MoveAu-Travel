-- Who runs each live vehicle ("Sydney Ferries", "NSW TrainLink"), from the feed
-- it arrived in. MoveAU now reads every TfNSW vehicle-position feed, and the
-- mode alone doesn't say which network a train or bus belongs to.
alter table vehicle_positions add column if not exists operator text;
