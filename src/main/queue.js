'use strict';
/*
 * Job queue: runs conversion plans with FFmpeg / helper pipelines, reports progress,
 * supports pause / resume / cancel, parallel jobs and automatic CPU fallback.
 */
const { spawn, execFile } = require('child_process');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const log = require('./logger');
const { buildPlan, renderCmd } = require('./cmdbuilder');
const F = require('../shared/formats');

const isWin = process.platform === 'win32';
const STALL_MS = 10 * 60 * 1000; // no output at all for 10 minutes = hung process

function samePath(a, b) {
  if (!a || !b) return false;
  const na = path.resolve(a), nb = path.resolve(b);
  return isWin ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}
function exists(p) {
  try { fs.accessSync(p); return true; } catch (_) { return false; }
}
function rmrf(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) { /* ignore */ }
}

class Queue extends EventEmitter {
  constructor() {
    super();
    this.jobs = [];
    this.running = new Map(); // id -> runtime { procs:Set, cancel:boolean }
    this.paused = false;      // global pause (no new jobs, running jobs suspended)
    this.ctx = null;          // { bins, caps, settings(), tmpRoot }
    this.saveFile = null;
    this._emitTimer = null;
  }

  init(ctx) {
    this.ctx = ctx;
    this.saveFile = path.join(ctx.dataDir, 'queue.json');
    this.restore();
  }

  /* ------------------------------------------------------ persistence */
  persist() {
    if (!this.saveFile) return;
    const keep = this.jobs.filter((j) => ['waiting', 'paused', 'running'].includes(j.status)).map((j) => {
      const c = Object.assign({}, j);
      c.status = 'waiting';
      c.progress = 0;
      delete c._plan;
      return c;
    });
    try { fs.writeFileSync(this.saveFile, JSON.stringify(keep), 'utf8'); } catch (_) { /* ignore */ }
  }
  restore() {
    try {
      const list = JSON.parse(fs.readFileSync(this.saveFile, 'utf8'));
      if (Array.isArray(list) && list.length) {
        for (const j of list) { j.status = 'waiting'; j.restored = true; this.jobs.push(j); }
        log.info(`${list.length} unfertige Aufträge aus der letzten Sitzung wiederhergestellt.`);
      }
    } catch (_) { /* nothing to restore */ }
  }

  /* ---------------------------------------------------------- output */
  resolveOutput(desired, inputs, policy) {
    const reserved = this.jobs.filter((j) => ['waiting', 'running', 'paused'].includes(j.status)).map((j) => j.output);
    const clash = (p) => inputs.some((i) => samePath(i, p)) || reserved.some((r) => samePath(r, p));
    const dir = path.dirname(desired);
    const ext = path.extname(desired);
    const base = path.basename(desired, ext);
    if (policy === 'skip' && (exists(desired) || clash(desired))) return { path: desired, skip: true };
    if (policy === 'overwrite' && !clash(desired)) return { path: desired };
    let p = desired, n = 1;
    while (exists(p) || clash(p)) { p = path.join(dir, `${base} (${n})${ext}`); n++; }
    return { path: p };
  }

  /* ------------------------------------------------------------- add */
  add(spec) {
    // spec: { kind, name, input?, segments?, profile, output, collision, hold?, origin? }
    const id = crypto.randomUUID();
    // a new batch starts when nothing was active: the total progress then counts only the new jobs
    if (!this.jobs.some((j) => ['waiting', 'running', 'paused'].includes(j.status))) this.sessionStart = Date.now();
    const inputs = spec.kind === 'convert' ? [spec.input.path] : spec.segments.map((s) => s.path);
    const r = this.resolveOutput(spec.output, inputs, spec.collision || 'rename');
    // F007: "start new jobs immediately" switched off → the job is held (paused) until the user starts it
    // (remote access decides per job with spec.hold)
    const hold = spec.hold !== undefined ? !!spec.hold : this.ctx.settings().autoStart === false && !spec.startNow;
    const job = {
      id, kind: spec.kind, name: spec.name || path.basename(r.path), input: spec.input || null, segments: spec.segments || null,
      profile: spec.profile, output: r.path, status: r.skip ? 'skipped' : hold ? 'paused' : 'waiting', progress: 0, speed: 0, fps: 0, eta: null,
      elapsed: 0, error: null, info: {}, createdAt: Date.now(), startedAt: null, finishedAt: null, outSize: 0, attempt: 0,
      group: spec.group || null, origin: spec.origin || null
    };
    if (r.skip) job.error = 'EXISTS_SKIPPED';
    this.jobs.push(job);
    if (hold && !r.skip) job.held = true;
    log.info(`Auftrag hinzugefügt: ${job.name} → ${job.output}${r.skip ? ' (übersprungen, existiert)' : job.held ? ' (wartet auf Start – Sofortstart ist aus)' : ''}`);
    this.changed();
    this.pump();
    return job;
  }

