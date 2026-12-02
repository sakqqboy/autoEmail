// Electron's Chromium fetch cancels an OAuth redirect in manual mode. Node fetch
// exposes the Location header so the existing HPE client can validate it without
// following the redirect or leaking the temporary authorization code.
export function providerFetch(chromiumFetch,nodeFetch=fetch){
 return (url,init)=>init?.redirect==='manual'?nodeFetch(url,init):chromiumFetch(url,init);
}
