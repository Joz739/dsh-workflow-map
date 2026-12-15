/**
 * dsh-workflow-map — host-side reminder heartbeat (the "model alarm clock").
 *
 * Every `interval` the plugin nudges each RUNNING agent to refresh its todo table and its
 * step-progress report. The nudge is an ordinary plugin-sourced user message placed in the
 * agent's NEXT-STEP inbox through `agent.steer(...)`, so it is claimed at the next step
 * boundary of the running turn and wakes the driver — it never cancels the turn, and it
 * reaches the model exactly where `report_step_progress` / `todo_write` are legal.
 *
 * WHY IT ONLY NUDGES A RUNNING AGENT. An idle agent has no live work to report, so waking it
 * would cost a full model turn for nothing. "Running" is the loop's own `agent.status`
 * vocabulary (`ReactLoopAgent.status` is `"running"` unless the phase is idle/maintenance).
 *
 * WHY THIS IS A SEPARATE MODULE. `lib/index.js` deliberately reads no clock and opens no file;
 * keeping the wall clock, the timer and the settings file here preserves that promise and keeps
 * the projection path pure. Nothing here is imported by the fold.
 *
 * NEVER THROWS. Every path is defensive: a missing agents service, a missing `list()`, an agent
 * whose `steer()` fails, an unreadable settings file — each degrades to a note and leaves the
 * rest of the plugin untouched.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";

/** Prefix every reminder carries, so a still-pending one can be recognised and not doubled. */
export const HEARTBEAT_MARKER = "【进度心跳】";

/** Chosen interval choices, in minutes; 0 = off. See normalize for the enforced bounds. */
export const HEARTBEAT_MINUTE_OPTIONS = Object.freeze([0, 3, 5, 10, 20]);

/** Default interval: off. The reminder is opt-in from the settings card. */
export const DEFAULT_HEARTBEAT_MINUTES = 0;

/** Hard bounds applied to any value that arrives (config, file, or HTTP body). */
export const MIN_INTERVAL_MS = 60 * 1000;
export const MAX_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** One-line instruction the model receives. Kept short: it is repeated every interval. */
export const REMINDER_TEXT_DEFAULT =
  "定时提醒：请更新当前步骤的进度。若本步尚未建立待办表，请先 todo_write 建立/刷新待办；" +
  "然后调用 report_step_progress 报告当前步骤完成度（0-100）。" +
  "这只是进度提醒：不要改变已经规划好的路线，不要调整既定计划或思路，只更新待办与进度。" +
  "不要为凑数虚报，也不要重复报同一数字。";

/** The producer-owned source kind (matches the plugin package name). */
const SOURCE_KIND = "plugin:dsh-workflow-map";

/** Header fields that mark a session as a delegated child, so its agent is left alone. */
const CHILD_HEADER_FIELDS = [
  "parentSession",
  "parentSessionId",
  "parentId",
  "delegatedFrom",
  "parentAgentId",
];

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function describe(error) {
  const text = error instanceof Error ? error.message : String(error);
  return text.length <= 200 ? text : `${text.slice(0, 199)}…`;
}

function clampMs(ms) {
  const n = Math.round(Number(ms));
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_HEARTBEAT_MINUTES * 60000;
  return Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, n));
}

/** Minutes → ms, 0 for "off". */
export function minutesToMs(minutes) {
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 0) return 0;
  return clampMs(m * 60000);
}

/** ms → whole minutes, 0 for "off". */
export function msToMinutes(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(1, Math.round(n / 60000));
}

/**
 * Normalise a raw heartbeat config/body. Accepts `intervalMinutes` (preferred) or `intervalMs`.
 * A field that is absent or malformed falls back to the default; the result is frozen.
 */
export function normalizeHeartbeatConfig(raw) {
  const src = isRecord(raw) ? raw : {};
  let minutes = DEFAULT_HEARTBEAT_MINUTES;
  if (typeof src.intervalMinutes === "number" && Number.isFinite(src.intervalMinutes)) {
    minutes = src.intervalMinutes;
  } else if (typeof src.intervalMs === "number" && Number.isFinite(src.intervalMs)) {
    minutes = src.intervalMs / 60000;
  }
  if (!Number.isFinite(minutes) || minutes < 0) minutes = DEFAULT_HEARTBEAT_MINUTES;
  const rawMs = minutes * 60000;
  const intervalMs = rawMs <= 0 ? 0 : clampMs(rawMs);
  const explicitEnabled = typeof src.enabled === "boolean" ? src.enabled : null;
  // Absent `enabled` follows the interval: 0 minutes means off, anything else on.
  const enabled = explicitEnabled === null ? intervalMs > 0 : explicitEnabled;
  const text =
    typeof src.text === "string" && src.text.trim() !== ""
      ? src.text.slice(0, 1000)
      : REMINDER_TEXT_DEFAULT;
  const rootsOnly = typeof src.rootsOnly === "boolean" ? src.rootsOnly : true;
  return Object.freeze({
    enabled: enabled && intervalMs > 0,
    minutes: intervalMs <= 0 ? 0 : Math.round(intervalMs / 60000),
    intervalMs,
    text,
    rootsOnly,
  });
}