  /** Entry for a file that cannot be read, so that the reason is visible in the list (remote access). */
  addFailed(spec) {
    const now = Date.now();
    const job = {
      id: crypto.randomUUID(), kind: 'convert', name: spec.name, input: { path: spec.path, probe: null }, segments: null, profile: spec.profile, output: '',
      status: 'error', progress: 0, speed: 0, fps: 0, eta: null, elapsed: 0, error: spec.error, info: {}, createdAt: now, startedAt: now, finishedAt: now,
      outSize: 0, attempt: 0, group: null, origin: null, unreadable: true
    };
    this.jobs.push(job);
    this.changed();
    return job;
  }

  /* --------------------------------------------------------- control */
  publicJob(j) {
    const c = Object.assign({}, j);
    delete c._plan;
    if (c.input && c.input.probe) c.input = { path: c.input.path, probe: { duration: c.input.probe.duration, name: c.input.probe.name } };
    if (c.segments) c.segments = c.segments.map((s) => ({ path: s.path, start: s.start, end: s.end }));
    return c;
  }
  list() { return this.jobs.map((j) => this.publicJob(j)); }
  get(id) { return this.jobs.find((j) => j.id === id); }

  changed(job) {
    if (job) this.emit('job', this.publicJob(job));
    clearTimeout(this._emitTimer);
    this._emitTimer = setTimeout(() => {
      this.emit('queue', this.list());
      this.emitTotals();
    }, 60);
    this.persist();
  }

  emitTotals() {
    const active = this.jobs.filter((j) => ['waiting', 'running', 'paused'].includes(j.status));
    const relevant = this.jobs.filter((j) => j.status !== 'skipped' && j.status !== 'canceled' && j.batchVisible !== false);
    const doneCount = this.jobs.filter((j) => j.status === 'done').length;
    let fraction = 0;
    const sess = relevant.filter((j) => j.createdAt >= (this.sessionStart || 0));
    if (sess.length) fraction = sess.reduce((a, j) => a + (j.status === 'done' || j.status === 'error' ? 1 : j.progress || 0), 0) / sess.length;
    this.emit('totals', {
      running: this.running.size, waiting: active.filter((j) => j.status === 'waiting').length,
      active: active.length, done: doneCount, fraction,
      // F007: jobs held because "start immediately" is off – the footer then offers "resume all" to start them
      held: active.filter((j) => j.status === 'paused' && !this.running.has(j.id)).length,
      userPaused: this.paused,
      paused: this.paused || (!this.running.size && !active.some((j) => j.status === 'waiting') && active.some((j) => j.status === 'paused'))
    });
    if (!active.length) this.sessionStart = Date.now() + 1;
  }

  setPaused(p) {
    this.paused = !!p;
    // "resume all" also starts jobs that are held / paused but not running yet (F007)
    if (!this.paused) for (const j of this.jobs) if (j.status === 'paused' && !this.running.has(j.id)) { j.status = 'waiting'; j.held = false; this.changed(j); }
    for (const [id, rt] of this.running) {
      const job = this.get(id);
      if (!job) continue;
      this.suspend(rt, this.paused);
      job.status = this.paused ? 'paused' : 'running';
      this.changed(job);
    }
    log.info(this.paused ? 'Warteschlange pausiert.' : 'Warteschlange fortgesetzt.');
    this.changed();
    if (!this.paused) this.pump();
  }

