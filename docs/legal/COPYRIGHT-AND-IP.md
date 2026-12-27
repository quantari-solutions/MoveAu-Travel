# Copyright and intellectual property

**Draft for business and legal review. This is not legal advice.**

## Ownership

MoveAU — its software (source code and builds), its visual design and user
interface, its structure and the arrangement of its features, its documentation,
and the "MoveAU" name and logo — is the property of Quantari Solutions, protected
by copyright and other intellectual-property laws. © 2026 Quantari Solutions. All
rights reserved.

## How MoveAU's work is protected

No single measure stops a determined copyist; protection comes from several
layers together. We are honest about the limits of each.

1. **Legal.** The proprietary [LICENSE](../../LICENSE) and the
   [Terms of Use](TERMS-OF-USE.md) reserve all rights and prohibit copying,
   redistribution and reverse engineering. The app shows a copyright notice and
   points to the Terms.
2. **Trademark.** Register the "MoveAU" name and logo with IP Australia so the
   brand cannot be used by others. (To be filed; this repository is the
   groundwork, not a registration.)
3. **Keep the valuable parts on the server.** The app's real know-how — how
   routes, fares, parking predictions, rankings and suggestions are worked out,
   and the provider keys — lives in the server, never in the app that ships to a
   phone. A copyist who takes the client gets a shell without the engine. This is
   the strongest practical protection and is already how the app is built.
4. **Security hardening** (see [security and privacy](../security/SECURITY-AND-PRIVACY.md))
   reduces the chance that a flaw is used to reach data or internals: strict
   security headers (including HSTS and a Content-Security-Policy), admin
   endpoints behind a token with access logging, strict input validation, rate
   limiting, parameterised database queries, row-level security, and a
   responsible-disclosure policy ([SECURITY.md](../../SECURITY.md)).
5. **Build hygiene.** Production builds are minified, which raises the effort of
   reading the client code.

### An honest limit

Any app that runs on someone's device — web or native — can be inspected by its
owner; minification and obfuscation raise the effort but cannot make client code
secret. The protection that actually holds is the combination above: **legal
rights + keeping the engine on the server + security hardening** — not a promise
that the client can never be read or copied. We do not claim otherwise.

## Third-party components

MoveAU uses third-party open-source software, each under its own licence (for
example React, Vite, MapLibre GL, Fastify, three.js and others listed in the
project's package manifests), and third-party data under its own terms and
attribution (Google, Transport for NSW, TomTom, OpenStreetMap / OpenFreeMap /
OpenMapTiles, NSW Spatial Services). Those licences and attributions, shown in
the app's "Map and data credits", apply to those components and data only and
grant no right in the rest of MoveAU.

Contact: Quantari Solutions, 0413 799 594.
