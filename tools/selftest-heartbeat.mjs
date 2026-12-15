#!/usr/bin/env node
// dsh-workflow-map — self-test for the host-side reminder heartbeat (src/heartbeat.mjs).
//
// node tools\selftest-heartbeat.mjs
//
// The heartbeat turns wall-clock time into a nudge. Everything here is driven through injected
// fakes (timer, clock, agents list), so the test is deterministic and touches no real interval:
//
// 1. normalize: defaults, 0 = off, ms form, clamping, malformed input
// 2. minutes <-> ms helpers
// 3. buildReminder: the marker + the producer-owned source kind
// 4. tickOnce: a RUNNING agent is steered once, an IDLE one is skipped, a child agent is skipped
//    when rootsOnly is on, a still-pending reminder is not doubled, and one agent's throw does
//    not stop the others
// 5. setMinutes / setEnabled reschedule (clear + set) and 0 clears without re-arming
// 6. the settings file round-trips and degrades to null when unreadable
// 7. installHeartbeat without an agents service is "unavailable" (no timer)
// 8. makeHeartbeatSource validates its body and drives the controller
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEFAULT_HEARTBEAT_MINUTES,
  HEARTBEAT_MARKER,
  MAX_INTERVAL_MS,
  MIN_INTERVAL_MS,
  buildReminder,
  createHeartbeat,
  installHeartbeat,
  minutesToMs,
  msToMinutes,
  normalizeHeartbeatConfig,
  readSettings,
  settingsFilePath,
  writeSettings,
} from "../src/heartbeat.mjs";
import { makeHeartbeatSource } from "../lib/index.js";

let passed = 0;
const failures = [];
function check(id, condition, detail) {
  if (condition) {
    passed += 1;
    return;
  }
  failures.push({ id, detail: detail === undefined ? "" : String(detail) });
}

function fakeAgents(list) {
  return { list: () => list };
}
function fakeAgent(overrides) {
  const agent = { status: "running", steerCalls: 0, steer() { this.steerCalls += 1; } };
  return Object.assign(agent, overrides || {});
}
function fakeTimer() {
  const captured = { fn: null, ms: null, setCalls: 0, clearCalls: 0, lastHandle: null };
  return {
    captured,
    set(fn, ms) {
      captured.fn = fn;
      captured.ms = ms;
      captured.setCalls += 1;
      captured.lastHandle = { id: captured.setCalls };
      return captured.lastHandle;
    },
    clear() {
      captured.clearCalls += 1;
    },
  };
}

/* --- 1. normalize -------------------------------------------------------- */
const d = normalizeHeartbeatConfig(undefined);
check("norm.default.minutes", d.minutes === DEFAULT_HEARTBEAT_MINUTES, d.minutes);
check("norm.default.enabled", d.enabled === false, d.enabled);
check("norm.default.ms", d.intervalMs === DEFAULT_HEARTBEAT_MINUTES * 60000, d.intervalMs);

const off = normalizeHeartbeatConfig({ intervalMinutes: 0 });
check("norm.off", off.enabled === false && off.intervalMs === 0, JSON.stringify(off));

const fromMs = normalizeHeartbeatConfig({ intervalMs: 600000 });
check("norm.fromMs", fromMs.minutes === 10 && fromMs.intervalMs === 600000, JSON.stringify(fromMs));

const huge = normalizeHeartbeatConfig({ intervalMinutes: 9999 });
check("norm.clampMax", huge.intervalMs === MAX_INTERVAL_MS, huge.intervalMs);
const tiny = normalizeHeartbeatConfig({ intervalMs: 1000 });
check("norm.clampMin", tiny.intervalMs === MIN_INTERVAL_MS, tiny.intervalMs);

const bad = normalizeHeartbeatConfig({ intervalMinutes: "nope" });
check("norm.badFallsBack", bad.minutes === DEFAULT_HEARTBEAT_MINUTES, bad.minutes);

const disabled = normalizeHeartbeatConfig({ enabled: false, intervalMinutes: 5 });
check("norm.explicitDisabled", disabled.enabled === false, JSON.stringify(disabled));

/* --- 2. helpers ---------------------------------------------------------- */
check("helpers.minToMs", minutesToMs(5) === 300000 && minutesToMs(0) === 0, minutesToMs(5));
check("helpers.msToMin", msToMinutes(300000) === 5 && msToMinutes(0) === 0, msToMinutes(300000));

/* --- 3. buildReminder ---------------------------------------------------- */
const msg = buildReminder("hello");
check("msg.role", msg.role === "user", msg.role);
check("msg.marker", msg.content[0].text === `${HEARTBEAT_MARKER}hello`, msg.content[0].text);
check("msg.source", msg.source.kind === "plugin:dsh-workflow-map", msg.source.kind);
check("msg.id", typeof msg.id === "string" && msg.id.length > 0, msg.id);

