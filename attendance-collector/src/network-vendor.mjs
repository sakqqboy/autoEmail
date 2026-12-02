// ../tcf-asset/api/src/modules/network-monitor/hpe-client.ts
import { createHash, randomBytes } from "node:crypto";
var HPE_PORTAL = "https://portal.instant-on.hpe.com";
var SSO = "https://sso.arubainstanton.com";
var CLIENT = "987b543b-210d-9ed6-54a2-10a2c4567fa0";
var hpeObject = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : {};
var HpeError = class extends Error {
  status;
  constructor(message, status = 0) {
    super(message);
    this.status = status;
    this.name = "HpeError";
  }
};
async function json(response) {
  if (!response.ok) throw new HpeError(response.status === 401 ? "HPE sign-in has expired. Connect HPE again." : response.status === 403 ? "HPE does not permit this operation for the connected account." : "HPE could not complete the request.", response.status);
  const text3 = await response.text();
  if (text3.length > 4e6) throw new HpeError("The HPE response exceeded the limit.");
  try {
    return hpeObject(JSON.parse(text3));
  } catch {
    throw new HpeError("HPE returned an unreadable response.");
  }
}
function tokens(body) {
  if (typeof body.access_token !== "string" || !body.access_token || typeof body.refresh_token !== "string" || !body.refresh_token) throw new HpeError("HPE did not return a usable session. Complete sign-in again.");
  return { accessToken: body.access_token, refreshToken: body.refresh_token };
}
var form = (body) => ({ method: "POST", redirect: "error", headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-cache" }, body: new URLSearchParams(body), signal: AbortSignal.timeout(2e4) });
async function loginHpe(email, password, otp = "", fetcher = fetch) {
  if (!email.trim() || !password || email.length > 254 || password.length > 1024 || !/^\d{0,10}$/.test(otp)) throw new HpeError("Enter your HPE email, password and optional MFA code.");
  const auth = await json(await fetcher(`${SSO}/aio/api/v1/mfa/validate/full`, form({ username: email.trim(), password, ...otp ? { otp } : {} })));
  if (auth.error || typeof auth.access_token !== "string") throw new HpeError("HPE sign-in failed. Check the email, password and MFA code.", 401);
  const verifier = randomBytes(48).toString("base64url"), state = randomBytes(24).toString("base64url");
  const url = new URL(`${SSO}/as/authorization.oauth2`);
  for (const [key, value] of Object.entries({ client_id: CLIENT, redirect_uri: HPE_PORTAL, response_type: "code", scope: "profile openid", state, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"), sessionToken: auth.access_token })) url.searchParams.set(key, value);
  const response = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(2e4) });
  const location = response.headers.get("location");
  if (!location || response.status < 300 || response.status >= 400) throw new HpeError("HPE could not authorize this session. Check MFA and sign in again.");
  const callback = new URL(location, url);
  const code = callback.searchParams.get("code");
  if (callback.origin !== HPE_PORTAL || !code || callback.searchParams.get("state") !== state) throw new HpeError("HPE returned an invalid sign-in callback.");
  return tokens(await json(await fetcher(`${SSO}/as/token.oauth2`, form({ client_id: CLIENT, redirect_uri: HPE_PORTAL, code, code_verifier: verifier, grant_type: "authorization_code" }))));
}
async function refreshHpe(current, fetcher = fetch) {
  const response = await fetcher(`${SSO}/as/token.oauth2`, form({ client_id: CLIENT, refresh_token: current.refreshToken, grant_type: "refresh_token" }));
  if (response.status === 400 && hpeObject(await response.clone().json().catch(() => ({}))).error === "invalid_grant")
    throw new HpeError("The HPE session expired. Sign in with the shared HPE account.", 401);
  return tokens(await json(response));
}
function hpePath(siteId, deviceId) {
  if (!/^[\da-f-]{36}$/i.test(siteId) || deviceId !== void 0 && !/^[\da-f:.-]{1,80}$/i.test(deviceId)) throw new HpeError("Invalid HPE device identity.");
  return `/api/sites/${encodeURIComponent(siteId)}/inventory${deviceId === void 0 ? "" : `/${encodeURIComponent(deviceId)}`}`;
}
async function hpeRequest(current, path, action = "READ", fetcher = fetch) {
  if (path !== "/api/sites" && !/^\/api\/sites\/[\da-f-]+\/inventory(?:\/[\da-f%.:-]+)?$/i.test(path)) throw new HpeError("Unsupported HPE resource.");
  if (action === "REBOOT" && !/\/inventory\/.+/.test(path)) throw new HpeError("Select one HPE device to restart.");
  return json(await fetcher(`${HPE_PORTAL}${path}${action === "REBOOT" ? "?action=reboot" : ""}`, {
    method: action === "REBOOT" ? "POST" : "GET",
    redirect: "error",
    headers: { Authorization: `Bearer ${current.accessToken}`, "Content-Type": "application/json", Accept: "application/json", "X-ION-API-VERSION": "28" },
    ...action === "REBOOT" ? { body: JSON.stringify({ id: decodeURIComponent(path.split("/").at(-1)) }) } : {},
    signal: AbortSignal.timeout(2e4)
  }));
}

// ../tcf-asset/api/src/modules/network-monitor/telemetry.ts
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { isIP } from "node:net";
function privateIPv4(ip) {
  return typeof ip === "string" && isIP(ip) === 4 && (ip.startsWith("10.") || ip.startsWith("192.168.") || ip.startsWith("172.") && Number(ip.split(".")[1]) >= 16 && Number(ip.split(".")[1]) <= 31);
}
function readNetworkResource(url, maxBytes = 512e3, timeout = 5e3, localAddress) {
  return new Promise((resolve, reject) => {
    const start = performance.now(), chunks = [];
    let size = 0;
    const request = (url.startsWith("https:") ? httpsGet : httpGet)(url, { headers: { "Cache-Control": "no-cache" }, ...localAddress ? { localAddress } : {} }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error("Device request was not accepted."));
        return;
      }
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          response.destroy(new Error("Device response exceeded the limit."));
          return;
        }
        chunks.push(chunk);
      });
      response.once("error", reject);
      response.once("end", () => resolve({ body: Buffer.concat(chunks), elapsed: performance.now() - start }));
    });
    const deadline = setTimeout(() => request.destroy(new Error("Device request timed out.")), timeout);
    request.once("close", () => clearTimeout(deadline));
    request.once("error", reject);
  });
}
var object = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : {};
var list = (v) => Array.isArray(v) ? v.map(object) : [];
var text = (v) => typeof v === "string" ? v.slice(0, 200) : "";
function printerPercent(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value))) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}
function parsePrinterTelemetry(ip, model, supplies, paper, device) {
  const toner = list(supplies.Supplies).filter((s) => /^TONER_[CMYK]$/.test(text(s.Name))).map((s) => ({
    colour: text(s.Name).slice(-1),
    percent: printerPercent(s.Remaining),
    state: text(s.LifeState) || text(s.State)
  }));
  const trays = list(paper.PaperTrays).map((t) => ({
    name: text(t.NameId).replace(/^(\d+)_TRAY$/, "Tray $1").replace(/^\d+_SMH$/, "Bypass").replaceAll("_", " "),
    size: text(t.MediumSize) === "UNKNOWN" ? "" : text(t.MediumSize),
    percent: printerPercent(t.Remaining),
    state: text(t.Status)
  }));
  const alerts = [
    ...toner.filter((t) => t.percent !== null && t.percent <= 10).map((t) => `${t.colour} toner ${t.percent === 0 ? "empty" : "low"} (${t.percent}%)`),
    ...trays.filter((t) => t.percent === 0 || /EMPTY|FAULT|JAM/i.test(t.state)).map((t) => `${t.name}: ${t.percent === 0 ? "empty" : t.state}`)
  ];
  if (device.Status === "FAULT") alerts.unshift("Printer reports a machine fault.");
  return { ip, checkedAt: (/* @__PURE__ */ new Date()).toISOString(), model: text(model.ExposingProductName) || null, status: text(device.Status) || null, alerts, toner, trays, error: null };
}
async function readPrinter(ip, localAddress) {
  if (!privateIPv4(ip)) throw new Error("A private IPv4 printer address is required.");
  const paths = ["/home/api/home-display-model", "/home/api/supplies-info", "/home/api/paper-tray", "/home/api/device-status"];
  const results = await Promise.allSettled(paths.map(async (path) => object(JSON.parse((await readNetworkResource(`http://${ip}${path}`, 512e3, 5e3, localAddress)).body.toString("utf8")))));
  const data = results.map((r) => r.status === "fulfilled" ? r.value : {});
  const parsed = parsePrinterTelemetry(ip, data[0], data[1], data[2], data[3]);
  if (results.slice(0, 3).some((r) => r.status === "rejected")) parsed.error = "Some printer readings are unavailable. Values are not assumed to be zero.";
  return parsed;
}

