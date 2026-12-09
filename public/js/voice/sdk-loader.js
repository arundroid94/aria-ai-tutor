// Lazy-loads the Agora browser SDKs from /vendor (served from node_modules, no bundler).
// Loaded only when a session starts, so the studio stays fast on first paint.

// agora-agent-client-toolkit's ESM build reads `process.env.NODE_ENV` unguarded (bundlers normally
// inline it). Without a bundler, provide a minimal browser shim. RTC/RTM only touch `process`
// behind typeof guards; `browser: true` and no `nextTick` keep them on their browser code paths.
if (typeof globalThis.process === 'undefined') {
  globalThis.process = { env: { NODE_ENV: 'production' }, browser: true };
}

let rtcPromise;
let rtmPromise;
let toolkitPromise;

export function loadRTC() {
  rtcPromise ??= import('/vendor/agora-rtc-sdk-ng.mjs').then((m) => m.default ?? m);
  return rtcPromise;
}

/** agora-rtm ships a UMD build only → load as a classic script, read the global. */
export function loadRTM() {
  rtmPromise ??= new Promise((resolve, reject) => {
    if (window.AgoraRTM) return resolve(window.AgoraRTM);
    const s = document.createElement('script');
    s.src = '/vendor/agora-rtm.js';
    s.async = true;
    s.onload = () => (window.AgoraRTM ? resolve(window.AgoraRTM) : reject(new Error('AgoraRTM global not found')));
    s.onerror = () => reject(new Error('Could not load the RTM SDK. Run npm install and restart the server.'));
    document.head.append(s);
  }).catch((err) => { rtmPromise = undefined; throw err; });
  return rtmPromise;
}

export function loadToolkit() {
  toolkitPromise ??= import('/vendor/agora-agent-client-toolkit.mjs');
  return toolkitPromise;
}

export async function loadAll() {
  try {
    // agora-rtm's UMD build is constructed with the global `AgoraRTC` (its peer dependency),
    // so expose the RTC ESM module globally before the RTM script runs.
    const [AgoraRTC, toolkit] = await Promise.all([loadRTC(), loadToolkit()]);
    globalThis.AgoraRTC ??= AgoraRTC;
    const AgoraRTM = await loadRTM();
    return { AgoraRTC, AgoraRTM, toolkit };
  } catch (err) {
    rtcPromise = undefined;
    toolkitPromise = undefined;
    throw Object.assign(new Error('Agora SDKs are not installed. Run `npm install`, then restart the server.'), { cause: err, code: 'SDK_MISSING' });
  }
}
