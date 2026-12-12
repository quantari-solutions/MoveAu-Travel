# Opal distance table

`opal-distance-tables.xlsx` is TfNSW's **"Open Data Opal Distance Tables and Opal Fare Values"** spreadsheet, version of 17 June 2026, unchanged. It comes from the [Opal Fares dataset](https://opendata.transport.nsw.gov.au/dataset/opal-fares) on the TfNSW Open Data Hub.

The server reads it at start-up. It uses the **"2026 New Rail Track Distance"** sheet: shortest track distances in km between 322 train and Metro stations, keyed by station number (TSN). That sheet replaces the older "Rail" sheet in the same workbook, which lacks the airport and Western Sydney Airport stations. Train and Metro fares then use TfNSW's own distance. Without the file, they use the length of the planned route and may show as a range.

The workbook's "Opal Fare Values 29 June 2026" sheet matches the fares in `services/api/src/opal-fares.ts`: fare bands, caps and airport station access fees.

## Updating it

The Open Data Hub asks for a login before the file downloads, so the server can't fetch it itself.

1. Sign in at https://opendata.transport.nsw.gov.au (free account).
2. Open https://opendata.transport.nsw.gov.au/dataset/opal-fares.
3. Download **Open Data Opal Distance Tables and Opal Fare Values** (XLSX, about 1.2 MB).
4. Replace `opal-distance-tables.xlsx` here and commit it.
5. Run `npm test`: `services/api/test/opal-distances.test.ts` checks which sheet is read and a few distances. Update its expected sheet name and figures if TfNSW changed them.

The file is TfNSW's as published: its document properties and cell comments name TfNSW staff, and it links to TfNSW's own working files. MoveAU reads none of that.

## Licence

Creative Commons Attribution 4.0. Contains Transport for NSW data (Opal Fares dataset, 17 June 2026).