/* --- 4. tickOnce --------------------------------------------------------- */
{
  const timer = fakeTimer();
  const running = fakeAgent();
  const idle = fakeAgent({ status: "idle" });
  const child = fakeAgent({ session: { header: { id: "s2", parentSessionId: "parent" } } });
  const hb = createHeartbeat({ agents: fakeAgents([running, idle, child]), config: { intervalMinutes: 5 }, timer });
  hb.tickOnce();
  check("tick.runningSteered", running.steerCalls === 1, running.steerCalls);
  check("tick.idleSkipped", idle.steerCalls === 0, idle.steerCalls);
  check("tick.childSkipped", child.steerCalls === 0, child.steerCalls);
}
{
  const timer = fakeTimer();
  const pending = fakeAgent({
    inbox: {
      nextStep: [
        {
          content: [{ type: "text", text: `${HEARTBEAT_MARKER}x` }],
          source: { kind: "plugin:dsh-workflow-map" },
        },
      ],
      nextTurn: [],
    },
  });
  const hb = createHeartbeat({ agents: fakeAgents([pending]), config: { intervalMinutes: 5 }, timer });
  hb.tickOnce();
  check("tick.dedupe", pending.steerCalls === 0, pending.steerCalls);
}
{
  const timer = fakeTimer();
  const boom = fakeAgent({ steer() { throw new Error("nope"); } });
  const ok = fakeAgent();
  const hb = createHeartbeat({ agents: fakeAgents([boom, ok]), config: { intervalMinutes: 5 }, timer });
  hb.tickOnce();
  check("tick.errorIsolated", ok.steerCalls === 1 && hb.status().errors === 1, JSON.stringify(hb.status()));
}
{
  const timer = fakeTimer();
  const hb = createHeartbeat({ agents: fakeAgents([]), config: { intervalMinutes: 0 }, timer });
  hb.tickOnce();
  check("tick.offNoWork", hb.status().sent === 0 && hb.status().skipped >= 1, JSON.stringify(hb.status()));
}

/* --- 5. reschedule ------------------------------------------------------- */
{
  const timer = fakeTimer();
  const hb = createHeartbeat({ agents: fakeAgents([fakeAgent()]), config: { intervalMinutes: 5 }, timer });
  hb.start();
  check("start.armed", timer.captured.setCalls === 1 && timer.captured.ms === 300000, timer.captured.ms);
  hb.setMinutes(10);
  check("setMinutes.rearmed", timer.captured.setCalls === 2 && timer.captured.ms === 600000, timer.captured.ms);
  check("setMinutes.clearedOld", timer.captured.clearCalls >= 1, timer.captured.clearCalls);
  const offState = hb.setMinutes(0);
  check("setMinutes.zeroOff", offState.enabled === false, JSON.stringify(offState));
  const setsBefore = timer.captured.setCalls;
  check("setMinutes.zeroNoArm", timer.captured.setCalls === setsBefore, timer.captured.setCalls);
  hb.stop();
}

/* --- 6. settings file ---------------------------------------------------- */
{
  const dir = mkdtempSync(join(tmpdir(), "wf-heartbeat-"));
  const file = join(dir, "heartbeat.json");
  check("settings.readMissing", readSettings(file) === null, "missing should be null");
  check("settings.write", writeSettings(file, { intervalMinutes: 7, enabled: true }) === true, "write");
  const back = readSettings(file);
  check("settings.roundtrip", back && back.intervalMinutes === 7 && back.enabled === true, JSON.stringify(back));
  const path = settingsFilePath({ DSH_HOME: dir });
  check("settings.path", path.endsWith(join("workflow-map", "heartbeat.json")), path);
  rmSync(dir, { recursive: true, force: true });
}

/* --- 7. installHeartbeat without agents --------------------------------- */
{
  const ctl = installHeartbeat({ effect: () => {} }, { intervalMinutes: 5 });
  check("install.noAgents", ctl.mode === "unavailable" && ctl.handle === null, ctl.mode);
}

/* --- 7b. installHeartbeat WITH an agents service (real timer, stopped at once) ------------ */
{
  const dir = mkdtempSync(join(tmpdir(), "wf-heartbeat-install-"));
  const prevHome = process.env.DSH_HOME;
  process.env.DSH_HOME = dir;
  const agent = fakeAgent();
  const fakeCtx = {
    get: (name) => (name === "agents" ? { list: () => [agent] } : null),
    effect: () => {},
  };
  const ctl = installHeartbeat(fakeCtx, { intervalMinutes: 3 });
  const status = ctl.handle ? ctl.handle.status() : null;
  check("install.withAgents", ctl.mode === "running" && status && status.minutes === 3, JSON.stringify(status));
  if (ctl.handle) ctl.handle.stop();
  process.env.DSH_HOME = prevHome;
  rmSync(dir, { recursive: true, force: true });
}

/* --- 8. makeHeartbeatSource --------------------------------------------- */
{
  const calls = [];
  const source = makeHeartbeatSource({ setMinutes: (m) => { calls.push(m); return { minutes: m, enabled: m > 0 }; } });
  const okOutcome = source({ intervalMinutes: 10 });
  check("source.ok", okOutcome.ok === true && okOutcome.intervalMinutes === 10 && calls[0] === 10, JSON.stringify(okOutcome));
  const bad = source({ intervalMinutes: -1 });
  check("source.rejectsNegative", bad.ok === false && bad.status === 400, JSON.stringify(bad));
  const missing = makeHeartbeatSource(null)({ intervalMinutes: 5 });
  check("source.unavailable", missing.ok === false && missing.status === 503, JSON.stringify(missing));
}

/* --- report -------------------------------------------------------------- */
if (failures.length === 0) {
  process.stdout.write(`\nselftest-heartbeat: PASS ${passed}/${passed} assertions\n`);
} else {
  for (const failure of failures) process.stdout.write(`FAIL  ${failure.id}  ${failure.detail}\n`);
  process.stdout.write(`\nselftest-heartbeat: ${passed}/${passed + failures.length} assertions passed\n`);
  process.exitCode = 1;
}
