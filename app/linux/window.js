// Oakbloom AI - the window on Linux (2.75): GNOME's own toolkit (GTK 4 + libadwaita) around the same chat page the
// Windows version shows in Edge, through WebKitGTK. Fedora Workstation has gjs and libadwaita; start.sh checks webkitgtk6.0 and says the dnf line if it is missing.
// It gives Oakbloom a real GNOME header bar (with the chat's title), its icon in the dash, dark mode and the
// accent colour from Settings → Appearance. Only the Core's own address opens inside; every other link opens in
// the person's browser. Run by start.sh:   gjs -m window.js --port 3090 [--reload]
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk?version=4.0';
import Gdk from 'gi://Gdk?version=4.0';
import Adw from 'gi://Adw?version=1';
import Graphene from 'gi://Graphene?version=1.0';
import WebKit from 'gi://WebKit?version=6.0';
import System from 'system';
import { makePane, downloadTarget } from './pane.js';
const { programArgs } = System;

const APP_ID = 'ai.oakbloom.Oakbloom';
const ROOT = GLib.build_filenamev([GLib.getenv('XDG_DATA_HOME') || GLib.build_filenamev([GLib.get_home_dir(), '.local', 'share']), 'oakbloom']);
const argValue = name => { const i = programArgs.indexOf(name); return i >= 0 ? programArgs[i + 1] : null; };
const PORT = Number(argValue('--port') || 3090);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const STATE_FILE = GLib.build_filenamev([ROOT, 'window.json']);

// The per-launch key, read from the file start.sh wrote (only this user can read it), never from the command line.
function pageUrl() {
  let key = '';
  try { key = new TextDecoder().decode(GLib.file_get_contents(GLib.build_filenamev([ROOT, 'core.key']))[1]).trim(); } catch {}
  return `${ORIGIN}/#k=${key}`;
}
function readState() { try { return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(STATE_FILE)[1])); } catch { return {}; } }
function saveState(s) { try { GLib.file_set_contents(STATE_FILE, JSON.stringify(s)); } catch {} }

