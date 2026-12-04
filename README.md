# MoveAu-Travel

MoveAU plans trips from a conversation. This first implementation adds a shared TypeScript journey engine, a local web surface and an Expo Android/iOS client. The starting Git commit contained this README only. The v0.3 source and its tests were unavailable for comparison.

## Run the web surface

With Node.js 24 or later, start the server from this directory.

```powershell
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). The web server has no runtime npm dependencies and binds to loopback. Press **Ctrl+C** to stop it.

The three example prompts exercise driving with a fuel stop, a train arrival deadline and comparison across drive, transit and Park&Ride. Send `Avoid tolls`, `I need 50 litres of U95` and `No more than 5 minutes detour` as follow-ups to the drive example. Change the train scenario to **Delays & closures** to exercise replanning, then send `Actually take the Metro`. **Map & data** queries the same journey providers. Preferences and saved trips have edit or delete controls on the device.

The fixture clock is 4 December 2026, 6:30 pm AEDT. The browser and native clients label the Sydney fixtures as synthetic. Where supported, press **Talk** after granting stationary voice consent and review the transcript before sending. Keyboard dictation is available on compatible devices. The browser can draw an offline route overlay and load an attributed OpenStreetMap basemap on request.

## Delivery status

| Track | State |
| --- | --- |
| Sydney acceptance flows | A–D exercise the shared engine with synthetic data. |
| Melbourne parking | A bounded CBD sample was retrieved from the public council sensor API and verified through the journey layer. Operator enablement is required for local use. |
| NSW road impacts | The TfNSW open incident adapter passed contract tests. Live verification requires an authorised key and confirmed quota. |
| Park&Ride and private parking | Park&Ride is exercised with fixtures. A loopback-only, authenticated partner intake supports validated observations. Real partner data and agreements are pending. |
| Android and iOS | The Expo SDK 58 client has internal and TestFlight build profiles. Android and iOS bundles were exported. Signed packages and real-device tests remain pending. |
| Approved spend | $0 AUD. The register tracks published references, estimates and verified bills separately. |

- [Acceptance and executed checks](docs/ACCEPTANCE.md)
- [Coverage, onboarding and source mappings](docs/PROVIDERS.md)
- [Architecture, data model, security and privacy](docs/ARCHITECTURE.md)
- [Cost register and usage projections](docs/COSTS.md)
- [Local setup, provider activation and native builds](docs/RUNBOOK.md)
