// Oakbloom AI - the browser pane on Linux (2.111): a second WebKitGTK view over the empty box the page leaves for it,
// with cookies and sign-ins of its own. The same part window.ps1 plays on Windows. The Core speaks DevTools there; WebKitGTK
// has no such line, so the eight calls the Core uses are answered here instead (PaneCalls), and nothing else is let through.
// The model's script runs in a world of its own: it sees the page, the page can neither see nor change it.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import WebKit from 'gi://WebKit?version=6.0';

const WORLD = 'oakbloom';

// The pane shows the open internet: not this computer, the home network, files or other programs' addresses.
export function openAddress(u) {
  if (u === 'about:blank' || u.startsWith('blob:https://')) return true;
  let host; try { const p = GLib.Uri.parse(u, GLib.UriFlags.NON_DNS); if (!/^https?$/i.test(p.get_scheme())) return false; host = p.get_host(); } catch { return false; }
  host = String(host || '').replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host || host === 'localhost' || /\.(localhost|local|internal|lan|home)$/.test(host)) return false;
  return openIp(host);
}
function openIp(host) {
  const a = Gio.InetAddress.new_from_string(host);
  if (!a) return true;                                                    // a name
  const s = a.to_string().toLowerCase();
  if (a.get_family() === Gio.SocketFamily.IPV4) {
    const q = s.split('.').map(Number);
    return !([0, 10, 127].includes(q[0]) || q[0] >= 224 || (q[0] === 169 && q[1] === 254) || (q[0] === 172 && q[1] >= 16 && q[1] <= 31) || (q[0] === 192 && q[1] === 168) || (q[0] === 100 && q[1] >= 64 && q[1] <= 127));
  }
  const inside = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s); if (inside) return openIp(inside[1]);
  return !(a.get_is_loopback() || a.get_is_link_local() || a.get_is_site_local() || a.get_is_multicast() || a.get_is_any() || /^f[cd]/.test(s));
}

// A free name in the Downloads folder.
export function downloadTarget(suggested) {
  const dir = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) || GLib.get_home_dir();
  const name = (suggested || 'download').replace(/[/\\]/g, '_').replace(/^\.+/, '_');
  let target = GLib.build_filenamev([dir, name]), n = 2;
  while (GLib.file_test(target, GLib.FileTest.EXISTS)) { const m = /^(.*?)(\.[^.]*)?$/.exec(name); target = GLib.build_filenamev([dir, `${m[1]} (${n++})${m[2] || ''}`]); }
  return target;
}

