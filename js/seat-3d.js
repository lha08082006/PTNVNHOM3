// js/seat-3d.js - góc nhìn 3D từ ghế trong seats.html. Chỉ tải khi khách bấm "Xem 3D".
// Dựng phòng chiếu bằng WebGL thuần (không thư viện) từ sơ đồ ghế của suất: roomSpace() trong js/seats.js.
// Kích thước là mô phỏng theo hàng và cột, không phải số đo thật của phòng.
(function () {
  const css = (name) => {   // màu lấy từ biến màu của web, đổi giao diện thì phòng 3D đổi theo
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim().replace('#', '');
    const h = v.length === 3 ? v.replace(/./g, '$&$&') : v;
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  };
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

  const VS = 'attribute vec3 p;attribute vec3 n;attribute vec4 c;uniform mat4 m;varying vec3 vp;varying vec3 vn;varying vec4 vc;void main(){vp=p;vn=n;vc=c;gl_Position=m*vec4(p,1.);}';
  // c.a: 0 là vật thường (nhận ánh sáng màn hình), 1 là vật tự sáng, 2 là màn hình (lấy ảnh)
  const FS = 'precision mediump float;varying vec3 vp;varying vec3 vn;varying vec4 vc;uniform vec3 s;uniform vec2 z;uniform vec3 l;uniform sampler2D t;void main(){'
    + 'if(vc.a>1.5){vec2 u=vec2((vp.x-s.x)/z.x+.5,.5-(vp.y-s.y)/z.y);gl_FragColor=vec4(texture2D(t,u).rgb,1.);return;}'
    + 'if(vc.a>.5){gl_FragColor=vec4(vc.rgb,1.);return;}'
    + 'vec3 q=vec3(clamp(vp.x,s.x-z.x*.4,s.x+z.x*.4),s.y,s.z);vec3 d=q-vp;float r=length(d);vec3 n=normalize(vn);'
    + 'float f=(max(dot(n,d/r),0.)*1.1+.2)/(1.+r*r*.012);float a=.34+.16*n.y;gl_FragColor=vec4(vc.rgb*(a+l*f),1.);}';

  // ---- Khối hình ----
  function mesh() {
    const v = [];
    const tri = (a, b, c, n, k) => { for (const p of [a, b, c]) v.push(p[0], p[1], p[2], n[0], n[1], n[2], k[0], k[1], k[2], k[3] || 0); };
    const quad = (a, b, c, d, n, k) => { tri(a, b, c, n, k); tri(a, c, d, n, k); };
    const box = (x0, x1, y0, y1, z0, z1, k) => {
      quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], k);
      quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], k);
      quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], k);
      quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], k);
      quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], k);
    };
    // Lưng ghế: tấm bo hai góc trên, hơi ngả về sau
    const back = (x0, x1, y0, y1, z0, z1, k) => {
      const r = Math.min(0.13, (x1 - x0) / 3), lean = 0.1, P = [[x0, y0], [x1, y0], [x1, y1 - r]];
      for (let i = 1; i <= 4; i++) { const a = (i / 4) * Math.PI / 2; P.push([x1 - r + Math.cos(a) * r, y1 - r + Math.sin(a) * r]); }
      for (let i = 0; i <= 4; i++) { const a = Math.PI / 2 + (i / 4) * Math.PI / 2; P.push([x0 + r + Math.cos(a) * r, y1 - r + Math.sin(a) * r]); }
      const at = (p, z) => [p[0], p[1], z + lean * (p[1] - y0) / (y1 - y0)];
      for (let i = 1; i < P.length - 1; i++) {
        tri(at(P[0], z1), at(P[i], z1), at(P[i + 1], z1), [0, 0, 1], k);
        tri(at(P[0], z0), at(P[i + 1], z0), at(P[i], z0), [0, 0.1, -1], k);
      }
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length], dx = b[0] - a[0], dy = b[1] - a[1], q = Math.hypot(dx, dy) || 1;
        quad(at(a, z1), at(a, z0), at(b, z0), at(b, z1), [dy / q, -dx / q, 0], k);
      }
    };
    return { v, quad, box, back };
  }

  // mine: ghế đang ngồi, luôn tô cam như ghế đang chọn trên sơ đồ
  function build(room, stateOf, mine) {
    const M = mesh(), navy = css('--beta-navy'), dark = css('--beta-navy-dark'), ink = css('--beta-ink'), line = css('--beta-blue-line');
    const orange = css('--beta-orange'), gold = css('--beta-gold'), pink = css('--seat-double');
    const { X, back: zb, top, screen: s } = room;
    const wall = mix(ink, navy, 0.35), floor = mix(ink, navy, 0.2), step = mix(ink, line, 0.2);
    // Vách, trần, sàn trước màn hình
    M.quad([-X, 0, 0], [X, 0, 0], [X, top, 0], [-X, top, 0], [0, 0, 1], mix(ink, dark, 0.3));
    M.quad([X, 0, zb], [-X, 0, zb], [-X, top, zb], [X, top, zb], [0, 0, -1], wall);
    M.quad([-X, top, 0], [X, top, 0], [X, top, zb], [-X, top, zb], [0, -1, 0], mix(ink, dark, 0.25));
    M.quad([-X, 0, zb], [X, 0, zb], [X, 0, 0], [-X, 0, 0], [0, 1, 0], floor);
    for (const sx of [-1, 1]) {
      M.quad([sx * X, 0, sx < 0 ? zb : 0], [sx * X, 0, sx < 0 ? 0 : zb], [sx * X, top, sx < 0 ? 0 : zb], [sx * X, top, sx < 0 ? zb : 0], [-sx, 0, 0], wall);
      // Tấm tiêu âm và đèn tường
      for (let z = 2; z < zb - 1.6; z += 2.4) {
        const y = room.floorAt(z + 1), a = sx < 0 ? -X : X - 0.09, b = a + 0.09;
        M.box(a, b, y + 1, Math.min(top - 0.5, y + 3.4), z, z + 1.9, mix(ink, navy, 0.6));
        const c = sx < 0 ? -X + 0.09 : X - 0.12;
        M.box(c, c + 0.03, y + 1.9, y + 2.5, z + 0.9, z + 1, [...gold, 1]);
      }
    }
    for (let z = 2.5; z < zb - 1; z += 3) for (const x of [-X * 0.55, 0, X * 0.55]) M.box(x - 0.12, x + 0.12, top - 0.03, top - 0.01, z - 0.12, z + 0.12, [...mix(gold, ink, 0.45), 1]);
    // Bậc sàn, đèn mép bậc ở lối đi
    room.rows.forEach((r, i) => {
      if (r.y > 0) M.box(-X, X, 0, r.y, r.z - 0.72, i === room.rows.length - 1 ? zb : r.z + 0.45, step);
      for (const g of r.aisles) M.box(g - 0.22, g + 0.22, r.y + 0.005, r.y + 0.02, r.z - 0.7, r.z - 0.66, [...orange, 1]);
    });
    // Màn hình: viền tối, mặt màn hình tự sáng
    M.box(s.x - s.w / 2 - 0.12, s.x + s.w / 2 + 0.12, s.y - s.h / 2 - 0.12, s.y + s.h / 2 + 0.12, 0, s.z - 0.02, mix(ink, [0, 0, 0], 0.5));
    M.quad([s.x - s.w / 2, s.y - s.h / 2, s.z], [s.x + s.w / 2, s.y - s.h / 2, s.z], [s.x + s.w / 2, s.y + s.h / 2, s.z], [s.x - s.w / 2, s.y + s.h / 2, s.z], [0, 0, 1], [1, 1, 1, 2]);
    // Ghế
    const own = [];
    room.seats.forEach((e) => {
      const st = stateOf(e.id), base = st === 'mine' || e.id === mine ? orange : st === 'taken' ? mix(ink, line, 0.32) : e.type === 'sweetbox' ? mix(pink, ink, 0.25) : e.type === 'vip' ? mix(navy, line, 0.12) : mix(line, navy, 0.45);
      const h = e.w / 2 - 0.05, y = e.y, z = e.z, side = mix(base, ink, 0.55), out = e.id === mine ? own : null, from = M.v.length;
      M.box(e.x - h, e.x + h, y + 0.3, y + 0.48, z - 0.3, z + 0.24, base);
      M.box(e.x - h + 0.08, e.x + h - 0.08, y, y + 0.3, z - 0.16, z + 0.16, side);
      for (const q of [-1, 1]) M.box(e.x + q * (h + 0.005) - 0.035, e.x + q * (h + 0.005) + 0.035, y + 0.3, y + 0.66, z - 0.3, z + 0.26, side);
      if (e.type === 'sweetbox') { M.back(e.x - h, e.x - 0.01, y + 0.4, y + 1.12, z + 0.2, z + 0.32, base); M.back(e.x + 0.01, e.x + h, y + 0.4, y + 1.12, z + 0.2, z + 0.32, base); } else M.back(e.x - h, e.x + h, y + 0.4, y + 1.12, z + 0.2, z + 0.32, base);
      if (out) out.push(...M.v.splice(from));   // ghế đang ngồi để cuối: nhìn từ ghế thì không vẽ, xem cả phòng thì vẽ
    });
    return { data: new Float32Array(M.v.concat(own)), count: M.v.length / 10, own: own.length / 10 };
  }

  // ---- Ma trận ----
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const camera = (v, aspect) => {
    const f = 1 / Math.tan(v.fov / 2), near = 0.05, far = 80;
    const P = [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
    const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
    const R = [cy, sy * sp, sy * cp, 0, 0, cp, -sp, 0, -sy, cy * sp, cy * cp, 0, 0, 0, 0, 1];
    return mul(P, mul(R, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -v.x, -v.y, -v.z, 1]));
  };
  const lookAt = (x, y, z, tx, ty, tz) => ({ x, y, z, yaw: Math.atan2(x - tx, z - tz), pitch: Math.atan2(ty - y, Math.hypot(tx - x, tz - z)) });

  // ---- Ảnh trên màn hình: poster đặt giữa, nền là chính poster làm mờ ----
  function picture(src, title) {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 512;
    const g = c.getContext('2d'), rgb = (n, a) => 'rgba(' + css(n).map((v) => Math.round(v * 255)).join(',') + ',' + (a || 1) + ')';
    g.fillStyle = rgb('--beta-navy'); g.fillRect(0, 0, 1024, 512);
    const name = (x, w) => {
      g.fillStyle = rgb('--white'); g.textBaseline = 'middle';
      let size = 74, lines;
      const font = getComputedStyle(document.documentElement).getPropertyValue('--font-display');
      do {
        g.font = '800 ' + size + 'px ' + font; lines = [''];
        for (const t of title.split(' ')) { const s = (lines[lines.length - 1] + ' ' + t).trim(); if (g.measureText(s).width > w && lines[lines.length - 1]) lines.push(t); else lines[lines.length - 1] = s; }
        size -= 6;
      } while ((lines.length > 3 || lines.some((t) => g.measureText(t).width > w)) && size > 26);
      lines.forEach((t, i) => g.fillText(t, x, 256 + (i - (lines.length - 1) / 2) * (size + 6) * 1.15));
    };
    return new Promise((done) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => {
        const k = 1024 / im.width;
        g.filter = 'blur(14px) brightness(0.62) saturate(1.3)';
        g.drawImage(im, 0, 256 - im.height * k * 0.36, 1024, im.height * k);
        g.filter = 'none';
        if (!('filter' in g)) { g.fillStyle = rgb('--beta-ink', 0.55); g.fillRect(0, 0, 1024, 512); }
        const w = 440 * im.width / im.height;
        g.drawImage(im, 70, 36, w, 440);
        name(70 + w + 50, 1024 - w - 170);
        done(c);
      };
      im.onerror = () => { name(80, 860); done(c); };
      im.src = src;
    });
  }

  let dlg, gl, U, buf, scene, room, seat, view, want, seatView, zoom = 1, raf = 0, whole = false, last = 0;
  const HOME_FOV = 1.12, calm = matchMedia('(prefers-reduced-motion: reduce)');

  function init(canvas) {
    gl = canvas.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'low-power' });
    if (!gl) return false;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { gl = null; return false; }
    gl.useProgram(pr);
    buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    [['p', 3, 0], ['n', 3, 12], ['c', 4, 24]].forEach(([n, size, off]) => { const a = gl.getAttribLocation(pr, n); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, 40, off); });
    U = {}; for (const n of ['m', 's', 'z', 'l']) U[n] = gl.getUniformLocation(pr, n);
    gl.enable(gl.DEPTH_TEST);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]].forEach(([k, v]) => gl.texParameteri(gl.TEXTURE_2D, k, v));
    return true;
  }
  function setPicture(c) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
    // Ánh sáng hắt ra phòng lấy màu trung bình của ảnh trên màn hình
    const t = document.createElement('canvas'); t.width = t.height = 1;
    const g = t.getContext('2d'); g.drawImage(c, 0, 0, 1, 1);
    const [r, gr, b] = g.getImageData(0, 0, 1, 1).data, top = Math.max(r, gr, b, 60);
    gl.uniform3fv(U.l, mix([r / top, gr / top, b / top], [1, 1, 1], 0.55).map((v) => v * 1.15));
  }

  // Chỉ vẽ khi có thay đổi: đứng yên thì không tốn pin
  const draw = () => { if (!raf) raf = requestAnimationFrame(frame); };
  function frame(now) {
    raf = 0;
    if (!dlg.open || !gl) return;
    const c = gl.canvas, dpr = Math.min(2, devicePixelRatio || 1), w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (!w || !h) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    // Bám dần tới góc nhìn đích
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016), k = calm.matches ? 1 : 1 - Math.exp(-dt * 9);
    last = now;
    let moving = 0;
    for (const n of ['x', 'y', 'z', 'yaw', 'pitch', 'fov']) { const d = want[n] - view[n]; if (Math.abs(d) < 0.0005) view[n] = want[n]; else { view[n] += d * k; moving = 1; } }
    // Khung dọc (điện thoại): nới góc nhìn dọc để thấy cùng bề ngang
    const asp = w / h, fov = asp < 1.4 ? 2 * Math.atan(Math.tan(view.fov / 2) * Math.min(1.75, 1.4 / asp)) : view.fov;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(U.m, false, camera({ ...view, fov }, asp));
    const nearSeat = Math.hypot(view.x - seat.x, view.y - seatView.y, view.z - seatView.z) < 0.9;
    gl.drawArrays(gl.TRIANGLES, 0, scene.count + (nearSeat ? 0 : scene.own));
    if (moving) draw();
  }

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function turn(dx, dy) {
    want.yaw += dx;
    if (whole) want.yaw = clamp(want.yaw, seatView.wide.yaw - 0.9, seatView.wide.yaw + 0.9);
    want.pitch = clamp(want.pitch + dy, -1.1, 1.1);
    draw();
  }
  function zoomBy(k) { zoom = clamp(zoom * k, 0.45, 1.25); want.fov = HOME_FOV * zoom; draw(); }
  function go(toWhole) {
    whole = toWhole; zoom = 1;
    const to = whole ? seatView.wide : seatView;
    const yaw = view ? to.yaw + Math.round((view.yaw - to.yaw) / (2 * Math.PI)) * 2 * Math.PI : to.yaw;   // quay về theo đường ngắn nhất
    want = { x: to.x, y: to.y, z: to.z, yaw, pitch: to.pitch, fov: HOME_FOV };
    if (!view) view = { ...want };
    dlg.querySelector('[data-s3="whole"]').setAttribute('aria-pressed', String(whole));
    draw();
  }

  function make() {
    dlg = document.createElement('dialog');
    dlg.className = 's3'; dlg.setAttribute('aria-labelledby', 's3-title');
    dlg.innerHTML = '<div class="s3-head"><div><h2 id="s3-title"></h2><p id="s3-text"></p></div><button type="button" class="s3-close" data-s3="close" aria-label="Đóng"><i class="ph-x" aria-hidden="true"></i></button></div>'
      + '<div class="s3-stage"><canvas tabindex="0" role="img" aria-label="Phòng chiếu 3D. Dùng phím mũi tên để nhìn quanh, dấu cộng và trừ để phóng to, thu nhỏ"></canvas><p class="s3-hint" aria-hidden="true">Kéo để nhìn quanh</p></div>'
      + '<div class="s3-foot"><button type="button" class="btn" data-s3="screen">Nhìn màn hình</button><button type="button" class="btn" data-s3="whole" aria-pressed="false">Xem cả phòng</button>'
      + '<span class="s3-zoom"><button type="button" class="btn" data-s3="out" aria-label="Thu nhỏ">−</button><button type="button" class="btn" data-s3="in" aria-label="Phóng to">+</button></span>'
      + '<small>Hình mô phỏng theo vị trí ghế, không phải số đo thật của phòng</small></div>';
    document.body.appendChild(dlg);
    const cv = dlg.querySelector('canvas'), act = { close: () => dlg.close(), screen: () => go(false), whole: () => go(!whole), in: () => zoomBy(0.8), out: () => zoomBy(1.25) };
    dlg.addEventListener('click', (e) => { const b = e.target.closest('[data-s3]'); if (b) act[b.dataset.s3](); else if (e.target === dlg) dlg.close(); });
    // Kéo để nhìn quanh, hai ngón hoặc con lăn để phóng to
    const on = new Map(); let gap = 0;
    const spread = () => { const [a, b] = [...on.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    cv.addEventListener('pointerdown', (e) => { try { cv.setPointerCapture(e.pointerId); } catch (err) { /* con trỏ đã nhả */ } on.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (on.size === 2) gap = spread(); dlg.classList.add('used'); });
    cv.addEventListener('pointermove', (e) => {
      const p = on.get(e.pointerId); if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (on.size === 2) { const g = spread(); if (gap && g) zoomBy(gap / g); gap = g; return; }
      const k = view.fov / cv.clientHeight; turn(dx * k, dy * k);
    });
    for (const t of ['pointerup', 'pointercancel']) cv.addEventListener(t, (e) => on.delete(e.pointerId));
    cv.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(Math.exp(clamp(e.deltaY, -100, 100) * 0.0015)); }, { passive: false });
    cv.addEventListener('keydown', (e) => {
      const k = { ArrowLeft: [0.12, 0], ArrowRight: [-0.12, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
      if (k) { e.preventDefault(); turn(k[0], k[1]); } else if (e.key === '+' || e.key === '=') zoomBy(0.8); else if (e.key === '-') zoomBy(1.25);
    });
    cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gl = null; dlg.close(); dlg.remove(); dlg = null; });   // máy thu hồi bộ nhớ hình: lần bấm sau dựng lại
    new ResizeObserver(draw).observe(cv);
    return init(cv);
  }

  // opt: { id, room, stateOf(id), text, poster, title }. Trả về false nếu máy không có WebGL
  window.openSeat3D = async function (opt) {
    if (!dlg && !make()) { dlg.remove(); dlg = null; return false; }
    room = opt.room; seat = room.seats.find((x) => x.id === opt.id);
    if (!seat) return false;
    const s = room.screen, front = room.rows[0];
    seatView = lookAt(seat.x, seat.y + room.eye, seat.z, s.x, s.y, s.z);
    seatView.wide = lookAt(room.X * 0.72 * (seat.x > 0 ? -1 : 1), room.top - 0.5, room.back - 0.5, 0, front.y + 0.6, front.z + 1);
    scene = build(room, opt.stateOf, opt.id);
    gl.bufferData(gl.ARRAY_BUFFER, scene.data, gl.STATIC_DRAW);
    gl.uniform3f(U.s, s.x, s.y, s.z); gl.uniform2f(U.z, s.w, s.h);
    dlg.querySelector('#s3-title').textContent = 'Góc nhìn 3D từ ghế ' + opt.id;
    dlg.querySelector('#s3-text').textContent = opt.text;
    dlg.classList.remove('used');
    const mine = gl;
    const blank = document.createElement('canvas'); blank.width = blank.height = 2; blank.getContext('2d').fillRect(0, 0, 2, 2); setPicture(blank);
    view = null; dlg.showModal(); go(false);
    dlg.querySelector('canvas').focus({ preventScroll: true });
    const pic = await picture(opt.poster, opt.title);
    if (gl === mine && gl) { setPicture(pic); draw(); }
    return true;
  };
})();