// The desktop's accent colour (libadwaita 1.6+, GNOME 47+) as #rrggbb; null on older systems (then GNOME blue).
function accentHex(sm) {
  if (!sm.get_accent_color_rgba) return null;
  const c = sm.get_accent_color_rgba();
  const h = v => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${h(c.red)}${h(c.green)}${h(c.blue)}`;
}

const ours = uri => uri === ORIGIN || uri.startsWith(ORIGIN + '/');
function openOutside(uri) {
  if (!/^(https?|mailto):/i.test(uri)) return;              // never file:, never programs
  new Gtk.UriLauncher({ uri }).launch(null, null, null);
}

const app = new Adw.Application({ application_id: APP_ID, flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE });
let win = null, view = null, pane = null;
// A maximized window keeps the size it goes back to (default size; its own size is the whole screen).
function keepPlace() { const [width, height] = win.get_default_size(); saveState({ width, height, maximized: win.is_maximized() }); }
// Stopped from outside (stop.sh, an update that brings a new window): remember the place first.
// (No await up here: app.run() below would then run inside a promise, and no other promise would ever be answered.)
const stopped = () => { if (win) keepPlace(); app.quit(); return GLib.SOURCE_REMOVE; };
import('gi://GLibUnix').then(m => (m.default.signal_add || m.default.signal_add_full)(GLib.PRIORITY_DEFAULT, 15, stopped)).catch(() => GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, 15, stopped));

function build() {
  const sm = Adw.StyleManager.get_default();
  const st = readState();
  win = new Adw.ApplicationWindow({ application: app, title: 'Oakbloom AI', default_width: st.width || 1180, default_height: st.height || 800, icon_name: APP_ID });
  if (st.maximized) win.maximize();

  const title = new Adw.WindowTitle({ title: 'Oakbloom AI', subtitle: '' });
  const header = new Adw.HeaderBar({ title_widget: title });
  const toolbar = new Adw.ToolbarView();
  toolbar.add_top_bar(header);
  // 2.111: the page reaches up behind the header bar, so the sidebar has its colour all the way up, as in GNOME's own
  // apps. Not when the person has the window buttons on the left: they would lie over Oakbloom's name.
  const tall = !/close|minimize|maximize/.test((Gtk.Settings.get_default().gtk_decoration_layout || '').split(':')[0]);
  toolbar.set_extend_content_to_top_edge(tall);
  // 2.111: the browser next to the chat has its button here, where GNOME apps have theirs. The page says when it is there.
  const web = new Gtk.ToggleButton({ icon_name: 'web-browser-symbolic', tooltip_text: 'Browser next to the chat, for you and the model', visible: false });
  web.update_property([Gtk.AccessibleProperty.LABEL], ['Browser']);
  let webOn = false;
  web.connect('clicked', () => { web.set_active(webOn); view.grab_focus(); toPage({ browserButton: true }); });      // pressed in only when the page says the browser shows
  header.pack_end(web);
  // In a narrow window the chat list is a drawer; its button is here too.
  const list = new Gtk.Button({ icon_name: 'sidebar-show-symbolic', tooltip_text: 'Show chats', visible: false });
  list.connect('clicked', () => { view.grab_focus(); toPage({ menuButton: true }); });
  header.pack_start(list);
  // 2.145.1: the welcome guide covers the whole page: no buttons for what lies under it, and the title in the middle.
  let guide = false, webThere = false, side = 0;
  const headerParts = () => { web.set_visible(webThere && !guide); list.set_visible(!side && !guide); title.set_margin_start(tall && !guide ? side : 0); };      // else the title in the middle of the chat, not of the window

  const ucm = new WebKit.UserContentManager();
  // Tells the page it is in the Oakbloom window (gnome.css then leaves the chat title to the header bar) and keeps the
  // accent colour in step.
  const accentJs = () => { const a = accentHex(sm); return a ? `document.documentElement.style.setProperty('--gnome-accent', '${a}');` : ''; };
  ucm.add_script(new WebKit.UserScript(`document.documentElement.classList.add('in-gnome-window'${tall ? ", 'gnome-tall'" : ''}); ${accentJs()}`,
    WebKit.UserContentInjectedFrames.TOP_FRAME, WebKit.UserScriptInjectionTime.START, null, null));
  // The page's line to this window (2.111): a script world of its own passes on what Oakbloom's page says and the chat's
  // title. A live page the model made runs in a frame and has no way to it: neither the handler nor the event is there.
  const LINE = 'oakbloom-window';
  ucm.add_script(WebKit.UserScript.new_for_world(
    `addEventListener('oak-to-window', e => webkit.messageHandlers.oak.postMessage(String(e.detail)));
     addEventListener('DOMContentLoaded', () => {
       const t = document.getElementById('title'), tell = () => webkit.messageHandlers.oak.postMessage('title:' + (t ? t.textContent : ''));
       if (t) new MutationObserver(tell).observe(t, { childList: true, characterData: true, subtree: true });
       tell();
     });`,
    WebKit.UserContentInjectedFrames.TOP_FRAME, WebKit.UserScriptInjectionTime.START, LINE, null, null));
  ucm.register_script_message_handler('oak', LINE);
  // 2.206: "Print or save as PDF". The page's own window.print() waits in WebKitGTK until nothing is loading any more, and
  // Oakbloom's page always has one request open (the Core's sign that a window is there): it waited for ever, without a word.
  let printing = false;
  const printPage = named => {
    if (printing) return;
    printing = true;
    const done = how => { printing = false; toPage({ printed: how }); };
    try {
      const op = new WebKit.PrintOperation({ web_view: view }), set = new Gtk.PrintSettings();
      const name = (named || title.get_title() || 'Chat').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Chat';
      // Chosen from the start: a PDF with the chat's name in Downloads, never over a file that is there (GTK would not ask).
      const free = downloadTarget(`${name}.pdf`), dir = GLib.path_get_dirname(free);
      set.set_printer(GLib.dgettext('gtk40', 'Print to File'));
      set.set(Gtk.PRINT_SETTINGS_OUTPUT_DIR, dir); set.set(Gtk.PRINT_SETTINGS_OUTPUT_BASENAME, GLib.path_get_basename(free).replace(/\.pdf$/, '')); set.set(Gtk.PRINT_SETTINGS_OUTPUT_FILE_FORMAT, 'pdf');
      op.set_print_settings(set);
      let failed = null;
      op.connect('failed', (_o, e) => { failed = e.message; });
      op.connect('finished', () => {
        const uri = op.get_print_settings()?.get(Gtk.PRINT_SETTINGS_OUTPUT_URI), file = uri ? Gio.File.new_for_uri(uri).get_path() : null;
        done(failed ? { error: failed } : file && GLib.path_get_dirname(file) === dir ? { file: GLib.path_get_basename(file), downloads: true } : { file });
      });
      if (op.run_dialog(win) !== WebKit.PrintOperationResponse.PRINT) done({ cancelled: true });
    } catch (e) { console.warn(`print: ${e.message}`); done({ error: e.message }); }
  };
  const toPage = o => view.evaluate_javascript(`dispatchEvent(new CustomEvent('oak-from-window', { detail: ${JSON.stringify(JSON.stringify(o))} }))`, -1, null, null, null, null);
  ucm.connect('script-message-received::oak', (_m, value) => {
    const m = value.to_string();
    if (m.startsWith('title:')) {
      const text = m.slice(6).trim(), named = text && text !== 'New chat';
      if (tall) toPage({ top: header.get_height() });
      title.set_title(named ? text : 'Oakbloom AI'); title.set_subtitle(named ? 'Oakbloom AI' : '');
    } else if (m.startsWith('browser:')) { webThere = true; webOn = m === 'browser:on'; web.set_active(webOn); headerParts(); }
    else if (m === 'front') {   // a click that opens Files or another program: the token that lets it come to the front (2.162)
      let t = ''; try { t = view.get_display().get_app_launch_context().get_startup_notify_id(Gio.AppInfo.get_default_for_type('inode/directory', false), []) || ''; } catch (e) { console.warn(`front: ${e.message}`); }
      toPage({ front: t });
    }
    else if (/^print(:|$)/.test(m)) GLib.idle_add(GLib.PRIORITY_DEFAULT, () => { printPage(m.slice(6).trim()); return GLib.SOURCE_REMOVE; });
    else if (m.startsWith('side:')) { side = Number(m.slice(5)) || 0; headerParts(); }
    else if (m.startsWith('welcome:')) { guide = m === 'welcome:on'; headerParts(); }
    else if (m.startsWith('theme:')) sm.set_color_scheme({ dark: Adw.ColorScheme.FORCE_DARK, light: Adw.ColorScheme.FORCE_LIGHT }[m.slice(6)] ?? Adw.ColorScheme.DEFAULT);
    else if (m.startsWith('pane:')) { try { pane.message(JSON.parse(m.slice(5))); } catch (e) { console.warn(`pane: ${e.message}`); } }
  });

  // Its own storage (the theme choice, the chat drafts) in Oakbloom's folder, apart from any browser.
  const session = new WebKit.NetworkSession({
    data_directory: GLib.build_filenamev([ROOT, 'webview', 'data']), cache_directory: GLib.build_filenamev([ROOT, 'webview', 'cache']) });
  // Sound that starts by itself: reading answers aloud begins seconds after the click, when the voice is ready (2.111).
  const policies = new WebKit.WebsitePolicies({ autoplay: WebKit.AutoplayPolicy.ALLOW });
  view = new WebKit.WebView({ user_content_manager: ucm, network_session: session, website_policies: policies, vexpand: true, hexpand: true });
  const ws = view.get_settings();
  ws.set_enable_developer_extras(!!GLib.getenv('OAK_DEVTOOLS'));
  ws.set_javascript_can_open_windows_automatically(false);
  ws.set_enable_back_forward_navigation_gestures(false);
  ws.set_media_playback_requires_user_gesture(false);   // reading answers aloud
  ws.set_enable_media_stream(true);                     // the microphone (asked below)

  // Only the Core's pages inside; everything else (links in answers, sources) in the person's browser.
  view.connect('decide-policy', (_v, decision, type) => {
    if (type === WebKit.PolicyDecisionType.NAVIGATION_ACTION || type === WebKit.PolicyDecisionType.NEW_WINDOW_ACTION) {
      const uri = decision.get_navigation_action().get_request().get_uri();
      // A new window (a link with target=_blank) or another address: the person's browser. Oakbloom's own pages
      // that ask for a new window (a preview) open there too, with their address (no key in it).
      if (type === WebKit.PolicyDecisionType.NEW_WINDOW_ACTION || !ours(uri)) { openOutside(uri); decision.ignore(); return true; }
    }
    if (type === WebKit.PolicyDecisionType.RESPONSE) {
      const d = decision;
      if (!d.is_mime_type_supported()) { d.download(); return true; }   // Word, Excel, STEP… are saved, not shown
    }
    return false;
  });
  // The microphone, only for Oakbloom's own page; nothing else (no notifications, no location).
  view.connect('permission-request', (_v, req) => {
    if (req instanceof WebKit.UserMediaPermissionRequest && ours(view.get_uri() || '') && req.is_for_audio_device && !req.is_for_video_device) req.allow();   // 2.186: two values, not functions; asked as functions, every microphone was refused
    else req.deny();
    return true;
  });
  // Downloads go to the Downloads folder, then the folder is shown.
  session.connect('download-started', (_s, download) => {
    download.connect('decide-destination', (d, suggested) => {
      d.set_destination(downloadTarget(suggested));
      return true;
    });
    download.connect('finished', d => {
      const dest = d.get_destination();
      if (dest) { try { Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1', 'ShowItems',
        new GLib.Variant('(ass)', [[Gio.File.new_for_path(dest).get_uri()], '']), null, Gio.DBusCallFlags.NONE, -1, null, null); } catch {} }
    });
  });
  // A page that stops answering (the Core was restarted): try again a moment later.
  view.connect('load-failed', () => { GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => { view.load_uri(pageUrl()); return GLib.SOURCE_REMOVE; }); return true; });
  view.connect('web-process-terminated', () => view.load_uri(pageUrl()));

  // Accent colour changes in Settings take effect at once.
  sm.connect('notify::accent-color-rgba', () => view.evaluate_javascript(accentJs() || 'void 0', -1, null, null, null, null));

  // Ctrl+plus/minus/0: text size, as in a browser.
  const keys = new Gtk.EventControllerKey();
  keys.connect('key-pressed', (_c, keyval, _code, mods) => {
    if (!(mods & 4)) return false;                                       // Ctrl
    const name = Gdk.keyval_name(keyval) || '';
    const at = pane.focused ? pane.view : view;                         // the browser pane has a size of its own
    if (name === 'plus' || name === 'equal' || name === 'KP_Add') at.set_zoom_level(Math.min(2, at.get_zoom_level() + 0.1));
    else if (name === 'minus' || name === 'KP_Subtract') at.set_zoom_level(Math.max(0.5, at.get_zoom_level() - 0.1));
    else if (name === '0' || name === 'KP_0') at.set_zoom_level(1);
    else return false;
    return true;
  });
  win.add_controller(keys);

  const overlay = new Gtk.Overlay({ child: view });
  pane = makePane({ overlay, main: view, tell: o => toPage({ pane: o }), dir: GLib.build_filenamev([ROOT, 'webview']), log: t => console.warn(t),
    full: on => toolbar.set_reveal_top_bars(!on) });
  toolbar.set_content(overlay);
  win.set_content(toolbar);
  win.connect('close-request', () => { keepPlace(); return false; });
  view.load_uri(pageUrl());
  win.present();
}

// 2.180 "oakbloom picture" (terminal.js): a picture of this window, and only of it, in one file that the next picture replaces.
// Asked for over the session bus, which only this user's programs reach. GTK draws the window's own parts once more, so what
// lies over the window or beside it is never in the picture. Nothing runs until somebody asks. A window nobody can see (minimized,
// under a full-size window) is not drawn by GNOME: the picture shows how it was when last seen, and its name says so (-old).
const picture = new Gio.SimpleAction({ name: 'picture' });
function drawn() {
  const scale = win.get_surface().get_scale(), w = win.get_width(), h = win.get_height(), snap = new Gtk.Snapshot();
  const [ok, back] = win.get_style_context().lookup_color('window_bg_color');
  snap.scale(scale, scale);
  if (ok) snap.append_color(back, new Graphene.Rect({ origin: new Graphene.Point({ x: 0, y: 0 }), size: new Graphene.Size({ width: w, height: h }) }));
  // Its parts drawn anew, not GTK's last image of the window (WidgetPaintable): under another window there is none.
  for (let c = win.get_first_child(); c; c = c.get_next_sibling()) win.snapshot_child(c, snap);
  return snap.to_node();
}
picture.connect('activate', () => {
  const failed = e => console.warn(`picture: ${e.message}`);
  // Twice: under another window the page gives its newest image only after the one before was drawn.
  try { drawn(); } catch (e) { return failed(e); }
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
    try {
      const png = win.get_renderer().render_texture(drawn(), null).save_to_png_bytes();
      Gio.File.new_for_path(GLib.build_filenamev([ROOT, win.is_suspended() ? 'window-picture-old.png' : 'window-picture.png'])).replace_contents(png.get_data(), null, false, Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    } catch (e) { failed(e); }
    return GLib.SOURCE_REMOVE;
  });
});
app.add_action(picture);

// Started again (from the app grid, or by the updater with --reload): the open window comes to the front, with a fresh
// page when the Core was started again (a new key).
let fresh = 0;
const freshPage = () => view.load_uri(pageUrl().replace('#', `?fresh=${++fresh}#`));   // with only a new key after the #, WebKit would stay on the page it has
app.connect('command-line', (_a, cmd) => {
  const args = cmd.get_arguments();
  if (!win) build();
  else if (args.includes('--reload') || !String(view.get_uri() || '').startsWith(ORIGIN)) freshPage();
  else view.evaluate_javascript('typeof KEY !== "undefined" ? KEY : ""', -1, null, null, null, (v, res) => {
    try { const k = v.evaluate_javascript_finish(res).to_string(); if (!pageUrl().endsWith('#k=' + k)) freshPage(); } catch { freshPage(); }
  });
  win.present();
  if (cmd.get_is_remote() && cmd.done) cmd.done();       // else the second start waits until this program happens to tidy its memory
  return 0;
});
System.exit(app.run([System.programInvocationName, ...programArgs]));
