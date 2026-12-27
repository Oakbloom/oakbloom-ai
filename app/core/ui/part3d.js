// The 3D viewer in the side panel (2.143): a CAD part, a scan, or the part laid over the scan it was built from, to turn,
// move and zoom. Plain WebGL 2, no third-party code. The Core reads the files and lines them up (lib/partview.js). Nothing
// is drawn until something changes, and closing the panel gives the graphics memory back, so the model keeps its speed.
/* global $, el, api, state, closePanel */
'use strict';
const Part3D = (() => {
  const VIEW = /\.(stl|obj|step|stp)$/i;
  const VERT = `#version 300 es
    layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in float d;
    uniform mat3 turn; uniform vec3 mid; uniform vec2 pan, scale; uniform float depth, lift;
    out vec3 vn; out float vd;
    void main() { vec3 v = turn * (p - mid); vn = turn * n; vd = d; gl_Position = vec4((v.xy + pan) * scale, v.z * depth - lift, 1.0); }`;
  const FRAG = `#version 300 es
    precision highp float; in vec3 vn; in float vd;
    uniform vec4 color; uniform vec3 bands; uniform int kind;   // kind 0: plain, 1: coloured by distance, 2: a line
    out vec4 o;
    void main() {
      if (kind == 2) { o = vec4(color.rgb * color.a, color.a); return; }
      vec3 c = color.rgb, n = normalize(vn); if (n.z > 0.0) n = -n;   // seen from behind as well: a scan is often open
      if (kind == 1) c = vd <= bands.x ? vec3(.27,.67,.35) : vd <= bands.y ? vec3(.92,.78,.24) : vd <= bands.z ? vec3(.94,.55,.20) : vec3(.84,.24,.24);
      float l = .40 + .48 * max(0.0, dot(n, normalize(vec3(-.35, .55, -.75)))) + .20 * -n.z;
      o = vec4(c * l * color.a, color.a);
    }`;
  const VIEWS = { '3D': [-0.6, 0.55], Front: [0, 0], Back: [Math.PI, 0], Left: [-Math.PI / 2, 0], Right: [Math.PI / 2, 0], Top: [0, Math.PI / 2], Bottom: [0, -Math.PI / 2] };
  let now = null;       // what is shown: { file, close() }

  // Reads the Core's answer: heads with a status, then the head that names the meshes, then their bytes.
  async function load(url, signal, onStatus) {
    const r = await api(url, { signal });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The part could not be read.');
    const rd = r.body.getReader(); let buf = new Uint8Array(0), head = null, all = null, at = 0;
    const need = h => h.meshes.reduce((n, m) => n + m.corners * (m.dist ? 20 : 16) + m.lines * 12, 0);
    for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      if (all) { all.set(value, at); at += value.length; continue; }
      const b = new Uint8Array(buf.length + value.length); b.set(buf); b.set(value, buf.length); buf = b;
      while (!all && buf.length >= 4) {
        const len = new DataView(buf.buffer, buf.byteOffset).getUint32(0, true); if (buf.length < 4 + len) break;
        head = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + len))); buf = buf.slice(4 + len);
        if (head.error) throw new Error(head.error);
        if (head.status) onStatus(head.status);
        else { all = new Uint8Array(need(head)); all.set(buf); at = buf.length; }
      }
    }
    if (!all || at !== all.length) throw new Error('The part could not be read.');
    let o = 0; const take = (T, n) => { const a = new T(all.buffer, o, n); o += a.byteLength; return a; };
    for (const m of head.meshes) {
      m.p = take(Float32Array, m.corners * 3); m.n = take(Int8Array, m.corners * 4);
      if (m.dist) m.d = take(Float32Array, m.corners); if (m.lines) m.l = take(Float32Array, m.lines * 3);
    }
    return head;
  }

  function show(file, { scan = '', keep = null } = {}) {
    const chat = state.current ? state.current.id : '', name = file.replace(/\\/g, '/').split('/').pop();
    closePanel();
    const pane = $('panel'), body = $('panel-body'), abort = new AbortController();
    pane.dataset.mode = 'part'; $('panel-title').textContent = name; $('panel-title').title = name; $('panel-back').hidden = true;
    const box = el('div', 'p3'), stage = el('div', 'p3-stage'), wait = el('div', 'live-wait', 'Reading the file…');
    wait.setAttribute('role', 'status'); stage.append(wait); box.append(stage); body.append(box);
    pane.hidden = false; document.body.classList.add('with-panel');
    const me = now = { file, view: keep, close() { abort.abort(); if (me.free) me.free(); if (now === me) now = null; mark(); } };
    $('panel-reload').hidden = false; $('panel-reload').onclick = () => show(file, { scan, keep: me.view });
    mark();
    const q = new URLSearchParams({ file, chat }); if (scan) q.set('scan', scan);
    load(`/api/parts/view?${q}`, abort.signal, s => { wait.textContent = s; })
      .then(head => { if (now === me) { wait.remove(); draw(me, box, stage, head); } })
      .catch(e => { if (!abort.signal.aborted) { wait.textContent = e.message; wait.classList.add('bad'); } });
  }

  function draw(me, box, stage, head) {
    const canvas = el('canvas', 'p3-canvas'); canvas.tabIndex = 0; canvas.setAttribute('role', 'img');
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' });
    if (!gl) { stage.append(el('div', 'live-wait bad', '3D drawing (WebGL 2) is not available on this computer.')); return; }
    const scan = head.meshes.find(m => m.kind === 'scan'), cad = head.meshes.find(m => m.kind === 'cad'), both = !!(scan && cad), main = cad || scan;
    canvas.setAttribute('aria-label', `${main.name} in 3D. Drag or use the arrow keys to turn it, plus and minus to zoom.`);
    stage.append(canvas);

    // ---- to the graphics card
    let U, raf = 0, freed = false;
    const setup = () => {
      const prog = gl.createProgram();
      for (const [t, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s); }
      gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'shader');
      gl.useProgram(prog);
      U = Object.fromEntries(['turn', 'mid', 'pan', 'scale', 'depth', 'lift', 'color', 'bands', 'kind'].map(k => [k, gl.getUniformLocation(prog, k)]));
      const put = (where, data, size, type, norm, stride) => { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); gl.enableVertexAttribArray(where); gl.vertexAttribPointer(where, size, type, norm, stride, 0); };
      for (const m of head.meshes) {
        m.vao = gl.createVertexArray(); gl.bindVertexArray(m.vao);
        put(0, m.p, 3, gl.FLOAT, false, 0); put(1, m.n, 3, gl.BYTE, true, 4); if (m.d) put(2, m.d, 1, gl.FLOAT, false, 0);
        if (m.l) { m.lao = gl.createVertexArray(); gl.bindVertexArray(m.lao); put(0, m.l, 3, gl.FLOAT, false, 0); }
      }
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    };
    try { setup(); } catch (e) { canvas.remove(); stage.append(el('div', 'live-wait bad', `The part could not be drawn (${e.message}).`)); return; }

    // ---- where it is looked at from
    const min = [0, 1, 2].map(k => Math.min(...head.meshes.map(m => m.min[k]))), max = [0, 1, 2].map(k => Math.max(...head.meshes.map(m => m.max[k])));
    const mid = min.map((v, k) => (v + max[k]) / 2), radius = Math.hypot(...max.map((v, k) => v - min[k])) / 2 || 1;
    const v = me.view || (me.view = { yaw: VIEWS['3D'][0], pitch: VIEWS['3D'][1], pan: [0, 0], zoom: 1, mode: both ? 'Both' : '', see: 80 });
    if (!both) v.mode = '';
    const basis = () => { const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch); return { right: [cy, sy, 0], up: [-sy * sp, cy * sp, cp], into: [-sy * cp, cy * cp, -sp] }; };
    // Millimetres to a CSS pixel: at zoom 1 the part as seen now from the chosen side fills the picture.
    let base = 1;
    const fit = () => {
      const b = basis(), half = a => a.reduce((s, x, k) => s + Math.abs(x) * (max[k] - min[k]) / 2, 0);
      base = Math.max(half(b.right) / (Math.max(60, stage.clientWidth - 48) / 2), half(b.up) / (Math.max(60, stage.clientHeight - 48) / 2)) || 1; v.pan = [0, 0]; v.zoom = 1; redraw();
    };
    const mm = () => base / v.zoom;

    // ---- drawing
    function paint() {
      raf = 0; if (freed || gl.isContextLost()) return;
      const w = stage.clientWidth, h = stage.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1); if (!w || !h) return;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const b = basis();
      gl.uniformMatrix3fv(U.turn, false, [0, 1, 2].flatMap(k => [b.right[k], b.up[k], b.into[k]]));
      gl.uniform3fv(U.mid, mid); gl.uniform2f(U.pan, v.pan[0], v.pan[1]); gl.uniform2f(U.scale, 2 / (w * mm()), 2 / (h * mm()));
      gl.uniform1f(U.depth, 0.98 / (radius * 1.02)); gl.uniform3fv(U.bands, head.bands || [1, 1, 1]);
      const dark = getComputedStyle(document.documentElement).colorScheme.includes('dark');
      const mesh = (m, color, kind, lift = 0) => { gl.uniform1i(U.kind, kind); gl.uniform1f(U.lift, lift); gl.uniform4fv(U.color, color); gl.bindVertexArray(m.vao); gl.drawArrays(gl.TRIANGLES, 0, m.corners); };
      const solid = m => {
        gl.disable(gl.BLEND); mesh(m, m.kind === 'cad' ? [.47, .64, .88, 1] : dark ? [.74, .74, .73, 1] : [.70, .70, .69, 1], 0);
        if (m.l) { gl.enable(gl.BLEND); gl.uniform1i(U.kind, 2); gl.uniform1f(U.lift, 0.0015); gl.uniform4f(U.color, .06, .10, .18, .75); gl.bindVertexArray(m.lao); gl.drawArrays(gl.LINES, 0, m.lines); }
      };
      if (v.mode === 'Difference') { gl.disable(gl.BLEND); mesh(scan, [1, 1, 1, 1], 1); }
      else if (v.mode === 'Both') {
        solid(cad);
        // Where the two agree the part's blue is seen; the scan's orange shows only where it stands out by more than half
        // the limit that counts as "on the scan" (without that the two flicker through each other everywhere).
        const back = -head.bands[0] / 2 * 0.98 / (radius * 1.02);
        if (v.see > 0) {   // the scan's nearest skin first as depth only, so what lies behind it does not shine through twice
          gl.colorMask(false, false, false, false); mesh(scan, [0, 0, 0, 1], 0, back); gl.colorMask(true, true, true, true);
          gl.enable(gl.BLEND); mesh(scan, [.98, .62, .22, v.see / 100], 0, back);
        }
      } else solid(v.mode === 'Scan' ? scan : main);
    }
    const redraw = () => { if (!raf && !freed) raf = requestAnimationFrame(paint); };

    // ---- the bars above and below
    const top = el('div', 'p3-bar'), foot = el('div', 'p3-bar p3-foot');
    const press = (row, name) => row.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x.textContent === name)));
    if (both) {
      const seg = el('div', 'p3-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'What to show');
      const see = el('label', 'p3-see'), slide = el('input'); slide.type = 'range'; slide.min = 0; slide.max = 100; slide.value = v.see;
      const key = (c, t) => { const s = el('span', null, t); s.prepend(el('i', c)); return s; };
      see.append(key('cad', 'CAD'), key('scan', 'Scan stands out'), slide); slide.setAttribute('aria-label', 'How much of the scan is seen'); see.title = 'Orange is where the scan stands out from the CAD part. Drag to see through it.';
      slide.addEventListener('input', () => { v.see = +slide.value; redraw(); });
      const legend = el('div', 'p3-legend'), f = x => (x >= 1 ? String(+x.toFixed(1)) : x.toFixed(2).replace(/0$/, ''));
      const [a, b, c] = head.bands; [['g', `up to ${f(a)}`], ['y', f(b)], ['o', f(c)], ['r', `over ${f(c)} mm`]].forEach(([k, t]) => { const s = el('span', null, t); s.prepend(el('i', k)); legend.append(s); });
      legend.title = 'How far the scan lies from the CAD part';
      const set = m => { v.mode = m; press(seg, m); see.hidden = m !== 'Both'; legend.hidden = m !== 'Difference'; redraw(); };
      for (const [m, tip] of [['Both', 'The CAD part in blue, the scan over it in orange'], ['CAD', 'Only the CAD part'], ['Scan', 'Only the scan'], ['Difference', 'The scan coloured by how far it lies from the CAD part']]) {
        const x = el('button', null, m); x.type = 'button'; x.title = tip; x.addEventListener('click', () => set(m)); seg.append(x);
      }
      top.append(seg, see, legend); set(v.mode);
      const span = Math.max(...main.max.map((x, k) => x - main.min[k]));
      if (head.fits > Math.max(1, 0.02 * span)) box.append(el('div', 'p3-note', 'This part does not fit the scan well, so they may not lie right on each other.'));
      box.prepend(top);
    }
    const sides = el('div', 'p3-views'); sides.setAttribute('role', 'group'); sides.setAttribute('aria-label', 'Look from');
    for (const k of Object.keys(VIEWS)) { const x = el('button', null, k); x.type = 'button'; x.title = k === '3D' ? 'From a corner' : `From ${{ Front: 'the front', Back: 'the back', Left: 'the left', Right: 'the right', Top: 'above', Bottom: 'below' }[k]}`; x.addEventListener('click', () => { [v.yaw, v.pitch] = VIEWS[k]; fit(); press(sides, k); }); sides.append(x); }
    const size = el('span', 'p3-size', main.max.map((x, k) => (x - main.min[k]).toFixed(1)).join(' × ') + ' mm'); size.title = `Size of ${main.name}`;
    if (head.lighter) size.title += `. The scan is drawn with fewer triangles than its ${head.scanTriangles.toLocaleString('en-GB')}; the file is unchanged.`;
    foot.append(sides, size); box.append(foot);
    press(sides, Object.keys(VIEWS).find(k => VIEWS[k][0] === v.yaw && VIEWS[k][1] === v.pitch) || '');

    // ---- mouse, touch and keys
    const turnBy = (x, y) => { v.yaw += x; v.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, v.pitch + y)); press(sides, ''); redraw(); };
    const zoomAt = (f, x, y) => {   // the spot under the pointer stays where it is
      const z = Math.max(0.2, Math.min(60, v.zoom * f)), a = mm(); v.zoom = z; const d = mm() - a;
      v.pan[0] += x * d; v.pan[1] += y * d; redraw();
    };
    const spot = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, r.top + r.height / 2 - e.clientY]; };
    const down = new Map();
    canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); down.set(e.pointerId, [e.clientX, e.clientY]); canvas.classList.add('held'); });
    canvas.addEventListener('pointermove', e => {
      const p = down.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p[0], dy = e.clientY - p[1];
      if (down.size === 2) {        // two fingers: move and zoom
        const o = [...down].find(([id]) => id !== e.pointerId)[1], was = Math.hypot(p[0] - o[0], p[1] - o[1]), is = Math.hypot(e.clientX - o[0], e.clientY - o[1]);
        v.pan[0] += dx / 2 * mm(); v.pan[1] -= dy / 2 * mm(); if (was > 0 && is > 0) zoomAt(is / was, ...spot({ clientX: (e.clientX + o[0]) / 2, clientY: (e.clientY + o[1]) / 2 }));
      } else if (e.buttons & 6 || e.shiftKey) { v.pan[0] += dx * mm(); v.pan[1] -= dy * mm(); redraw(); }
      else turnBy(-dx * 0.01, dy * 0.01);
      down.set(e.pointerId, [e.clientX, e.clientY]);
    });
    for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, e => { down.delete(e.pointerId); if (!down.size) canvas.classList.remove('held'); });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('wheel', e => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), ...spot(e)); }, { passive: false });
    canvas.addEventListener('dblclick', fit);
    canvas.addEventListener('keydown', e => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const k = { ArrowLeft: () => turnBy(0.15, 0), ArrowRight: () => turnBy(-0.15, 0), ArrowUp: () => turnBy(0, -0.15), ArrowDown: () => turnBy(0, 0.15), '+': () => zoomAt(1.2, 0, 0), '=': () => zoomAt(1.2, 0, 0), '-': () => zoomAt(1 / 1.2, 0, 0), 0: fit }[e.key];
      if (k) { e.preventDefault(); k(); }
    });
    canvas.title = 'Drag to turn, right-drag to move, scroll to zoom, double-click to fit';

    // ---- a graphics driver that restarted, another theme, another size, and the end
    canvas.addEventListener('webglcontextlost', e => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => { if (!freed) { setup(); redraw(); } });
    const theme = new MutationObserver(redraw), size2 = new ResizeObserver(() => { if (!stage.isConnected) me.close(); else if (!sized) { sized = true; const z = v.zoom, p = v.pan; fit(); if (z !== 1 || p[0] || p[1]) { v.zoom = z; v.pan = p; } } else redraw(); });
    let sized = false;
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); size2.observe(stage); scheme.addEventListener('change', redraw);
    me.free = () => {
      if (freed) return; freed = true; cancelAnimationFrame(raf); theme.disconnect(); size2.disconnect(); scheme.removeEventListener('change', redraw);
      for (const m of head.meshes) m.p = m.n = m.d = m.l = null;
      const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext();
    };
    me.gl = gl; me.paint = paint;
  }

  // ---- the parts of the chat that is open: the 3D button at the top shows the newest one, a built part before a scan
  let built = null, other = null;
  const mark = () => { const b = $('part-btn'), p = built || other; b.hidden = !p; b.setAttribute('aria-pressed', String(!!now)); if (p) b.title = `Turn ${p.file.replace(/\\/g, '/').split('/').pop()} in 3D`; };
  function note(file, scan, isBuilt) { if (!VIEW.test(file || '')) return; const p = { file, scan }; if (isBuilt) built = p; else other = p; mark(); }
  function button(file, { scan = '', cls = 'open-ws', isBuilt = false } = {}) {
    note(file, scan, isBuilt);
    const b = el('button', cls, 'View in 3D'); b.type = 'button'; b.title = `Turn ${file.replace(/\\/g, '/').split('/').pop()} in the side panel`;
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); b.blur(); show(file, { scan }); });
    return b;
  }
  $('part-btn').addEventListener('click', () => { const p = built || other; if (now) closePanel(); else if (p) show(p.file, { scan: p.scan }); });
  return { VIEW, show, button, note, closed: () => { if (now) now.close(); }, forget: () => { built = other = null; if (now) closePanel(); mark(); }, now: () => now };
})();