  pauseJob(id, pause) {
    const job = this.get(id);
    if (!job) return;
    const rt = this.running.get(id);
    if (rt) {
      this.suspend(rt, pause);
      job.status = pause ? 'paused' : 'running';
      rt.userPaused = pause;
    } else if (job.status === 'waiting' && pause) job.status = 'paused';
    else if (job.status === 'paused' && !pause) { job.status = 'waiting'; job.held = false; }
    this.changed(job);
    this.pump();
  }

  cancel(id) {
    const job = this.get(id);
    if (!job) return;
    const rt = this.running.get(id);
    if (rt) {
      rt.cancel = true;
      this.killAll(rt);
    } else if (['waiting', 'paused'].includes(job.status)) {
      job.status = 'canceled';
      this.changed(job);
    }
  }
  cancelAll() {
    for (const j of this.jobs) if (['waiting', 'paused'].includes(j.status) && !this.running.has(j.id)) j.status = 'canceled';
    for (const id of [...this.running.keys()]) this.cancel(id);
    this.changed();
  }
  remove(id) {
    const job = this.get(id);
    if (!job || this.running.has(id)) return;
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.changed();
  }
  clearFinished() {
    this.jobs = this.jobs.filter((j) => ['waiting', 'running', 'paused'].includes(j.status));
    this.changed();
  }
  retry(id) {
    const job = this.get(id);
    if (!job || job.unreadable || !['error', 'canceled'].includes(job.status)) return;
    Object.assign(job, { status: 'waiting', progress: 0, error: null, attempt: 0, forceCpu: false });
    this.changed(job);
    this.pump();
  }
  move(id, dir) {
    const i = this.jobs.findIndex((j) => j.id === id);
    const k = i + dir;
    if (i < 0 || k < 0 || k >= this.jobs.length) return;
    [this.jobs[i], this.jobs[k]] = [this.jobs[k], this.jobs[i]];
    this.changed();
  }
  isBusy() { return this.running.size > 0 || this.jobs.some((j) => j.status === 'waiting'); }