// WebKitGTK takes no made-up mouse and keys from a program, so they are made inside the page: the same events in the same
// order as a real click or key, and then what the browser itself would do. Written as a real function; its source is sent.
/* global window, document, PointerEvent, MouseEvent, KeyboardEvent, FocusEvent, Event */
function hands() {
  if (window.oakHands) return;
  const H = window.oakHands = {};
  const at = (x, y) => {                                 // the innermost element there, through shadow roots and same-site frames
    let root = document, e = null;
    for (let i = 0; i < 20; i++) {
      const h = root.elementFromPoint(x, y); if (!h || h === e) break;
      e = h;
      if (h.shadowRoot) { root = h.shadowRoot; continue; }
      let d = null; if (h.tagName === 'IFRAME') try { d = h.contentDocument; } catch { d = null; }
      if (!d) break;
      const r = h.getBoundingClientRect(); x -= r.left + h.clientLeft; y -= r.top + h.clientTop; root = d;
    }
    return { e, x, y };
  };
  const FOCUS = 'a[href],button,input,select,textarea,summary,iframe,[tabindex],[contenteditable=""],[contenteditable=true]';
  // While the user types in the chat, the pane is not the focused view, and WebKitGTK then moves the focus in silence: no
  // focus, no blur, and in older ones no change for a box that was written in (2.54 sends some of them). A page that checks
  // or suggests waits for them, so the ones that did not come are sent here.
  let was = null, before;                                // the box that has the focus, and what stood in it then
  H.focus = f => {
    const old = active(), leaves = old !== f && old !== old.ownerDocument.body, comes = f && f !== old;
    const heard = new Set(), stop = [];
    const hear = (e, names) => { for (const n of names) { const on = () => heard.add(n); e.addEventListener(n, on, true); stop.push(() => e.removeEventListener(n, on, true)); } };
    if (leaves) hear(old, ['change', 'blur', 'focusout']);
    if (comes) hear(f, ['focus', 'focusin']);
    if (f) f.focus({ preventScroll: true }); else if (leaves) old.blur();
    stop.forEach(x => x());
    const say = (e, n, other) => { if (!heard.has(n)) e.dispatchEvent(new FocusEvent(n, { bubbles: /focus(in|out)/.test(n), composed: true, relatedTarget: other })); };
    if (leaves && old.isConnected) {
      if (old === was && /^(INPUT|TEXTAREA)$/.test(old.tagName) && !/^(checkbox|radio|file)$/.test(old.type) && old.value !== before && !heard.has('change') && !heard.has('blur')) old.dispatchEvent(new Event('change', { bubbles: true }));
      say(old, 'blur', f || null); say(old, 'focusout', f || null);
    }
    if (comes) { was = f; before = f.value; if (active() === f) { say(f, 'focus', leaves ? old : null); say(f, 'focusin', leaves ? old : null); } }
  };
  let down = null;
  H.mouse = (type, px, py) => {
    const { e, x, y } = at(px, py); if (!e) return;
    const view = e.ownerDocument.defaultView;
    const say = (C, name, more = {}) => e.dispatchEvent(new C(name, { bubbles: true, cancelable: true, composed: true, view, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons: 0, ...(C === PointerEvent ? { pointerId: 1, pointerType: 'mouse', isPrimary: true } : {}), ...more }));
    if (type === 'mouseMoved') { for (const [p, m] of [['pointerover', 'mouseover'], ['pointerenter', 'mouseenter'], ['pointermove', 'mousemove']]) { const b = p !== 'pointerenter'; say(PointerEvent, p, { button: -1, bubbles: b }); say(MouseEvent, m, { bubbles: b }); } return; }
    if (type === 'mousePressed') {
      down = e;
      const go = say(PointerEvent, 'pointerdown', { buttons: 1 });
      if (go ? say(MouseEvent, 'mousedown', { buttons: 1, detail: 1 }) : true) { let f = e; while (f && !(f.matches && f.matches(FOCUS))) f = f.parentElement || (f.getRootNode().host || null); H.focus(f); }
      return;
    }
    say(PointerEvent, 'pointerup'); say(MouseEvent, 'mouseup', { detail: 1 });
    // A click lands on the nearest element that holds both ends of it (the page may have changed in between).
    let c = down && down.isConnected ? down : e; down = null;
    while (c && !c.contains(e)) c = c.parentElement;
    if (c) c.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view, clientX: x, clientY: y, button: 0, detail: 1 }));
  };
  const active = () => { let e = document.activeElement; for (;;) { const n = e && (e.shadowRoot && e.shadowRoot.activeElement || (() => { try { return e.tagName === 'IFRAME' && e.contentDocument && e.contentDocument.activeElement; } catch { return null; } })()); if (!n) return e || document.body; e = n; } };
  H.insert = text => { active().ownerDocument.execCommand('insertText', false, text); };
  H.key = (type, key, code, vk) => {
    const e = active(), view = e.ownerDocument.defaultView, more = { key, code, keyCode: vk, which: vk, bubbles: true, cancelable: true, composed: true, view };
    if (type === 'keyUp') { e.dispatchEvent(new KeyboardEvent('keyup', more)); return; }
    let go = e.dispatchEvent(new KeyboardEvent('keydown', more));
    if (key === 'Delete') { if (go) e.ownerDocument.execCommand('delete'); return; }
    if (key !== 'Enter' || !go || !e.isConnected) return;
    if (!e.dispatchEvent(new KeyboardEvent('keypress', { ...more, charCode: 13 }))) return;
    if (e.tagName === 'TEXTAREA') e.ownerDocument.execCommand('insertText', false, '\n');
    else if (e.isContentEditable) e.ownerDocument.execCommand('insertParagraph');
    else if (e.tagName === 'INPUT' && !/^(button|submit|reset|image|file|color|checkbox|radio)$/.test(e.type)) {
      e.dispatchEvent(new Event('change', { bubbles: true }));
      const f = e.form; if (!f) return;                  // a form is sent by its first send button, or alone when it has one box
      const send = [...f.elements, ...f.querySelectorAll('input[type=image]')].find(x => /^(submit|image)$/.test(x.type));
      if (send) { if (!send.disabled) send.click(); }
      else if ([...f.elements].filter(x => x.tagName === 'INPUT' && /^(text|search|url|tel|email|password|date|month|week|time|datetime-local|number)$/.test(x.type)).length === 1) f.requestSubmit();
    } else if (/^(A|BUTTON|SUMMARY|INPUT)$/.test(e.tagName)) e.click();
  };
}
const HANDS = `(${hands.toString()})()`;

