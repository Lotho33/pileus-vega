// Drives the web app on a Samsung TV through its Web Inspector (Chrome
// DevTools Protocol), for development without looking at the TV.
//
// Setup (scripts/tizen-web.sh --debug IP does it): the app launched with
// `sdb shell 0 debug PileusWeb1.pileus`, its port forwarded to 127.0.0.1:9222.
//
//   node scripts/tv-cdp.mjs eval '<js expression>'
//   node scripts/tv-cdp.mjs shot out.png          # screenshot of the page
//   node scripts/tv-cdp.mjs keys down down enter back   # remote keys
//   node scripts/tv-cdp.mjs logs [seconds]        # console + errors for a while
//   node scripts/tv-cdp.mjs reload
//   node scripts/tv-cdp.mjs profile out.cpuprofile right right down …
//        CPU profile + frame times while the keys are sent; prints the
//        functions with the most self time and the fps (build with
//        --profile so names aren't minified).
//
// Node 22+ (global WebSocket).
import {writeFileSync} from 'node:fs';

const PORT = process.env.TV_CDP_PORT || '9222';
const [cmd, ...args] = process.argv.slice(2);

const KEYS = {
  left: 37,
  up: 38,
  right: 39,
  down: 40,
  enter: 13,
  ok: 13,
  back: 10009,
  playpause: 10252,
  play: 415,
  pause: 19,
  stop: 413,
  ff: 417,
  rw: 412,
  info: 457,
};

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find(t => t.type === 'page');
if (!page) {
  console.error('no page target');
  process.exit(1);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const onEvent = [];
ws.onmessage = m => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method) {
    onEvent.forEach(f => f(msg));
  }
};
await new Promise((ok, ko) => {
  ws.onopen = ok;
  ws.onerror = ko;
});
const send = (method, params = {}) =>
  new Promise(ok => {
    const i = ++id;
    pending.set(i, ok);
    ws.send(JSON.stringify({id: i, method, params}));
  });
const sleep = ms => new Promise(r => setTimeout(r, ms));

function fmtArg(a) {
  if (a.type === 'string') return a.value;
  if (a.value !== undefined) return JSON.stringify(a.value);
  return a.description ?? a.type;
}

// One remote key: down (+ the char an Enter needs to reach a press handler) and up.
async function press(code) {
  for (const type of ['rawKeyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', {
      type,
      windowsVirtualKeyCode: code,
      nativeVirtualKeyCode: code,
      key: code === 13 ? 'Enter' : undefined,
      code: code === 13 ? 'Enter' : undefined,
    });
    if (code === 13 && type === 'rawKeyDown') {
      await send('Input.dispatchKeyEvent', {type: 'char', text: '\r', windowsVirtualKeyCode: 13});
    }
  }
}

