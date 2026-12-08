# Opal distance table

Put TfNSW's **"Open Data Opal Distance Tables and Opal Fare Values"** spreadsheet here as `opal-distance-tables.xlsx`.

The server reads it at start-up and uses its rail track distances for train and Metro fares. Without it, fares use the length of the planned route and may show as a range.

TfNSW's Open Data Hub asks for a login before the file downloads, so the server can't fetch it itself:

1. Sign in at https://opendata.transport.nsw.gov.au with the account that holds the MoveAU API key (free).
2. Open https://opendata.transport.nsw.gov.au/dataset/opal-fares.
3. Download **Open Data Opal Distance Tables and Opal Fare Values** (XLSX, about 1.1 MB; the 17 June 2026 version is current).
4. Save it here as `opal-distance-tables.xlsx` and commit it, or send it to whoever maintains MoveAU.

Licence: Creative Commons Attribution 4.0. Contains Transport for NSW data (Opal Fares dataset). Replace the file when TfNSW publishes a new version.