// overlay: the Gtk.Overlay the pane is laid in; main: Oakbloom's own view (its size is the page's size);
// tell(o): a message to Oakbloom's page; full(on): a page in the pane goes full screen; dir: Oakbloom's own folder.
export function makePane({ overlay, main, tell, full, dir, log }) {
  let session = null, view = null, box = null, isFull = false, gen = 0, going = null, saveNo = 0;
  const saves = new Map(), waiting = new Set();
  const NOTE = 'That address cannot be opened here: only pages on the internet.';

  function ownSession() {
    if (session) return session;
    const data = GLib.build_filenamev([dir, 'browser']), cache = GLib.build_filenamev([dir, 'browser-cache']);
    session = new WebKit.NetworkSession({ data_directory: data, cache_directory: cache });
    GLib.mkdir_with_parents(data, 0o700);
    const ck = session.get_cookie_manager();
    ck.set_persistent_storage(GLib.build_filenamev([data, 'cookies.sqlite']), WebKit.CookiePersistentStorage.SQLITE);   // else every sign-in is gone at the next start
    session.set_persistent_credential_storage_enabled(false);
    session.connect('download-started', (_s, d) => {
      d.connect('decide-destination', (_d, suggested) => {
        const id = `d${++saveNo}`; saves.set(id, { d, name: suggested });
        let host = ''; try { host = GLib.Uri.parse(d.get_request().get_uri(), GLib.UriFlags.NONE).get_host() || ''; } catch { host = ''; }
        tell({ download: { id, name: suggested, host } });
        return true;                                      // decided when the user has answered (WebKitGTK waits)
      });
      d.connect('failed', () => { for (const [id, s] of saves) if (s.d === d) saves.delete(id); if (d.oakSaving) tell({ note: 'The file could not be saved.' }); });
      d.connect('finished', () => { if (d.oakSaving) tell({ note: `Saved "${GLib.path_get_basename(d.oakSaving)}" in your Downloads folder.` }); });
    });
    return session;
  }
  const state = () => { if (view) tell({ state: { url: view.get_uri() || 'about:blank', title: view.get_title() || '', back: view.can_go_back(), forward: view.can_go_forward(), loading: view.is_loading } }); };
  const arrived = result => { const g = going; going = null; if (g) g(result); };

  function open() {
    if (view) return;
    // WebKitGTK forgets a script world as soon as nothing holds on to it: this empty script does.
    const ucm = new WebKit.UserContentManager();
    ucm.add_script(WebKit.UserScript.new_for_world('0', WebKit.UserContentInjectedFrames.TOP_FRAME, WebKit.UserScriptInjectionTime.START, WORLD, null, null));
    const v = view = new WebKit.WebView({ network_session: ownSession(), user_content_manager: ucm, hexpand: true, vexpand: true });
    const st = v.get_settings();
    st.set_enable_developer_extras(false); st.set_javascript_can_open_windows_automatically(false);
    st.set_enable_back_forward_navigation_gestures(true);
    for (const p of ['uri', 'title', 'is-loading']) v.connect(`notify::${p}`, () => { if (view === v) state(); });
    v.get_back_forward_list().connect('changed', () => { if (view === v) state(); });
    v.connect('decide-policy', (_v, decision, type) => {
      if (type === WebKit.PolicyDecisionType.RESPONSE) {
        const h = decision.get_response().get_http_headers(), how = (h && h.get_one('Content-Disposition')) || '';
        if (!decision.is_mime_type_supported() || (/^\s*attachment/i.test(how) && decision.is_main_frame_main_resource())) { decision.download(); return true; }
        return false;
      }
      const uri = decision.get_navigation_action().get_request().get_uri();
      if (type === WebKit.PolicyDecisionType.NEW_WINDOW_ACTION) { decision.ignore(); go(uri); return true; }      // one page at a time: new tabs open here
      if (openAddress(uri) || /^(about|data|blob):/i.test(uri)) return false;                                      // data: only reaches frames; WebKit stops a page from going there itself
      decision.ignore();
      if (/^https?:/i.test(uri)) { log('pane: address refused'); tell({ note: NOTE }); state(); }
      return true;
    });
    v.connect('create', (_v, action) => { go(action.get_request().get_uri()); return null; });
    v.connect('load-changed', (_v, ev) => { if (ev === WebKit.LoadEvent.COMMITTED && view === v) { gen++; arrived({}); } });
    v.connect('load-failed', (_v, _ev, uri, err) => {
      const stopped = err.matches(WebKit.NetworkError, WebKit.NetworkError.CANCELLED) || err.matches(WebKit.PolicyError, WebKit.PolicyError.FRAME_LOAD_INTERRUPTED_BY_POLICY_CHANGE);
      if (view === v) arrived({ errorText: stopped ? 'ERR_ABORTED' : err.message });
      return stopped;                                     // WebKit's own page says what went wrong with the others
    });
    v.connect('load-failed-with-tls-errors', () => { if (view === v) arrived({ errorText: 'its certificate is not valid' }); return false; });
    // A page's own questions (your location, camera, microphone, notifications) are answered with no.
    v.connect('permission-request', (_v, req) => { req.deny(); return true; });
    v.connect('web-process-terminated', () => { if (view !== v) return; log('pane: the page process stopped'); close(); tell({ gone: true }); });
    v.connect('enter-fullscreen', () => { isFull = true; full(true); lay(); return false; });
    v.connect('leave-fullscreen', () => { isFull = false; full(false); lay(); return false; });
    v.set_opacity(0); v.set_can_target(false); v.set_can_focus(false);
    overlay.add_overlay(v); lay();
  }
  // Where the page's box is, in parts of the page (0 to 1). Not shown: see-through and without mouse or keys, so the page
  // keeps its size and goes on working.
  function lay() {
    if (!view) return;
    const show = isFull || !!(box && box.show), W = main.get_width(), H = main.get_height();
    const b = isFull ? { x: 0, y: 0, w: 1, h: 1 } : box && box.w ? box : { x: 0.5, y: 0.1, w: 0.5, h: 0.9 };
    const px = v => Math.max(0, Math.round(v));
    view.set_margin_start(px(b.x * W)); view.set_margin_top(px(b.y * H)); view.set_margin_end(px((1 - b.x - b.w) * W)); view.set_margin_bottom(px((1 - b.y - b.h) * H));
    if (!show && view.has_focus) main.grab_focus();
    view.set_opacity(show ? 1 : 0); view.set_can_target(show); view.set_can_focus(show);
  }
  function close() {
    const v = view; view = null; box = null; arrived({ errorText: 'ERR_ABORTED' });
    if (isFull) { isFull = false; full(false); }
    for (const s of saves.values()) s.d.cancel(); saves.clear();
    for (const id of waiting) tell({ id, error: 'the browser was closed' }); waiting.clear();
    if (v) { if (v.has_focus) main.grab_focus(); overlay.remove_overlay(v); v.try_close(); v.terminate_web_process(); }
  }
  function go(u) { if (!openAddress(u)) { tell({ note: NOTE }); state(); return; } open(); view.load_uri(u); }

  // ---- the eight calls of the Core
  const run = (expression, id) => new Promise((resolve, reject) => {
    // The world's own mark says whether the page is still the one it was made for.
    const js = `(() => { if (${id} && window.oakWorld !== ${id}) return '{"gone":1}'; let v; try { v = (${expression}\n); } catch (e) { return JSON.stringify({ bad: String(e && e.message || e) }); } return JSON.stringify({ v }); })()`;
    const v = view;
    v.evaluate_javascript(js, -1, WORLD, null, null, (_v, res) => {
      try { const r = JSON.parse(v.evaluate_javascript_finish(res).to_string()); if (r.gone) reject(new Error('the page is gone')); else resolve(r); } catch (e) { reject(e); }
    });
  });
  const input = async js => { await run(HANDS, 0); const r = await run(js, 0); if (r.bad) throw new Error(r.bad); return {}; };
  // What the pane shows, in the size asked for: the web view draws it in the screen's own points (twice as many at 200 %).
  const picture = ({ quality, clip }) => new Promise((resolve, reject) => {
    const v = view;
    v.get_snapshot(WebKit.SnapshotRegion.VISIBLE, WebKit.SnapshotOptions.NONE, null, (_v, res) => {
      try {
        const side = n => Math.max(1, Math.round(n * clip.scale));
        const all = Gdk.pixbuf_get_from_texture(v.get_snapshot_finish(res));
        const w = side(clip.width), h = side(clip.height), kx = w / all.get_width(), ky = h / all.get_height();
        const flat = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, false, 8, w, h); flat.fill(0xffffffff);      // without see-through: from a picture with it, Fedora 45 makes a grey JPEG
        all.composite(flat, 0, 0, w, h, 0, 0, kx, ky, GdkPixbuf.InterpType.BILINEAR, 255);
        const [ok, bytes] = flat.save_to_bufferv('jpeg', ['quality'], [String(Number(quality) || 85)]);
        if (!ok) throw new Error('the picture could not be made');
        resolve({ data: GLib.base64_encode(bytes) });
      } catch (e) { reject(e); }
    });
  });
  const PaneCalls = {
    'Page.navigate': ({ url }) => new Promise((resolve, reject) => {
      url = String(url); if (!openAddress(url)) return reject(new Error('that address cannot be opened here'));
      const here = String(view.get_uri() || ''), same = url.includes('#') && url.split('#')[0] === here.split('#')[0];
      arrived({ errorText: 'ERR_ABORTED' });
      if (!same) going = resolve;
      view.load_uri(url); if (same) resolve({});         // another place on the same page: nothing is loaded
    }),
    'Page.getFrameTree': async () => ({ frameTree: { frame: { id: 'main' } } }),
    'Page.createIsolatedWorld': async () => { const id = ++gen; await run(HANDS, 0); await run(`window.oakWorld = ${id}`, 0); return { executionContextId: id }; },
    'Runtime.evaluate': async ({ expression, contextId }) => { const r = await run(String(expression), Number(contextId) || -1); return r.bad !== undefined ? { exceptionDetails: { text: r.bad } } : { result: { value: r.v } }; },
    'Page.captureScreenshot': picture,
    'Input.dispatchMouseEvent': ({ type, x, y }) => input(`oakHands.mouse(${JSON.stringify(String(type))}, ${Number(x)}, ${Number(y)})`),
    'Input.dispatchKeyEvent': ({ type, key, code, windowsVirtualKeyCode }) => input(`oakHands.key(${[type, key, code].map(s => JSON.stringify(String(s))).join(', ')}, ${Number(windowsVirtualKeyCode) || 0})`),
    'Input.insertText': ({ text }) => input(`oakHands.insert(${JSON.stringify(String(text))})`),
  };
  async function call(m) {
    const f = Object.hasOwn(PaneCalls, m.method) ? PaneCalls[m.method] : null;
    if (!f) { tell({ id: m.id, error: 'not allowed' }); return; }
    open(); waiting.add(m.id);
    let answer; try { answer = { id: m.id, result: await f(JSON.parse(m.params || '{}')) }; } catch (e) { answer = { id: m.id, error: String(e && e.message || e) }; }
    if (waiting.delete(m.id)) tell(answer);
  }

  function clear() {
    close();
    ownSession().get_website_data_manager().clear(WebKit.WebsiteDataTypes.ALL, 0, null, (dm, res) => { try { dm.clear_finish(res); } catch (e) { log(`pane: clear: ${e.message}`); } tell({ cleared: true }); });
  }
  return {
    lay, get focused() { return !!(view && view.has_focus); }, get view() { return view; },
    message(m) {
      switch (m.do) {
        case 'hello': close(); tell({ ready: true }); break;                 // the page was loaded anew: it starts without a pane
        case 'open': open(); break;
        case 'close': close(); break;
        case 'go': go(String(m.url)); break;
        case 'back': if (view) view.go_back(); break;
        case 'forward': if (view) view.go_forward(); break;
        case 'reload': if (view) view.reload(); break;
        case 'stop': if (view) view.stop_loading(); break;
        case 'place': box = m.show ? m : { ...box, show: false }; lay(); break;
        case 'cdp': call(m); break;
        case 'download': { const s = saves.get(m.id); saves.delete(m.id); if (!s) break; if (m.ok) { s.d.oakSaving = downloadTarget(s.name); s.d.set_destination(s.d.oakSaving); } else s.d.cancel(); break; }
        case 'clear': clear(); break;
      }
    },
  };
}
