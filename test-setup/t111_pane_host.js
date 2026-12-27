// Test only: the pane of linux/pane.js in a bare window, spoken to over stdin and stdout, a JSON line each (t111_pane.js).
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import Gtk from 'gi://Gtk?version=4.0';
import WebKit from 'gi://WebKit?version=6.0';
import System from 'system';
import { makePane, openAddress } from '../app/linux/pane.js';

Gtk.init();
const loop = new GLib.MainLoop(null, false), win = new Gtk.Window({ default_width: 1000, default_height: 700 });
const main = new WebKit.WebView(), overlay = new Gtk.Overlay({ child: main });
win.set_child(overlay); win.present();
const tell = o => print('>' + JSON.stringify(o));
const pane = makePane({ overlay, main, tell, dir: System.programArgs[0], log: t => tell({ log: t }), full: on => tell({ full: on }) });
const lines = new Gio.DataInputStream({ base_stream: new GioUnix.InputStream({ fd: 0 }) });
const next = () => lines.read_line_async(0, null, (s, r) => {
  const [l] = s.read_line_finish_utf8(r); if (l === null) { loop.quit(); return; }
  const m = JSON.parse(l);
  if (m.points) { const l = GdkPixbuf.PixbufLoader.new(); l.write(GLib.base64_decode(m.picture)); l.close(); const b = l.get_pixbuf(), d = b.get_pixels(), c = b.get_n_channels(); tell({ points: m.points.map(([x, y]) => [...d.slice(y * b.get_rowstride() + x * c, y * b.get_rowstride() + x * c + 3)]) }); }
  else if (m.addresses) tell({ addresses: m.addresses.map(openAddress) }); else pane.message(m);
  next();
});
next(); tell({ up: true }); loop.run();
