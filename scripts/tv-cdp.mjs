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
//
// Node 22+ (global WebSocket).
import {writeFileSync} from 'node:fs';

const PORT = process.env.TV_CDP_PORT || '9222';
const [cmd, ...args] = process.argv.slice(2);

const KEYS = {
  left: 37, up: 38, right: 39, down: 40, enter: 13, ok: 13,
  back: 10009, playpause: 10252, play: 415, pause: 19, stop: 413,
  ff: 417, rw: 412, info: 457,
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

switch (cmd) {
  case 'eval': {
    const r = await send('Runtime.evaluate', {expression: args.join(' '), returnByValue: true});
    if (r.error) {
      console.log('ERROR', JSON.stringify(r.error));
    }
    const res = r.result?.result;
    if (r.result?.exceptionDetails) {
      console.log('EXCEPTION', JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails));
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
  case 'keys': {
    for (const k of args) {
      const code = KEYS[k] ?? Number(k);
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