/** Absolute path of the persisted settings file. `DSH_HOME` first, then `~/.dsh`. */
export function settingsFilePath(env, home) {
  const source = isRecord(env) ? env : {};
  const root =
    typeof source.DSH_HOME === "string" && source.DSH_HOME !== ""
      ? source.DSH_HOME
      : join(typeof home === "string" && home !== "" ? home : homedir(), ".dsh");
  return join(root, "workflow-map", "heartbeat.json");
}

/** Read the persisted `{ intervalMinutes, enabled }`, or null. Never throws. */
export function readSettings(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Persist `{ intervalMinutes, enabled }`. Returns true on success; never throws. */
export function writeSettings(file, value) {
  try {
    mkdirSync(dirname(file), { recursive: true });
  } catch {
    // best effort; the write below will surface a real failure
  }
  try {
    writeFileSync(file, `${JSON.stringify(value)}\n`);
    return true;
  } catch {
    return false;
  }
}

/** The reminder message shape the loop's `assertMessageEventShape` accepts. */
export function buildReminder(text) {
  return {
    id: randomUUID(),
    role: "user",
    content: [{ type: "text", text: `${HEARTBEAT_MARKER}${text}` }],
    source: { kind: SOURCE_KIND },
  };
}

function pendingReminder(agent) {
  try {
    const inbox = agent && agent.inbox;
    const lists = [inbox && inbox.nextStep, inbox && inbox.nextTurn];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const message of list) {
        if (!message || !isRecord(message.source)) continue;
        if (message.source.kind !== SOURCE_KIND) continue;
        const first = Array.isArray(message.content) ? message.content[0] : null;
        if (first && typeof first.text === "string" && first.text.startsWith(HEARTBEAT_MARKER)) {
          return true;
        }
      }
    }
  } catch {
    // A broken inbox is simply "no pending reminder".
  }
  return false;
}

function isChildAgent(agent) {
  try {
    const header = agent && agent.session && agent.session.header;
    if (!isRecord(header)) return false;
    for (const field of CHILD_HEADER_FIELDS) {
      if (header[field] !== undefined && header[field] !== null && header[field] !== "") return true;
    }
  } catch {
    // Unknown shape: treat as a root agent so the feature still works.
  }
  return false;
}

/**
 * Build a heartbeat controller.
 *
 * @param {object} options
 * @param {object|null} options.agents - the `agents` service (`list()`, `withoutInitiator()`)
 * @param {object} [options.config] - raw config (see normalizeHeartbeatConfig)
 * @param {{set:Function, clear:Function}} [options.timer] - injectable timer (tests)
 * @param {() => number} [options.now] - injectable clock (tests)
 * @param {(text:string)=>void} [options.onNote] - diagnostics sink
 * @param {(fn:Function)=>Function} [options.wrap] - wraps each tick (initiator scope)
 */
