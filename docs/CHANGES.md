# Project Change Log

## 2026-12-10 17:23 +06:00 — Branch: `main`

### Summary
Added full OLT PON port discovery/configuration and live per-PON active status + connected ONU signals across the OLT Configurator and Network Diagram (`NetworkDiagramView.tsx` & `networkTopology.ts`). Every physical or configured OLT PON port (e.g., 2, 4, 8, 16, or 32 ports) now appears on the diagram, and active PON ports clearly display a live pulsing signal alongside the exact connected/online ONU count.

### Why
- Previously, empty or unused OLT PON ports (or hardware ports beyond the 4 default portal PONs) did not appear in the Network Diagram, and PON cards/toolbars lacked a prominent live active-port signal showing how many ONUs were connected per port.

### Modified Files
- **Modified [src/types/portal.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/types/portal.ts):** Added `ponPortCount` & `ponPorts` on `OltDevicePublic`, and `oltPonPortCount` & `oltPonPorts` on `NetworkConnectionSummary`.
- **Modified [server/oltSnmp.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/oltSnmp.ts):** Added `normalizePhysicalPonPortIfDescr` and `extractPonPortsFromSnmpWalk` to automatically extract physical `EPON` / `GPON` / `XPON` / `PON` ports from `IF-MIB::ifDescr` walks (ignoring uplinks/VLANs/Loopback) and return `ponPorts` from `pollOltViaSnmp`.
- **Modified [server/networkApi.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.ts) & [server/app.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/app.ts):** Added `parseOltPonPortCount` & `resolveOltPonPorts`, persisted `ponPortCount` / SNMP `ponPorts` across `/api/olt/devices` & OLT sync endpoints, and exposed `oltPonPortCount` + `oltPonPorts` in `buildNetworkConnectionSummary`.
- **Modified [src/api/client.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/api/client.ts) & [src/components/OltView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/OltView.tsx):** Added an `OLT PON Ports` selector (`Auto`, `2`, `4`, `8`, `16`, `32`) in the OLT form and a port-count badge in the Configured OLTs table.
- **Modified [src/utils/networkTopology.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/utils/networkTopology.ts) & [src/components/NetworkDiagramView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/NetworkDiagramView.tsx):** Reconciled all SNMP-discovered and configured OLT PON ports into the topology tree (keeping idle ports visible cleanly), formatted PON cards with `ACTIVE · <online>` / `IDLE` badges and `<total> ONUs Connected (<online> Online)`, added a clickable **OLT Ports Live Signal Overview Strip** with pulsing green indicators, and added a port signal banner to the PON Inspector.
- **Modified [src/utils/networkTopology.test.ts](file:///d:/Work Project/SpedNet Rupsha/SpeedNet-Rupsha-Billing-/src/utils/networkTopology.test.ts), [server/oltSnmp.test.ts](file:///d:/Work Project/SpedNet Rupsha/SpeedNet-Rupsha-Billing-/server/oltSnmp.test.ts), & [server/networkApi.test.ts](file:///d:/Work Project/SpedNet Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.test.ts):** Added unit tests covering multi-port PON rendering (`8`/`16` ports), active/idle badges, SNMP `ifDescr` PON port extraction, and `resolveOltPonPorts` summary generation.

### Verification Notes
- Verified with `npx.cmd tsx --test server\*.test.ts src\utils\*.test.ts` (94/94 passing), `npm.cmd run lint` (`tsc --noEmit`), and `npm.cmd run build` (`vite build`).

## 2026-12-10 17:16 +06:00 — Branch: `main`

### Summary
Added automatic SNMP `v2c` → `v1` timeout fallback and multi-vendor HTTP Web / Telnet CLI ONU extraction fallback (`oltWebTelnet.ts`) so OLT ONUs populate even when OLT SNMP times out or uses SNMP v1.

### Why
- Real BDCOM / VSOL / C-Data / HSGQ OLTs frequently time out on UDP SNMP v2c when configured for SNMP v1, or when SNMP is firewalled while Web HTTP (`httpPort`) or Telnet (`23`) access is open.

### Added & Modified Files
- **Added [server/oltWebTelnet.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/oltWebTelnet.ts):** Added SSRF-safe same-host HTTP Web panel crawler (`pollOltViaWebHttpFallback`), Telnet CLI ONU table parser (`parseTelnetOnuOutput` / `pollOltViaTelnetFallback`), and TCP port reachability probe (`probeTcpPort`).
- **Modified [server/oltSnmp.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/oltSnmp.ts):** Added automatic `Version2c` → `Version1` retry on SNMP timeouts (`connectSnmpSessionWithFallback`) in `testOltSnmpConnection` and `pollOltViaSnmp`.
- **Modified [server/networkApi.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.ts) & [server/app.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/app.ts):** Automatically triggers HTTP Web fallback and Telnet CLI fallback inside `pollStoredOltDevice` and `testStoredOrDraftOlt` whenever SNMP times out or returns 0 vendor MIB ONUs, reporting port reachability diagnostics if all transports fail.
- **Modified [server/oltSnmp.test.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/oltSnmp.test.ts):** Added unit/integration tests for `parseTelnetOnuOutput` (BDCOM/VSOL CLI MAC, LOS, DyingGasp, dBm, km/m distance) and `pollOltViaWebHttpFallback`.

### Verification Notes
- Verified with `npx.cmd tsx --test server\*.test.ts src\utils\*.test.ts` (91/91 passing), `npm.cmd run lint` (`tsc --noEmit`), and `npm.cmd run build` (`vite build`).

## 2026-12-10 17:12 +06:00 — Branch: `main`

### Summary
Removed hidden/masked privacy formatting on the `SNMP Community` field so it displays and edits in plain text while keeping Web passwords and collector secrets masked.

### Why
- Operators wanted to see and edit the exact `SNMP Community` string directly in plain text in both the OLT configuration form and Configured OLTs table rather than masked `pu••••ic` or password dots.

### Modified Files
- **Modified [src/types/portal.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/types/portal.ts) & [server/networkApi.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.ts):** Exposed `snmpCommunity` directly on `OltDevicePublic` via `buildOltDevicePublic` (default `'public'`) instead of masking it via `maskSecretPreview`.
- **Modified [src/components/OltView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/OltView.tsx):** Changed `#olt-snmp-community` input from `type="password"` to `type="text"`, prefilled `device.snmpCommunity` when editing an OLT, and rendered `device.snmpCommunity` in plain text in the OLT table.
- **Modified [server/networkApi.test.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.test.ts):** Updated `buildVsolOltPublicSnapshot` assertions to expect unmasked `snmpCommunity` while preserving `webPassword` masking.

### Verification Notes
- Verified with `npx.cmd tsx --test server\*.test.ts src\utils\*.test.ts` (89/89 passing), `npm.cmd run lint` (`tsc --noEmit`), and `npm.cmd run build` (`vite build`).

## 2026-12-10 17:05 +06:00 — Branch: `main`

### Summary
Fixed OLT connection workflows when adding or testing an OLT ("OLT ডিভাইস খুঁজে পাওয়া যায়নি"), added direct form `Test Connection` and `Save & Connect OLT`, added HTTP port reachability hints on SNMP failure, and added automatic stale-ID state recovery in `OltView.tsx`.

### Why
- `handleSaveOlt` checked `editingId` instead of resolved `editingDevice`, and OLT actions returning `404 OLT ডিভাইস খুঁজে পাওয়া যায়নি` left stale UI IDs cached instead of refreshing `/api/olt/status`.
- The Add OLT form only offered `Save OLT` without testing/connecting or probing HTTP API endpoints (`mode === 'api'`), and `POST /api/olt/devices/:id/test` previously ignored HTTP API mode.

### Modified Files
- **Modified [server/app.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/app.ts):** Added `POST /api/olt/test` (`testStoredOrDraftOlt` supporting SNMP & HTTP API + TCP HTTP reachability diagnostics on SNMP failures), updated `POST /api/olt/devices/:id/test` to use `testStoredOrDraftOlt`, added `deviceId` in create/update responses, marked stale ID 404 responses with `staleOlt: true`, and switched OLT device write/test/sync handlers to `await persistDatabase(db)`.
- **Modified [src/api/client.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/api/client.ts):** Added `testOltConnection` calling `POST /api/olt/test` and typed `deviceId` on create/update OLT responses.
- **Modified [src/components/OltView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/OltView.tsx) & [src/components/OltDashboardView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/OltDashboardView.tsx):** Added `Test Connection` button inside the form, changed submit to `Save & Connect OLT` (saves OLT first and immediately attempts live sync), added `recoverIfStaleOltError` auto-refresh on 404 errors, checked `editingDevice` before sending `PUT`, and highlighted `+ Connect OLT` in Dashboard when no OLT is configured.
- **Modified [server/mikrotikClient.test.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/mikrotikClient.test.ts):** Added Windows `maxRetries` cleanup tolerance around temp webhook directory removal.

### Verification Notes
- Verified with `npx.cmd tsx --test server\*.test.ts src\utils\*.test.ts` (89/89 passing), `npm.cmd run lint` (`tsc --noEmit`), and `npm.cmd run build` (`vite build`).

## 2026-12-10 16:29 +06:00 — Branch: `main`

### Summary
Fixed Demo OLT deletion failures, blocked native confirm popups in embedded webviews, and automatic resurrection of deleted OLTs from legacy config.

### Why
- Clicking the Delete button on an OLT row in `OltView.tsx` relied on `window.confirm(...)`, which silently returns `false` in sandboxed/embedded webviews (e.g., VS Code preview or popup-blocked contexts), preventing the delete API call from firing.
- `resolveStoredOlts` and `ensureOltsInitialized` previously fell back to `db.oltConfig` even when `db.olts` was an explicit empty array (`[]`), resurrecting a deleted OLT as `olt-primary` and compounding duplicate vendor prefixes (`VSOL · VSOL · Rupsha Demo OLT`).
- `DELETE /api/olt/devices/:id` and `DELETE /api/olt/config` called synchronous `saveDatabase` without awaiting `persistDatabase(db)`.

### Modified Files
- **Modified [src/components/OltView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/OltView.tsx):** Replaced `window.confirm(...)` with inline row two-step `Delete` -> `Confirm Delete` / `Cancel` controls (`confirmDeleteId`) and added a visible `Demo` badge for demo OLTs.
- **Modified [server/networkApi.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.ts):** Fixed `resolveStoredOlts` to preserve explicit empty `olts` arrays (`[]`) instead of migrating `legacyConfig` back in, and stripped repeated `${vendor} · ` prefixes during legacy migration.
- **Modified [server/app.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/app.ts):** Updated `ensureOltsInitialized` to only migrate legacy `oltConfig` when `db.olts` is `undefined`, prevented repeated `${vendor} · ` prefix concatenation in `syncLegacyOltConfigFromList`, cleared `db.oltConfig` when deleting the last OLT, and awaited `persistDatabase(db)` on `DELETE /api/olt/devices/:id` and `DELETE /api/olt/config`.
- **Modified [server/networkApi.test.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.test.ts):** Added regression test verifying `resolveStoredOlts(legacy, [])` returns `[]` and repeated vendor prefixes normalize cleanly.

### Verification Notes
- Verified with `npx.cmd tsx --test server\*.test.ts src\utils\*.test.ts` (89/89 passing), `npm.cmd run lint` (`tsc --noEmit`), and `npm.cmd run build` (`vite build`).

## 2026-12-10 15:39 +06:00 — Branch: `main`

### Summary
Completed end-to-end **Customer (Cust ID / PPPoE ID) -> MikroTik (Online/Offline, Uptime, Downtime, Upload/Download, MAC) -> OLT ONU Ledger (via MAC)** live correlation pipeline, REST traffic counter fetching, session history reconciliation, and inline customer/dashboard telemetry display.

### Why
- Customers added with either a numeric Customer ID (e.g. `15000`) or realm-suffixed PPPoE ID (e.g. `bakkar15000@sp`) needed automatic matching to MikroTik sessions, extraction of live Upload/Download traffic and Downtime alongside Uptime and Online/Offline status, MAC forwarding (`caller-id`) to OLT ONUs, and immediate display on the Customer list, MikroTik view, and OLT ONU Ledger.

### Modified Files
- **Modified [src/types/portal.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/types/portal.ts):** Added `downtime`, `offlineSince`, `uploadRateBps`, and `downloadRateBps` fields on `MikrotikSession`.
- **Modified [src/utils/network.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/utils/network.ts):** Added `stripPppoeRealm`, `parseRouterOsTimestampIso`, `formatDowntimeDuration`, `formatBpsRate`, and boundary-safe smart matching (`findMatchingCustomerForSession`, `findMatchingSessionForCustomer`, `findMatchingCustomerForOnu`, `findMatchingSessionForOnu`, `getCustomerNetworkTelemetry`, `getCustomerLiveAccountStatus`, and `buildOltDashboardSummary`) supporting PPPoE/CustID variants like `bakkar15000@sp` ↔ `15000`.
- **Modified [server/networkApi.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.ts) & [server/mikrotikClient.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/mikrotikClient.ts):** Added `/rest/interface?type=pppoe-in` Upload/Download counter polling in `pullMikrotikRestSessions`, added `reconcileMikrotikSessionHistory` (computes live throughput bps, retains last-known `callerId` MAC on offline transitions, and calculates `downtime`/`offlineSince`), updated `buildSingleWebhookSessionUpdate` downtime handling, and updated `syncCustomerStatusesFromMikrotik` + `correlateOltOnusWithMikrotikAndCustomers` for bidirectional Customer ↔ MikroTik ↔ OLT MAC binding.
- **Modified [server/app.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/app.ts):** Integrated `reconcileMikrotikSessionHistory` in `runScheduledNetworkSync`, `/api/mikrotik/sync`, and `/api/mikrotik/ingest`, plus auto-correlation hooks inside customer creation (`POST /api/customers`), edit (`PUT /api/customers/:id`), and Excel upload merge.
- **Modified [src/components/CustomerTelemetryInline.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/CustomerTelemetryInline.tsx), [src/components/CustomersView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/CustomersView.tsx), [src/components/OltDashboardView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/OltDashboardView.tsx), [src/components/MikrotikView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/MikrotikView.tsx), & [src/App.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/App.tsx):** Embedded live inline MikroTik + OLT telemetry inside `CustomersView` (including editable PPPoE Username & ONU MAC), surfaced Downtime, live rates, and MikroTik MAC ↔ OLT ONU MAC links across `OltDashboardView` and `MikrotikView`, and refreshed correlated state after customer mutations.
- **Modified [server/networkApi.test.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.test.ts):** Added tests verifying `bakkar15000@sp` ↔ `15000` correlation without `5000` collisions, OLT MAC binding, `reconcileMikrotikSessionHistory` bps/downtime/MAC retention, and REST `/rest/interface` byte extraction.

### Verification Notes
- Verified with `npx.cmd tsx --test server\*.test.ts src\utils\*.test.ts` (88/88 passing), `npm.cmd run lint` (`tsc --noEmit`), and `npm.cmd run build` (`vite build`). Tested against local HTTP/TCP RouterOS mocks (no physical RouterOS/OLT device connected in workspace).

## 2026-12-10 14:07 +06:00 — Branch: `main`

### Summary
Upgraded the **MikroTik API Configuration** module (`MikrotikView.tsx`), API client, polling engine, and Express backend to support full **Real-Time Monitoring** alongside REST API Pull and LAN Push modes — including Native RouterOS Binary API (`TCP 8728` / `TLS 8729`), Hybrid Real-Time mode (`API + Webhook + Syslog Push`), instant `/ppp profile` (`on-up`/`on-down`) & `/tool netwatch` webhooks, remote UDP Syslog packet ingestion, configurable fallback polling intervals (`3s`/`5s`/`10s`/`30s`), live ping/router telemetry testing, and a 4-tab One-Click RouterOS Script Generator modal.

### Why
- Polling-only REST setups introduced delay in detecting PPPoE customer logins/disconnects, POP/OLT downtime, and RouterOS event logs.
- Operators needed a bilingual (Bengali + English), light/glassmorphism interface to configure Hybrid Real-Time monitoring, test API auth & ping latency (`RouterOS version`, `Board Name`, `CPU/Uptime`), and copy pre-filled RouterOS CLI scripts directly into MikroTik terminals.

### Modified & Added Files
- **Modified [src/types/portal.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/types/portal.ts):** Added `MikrotikConnectionMode` (`'rest' | 'native' | 'hybrid' | 'push'`), `MikrotikSyslogTopic`, `MikrotikPollingIntervalSec`, `MikrotikRouterInfo`, `MikrotikLiveLogItem`, and expanded `MikrotikStatusSnapshot` & `NetworkConnectionSummary`.
- **Added [server/mikrotikClient.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/mikrotikClient.ts):** Implemented pure-Node RouterOS binary protocol API client (TCP `8728` / TLS `8729` with legacy MD5 challenge auth fallback), `/system/resource` + `/system/identity` connection & ping verification (`testMikrotikConnection`), Native PPPoE pull (`pullMikrotikNativeSessions`), and instant single-session webhook state updates (`buildSingleWebhookSessionUpdate`).
- **Added [server/mikrotikSyslog.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/mikrotikSyslog.ts):** Implemented RouterOS Syslog packet parser (`parseMikrotikSyslogPacket`, anchored `^(?:connected|authenticated)$` state detection so `disconnected` logs accurately mark offline), topic matcher (`syslogMatchesTopics`), and non-serverless UDP socket manager (`mikrotikSyslogManager`).
- **Modified [server/networkApi.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.ts):** Expanded `StoredMikrotikConfig`, `buildMikrotikPublicSnapshot`, `buildNetworkConnectionSummary`, added REST latency measurement, and added `pullMikrotikSessionsByConfig` routing across `rest`, `native`, and `hybrid` modes.
- **Modified [server/app.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/app.ts) & [server.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server.ts):** Added `POST /api/mikrotik/test`, `GET/POST /api/mikrotik/webhook` (token-verified instant PPPoE `on-up`/`on-down`, Netwatch downtime alerts, and bandwidth/CPU telemetry), Syslog UDP runtime sync (`initMikrotikRealtimeRuntime`), separate MikroTik (`3s/5s/10s/30s`) vs OLT (`30s`) poll throttling in `runScheduledNetworkSync`, and 3s scheduler tick in `server.ts`.
- **Modified [src/api/client.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/api/client.ts), [src/App.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/App.tsx), & [src/components/OltDashboardView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/OltDashboardView.tsx):** Updated `saveMikrotikConfig` & added `testMikrotikConnection`, included `native`/`hybrid` in frontend auto-polling at `mikrotikPollingSec`, and displayed `Hybrid` / `Native` / `Push` / `REST` badges in the OLT Dashboard status bar.
- **Updated [src/components/MikrotikView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/MikrotikView.tsx):** Updated Header & live API/Real-Time Stream/Last Sync & Ping bar, 3-option Connection Mode selector with dynamic `API Port` + `SSL` toggle, `"Real-Time Events, Webhooks & Live Logs"` section (master toggle, read-only Webhook URL + Copy/Rotate, 3 trigger checkboxes, Remote Syslog settings, `3s/5s/10s/30s` Polling Interval), live Real-Time Logs stream card, `"Test Connection & Ping"` button + hardware badge, and 4-tab One-Click RouterOS Script Generator + JSON Import modal.
- **Added [server/mikrotikClient.test.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/mikrotikClient.test.ts):** Added unit and integration tests covering RouterOS binary framing, loopback TCP Native API pull/test, Syslog PPPoE/topic parsing, snapshot sanitization, and live HTTP `/api/mikrotik/webhook` execution.

### Configuration / Migration / Verification Notes
- When running behind a reverse proxy or port forward, ensure MikroTik can reach `<portal-origin>/api/mikrotik/webhook?token=<token>` (HTTPS/HTTP) and optional Remote Syslog UDP port (`514` by default on non-serverless Node hosts).
- Verified with `npx.cmd tsx --test server\*.test.ts src\utils\*.test.ts` (85/85 passing, including mocked RouterOS TCP/Syslog/Webhook checks), `npm.cmd run lint` (`tsc --noEmit`), and `npm.cmd run build`. Note: live hardware RouterOS testing against a physical router was not executed in this local workspace.

## 2026-12-10 13:45 +06:00 — Branch: `main`

### Summary
Fixed localhost accessibility and stale Service Worker caching conflicts when switching from Vite dev mode to hardened production mode.

### Why
- Binding strictly to `'0.0.0.0'` did not listen on IPv6 `[::1]` on Windows, and stale Vite dev Service Workers (`/dev-sw.js`) or missing asset fallbacks returning `index.html` (`text/html`) could cause a blank screen on `localhost:3000`.
- `X-Frame-Options: SAMEORIGIN` blocked embedded local IDE previews while running locally.

### Modified Files
- **Modified [server.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server.ts):** Bound dual-stack (`::` + IPv4) by default unless `HOST` is set, added self-unregistering `/dev-sw.js` handler in production mode, returned `404` instead of `index.html` for missing static asset paths/extensions, and set `Cache-Control: no-store` on `index.html` and `sw.js`.
- **Modified [vite.config.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/vite.config.ts):** Disabled PWA service worker registration in dev mode (`devOptions.enabled: false`) while keeping production `sw.js` enabled.
- **Modified [server/app.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/app.ts):** Kept `X-Frame-Options: SAMEORIGIN` and strict `frame-ancestors 'self'` in serverless/cloud deployments while permitting local `localhost`/`127.0.0.1`/`vscode-webview:` framing locally.

### Verification Notes
- Verified with `npx.cmd tsx --test server\*.test.ts src\utils\*.test.ts` (78/78 passing), `npm.cmd run lint`, and `npm.cmd run build`.

## 2026-12-10 13:40 +06:00 — Branch: `main`

### Summary
Added layered backend, transport, and browser-inspection security hardening so APIs, credentials, and customer/network payloads cannot be viewed in plaintext via unauthenticated requests, source maps, browser caches, or DevTools Network/Sources inspection.

### Why
- Unauthenticated `/api/health` previously returned internal customer/employee counts and Google Sheets errors, and login/setup endpoints lacked brute-force rate limiting.
- Plaintext API responses (`GET /api/portal-data`, `/api/olt/status`, `/api/apps-script/status`) could be read in DevTools Network, `snmpCommunity` and Apps Script `/exec` URLs were unmasked, Vite dev mode exposed raw `.tsx` source files, and sensitive `localStorage` event caches persisted after logout.

### Modified & Added Files
- **Added [server/transportCrypto.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/transportCrypto.ts):** Implemented ephemeral in-memory ECDH P-256 + HKDF-SHA256 + AES-256-GCM transport encryption/decryption for browser API sessions (`POST /api/sec/handshake`, `X-Sec-Session`, `{ _enc }` envelopes).
- **Added [server/transportCrypto.test.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/transportCrypto.test.ts):** Added cryptographic interoperability tests (Node `crypto` ↔ WebCrypto `crypto.subtle`) and live HTTP server security integration tests (headers, auth enforcement, `/api/health` redaction, encrypted wire payload verification, 404 JSON fallback, and login `429` brute-force lockout).
- **Added [src/utils/securityGuard.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/utils/securityGuard.ts) & Modified [src/main.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/main.tsx):** Installed client-side inspect/context-menu/DevTools-shortcut deterrents (preserving input copy/paste) and `clearSensitiveLocalCaches()` on logout/session expiry.
- **Modified [server/app.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/app.ts):** Disabled `X-Powered-By`, added strict security headers (`CSP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/*`), added `/api/sec/handshake` & transparent `{ _enc }` middleware, locked `/api/health` details to Admin only, added sliding-window rate limits on `/api/auth/login`, `/api/auth/setup`, `/api/auth/status`, and `/api/sec/handshake`, fixed `HttpOnly` cookie flags for local HTTP (`SameSite=Lax`) vs HTTPS (`Secure; SameSite=None; Partitioned`), redacted billing fields in `/api/portal-data` for non-financial roles, masked Apps Script `/exec` URLs, masked internal 500 error details in production, and added `/api/*` 404 JSON fallback.
- **Modified [src/api/client.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/api/client.ts) & [src/App.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/App.tsx):** Added automatic in-memory ECDH + AES-256-GCM handshake, payload encryption/decryption with transparent `428` re-handshake retry, and local cache cleanup on logout/401.
- **Modified [src/types/portal.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/types/portal.ts), [server/networkApi.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.ts), [src/components/OltView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/OltView.tsx), [src/components/AppsScriptView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/AppsScriptView.tsx), & [server/networkApi.test.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.test.ts):** Masked OLT `snmpCommunity` (`snmpCommunityPreview` + `hasSnmpCommunity`) and Apps Script `/exec` URLs so raw secrets are never returned to the browser.
- **Modified [vite.config.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/vite.config.ts):** Disabled production source maps (`build.sourcemap: false`).

### Configuration / Migration / Verification Notes
- Served localhost in hardened production mode (`npm.cmd run build` + `NODE_ENV=production`) so raw `.tsx` files and source maps are not exposed.
- Verified with `npx.cmd tsx --test server\*.test.ts src\utils\*.test.ts` (78/78 passing), `npm.cmd run lint` (`tsc --noEmit` passing), and `npm.cmd run build` (`vite build` passing).

## 2026-12-10 13:20 +06:00 — Branch: `main`

### Summary
Redesigned the OLT API environment to support multi-OLT management across **C-Data, HSGQ, VSOL, and BDCOM** devices with direct SNMP polling and full **OLT ONU MAC → MikroTik `caller-id` → PPPoE ID → Customer** live data correlation.

### Why
- Previously, the OLT API setup supported only a single VSOL HTTP/Push configuration and blocked private LAN IPs, lacking fields for `Client Owner`, `Name`, `IP/Host`, `Vendor`, `SNMP Community`, `SNMP Port`, `SNMP Profile`, `Web/Telnet User`, `Web Password`, `HTTP Port`, and `Enable`.
- OLT ONU MAC addresses needed to automatically match MikroTik `caller-id` values so live optical telemetry (Rx dBm, Tx/Laser dBm, Distance, PON port, status) binds directly against the corresponding PPPoE ID and customer records even when `onuMac` is not pre-populated.

### Modified & Added Files
- **Added [server/oltSnmp.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/oltSnmp.ts):** Implemented `net-snmp` UDP polling, SNMP test (`sysName`/`sysDescr`), LAN IP validation (`allowPrivateLan` when self-hosted), MAC/dBm/status decoders, `BRIDGE-MIB` FDB client MAC mapping, and vendor SNMP parsers for BDCOM, C-Data, VSOL, and HSGQ.
- **Added [server/oltSnmp.test.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/oltSnmp.test.ts):** Added unit tests for vendor normalization, LAN/cloud host validation, SNMP MAC/dBm decoding, and BDCOM/C-Data/VSOL/HSGQ SNMP varbind parsing.
- **Modified [package.json](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/package.json):** Added `net-snmp` dependency and `@types/net-snmp` devDependency.
- **Modified [src/types/portal.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/types/portal.ts) & [server/seedData.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/seedData.ts):** Added `OltVendor`, `OltConnectionMode`, `OltDevicePublic`, `StoredOltDevice`, `PortalDatabase.olts`, and per-OLT / `clientMacs` fields on `VsolOnuRecord`.
- **Modified [server/sheetsStorage.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/sheetsStorage.ts):** Preserved and normalized `clientMacs` on OLT ONUs while keeping sensitive OLT credentials out of portable backups.
- **Modified [server/networkApi.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.ts) & [server/app.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/app.ts):** Added multi-OLT CRUD/Test/Sync APIs (`/api/olt/devices`, `/api/olt/devices/:id`, `/api/olt/devices/:id/test`, `/api/olt/devices/:id/sync`, `/api/olt/devices/:id/rotate-secret`), legacy `oltConfig` migration, local LAN polling support (`!IS_SERVERLESS`), and `correlateOltOnusWithMikrotikAndCustomers` on every OLT/MikroTik sync & ingest.
- **Modified [src/utils/network.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/utils/network.ts):** Updated `findMatchingCustomerForOnu`, `findMatchingSessionForOnu`, `getCustomerNetworkTelemetry`, and `buildOltDashboardSummary` to resolve `OLT ONU MAC / clientMacs ↔ MikroTik callerId ↔ PPPoE ID`.
- **Modified [src/api/client.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/api/client.ts), [src/App.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/App.tsx), [src/components/OltView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/OltView.tsx), [src/components/OltDashboardView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/OltDashboardView.tsx), [src/components/Sidebar.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/Sidebar.tsx), [src/components/HeaderBar.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/HeaderBar.tsx), [src/components/EmployeesView.tsx](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/components/EmployeesView.tsx):** Built multi-OLT device management UI with all requested environment fields, enabled SNMP background auto-refresh, and surfaced matched OLT/Rx dBm/distance inside the PPPoE Live Status tab.
- **Modified [server/networkApi.test.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/server/networkApi.test.ts) & [src/utils/network.test.ts](file:///d:/Work%20Project/SpedNet%20Rupsha/SpeedNet-Rupsha-Billing-/src/utils/network.test.ts):** Added tests for live MAC→PPPoE→Customer correlation and multi-OLT snapshot isolation.

### Configuration / Migration / Verification Notes
- Legacy `oltConfig` records in `data/speednet-db.json` automatically migrate into `olts` on first load/access.
- Verified with `npx.cmd tsx --test server\*.test.ts src\utils\*.test.ts` (76/76 passing), `npm.cmd run lint` (`tsc --noEmit` passing), and `npm.cmd run build` (`vite build` passing).