// ../tcf-asset/api/src/modules/network-monitor/hpe-inventory.ts
var text2 = (value) => typeof value === "string" ? value.slice(0, 200) : "";
var num = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
var array = (value) => Array.isArray(value) ? value.map(hpeObject) : [];
function hpeDevice(site, raw) {
  const kind = raw.deviceType === "gateway" || raw.deviceRole === "gateway" || raw.isRouter === true ? "ROUTER" : raw.deviceType === "accessPoint" ? "ACCESS_POINT" : raw.deviceType === "switch" ? "SWITCH" : null;
  const id = text2(raw.id), siteId = text2(site.id);
  if (!kind || !id || !siteId) return null;
  const radios = array(raw.radios).map((r) => ({ band: text2(r.band), channel: num(r.channel), clients: num(r.wirelessClientsCount) ?? 0, utilization: num(r.utilizationPercent) }));
  const mgmt = hpeObject(raw.managementIpAddress);
  const uplink = hpeObject(raw.uplinkSummary), quality = uplink.signalQuality;
  const wirelessUplink = {
    quality: quality === "good" || quality === "fair" || quality === "poor" ? quality : null,
    snrDb: typeof uplink.snrInDb === "number" && Number.isFinite(uplink.snrInDb) && uplink.snrInDb >= -100 && uplink.snrInDb <= 100 ? uplink.snrInDb : null
  };
  const values = {
    Site: site.name,
    "Hardware model": raw.model,
    "Part number": raw.sku,
    "IP assignment": raw.ipAssignmentScheme,
    "Subnet mask": raw.subnetMask,
    "Default gateway": raw.defaultGateway,
    "Primary DNS": raw.primaryDns,
    "Secondary DNS": raw.secondaryDns,
    "Management prefix length": mgmt.staticIpAddressPrefixLength,
    "Uplink device": raw.uplinkDeviceName,
    "Uplink IP": raw.uplinkDeviceIpAddress,
    "Uplink MAC": raw.uplinkDeviceMacAddress,
    "Operational state": raw.operationalState
  };
  return {
    siteId,
    siteName: text2(site.name),
    id,
    name: text2(raw.name) || text2(raw.defaultName) || id,
    kind,
    ip: privateIPv4(raw.ipAddress) ? raw.ipAddress : null,
    model: raw.model === "AP-505" ? "AP22 (AP-505)" : text2(raw.model),
    mac: text2(raw.macAddress) || id,
    serial: text2(raw.serialNumber),
    firmware: text2(raw.deviceSoftwareVersion) || text2(raw.currentFirmwareVersion),
    status: text2(raw.status),
    health: text2(raw.health),
    alerts: [...Array.isArray(raw.activeAlerts) ? raw.activeAlerts : [], ...Array.isArray(raw.healthConditions) ? raw.healthConditions : []].map((a) => typeof a === "string" ? text2(a) : text2(hpeObject(a).description) || text2(hpeObject(a).name) || text2(hpeObject(a).condition) || text2(hpeObject(a).type)).filter(Boolean),
    uptimeSeconds: num(raw.uptimeInSeconds),
    clients: radios.reduce((n, r) => n + r.clients, 0) + (num(raw.wiredClientsCount) ?? 0),
    wirelessUplink,
    canRestart: Array.isArray(site.userPermissions) && site.userPermissions.includes("inventory_execute_reboot"),
    configuration: Object.entries(values).filter(([, v]) => v !== null && v !== void 0 && v !== "").map(([label, v]) => ({ label, value: String(v).slice(0, 200) })),
    radios,
    ports: array(raw.ethernetPorts).map((p) => ({
      name: text2(p.name) || `Port ${p.faceplatePortNumber ?? p.portNumber ?? "?"}`,
      linkUp: p.isLinkUp === true,
      speed: text2(p.speed),
      downMbps: num(p.downstreamThroughputInBitsPerSecond) === null ? null : Number(p.downstreamThroughputInBitsPerSecond) / 1e6,
      upMbps: num(p.upstreamThroughputInBitsPerSecond) === null ? null : Number(p.upstreamThroughputInBitsPerSecond) / 1e6
    }))
  };
}
export {
  HpeError,
  hpeDevice,
  hpePath,
  hpeRequest,
  loginHpe,
  readPrinter,
  refreshHpe
};