export function createHeartbeat(options) {
  const opts = isRecord(options) ? options : {};
  const agents = opts.agents || null;
  const timer = opts.timer || { set: setInterval, clear: clearInterval };
  const now = typeof opts.now === "function" ? opts.now : () => Date.now();
  const onNote = typeof opts.onNote === "function" ? opts.onNote : () => {};
  const wrap = typeof opts.wrap === "function" ? opts.wrap : (fn) => fn;

  let config = normalizeHeartbeatConfig(opts.config);
  let handle = null;
  const stats = { ticks: 0, sent: 0, skipped: 0, errors: 0, lastTickAt: null, lastSentAt: null };

  function listAgents() {
    try {
      if (!agents || typeof agents.list !== "function") return [];
      const list = agents.list();
      return Array.isArray(list) ? list : [];
    } catch (error) {
      onNote(`heartbeat: agents.list failed: ${describe(error)}`);
      return [];
    }
  }

  function tickOnce() {
    stats.ticks += 1;
    stats.lastTickAt = now();
    if (!config.enabled || config.intervalMs <= 0) {
      stats.skipped += 1;
      return;
    }
    for (const agent of listAgents()) {
      try {
        if (!agent || agent.status !== "running") {
          stats.skipped += 1;
          continue;
        }
        if (config.rootsOnly && isChildAgent(agent)) {
          stats.skipped += 1;
          continue;
        }
        if (typeof agent.steer !== "function") {
          stats.skipped += 1;
          continue;
        }
        if (pendingReminder(agent)) {
          stats.skipped += 1;
          continue;
        }
        agent.steer(buildReminder(config.text));
        stats.sent += 1;
        stats.lastSentAt = now();
      } catch (error) {
        stats.errors += 1;
        onNote(`heartbeat: nudge failed: ${describe(error)}`);
      }
    }
  }

  function arm() {
    if (handle !== null) {
      try {
        timer.clear(handle);
      } catch {
        // ignore
      }
      handle = null;
    }
    if (!config.enabled || config.intervalMs <= 0) return;
    try {
      handle = timer.set(wrap(tickOnce), config.intervalMs);
      if (handle && typeof handle.unref === "function") {
        try {
          handle.unref();
        } catch {
          // ignore
        }
      }
    } catch (error) {
      handle = null;
      onNote(`heartbeat: timer failed: ${describe(error)}`);
    }
  }

  function start() {
    arm();
    return { ok: handle !== null, minutes: config.minutes };
  }

  function stop() {
    if (handle !== null) {
      try {
        timer.clear(handle);
      } catch {
        // ignore
      }
      handle = null;
    }
  }

  function setMinutes(minutes) {
    const nextMs = minutesToMs(minutes);
    config = Object.freeze({
      ...config,
      minutes: nextMs <= 0 ? 0 : Math.round(nextMs / 60000),
      intervalMs: nextMs,
      enabled: nextMs > 0,
    });
    arm();
    return { minutes: config.minutes, enabled: config.enabled };
  }

  function setEnabled(enabled) {
    const on = Boolean(enabled) && config.intervalMs > 0;
    config = Object.freeze({ ...config, enabled: on });
    arm();
    return { minutes: config.minutes, enabled: config.enabled };
  }

  function status() {
    return {
      running: handle !== null,
      enabled: config.enabled,
      minutes: config.minutes,
      intervalMs: config.intervalMs,
      text: config.text,
      rootsOnly: config.rootsOnly,
      ...stats,
    };
  }

  return { start, stop, tickOnce, setMinutes, setEnabled, status };
}

function serviceOf(ctx, name) {
  try {
    if (ctx && typeof ctx.get === "function") {
      const found = ctx.get(name);
      if (found !== undefined && found !== null) return found;
    }
    if (ctx && ctx[name] !== undefined && ctx[name] !== null) return ctx[name];
  } catch {
    // fall through
  }
  return null;
}

/**
 * Install the heartbeat on a host context: load the persisted override (if any), build the
 * controller, start the timer, and register its disposer on the context.
 *
 * @returns {{ mode: "running"|"idle"|"disabled"|"unavailable", handle: object|null, file: string, setMinutes: Function, setEnabled: Function }}
 */
export function installHeartbeat(ctx, rawConfig, onNote) {
  const note = typeof onNote === "function" ? onNote : () => {};
  const file = settingsFilePath(process.env);
  const persisted = readSettings(file);

  // Persisted (last UI choice) wins over the composed config; an explicit `enabled: false` in
  // config still forces the feature off, so a profile can disable it regardless of a stale file.
  const base = normalizeHeartbeatConfig(persisted !== null ? persisted : rawConfig);
  let config = base;
  if (isRecord(rawConfig) && rawConfig.enabled === false) {
    config = Object.freeze({ ...base, enabled: false, intervalMs: 0 });
  }

  const agents = serviceOf(ctx, "agents");
  if (agents === null || typeof agents.list !== "function") {
    return {
      mode: "unavailable",
      handle: null,
      file,
      setMinutes: () => ({ minutes: config.minutes, enabled: false }),
      setEnabled: () => ({ minutes: config.minutes, enabled: false }),
    };
  }

  // A timer armed at plugin mount runs with no ambient initiator, and steer routes to the agent
  // by reference, so no scope juggling is needed; keep the call plain so a future
  // withoutInitiator() signature change cannot silently turn every tick into a no-op.
  const heartbeat = createHeartbeat({ agents, config, onNote: note });
  const started = heartbeat.start();

  const persist = () => {
    try {
      const view = heartbeat.status();
      writeSettings(file, { intervalMinutes: view.minutes, enabled: view.enabled });
    } catch {
      // best effort
    }
  };

  const ctl = {
    mode: started.ok ? "running" : "idle",
    handle: heartbeat,
    file,
    setMinutes: (minutes) => {
      const next = heartbeat.setMinutes(minutes);
      persist();
      return next;
    },
    setEnabled: (enabled) => {
      const next = heartbeat.setEnabled(enabled);
      persist();
      return next;
    },
  };

  if (typeof ctx.effect === "function") {
    ctx.effect(() => () => heartbeat.stop());
  }

  return ctl;
}
