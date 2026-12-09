// Outbound PSTN calls through the Agora PSTN/SIP gateway (docs: AgoraIO-Solutions/pstn-doc).
// The callee is bridged into an Agora channel when they answer. The gateway authenticates with an
// Authorization header issued for your App ID; the SIP trunk (e.g. Vobiz) carries the call to the phone.
import { config } from './config.js';

/** SIP trunk URI for the gateway's `sip` field: host[:port];transport=…;username=…;password=…[;srtp=true]. */
export function sipTrunkUri(sip = config.pstn.sip) {
  const parts = [sip.port ? `${sip.host}:${sip.port}` : sip.host];
  if (sip.transport) parts.push(`transport=${sip.transport}`);
  parts.push(`username=${sip.username}`, `password=${sip.password}`);
  if (sip.srtp) parts.push('srtp=true');
  return parts.join(';');
}

/** Last digits only, for logs: +91 ******1234 → "…1234". */
export const maskNumber = (n = '') => (String(n).length > 4 ? `…${String(n).slice(-4)}` : '…');

async function gateway(body, timeoutMs = 15_000) {
  const { apiUrl, authHeader } = config.pstn;
  const res = await fetch(apiUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: authHeader },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
  return { status: res.status, json };
}

/**
 * Dial the tutor. Resolves when the callee answers: { ok: true, callId }, or { ok: false, reason }
 * with a short reason (Busy, Invalid, Unauthorized, Unavailable, …). Never throws for call failures.
 */
export async function placeCall({ appId, token, uid, channel }) {
  const p = config.pstn;
  try {
    const { status, json } = await gateway({
      action: 'outbound',
      appid: appId,
      token,
      uid: String(uid),
      channel,
      region: p.region,
      prompt: p.prompt,
      to: p.tutorNumber,
      from: p.from,
      // Max call length: the briefing cap plus the ringing time, so even a late answer cannot linger.
      timeout: String(p.maxCallSeconds + p.ringSeconds),
      sip: sipTrunkUri(),
      audio_scenario: p.audioScenario,
    }, p.ringSeconds * 1000 + 5_000); // the gateway answers when the callee picks up: stop waiting after the ring time
    if (json?.success) return { ok: true, callId: json.callid };
    if (status === 401) return { ok: false, reason: 'Unauthorized' };
    if (status === 503) return { ok: false, reason: 'Unavailable' };
    return { ok: false, reason: json?.reason || `HTTP ${status}` };
  } catch (err) {
    return { ok: false, reason: err?.name === 'TimeoutError' ? 'NoAnswer' : 'Error' };
  }
}

/** Hang up a connected call. Failing is fine: it usually means the callee already hung up. */
export async function endCall({ appId, callId }) {
  if (!callId) return false;
  try {
    const { json } = await gateway({ action: 'endcall', appid: appId, callid: callId });
    return Boolean(json?.success);
  } catch { return false; }
}
