// Browser-side handoff controller: judging settled speech, muting the microphone while the tutor is
// called, and restoring it afterwards. Runs in Node with a fake voice session and fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
globalThis.document = { querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, getElementById: () => null, createElement: () => ({}) };
globalThis.window = globalThis;
console.info = () => {};

const ID = '11111111-1111-4111-8111-111111111111';
const calls = [];
let statusReplies = [];
globalThis.fetch = async (u, i) => {
  const url = String(u);
  calls.push(url);
  const reply = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  if (url.includes('/api/handover/start')) return reply({ id: ID, state: 'summarizing', done: false, message: 'Preparing…' });
  if (url.includes('/api/handover/cancel')) return reply({ id: ID, state: 'cancelled', done: true, message: 'Call cancelled.' });
  if (url.includes('/api/handover/status')) return reply(statusReplies.shift() || { id: ID, state: 'briefing', done: false });
  return reply({});
};

const { HandoverController } = await import('../public/js/handover/handover-controller.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const setup = (micEnabled = true) => {
  const voice = {
    status: 'live', agentId: 'AGENT12345', micEnabled,
    async setMicEnabled(on) { this.micEnabled = on; },
  };
  const ctl = new HandoverController({ voice, isAvailable: () => true, settleMs: 20 });
  const states = [];
  ctl.addEventListener('state', (e) => states.push(e.detail.state));
  return { voice, ctl, states };
};
const say = async (ctl, id, ...pieces) => { for (const text of pieces) { ctl.onTranscript([{ id, role: 'student', text, status: 1 }]); await wait(5); } await wait(60); };

test('speech arrives in pieces: only the settled sentence is judged', async () => {
  const { ctl } = setup();
  await say(ctl, 'u1', 'Ari', 'Aria, I wo', 'Aria, I would like to talk to a human tutor');
  assert.equal(ctl.state, 'asking');
  await say(ctl, 'u2', 'okay', 'okay so what is the next step');
  assert.equal(ctl.state, 'asking', 'a long sentence that starts with "okay" is not a yes');
  ctl.resetSession();
});

test('yes: mutes the microphone, calls the server, and un-mutes when the answer arrives', async () => {
  statusReplies = [{ id: ID, state: 'calling', done: false }, { id: ID, state: 'done', done: true, outcome: 'later', when: 'in thirty minutes', message: 'The tutor can join in thirty minutes.' }];
  const { voice, ctl, states } = setup(true);
  await say(ctl, 'u1', 'I want to talk to a human tutor');
  await say(ctl, 'u2', 'Y', 'Yes please');
  assert.equal(voice.micEnabled, false, 'muted while the tutor is called');
  assert.ok(calls.some((c) => c.includes('/api/handover/start')));
  assert.equal(ctl.state, 'running');
  for (let i = 0; i < 80 && ctl.state !== 'done'; i++) await wait(100);
  assert.equal(ctl.state, 'done');
  assert.equal(voice.micEnabled, true, 'microphone back on with the answer');
  ctl.dismiss();
  assert.equal(ctl.state, 'idle');
  assert.ok(states.includes('running') && states.includes('done'));
});

test('a student who was already muted stays muted', async () => {
  statusReplies = [{ id: ID, state: 'no_answer', done: true, message: 'Couldn’t reach a tutor right now.' }];
  const { voice, ctl } = setup(false);
  await say(ctl, 'u1', 'I need a human teacher');
  await say(ctl, 'u2', 'yes');
  for (let i = 0; i < 80 && ctl.state !== 'done'; i++) await wait(100);
  assert.equal(ctl.state, 'done');
  assert.equal(voice.micEnabled, false);
});

test('cancel while it is running: un-mutes and closes the pop-up', async () => {
  statusReplies = [];
  const { voice, ctl } = setup(true);
  await say(ctl, 'u1', 'can I speak with a real tutor');
  await say(ctl, 'u2', 'yes');
  assert.equal(voice.micEnabled, false);
  await ctl.cancelCall();
  await wait(50);
  assert.equal(ctl.state, 'idle');
  assert.equal(voice.micEnabled, true);
  assert.ok(calls.some((c) => c.includes('/api/handover/cancel')));
});

test('the lesson ending while waiting does not leave a dangling timer or a muted flag', async () => {
  statusReplies = [];
  const { ctl } = setup(true);
  await say(ctl, 'u1', 'connect me to a human');
  await say(ctl, 'u2', 'yes');
  ctl.resetSession();
  assert.equal(ctl.state, 'idle');
  assert.equal(ctl.mutedByUs, false);
});