  /* ------------------------------------------------------ processes */
  procctl(cmd, pids) {
    const bin = this.ctx.bins.procctl;
    if (!bin || !pids.length) return;
    execFile(bin, [cmd, ...pids.map(String)], { windowsHide: true }, (err, so, se) => {
      if (err) log.warn(`procctl ${cmd} ${pids.join(',')}: ${String(se || err.message).trim()}`);
    });
  }
  suspend(rt, pause) {
    const pids = [...rt.procs].filter((p) => p.pid && p.exitCode === null).map((p) => p.pid);
    if (isWin) this.procctl(pause ? 'suspend' : 'resume', pids);
    else for (const pid of pids) { try { process.kill(pid, pause ? 'SIGSTOP' : 'SIGCONT'); } catch (_) { /* gone */ } }
    rt.pausedAt = pause ? Date.now() : null;
    if (!pause && rt.pauseStart) { rt.pausedTotal += Date.now() - rt.pauseStart; rt.pauseStart = null; }
    if (pause) rt.pauseStart = Date.now();
  }
  killAll(rt) {
    for (const p of rt.procs) {
      try {
        if (!isWin) process.kill(p.pid, 'SIGCONT');
      } catch (_) { /* ignore */ }
      try { p.kill(isWin ? undefined : 'SIGKILL'); } catch (_) { /* ignore */ }
      if (isWin && p.pid) execFile('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }, () => {});
    }
  }
  tuneProcess(p) {
    const s = this.ctx.settings();
    const prio = { below: os.constants.priority.PRIORITY_BELOW_NORMAL, normal: os.constants.priority.PRIORITY_NORMAL, above: os.constants.priority.PRIORITY_ABOVE_NORMAL }[s.priority];
    if (prio !== undefined && s.priority !== 'normal') { try { os.setPriority(p.pid, prio); } catch (_) { /* ignore */ } }
    if (isWin && s.noThrottle) this.procctl('nothrottle', [p.pid]);
  }

  /* ------------------------------------------------------------ pump */
  pump() {
    if (this.paused) return;
    const max = Math.max(1, Number(this.ctx.settings().parallelJobs) || 1);
    while (this.running.size < max) {
      const next = this.jobs.find((j) => j.status === 'waiting');
      if (!next) break;
      this.start(next);
    }
    if (!this.running.size && !this.jobs.some((j) => j.status === 'waiting' || j.status === 'paused')) {
      this.emit('drained', this.list());
    }
    this.emit('active', this.running.size > 0);
  }

  async start(job) {
    const rt = { procs: new Set(), cancel: false, pausedTotal: 0, pauseStart: null };
    this.running.set(job.id, rt);
    job.status = 'running';
    job.startedAt = Date.now();
    job.progress = 0;
    job.attempt = (job.attempt || 0) + 1;
    this.changed(job);
    const tmpDir = path.join(this.ctx.tmpRoot(), job.id);
    fs.mkdirSync(tmpDir, { recursive: true });
    const outExt = path.extname(job.output);
    job.tmpOutput = path.join(path.dirname(job.output), `${path.basename(job.output, outExt)}.vkpart${outExt}`);
    log.section(`Auftrag: ${job.name}`);
    log.info(`Ziel: ${job.output}`);
    let ok = false;
    let retry = false;
    try {
      fs.mkdirSync(path.dirname(job.output), { recursive: true });
      const plan = buildPlan(job, {
        caps: this.ctx.caps(), bins: this.ctx.bins, tmpDir, threads: Number(process.env.VK_THREADS) || os.cpus().length, forceCpu: !!job.forceCpu
      });
      job.info = plan.info;
      log.info(`Profil: ${JSON.stringify(plan.profile)}`);
      log.info(`Encoder: Video=${plan.info.video} Audio=${plan.info.audio} Decoder=${plan.info.decode || 'Software'} Größe=${plan.info.size || '-'}`);
      this.changed(job);
      let doneWeight = 0;
      for (const step of plan.steps) {
        if (rt.cancel) break;
        await this.runStep(job, rt, step, (f) => {
          job.progress = Math.min(0.999, doneWeight + step.weight * f);
        });
        doneWeight += step.weight;
      }
      if (rt.cancel) throw Object.assign(new Error('CANCELED'), { canceled: true });
      if (!exists(job.tmpOutput)) throw new Error('OUTPUT_MISSING');
      if (exists(job.output)) fs.unlinkSync(job.output);
      fs.renameSync(job.tmpOutput, job.output);
      job.outSize = fs.statSync(job.output).size;
      if (!job.outSize) throw new Error('OUTPUT_EMPTY');
      ok = true;
    } catch (e) {
      try { if (exists(job.tmpOutput)) fs.unlinkSync(job.tmpOutput); } catch (_) { /* ignore */ }
      if (e.canceled || rt.cancel) {
        job.status = 'canceled';
        log.warn(`Abgebrochen: ${job.name}`);
      } else {
        const gpuUsed = job.info && /GPU|cuda|d3d11va/i.test(`${job.info.video} ${job.info.decode || ''}`);
        if (gpuUsed && !job.forceCpu && this.ctx.settings().gpuFallback) {
          log.warn(`GPU-Pfad fehlgeschlagen (${e.message}). Neuer Versuch mit CPU …`);
          job.forceCpu = true;
          job.fallback = true;
          retry = true;
        } else {
          job.status = 'error';
          job.error = e.message || String(e);
          log.error(`Fehler bei ${job.name}: ${job.error}`);
        }
      }
    } finally {
      rmrf(tmpDir);
    }
    if (retry) {
      this.running.delete(job.id);
      job.status = 'waiting';
      this.changed(job);
      return this.start(job);
    }
    if (ok) {
      job.status = 'done';
      job.progress = 1;
      log.info(`Fertig: ${job.output} (${(job.outSize / 1048576).toFixed(2)} MB, ${((Date.now() - job.startedAt) / 1000).toFixed(1)} s)`);
    }
    job.finishedAt = Date.now();
    job.eta = null;
    this.running.delete(job.id);
    this.changed(job);
    this.emit('finished', this.publicJob(job));
    this.pump();
    return undefined;
  }

  runStep(job, rt, step, onFrac) {
    if (step.type === 'write') {
      fs.writeFileSync(step.file, step.content, 'utf8');
      return Promise.resolve();
    }
    const bins = this.ctx.bins;
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const dur = step.duration || 0;
      let lastEmit = 0;
      const tail = [];
      const progressState = {};
      const handleProgressLine = (line) => {
        const m = line.match(/^(\w+)=(.*)$/);
        if (!m) return false;
        progressState[m[1]] = m[2].trim();
        if (m[1] === 'progress') {
          const us = Number(progressState.out_time_us || progressState.out_time_ms || 0);
          const t = us > 0 ? us / 1e6 : 0;
          const f = dur > 0 ? Math.min(1, t / dur) : 0;
          onFrac(f);
          const sp = parseFloat(progressState.speed) || 0;
          job.speed = sp;
          job.fps = parseFloat(progressState.fps) || 0;
          const elapsed = (Date.now() - job.startedAt - (rt.pausedTotal || 0)) / 1000;
          job.elapsed = elapsed;
          if (job.progress > 0.01) job.eta = Math.max(0, (elapsed / job.progress) * (1 - job.progress));
          if (sp > 0 && dur > 0) {
            const stepRemain = Math.max(0, dur - t) / sp;
            job.eta = job.eta === null ? stepRemain : Math.max(stepRemain, Math.min(job.eta, stepRemain * 1.5));
          }
          const now = Date.now();
          if (now - lastEmit > 300) {
            lastEmit = now;
            this.emit('progress', { id: job.id, progress: job.progress, speed: job.speed, fps: job.fps, eta: job.eta, elapsed: job.elapsed });
            this.emitTotals(); // F001: footer, window title and taskbar follow the running job
          }
        }
        return true;
      };
      const lineReader = (stream, cb) => {
        let buf = '';
        stream.setEncoding('utf8');
        stream.on('data', (d) => {
          buf += d;
          let i;
          while ((i = buf.search(/\r?\n|\r/)) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + (buf[i] === '\r' && buf[i + 1] === '\n' ? 2 : 1));
            if (line) cb(line);
          }
        });
        stream.on('end', () => { if (buf) cb(buf); });
      };
      let lastActivity = Date.now();
      let fatalAt = 0;
      const watchdog = setInterval(() => {
        if (rt.pauseStart) { lastActivity = Date.now(); return; }
        const idle = Date.now() - lastActivity;
        if ((fatalAt && Date.now() - fatalAt > 15000) || idle > STALL_MS) {
          log.error(`[${step.label}] ${fatalAt ? 'Prozess hängt nach Fehler' : `keine Aktivität seit ${Math.round(idle / 1000)} s`} – wird beendet.`);
          rt.stalled = true;
          tail.push(fatalAt ? 'FFmpeg hängt nach einem Fehler und wurde beendet' : 'Zeitüberschreitung: keine Aktivität');
          this.killAll(rt);
        }
      }, 2000);
      const logLine = (prefix) => (line) => {
        lastActivity = Date.now();
        if (handleProgressLine(line)) return;
        if (/\[fatal\]|Could not write header|Error while filtering|Conversion failed|Error opening output|Error initializing output stream|Error while opening encoder|Nothing was written into output/i.test(line)) fatalAt = fatalAt || Date.now();
        tail.push(line);
        if (tail.length > 60) tail.shift();
        log.debug(`${prefix}: ${line}`);
      };
      const spawnOpts = { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
      // A process that has exited but whose output pipes are still held open (e.g. by a grandchild process)
      // would never emit 'close' and the job would wait forever – close the pipes ourselves after 5 s.
      const ensureClose = (p) => p.on('exit', () => setTimeout(() => {
        for (const s of [p.stdin, p.stdout, p.stderr]) { try { if (s && !s.destroyed) s.destroy(); } catch (_) { /* ignore */ } }
      }, 5000).unref());

      if (step.type === 'ffmpeg') {
        log.info(`[${step.label}] ${renderCmd(bins.ffmpeg, step.args)}`);
        const p = spawn(bins.ffmpeg, step.args, spawnOpts);
        ensureClose(p);
        rt.procs.add(p);
        this.tuneProcess(p);
        if (this.paused || rt.userPaused) this.suspend(rt, true);
        lineReader(p.stdout, logLine('ffmpeg'));
        lineReader(p.stderr, logLine('ffmpeg'));
        p.on('error', (e) => { rt.procs.delete(p); reject(new Error(`FFmpeg: ${e.message}`)); });
        p.on('close', (code) => {
          clearInterval(watchdog);
          rt.procs.delete(p);
          log.info(`[${step.label}] beendet mit Code ${code} nach ${((Date.now() - started) / 1000).toFixed(1)} s`);
          if (rt.cancel && !rt.stalled) return reject(Object.assign(new Error('CANCELED'), { canceled: true }));
          if (code === 0 && !rt.stalled) { onFrac(1); resolve(); } else reject(new Error(this.errorFromTail(tail, code)));
        });
      } else if (step.type === 'pipe') {
        if (!step.consumer.bin) { clearInterval(watchdog); return reject(new Error(`HELPER_MISSING:${step.consumer.tool}`)); }
        log.info(`[${step.label}] ${renderCmd(bins.ffmpeg, step.producer.args)} | ${renderCmd(step.consumer.bin, step.consumer.args)}`);
        const prod = spawn(bins.ffmpeg, step.producer.args, spawnOpts);
        const cons = spawn(step.consumer.bin, step.consumer.args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        ensureClose(prod); ensureClose(cons);
        rt.procs.add(prod); rt.procs.add(cons);
        this.tuneProcess(prod); this.tuneProcess(cons);
        if (this.paused || rt.userPaused) this.suspend(rt, true);
        prod.stdout.pipe(cons.stdin);
        cons.stdin.on('error', () => { /* EPIPE when consumer ends early */ });
        prod.stdout.on('error', () => {});
        lineReader(prod.stderr, logLine('ffmpeg'));
        lineReader(cons.stdout, logLine(step.consumer.tool));
        lineReader(cons.stderr, logLine(step.consumer.tool));
        let codes = {}, finished = 0;
        const done = () => {
          if (++finished < 2) return;
          clearInterval(watchdog);
          log.info(`[${step.label}] beendet: ffmpeg=${codes.prod} ${step.consumer.tool}=${codes.cons}`);
          if (rt.cancel && !rt.stalled) return reject(Object.assign(new Error('CANCELED'), { canceled: true }));
          if (codes.prod === 0 && codes.cons === 0 && !rt.stalled) { onFrac(1); resolve(); } else reject(new Error(this.errorFromTail(tail, codes.cons || codes.prod)));
        };
        prod.on('error', (e) => { codes.prod = -1; tail.push(e.message); done(); });
        cons.on('error', (e) => { codes.cons = -1; tail.push(e.message); done(); });
        prod.on('close', (c) => { rt.procs.delete(prod); codes.prod = c; done(); });
        cons.on('close', (c) => { rt.procs.delete(cons); codes.cons = c; if (c !== 0) { try { prod.kill(); } catch (_) { /* ignore */ } } done(); });
      } else { clearInterval(watchdog); resolve(); }
      return undefined;
    });
  }

  errorFromTail(tail, code) {
    const clean = (l) => l.replace(/^\[[^\]]*@[^\]]*\]\s*/g, '').replace(/^(\[[^\]]*\]\s*)+/, '').trim();
    // generic follow-up lines that only say "something failed" – the cause is earlier in the log
    const generic = /Terminating thread|Task finished with error|Conversion failed|Nothing was written into output|Error sending frames to consumers|Could not open encoder before EOF|Error while filtering|Error binding filtergraph|exited with code|Error closing|Error muxing|^Exiting/i;
    const cause = /x265 \[error\]|svt\[error\]|\[(error|fatal)\]|error:|Cannot open|Unknown encoder|not supported|Invalid|Unrecognized|No such|denied|incompatible|Could not|Unable|mfenc:|heaacenc:/i;
    const lines = tail.filter((l) => cause.test(l) && !generic.test(l)).map(clean).filter(Boolean);
    const uniq = [...new Set(lines)];
    const pick = uniq.length ? uniq.slice(0, 2) : tail.slice(-2).map(clean);
    return `${pick.join(' | ') || 'Unbekannter Fehler'} (Code ${code})`;
  }
}

module.exports = new Queue();
module.exports.F = F;