switch (cmd) {
  case 'mem': {
    // After a forced GC: JS heap, DOM nodes, listeners, documents — run it
    // between rounds of the same navigation; steady growth is a leak.
    await send('HeapProfiler.enable');
    await send('HeapProfiler.collectGarbage');
    let h = await send('Runtime.getHeapUsage');
    if (!h.result?.usedSize) {
      const m = await send('Runtime.evaluate', {
        expression:
          'JSON.stringify({usedSize: performance.memory.usedJSHeapSize, totalSize: performance.memory.totalJSHeapSize})',
        returnByValue: true,
      });
      h = {result: JSON.parse(m.result?.result?.value ?? '{}')};
    }
    const d = await send('Memory.getDOMCounters');
    const imgs = await send('Runtime.evaluate', {
      expression: 'document.images.length + " img, " + document.getElementsByTagName("*").length + " el"',
      returnByValue: true,
    });
    console.log(
      `heap ${((h.result?.usedSize ?? 0) / 1048576).toFixed(1)}/${((h.result?.totalSize ?? 0) / 1048576).toFixed(
        1,
      )} MiB · ` +
        `nodes ${d.result?.nodes} · listeners ${d.result?.jsEventListeners} · docs ${d.result?.documents} · ${imgs.result?.result?.value}`,
    );
    break;
  }
  case 'eval': {
    const r = await send('Runtime.evaluate', {expression: args.join(' '), returnByValue: true});
    if (r.error) {
      console.log('ERROR', JSON.stringify(r.error));
    }
    const res = r.result?.result;
    if (r.result?.exceptionDetails) {
      console.log(
        'EXCEPTION',
        JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails),
      );
    } else {
      console.log(typeof res?.value === 'string' ? res.value : JSON.stringify(res?.value ?? res?.description, null, 1));
    }
    break;
  }
  case 'shot': {
    const r = await send('Page.captureScreenshot', {format: 'png'});
    if (!r.result?.data) {
      console.error('no screenshot', JSON.stringify(r.error ?? r));
      process.exit(1);
    }
    writeFileSync(args[0] || 'tv.png', Buffer.from(r.result.data, 'base64'));
    console.log('saved', args[0] || 'tv.png');
    break;
  }
  case 'hold': {
    // A held key: down, auto-repeat downs every 100 ms for `ms`, then up —
    // as a remote sends it (node scripts/tv-cdp.mjs hold enter 900).
    const code = KEYS[args[0]] ?? Number(args[0]);
    const ms = Number(args[1] || 900);
    const ev = (type, extra = {}) =>
      send('Input.dispatchKeyEvent', {
        type,
        windowsVirtualKeyCode: code,
        nativeVirtualKeyCode: code,
        key: code === 13 ? 'Enter' : undefined,
        code: code === 13 ? 'Enter' : undefined,
        ...extra,
      });
    await ev('rawKeyDown');
    const end = Date.now() + ms;
    while (Date.now() < end) {
      await sleep(100);
      await ev('rawKeyDown', {autoRepeat: true});
    }
    await ev('keyUp');
    console.log('held', args[0], ms, 'ms');
    break;
  }
  case 'keys': {
    for (const k of args) {
      const code = KEYS[k] ?? Number(k);
      await press(code);
      await sleep(Number(process.env.KEY_GAP_MS || 350));
    }
    console.log('sent', args.join(' '));
    break;
  }
  case 'logs': {
    const secs = Number(args[0] || 10);
    onEvent.push(m => {
      if (m.method === 'Runtime.consoleAPICalled') {
        console.log(`[${m.params.type}]`, m.params.args.map(fmtArg).join(' '));
      } else if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        console.log('[exception]', d.exception?.description ?? d.text, d.url ?? '', d.lineNumber ?? '');
      } else if (m.method === 'Log.entryAdded') {
        console.log(`[log ${m.params.entry.level}]`, m.params.entry.text, m.params.entry.url ?? '');
      }
    });
    await send('Runtime.enable');
    await send('Log.enable');
    await sleep(secs * 1000);
    break;
  }
  case 'profile': {
    const [file, ...keys] = args;
    // Frame times from the page itself (rAF deltas).
    await send('Runtime.evaluate', {
      expression: `(function(){var f=window.__frames=[];var last=performance.now();
        (function tick(t){f.push(t-last);last=t;if(f.length<20000)requestAnimationFrame(tick);})(last);})()`,
    });
    await send('Profiler.enable');
    await send('Profiler.setSamplingInterval', {interval: 1000});
    await send('Profiler.start');
    for (const k of keys) {
      const code = KEYS[k] ?? Number(k);
      await press(code);
      await sleep(Number(process.env.KEY_GAP_MS || 400));
    }
    await sleep(800);
    const r = await send('Profiler.stop');
    const prof = r.result.profile;
    writeFileSync(file, JSON.stringify(prof));
    const fr = await send('Runtime.evaluate', {
      expression: `JSON.stringify((function(){var f=window.__frames.slice(1);window.__frames.length=20000;
        var s=f.slice().sort(function(a,b){return a-b});var tot=f.reduce(function(a,b){return a+b},0);
        return {frames:f.length,fps:+(f.length/(tot/1000)).toFixed(1),p50:+s[Math.floor(s.length*.5)].toFixed(1),
        p90:+s[Math.floor(s.length*.9)].toFixed(1),max:+s[s.length-1].toFixed(1),over50ms:f.filter(function(x){return x>50}).length};})())`,
      returnByValue: true,
    });
    console.log('frames', fr.result?.result?.value);
    // Self time per function (samples × interval).
    const byId = new Map(prof.nodes.map(n => [n.id, n]));
    const self = new Map();
    const dt = prof.timeDeltas ?? [];
    (prof.samples ?? []).forEach((sid, i) => {
      const n = byId.get(sid);
      const cf = n.callFrame;
      const key = `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber + 1}`;
      self.set(key, (self.get(key) ?? 0) + (dt[i] ?? 0) / 1000);
    });
    const total = [...self.values()].reduce((a, b) => a + b, 0);
    console.log(`total ${total.toFixed(0)} ms sampled`);
    [...self.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, Number(process.env.TOP || 30))
      .forEach(([k, v]) =>
        console.log(v.toFixed(0).padStart(7), 'ms', ((100 * v) / total).toFixed(1).padStart(5) + '%', k),
      );
    break;
  }
  case 'trace': {
    // Browser timeline while the keys are sent: time per event type
    // (Layout, Paint, RecalculateStyles…), to see what the native side costs.
    const keys = args;
    const events = [];
    onEvent.push(m => {
      if (m.method === 'Tracing.dataCollected') events.push(...m.params.value);
    });
    let done;
    const finished = new Promise(r => (done = r));
    onEvent.push(m => {
      if (m.method === 'Tracing.tracingComplete') done();
    });
    await send('Tracing.start', {
      categories:
        process.env.TRACE_CATS ||
        'devtools.timeline,disabled-by-default-devtools.timeline,v8.execute,blink.user_timing',
      options: 'record-as-much-as-possible',
    });
    for (const k of keys) {
      const code = KEYS[k] ?? Number(k);
      await press(code);
      await sleep(Number(process.env.KEY_GAP_MS || 400));
    }
    await sleep(800);
    await send('Tracing.end');
    await finished;
    const sum = new Map();
    const count = new Map();
    const add = (name, ms) => {
      sum.set(name, (sum.get(name) ?? 0) + ms);
      count.set(name, (count.get(name) ?? 0) + 1);
    };
    // Complete events (X) and begin/end pairs (B/E: Layout, style recalcs
    // and more on this Chrome), per thread.
    const open = new Map();
    for (const e of events) {
      if (e.ph === 'X' && e.dur) {
        add(e.name, e.dur / 1000);
      } else if (e.ph === 'B') {
        const k = `${e.tid}:${e.name}`;
        (open.get(k) ?? open.set(k, []).get(k)).push(e.ts);
      } else if (e.ph === 'E') {
        const start = open.get(`${e.tid}:${e.name}`)?.pop();
        if (start !== undefined) add(e.name, (e.ts - start) / 1000);
      }
    }
    if (process.env.TRACE_OUT) writeFileSync(process.env.TRACE_OUT, JSON.stringify(events));
    console.log(`${events.length} events`);
    [...sum.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, Number(process.env.TOP || 25))
      .forEach(([k, v]) => console.log(v.toFixed(0).padStart(7), 'ms', String(count.get(k)).padStart(6), 'x', k));
    break;
  }
  case 'layers': {
    // Composited layers and why each exists: their count drives the main
    // thread's CompositeLayers time on this Chrome.
    let tree;
    onEvent.push(m => {
      if (m.method === 'LayerTree.layerTreeDidChange') tree = m.params.layers;
    });
    await send('DOM.getDocument', {depth: 0});
    await send('LayerTree.enable');
    await sleep(1500);
    const layers = tree ?? [];
    const why = new Map();
    for (const l of layers) {
      const r = await send('LayerTree.compositingReasons', {layerId: l.layerId});
      const key = (r.result?.compositingReasons ?? []).join(',') || '(root)';
      why.set(key, (why.get(key) ?? 0) + 1);
    }
    console.log(`${layers.length} layers, ${layers.filter(l => l.drawsContent).length} drawing`);
    [...why.entries()].sort((a, b) => b[1] - a[1]).forEach(([k, n]) => console.log(String(n).padStart(5), k));
    await send('LayerTree.disable');
    break;
  }
  case 'reload':
    await send('Page.reload', {ignoreCache: true});
    console.log('reloaded');
    break;
  default:
    console.error('commands: eval | shot | keys | logs | reload');
    process.exit(2);
}
ws.close();
process.exit(0);
