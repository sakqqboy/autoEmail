# Remote device web management

An IT user opens a registered printer, router, switch or access point from Network Monitor's **Manage** action. The default browser receives a one-use, 30-second loopback link. The native app stays signed in and running while the browser uses the device management page through the central API and office VPN. Enter device credentials in that browser page; TCF credentials are not device credentials.

The destination is the registered `192.168.1.1`–`192.168.1.254` device only, on HTTP port 80, or HTTPS port 443 when its TCP probe is configured for 443. HTTPS uses normal certificate validation. A changed inventory IP or row version requires reopening the management tab. Each browser session has a random `*.localhost` hostname, an HttpOnly/SameSite=Strict bootstrap cookie and its own ephemeral device cookies. Vendor HTML is never served from the production API/web origin.

The listener binds only to `127.0.0.1`. It validates Host, Origin/Referer, browser fetch-site and the current TCF owner on each request. TCF authorization and transport headers are not copied to devices; the internal loopback cookie is removed. Device cookies, fixed-origin redirects and literal device URLs in text assets are converted for the loopback origin. The API refuses cross-device redirects, arbitrary hosts, DNS, CONNECT and unsupported device types. Request bodies are limited to 2 MB, responses to 8 MB and upstream requests to 15 seconds. At most four browser sessions are open; each expires after 20 idle minutes or 60 total minutes, on owner change/sign-out, or on app shutdown. Device cookies are clamped to the remaining session lifetime.

This is HTTP web management. Secondary ports, WebSockets, server-sent streams, vendor discovery broadcasts and arbitrary reverse-proxy configurations are not implemented. FUJIFILM Remote Panel uses a separate transport (including port 31413 in the examined vendor code), so its live panel and immediate front-panel interruption are **not verified or supported** by this proxy. Do not replace an unsupported panel-stop command with reboot or job cancellation. Device pages that construct another port dynamically, require untrusted/self-signed TLS, or require `__Host-`/`__Secure-` cookies need a separate verified integration. Normal printer administration pages still require live vendor-page verification after deployment.

Validation commands (no database):

```powershell
# app/
npm test -- tests/networkManagementProxy.test.ts tests/networkCentralIpc.test.ts tests/asset-client.test.ts
npm run typecheck
# tcf-asset/api/
npm test -- test/unit/network-management-proxy.test.ts test/contract/openapi.test.ts
npm run typecheck
```

The tests use actual local HTTP listeners with fixture device transports. They verify one-use authentication, cookie/URL/header conversion, owner changes during a request, idle expiry, listener shutdown, host/origin restrictions, inventory binding, body limits, redirect restrictions and compressed-response limits. They do not claim to test a real printer, HPE switch or production VPN.
