// Opens a page in a WebKitGTK view and prints its title once it begins with DONE. Used by t111_stream.js.
import Gtk from 'gi://Gtk?version=4.0';
import WebKit from 'gi://WebKit?version=6.0';
import GLib from 'gi://GLib';
import System from 'system';
Gtk.init();
const win = new Gtk.Window(), view = new WebKit.WebView(); win.set_child(view); win.present();
view.connect('notify::title', () => { if (/^DONE/.test(view.title)) { print(view.title); System.exit(0); } });
view.load_uri(ARGV[0]);
new GLib.MainLoop(null, false).run();
