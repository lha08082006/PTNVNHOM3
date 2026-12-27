// js/seat-3d.js - góc nhìn 3D từ ghế trong seats.html: ảnh tĩnh cho khung nhỏ (seatShot3D) và phòng chiếu để đi lại (openSeat3D).
// Dựng phòng chiếu bằng WebGL thuần (không thư viện) từ sơ đồ ghế của suất: roomSpace() trong js/seats.js.
// Kích thước là mô phỏng theo hàng và cột, không phải số đo thật của phòng.
(function () {
  const css = (name) => {   // màu lấy từ biến màu của web, đổi giao diện thì phòng 3D đổi theo
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim().replace('#', '');
    const h = v.length === 3 ? v.replace(/./g, '$&$&') : v;
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  };
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // Loại bề mặt, ghi ở c.a
  const MATTE = 0, LIT = 1, SCREEN = 2, FABRIC = 3, FLOOR = 4, HOUSE = 5, GLOW = 6, SHADE = 7, WASH = 8, HALO = 9;
  // o: vị trí ghế, k: màu ghế, w: độ sáng thêm khi rê chuột (vật cố định: 0, trắng, 0)
  const VS = 'attribute vec3 p;attribute vec3 n;attribute vec4 c;attribute vec2 a;uniform mat4 m;uniform vec3 o;varying vec3 vp;varying vec3 vn;varying vec4 vc;varying vec2 va;void main(){vp=p+o;vn=n;vc=c;va=a;gl_Position=m*vec4(vp,1.);}';
  const FS = ['#ifdef GL_FRAGMENT_PRECISION_HIGH', 'precision highp float;', '#else', 'precision mediump float;', '#endif', `
varying vec3 vp;varying vec3 vn;varying vec4 vc;varying vec2 va;
uniform vec3 s;uniform vec2 z;uniform vec3 l[3];uniform vec3 e;uniform vec3 k;uniform float w;uniform float h;uniform sampler2D t;
void main(){
  float m=vc.a;vec3 n=normalize(vn);vec3 V=normalize(e-vp);vec3 R=reflect(-V,n);
  bool scr=m>1.5&&m<2.5;
  // Bóng của màn hình trên sàn và nhựa bóng: dò theo tia phản xạ, lấy ảnh đã làm mờ
  float far=(s.z-vp.z)/min(R.z,-.02);vec3 hit=vp+R*far;
  vec2 ru=vec2((hit.x-s.x)/z.x+.5,.5-(hit.y-s.y)/z.y);
  vec3 tx=texture2D(t,scr?va:clamp(ru,.02,.98),scr?-.5:6.8).rgb;
  if(scr){vec2 q=abs(va-.5)*2.;float v=1.-.22*pow(max(q.x,q.y),6.);gl_FragColor=vec4(tx*v*mix(1.06,.8,h),1.);return;}
  if(m>8.5){float r=length(va);float f=max(1.-r,0.);gl_FragColor=vec4(l[1]*f*f*.34*mix(1.,.35,h),0.);return;}
  if(m>7.5){float f=max(1.-va.y,0.);f*=f*smoothstep(1.,.1,abs(va.x)/(.22+va.y*.72));gl_FragColor=vec4(vc.rgb*f*mix(.5,1.05,h),0.);return;}
  if(m>6.5){float r=max(1.-dot(va,va),0.);gl_FragColor=vec4(0.,0.,0.,r*vc.r);return;}
  if(m>5.5){float r=max(1.-dot(va,va),0.);gl_FragColor=vec4(vc.rgb*r*r,0.);return;}
  if(m>4.5){gl_FragColor=vec4(vc.rgb*mix(.1,1.,h),1.);return;}
  if(m>.5&&m<1.5){gl_FragColor=vec4(vc.rgb,1.);return;}
  vec3 base=m>2.5&&m<3.5?vc.rgb*k:vc.rgb;
  // Màn hình là nguồn sáng rộng: ba điểm trái, giữa, phải, mỗi điểm mang màu phần ảnh của nó
  vec3 I=vec3(0.);
  for(int i=0;i<3;i++){vec3 d=vec3(s.x+(float(i)-1.)*z.x*.33,s.y,s.z)-vp;float r=length(d);d/=r;
    I+=l[i]*max(dot(n,d)*.86+.14,0.)*(.3+.7*max(-d.z,0.))/(1.+r*r*.016);}
  float edge=pow(1.-max(dot(n,V),0.),3.);
  vec3 amb=mix(vec3(.12,.145,.2),vec3(.8,.73,.64),h)*(.72+.28*n.y);
  vec3 col=base*(amb+I*.95);
  float in1=smoothstep(.02,.4,ru.x)*smoothstep(.98,.6,ru.x)*smoothstep(.02,.4,ru.y)*smoothstep(.98,.6,ru.y)*step(R.z,-.02);
  float g=m>3.5?.3:m>2.5?.05:.07;
  col+=tx*in1*(g+edge*.3)*length(vc.rgb)*mix(1.,.4,h);
  col+=l[1]*edge*.1*length(vc.rgb)*smoothstep(-.2,.7,n.y);
  col+=base*w+vec3(w*.06);
  col=1.-exp(-col*1.5);
  float q=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
  gl_FragColor=vec4(col+(q-.5)/160.,1.);
}`].join('\n');

  // ---- Khối hình: mỗi đỉnh 12 số (vị trí, pháp tuyến, màu và loại, toạ độ trên mặt) ----
  function mesh() {
    const v = [];
    const put = (p, n, k, u) => v.push(p[0], p[1], p[2], n[0], n[1], n[2], k[0], k[1], k[2], k[3] || 0, u ? u[0] : 0, u ? u[1] : 0);
    // Mặt tam giác luôn quay theo pháp tuyến, để bỏ được mặt sau
    const tri = (P, N, k, u) => {
      const [a, b, c] = P, n = N[0].length ? N : [N, N, N], x = b.map((q, i) => q - a[i]), y = c.map((q, i) => q - a[i]);
      const f = (x[1] * y[2] - x[2] * y[1]) * n[0][0] + (x[2] * y[0] - x[0] * y[2]) * n[0][1] + (x[0] * y[1] - x[1] * y[0]) * n[0][2];
      for (const i of f < 0 ? [0, 2, 1] : [0, 1, 2]) put(P[i], n[i], k, u && u[i]);
    };
    const quad = (a, b, c, d, n, k, u) => { const m = n[0].length ? n : [n, n, n, n]; tri([a, b, c], [m[0], m[1], m[2]], k, u && [u[0], u[1], u[2]]); tri([a, c, d], [m[0], m[2], m[3]], k, u && [u[0], u[2], u[3]]); };
    const box = (x0, x1, y0, y1, z0, z1, k) => {
      quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], k);
      quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], k);
      quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], k);
      quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], k);
      quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], k);
      quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], k);
    };
    // Khối bo tròn mọi cạnh. tint(y): màu theo độ cao (chỗ thấp tối dần), lean: ngả ra sau theo độ cao
    const soft = (x0, x1, y0, y1, z0, z1, r, tint, lean) => {
      const lo = [x0, y0, z0], hi = [x1, y1, z1], len = lean || 0;
      const cut = (i) => [0, r * 0.3, r, hi[i] - lo[i] - r, hi[i] - lo[i] - r * 0.3, hi[i] - lo[i]].map((q) => lo[i] + q);
      const at = (p) => {
        const q = p.map((c, i) => clamp(c, lo[i] + r, hi[i] - r)), d = p.map((c, i) => c - q[i]), g = Math.hypot(...d) || 1, n = d.map((c) => c / g);
        const o = q.map((c, i) => c + n[i] * r);
        o[2] += len * (o[1] - y0);
        return [o, n];
      };
      for (let ax = 0; ax < 3; ax++) for (const side of [lo[ax], hi[ax]]) {
        const a = (ax + 1) % 3, b = (ax + 2) % 3, A = cut(a), B = cut(b);
        for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
          const c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([m, n]) => { const p = []; p[ax] = side; p[a] = A[m]; p[b] = B[n]; return at(p); });
          quad(...c.map((q) => q[0]), c.map((q) => q[1]), tint((c[0][0][1] + c[2][0][1]) / 2));
        }
      }
    };
    // Vệt sáng, bóng đổ: tấm phẳng tan dần ra mép
    const spot = (a, b, c, d, n, k) => quad(a, b, c, d, n, k, [[-1, -1], [1, -1], [1, 1], [-1, 1]]);
    return { v, quad, box, soft, spot, size: () => v.length / 12 };
  }

  // Một ghế mẫu mỗi loại, vẽ lại ở từng vị trí. Lưng ghế để riêng: ghế đang ngồi thì không vẽ lưng
  function chair(M, w, pair) {
    const h = w / 2 - 0.045, ink = css('--beta-ink'), out = {}, from = () => M.size();
    const cloth = (lo, hi) => (y) => { const q = clamp((y - lo) / (hi - lo), 0, 1); const g = 0.42 + 0.58 * q; return [g, g, g, FABRIC]; };
    const hard = () => [...mix(ink, [0.3, 0.34, 0.4], 0.35), MATTE];
    out.a = from();
    const halves = pair ? [[-h + 0.05, -0.005], [0.005, h - 0.05]] : [[-h + 0.05, h - 0.05]];
    for (const [x0, x1] of halves) M.soft(x0, x1, 0.33, 0.5, -0.36, 0.22, 0.06, cloth(0.2, 0.5));
    M.box(-h + 0.12, h - 0.12, 0, 0.34, -0.12, 0.16, hard());
    for (const q of [-1, 1]) {
      M.soft(q * h - 0.045, q * h + 0.045, 0.14, 0.65, -0.32, 0.26, 0.035, hard);
      M.soft(q * h - 0.05, q * h + 0.05, 0.63, 0.69, -0.34, 0.2, 0.025, cloth(0.2, 0.9));
      // Hốc để ly ở đầu tay vịn
      const y = 0.692, R = 0.036;
      for (let i = 0; i < 8; i++) { const a = i / 8 * 6.2832, b = (i + 1) / 8 * 6.2832; M.quad([q * h, y, -0.25], [q * h + Math.cos(a) * R, y, -0.25 + Math.sin(a) * R], [q * h + Math.cos(b) * R, y, -0.25 + Math.sin(b) * R], [q * h, y, -0.25], [0, 1, 0], [0.01, 0.015, 0.025, MATTE]); }
    }
    out.b = from();
    for (const [x0, x1] of halves) {
      M.soft(x0, x1, 0.4, 0.96, 0.15, 0.3, 0.06, cloth(0.25, 0.95), 0.16);
      const c = (x1 - x0) * 0.1;
      M.soft(x0 + c, x1 - c, 0.9, 1.14, 0.2, 0.36, 0.065, cloth(0.25, 0.95), 0.1);
    }
    M.soft(-h + 0.07, h - 0.07, 0.36, 0.86, 0.29, 0.33, 0.018, hard, 0.16);
    out.c = from();
    M.spot([-h - 0.16, 0.012, -0.5], [h + 0.16, 0.012, -0.5], [h + 0.16, 0.012, 0.46], [-h - 0.16, 0.012, 0.46], [0, 1, 0], [0.72, 0, 0, SHADE]);
    out.d = from();
    return out;
  }

  function build(room) {
    const M = mesh(), navy = css('--beta-navy'), dark = css('--beta-navy-dark'), ink = css('--beta-ink'), line = css('--beta-blue-line');
    const orange = css('--beta-orange'), gold = css('--beta-gold'), blue = css('--beta-blue-line');
    const { X, back: zb, top, screen: s } = room, black = [0.008, 0.012, 0.02];
    const wall = mix(ink, navy, 0.16), panel = mix(mix(ink, navy, 0.34), [0.3, 0.32, 0.36], 0.12), trim = mix(ink, dark, 0.35), carpet = mix(mix(ink, navy, 0.14), [0.2, 0.2, 0.24], 0.15), rise = mix(ink, dark, 0.2);
    const groups = [], blends = [];
    // Mỗi mảng tường là một nhóm: nhìn từ ngoài vào thì bỏ mảng che mắt
    const group = (name, solid, light) => { let a = M.size(); solid(); groups.push({ name, a, n: M.size() - a }); a = M.size(); if (light) light(); blends.push({ name, a, n: M.size() - a }); };
    const stage = Math.max(0.35, s.y - s.h / 2 - 0.55), hw = s.w / 2, hh = s.h / 2;

    group('core', () => {
      M.quad([-X, 0, 0], [X, 0, 0], [X, 0, zb], [-X, 0, zb], [0, 1, 0], [...carpet, FLOOR]);
      // Bục dưới màn hình, viền đèn
      M.box(-X, X, 0, stage, 0, 0.95, trim);
      M.box(-X + 0.1, X - 0.1, stage - 0.05, stage - 0.02, 0.95, 0.965, [...mix(orange, gold, 0.3), LIT]);
      room.rows.forEach((r, i) => {
        const z0 = r.z - 0.72, z1 = i === room.rows.length - 1 ? zb : r.z + 0.44;
        if (r.y > 0) { M.quad([-X, r.y, z0], [X, r.y, z0], [X, r.y, z1], [-X, r.y, z1], [0, 1, 0], [...carpet, FLOOR]); M.quad([-X, 0, z0], [X, 0, z0], [X, r.y, z0], [-X, r.y, z0], [0, 0, -1], rise); }
        for (const g of [-X + 0.5, ...r.aisles, X - 0.5]) M.box(g - 0.32, g + 0.32, r.y + 0.004, r.y + 0.018, z0, z0 + 0.035, [...mix(orange, gold, 0.35), LIT]);
      });
    }, () => {
      M.spot([-X, 0.01, 0.2], [X, 0.01, 0.2], [X, 0.01, 2.6], [-X, 0.01, 2.6], [0, 1, 0], [...mix(orange, gold, 0.3).map((c) => c * 0.22), GLOW]);
      room.rows.forEach((r) => { for (const g of [-X + 0.5, ...r.aisles, X - 0.5]) M.spot([g - 0.62, r.y + 0.022, r.z - 0.98], [g + 0.62, r.y + 0.022, r.z - 0.98], [g + 0.62, r.y + 0.022, r.z - 0.42], [g - 0.62, r.y + 0.022, r.z - 0.42], [0, 1, 0], [...orange.map((c) => c * 0.3), GLOW]); });
    });

    group('front', () => {
      M.quad([-X, 0, 0], [X, 0, 0], [X, top, 0], [-X, top, 0], [0, 0, 1], mix(ink, dark, 0.3));
      // Màn hình hơi cong, viền đen; hai bên là rèm nhung gấp nếp
      const N = 24, zAt = (x) => s.z + 0.32 * (x / hw) ** 2;
      const strip = (x, w, y0, y1, dz, k, uv) => { for (let i = 0; i < N; i++) { const a = -1 + 2 * i / N, b = -1 + 2 * (i + 1) / N; M.quad([x + a * w, y0, zAt(a * hw) + dz], [x + b * w, y0, zAt(b * hw) + dz], [x + b * w, y1, zAt(b * hw) + dz], [x + a * w, y1, zAt(a * hw) + dz], [0, 0, 1], k, uv && [[i / N, 1], [(i + 1) / N, 1], [(i + 1) / N, 0], [i / N, 0]]); } };
      strip(s.x, hw + 0.14, s.y - hh - 0.14, s.y + hh + 0.14, -0.03, black);
      strip(s.x, hw, s.y - hh, s.y + hh, 0, [1, 1, 1, SCREEN], true);
      const velvet = mix(ink, navy, 0.62), pleats = (x0, x1) => {
        const n = Math.max(12, Math.round((x1 - x0) * 26)), f = (x) => 0.5 + 0.09 * Math.sin(x * 21), g = (x) => { const d = 0.09 * 21 * Math.cos(x * 21), q = Math.hypot(d, 1); return [-d / q, 0, 1 / q]; };
        for (let i = 0; i < n; i++) { const a = x0 + (x1 - x0) * i / n, b = x0 + (x1 - x0) * (i + 1) / n; M.quad([a, stage, f(a)], [b, stage, f(b)], [b, top - 0.1, f(b)], [a, top - 0.1, f(a)], [g(a), g(b), g(b), g(a)], velvet); }
      };
      pleats(-X, -hw - 0.02); pleats(hw + 0.02, X);
      M.box(-X, X, s.y + hh + 0.16, top, 0.3, 0.72, trim);
    }, () => {
      const g = 1.9;
      M.spot([s.x - hw - g, s.y - hh - g, 0.74], [s.x + hw + g, s.y - hh - g, 0.74], [s.x + hw + g, s.y + hh + g, 0.74], [s.x - hw - g, s.y + hh + g, 0.74], [0, 0, 1], [1, 1, 1, HALO]);
    });

    for (const q of [-1, 1]) group(q < 0 ? 'left' : 'right', () => {
      const x = q * X, n = [-q, 0, 0];
      M.quad([x, 0, 0], [x, 0, zb], [x, top, zb], [x, top, 0], n, wall);
      for (let z = 1.6; z < zb - 1.4; z += 2.5) {
        const y = room.floorAt(z + 1), y0 = y + 0.95, y1 = Math.min(top - 0.45, y0 + 3.1), a = q < 0 ? x : x - 0.1, b = a + 0.1;
        // Tấm tiêu âm chia ba nan dọc
        for (let i = 0; i < 3; i++) M.soft(a - 0.03, b, y0, y1, z + i * 0.66, z + i * 0.66 + 0.62, 0.03, () => mix(panel, wall, i % 2 * 0.25));
        const c = q < 0 ? x + 0.1 : x - 0.2, ly = y0 + (y1 - y0) * 0.5;
        M.box(c, c + 0.1, ly - 0.16, ly + 0.16, z + 0.92, z + 1.04, [0.02, 0.03, 0.05]);
        M.box(c + 0.01, c + 0.09, ly + 0.155, ly + 0.17, z + 0.93, z + 1.03, [...mix(gold, [1, 1, 1], 0.4), LIT]);
        M.box(c + 0.01, c + 0.09, ly - 0.17, ly - 0.155, z + 0.93, z + 1.03, [...mix(gold, [1, 1, 1], 0.4), LIT]);
        // Loa vách
        if (y1 + 0.42 < top) M.box(q < 0 ? x : x - 0.22, q < 0 ? x + 0.22 : x, y1 + 0.06, y1 + 0.38, z + 2.02, z + 2.26, black);
      }
    }, () => {
      const x = q * (X - 0.138), n = [-q, 0, 0], warm = [...mix(gold, orange, 0.25).map((c) => c * 0.85), WASH];
      for (let z = 1.6; z < zb - 1.4; z += 2.5) {
        const y0 = room.floorAt(z + 1) + 0.95, y1 = Math.min(top - 0.45, y0 + 3.1), ly = (y0 + y1) / 2, c = z + 0.98;
        for (const d of [1, -1]) { const e = d > 0 ? y1 : y0; M.quad([x, ly + d * 0.16, c - 0.96], [x, ly + d * 0.16, c + 0.96], [x, e, c + 0.96], [x, e, c - 0.96], n, warm, [[-1, 0], [1, 0], [1, 1], [-1, 1]]); }
      }
    });

    group('rear', () => {
      const y = room.floorAt(zb);
      M.quad([-X, 0, zb], [X, 0, zb], [X, top, zb], [-X, top, zb], [0, 0, -1], wall);
      M.box(-X, X, y + 0.9, y + 0.96, zb - 0.05, zb, panel);
      // Cửa sổ phòng máy chiếu
      M.box(-0.55, 0.55, top - 1.02, top - 0.52, zb - 0.06, zb, black);
      M.box(-0.09, 0.09, top - 0.86, top - 0.68, zb - 0.09, zb - 0.06, [0.86, 0.93, 1, LIT]);
    }, () => M.spot([-0.8, top - 1.57, zb - 0.1], [0.8, top - 1.57, zb - 0.1], [0.8, top + 0.03, zb - 0.1], [-0.8, top + 0.03, zb - 0.1], [0, 0, -1], [0.5, 0.6, 0.75, GLOW]));

    const lamps = [];
    for (let z = 2.6; z < zb - 1; z += 2.6) for (const x of [-X * 0.52, 0, X * 0.52]) lamps.push([x, z]);
    group('top', () => {
      M.quad([-X, top, 0], [X, top, 0], [X, top, zb], [-X, top, zb], [0, -1, 0], mix(ink, dark, 0.3));
      // Trần giật cấp, hắt sáng ở mép
      M.box(-X * 0.8, X * 0.8, top - 0.16, top - 0.06, 1.5, zb - 0.6, mix(ink, dark, 0.55));
      for (const [x, z] of lamps) for (let i = 0; i < 12; i++) { const a = i / 12 * 6.2832, b = (i + 1) / 12 * 6.2832, y = top - 0.165, r = 0.1; M.quad([x, y, z], [x + Math.cos(a) * r, y, z + Math.sin(a) * r], [x + Math.cos(b) * r, y, z + Math.sin(b) * r], [x, y, z], [0, -1, 0], [...mix(gold, [1, 1, 1], 0.55), HOUSE]); }
    }, () => {
      for (const q of [-1, 1]) M.spot([q * X * 0.62, top - 0.012, 0.8], [q * X, top - 0.012, 0.8], [q * X, top - 0.012, zb], [q * X * 0.62, top - 0.012, zb], [0, -1, 0], [...mix(gold, orange, 0.3).map((c) => c * 0.26), GLOW]);
    });

    const parts = { one: chair(M, room.seats.find((x) => x.type !== 'sweetbox')?.w || 0.72, false), two: chair(M, room.seats.find((x) => x.type === 'sweetbox')?.w || 1.54, true) };
    return { data: new Float32Array(M.v), groups, blends, parts, tone: { orange, pink: css('--seat-double'), vip: mix(navy, blue, 0.18), std: mix(blue, navy, 0.22), taken: mix(ink, blue, 0.2) } };
  }
  function seatTone(e) {
    const T = scene.tone, st = opt.stateOf(e.id);
    return st === 'mine' ? T.orange : st === 'taken' ? T.taken : e.type === 'sweetbox' ? T.pink : e.type === 'vip' ? T.vip : T.std;
  }

  // ---- Ma trận ----
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const camera = (v, aspect) => {
    const f = 1 / Math.tan(v.fov / 2), near = 0.08, far = 120;
    const P = [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
    const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
    const R = [cy, sy * sp, sy * cp, 0, 0, cp, -sp, 0, -sy, cy * sp, cy * cp, 0, 0, 0, 0, 1];
    return mul(P, mul(R, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -v.x, -v.y, -v.z, 1]));
  };
  const lookAt = (x, y, z, tx, ty, tz) => ({ x, y, z, yaw: Math.atan2(x - tx, z - tz), pitch: Math.atan2(ty - y, Math.hypot(tx - x, tz - z)) });

  // ---- Ảnh trên màn hình: poster tràn nửa phải, tan dần vào nền là chính poster làm mờ ----
  function picture(src, title) {
    const W = 1024, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'), rgb = (n, a) => 'rgba(' + css(n).map((v) => Math.round(v * 255)).join(',') + ',' + (a == null ? 1 : a) + ')';
    g.fillStyle = rgb('--beta-navy'); g.fillRect(0, 0, W, H);
    const name = (x, w) => {
      g.fillStyle = rgb('--white'); g.textBaseline = 'middle';
      let size = 82, lines;
      const font = getComputedStyle(document.documentElement).getPropertyValue('--font-display');
      do {
        g.font = '800 ' + size + 'px ' + font; lines = [''];
        for (const t of title.split(' ')) { const s = (lines[lines.length - 1] + ' ' + t).trim(); if (g.measureText(s).width > w && lines[lines.length - 1]) lines.push(t); else lines[lines.length - 1] = s; }
        size -= 6;
      } while ((lines.length > 3 || lines.some((t) => g.measureText(t).width > w)) && size > 26);
      g.shadowColor = rgb('--beta-ink', 0.8); g.shadowBlur = 18;
      lines.forEach((t, i) => g.fillText(t, x, H / 2 + (i - (lines.length - 1) / 2) * (size + 6) * 1.2));
      g.shadowBlur = 0;
    };
    return new Promise((done) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => {
        const k = W / im.width;
        g.filter = 'blur(22px) brightness(0.6) saturate(1.35)';
        g.drawImage(im, -40, H / 2 - im.height * k * 0.36, W + 80, im.height * k);
        g.filter = 'none';
        if (!('filter' in g)) { g.fillStyle = rgb('--beta-ink', 0.55); g.fillRect(0, 0, W, H); }
        const w = 560, art = document.createElement('canvas'); art.width = w; art.height = H;
        const a = art.getContext('2d'), q = w / im.width, fade = a.createLinearGradient(0, 0, w, 0);
        a.drawImage(im, 0, Math.min(0, -(im.height * q - H) * 0.36), w, im.height * q);
        fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(0.4, 'rgba(0,0,0,1)');
        a.globalCompositeOperation = 'destination-in'; a.fillStyle = fade; a.fillRect(0, 0, w, H);
        g.drawImage(art, W - w, 0);
        name(64, 470);
        done(c);
      };
      im.onerror = () => { name(80, 860); done(c); };
      im.src = src;
    });
  }

  // want: góc nhìn đích khi kéo; fly: chuyến bay đang chạy từ chỗ này sang chỗ khác
  let dlg, gl, U, scene, room, opt, seat, view, want, fly = null, zoom = 1, raf = 0, whole = false, last = 0;
  let orbit, house = 1, houseTo = 1, hover = null, slip = null, seatView, V;
  const HOME_FOV = 0.98, calm = matchMedia('(prefers-reduced-motion: reduce)'), KEYS = ['x', 'y', 'z', 'yaw', 'pitch', 'fov'];
  const $ = (q) => dlg.querySelector(q);

  function init(canvas) {
    gl = canvas.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'low-power' });
    if (!gl) return false;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { gl = null; return false; }
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    [['p', 3, 0], ['n', 3, 12], ['c', 4, 24], ['a', 2, 40]].forEach(([n, size, off]) => { const a = gl.getAttribLocation(pr, n); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, 48, off); });
    U = {}; for (const n of ['m', 's', 'z', 'l', 'e', 'o', 'k', 'w', 'h']) U[n] = gl.getUniformLocation(pr, n);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]].forEach(([k, v]) => gl.texParameteri(gl.TEXTURE_2D, k, v));
    const an = gl.getExtension('EXT_texture_filter_anisotropic');   // nhìn chéo từ ghế ngoài cùng ảnh vẫn nét
    if (an) gl.texParameteri(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    return true;
  }
  function setPicture(c) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
    // Ánh sáng hắt ra phòng: màu trung bình ba phần trái, giữa, phải của ảnh trên màn hình
    const t = document.createElement('canvas'); t.width = 3; t.height = 1;
    const g = t.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, 3, 1);
    const d = g.getImageData(0, 0, 3, 1).data, out = [];
    for (let i = 0; i < 3; i++) { const p = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]], top = Math.max(...p, 60); out.push(...mix(p.map((q) => q / top), [0.86, 0.93, 1], 0.45).map((q) => q * 0.62)); }
    gl.uniform3fv(U.l, out);
  }

  // Chỉ vẽ khi có thay đổi: đứng yên thì không tốn pin
  const draw = () => { if (!raf) raf = requestAnimationFrame(frame); };
  const ease = (t) => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
  function frame(now) {
    raf = 0;
    if (!dlg || !dlg.open || !gl) return;
    const c = gl.canvas, dpr = Math.min(2, devicePixelRatio || 1), w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (!w || !h) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const gap = (now - last) / 1000 || 0.016, dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    let moving = false;
    if (fly) {
      fly.t = calm.matches ? 1 : Math.min(1, fly.t + Math.min(0.12, gap) / fly.long);
      const t = ease(fly.t);
      for (const n of KEYS) view[n] = fly.from[n] + (want[n] - fly.from[n]) * t;
      view.y += Math.sin(Math.PI * t) * fly.lift;
      if (fly.t >= 1) fly = null;
      moving = true;
    } else {
      if (slip) { turn(slip.x * dt, slip.y * dt); const q = Math.exp(-dt * 4.5); slip.x *= q; slip.y *= q; if (Math.hypot(slip.x, slip.y) < 0.02) slip = null; }
      const k = calm.matches ? 1 : 1 - Math.exp(-dt * 14);
      for (const n of KEYS) { const d = want[n] - view[n]; if (Math.abs(d) < 0.0005) view[n] = want[n]; else { view[n] += d * k; moving = true; } }
    }
    const lit = Math.max(houseTo, whole ? 0.6 : 0);   // xem cả phòng thì đèn sáng vừa đủ để thấy ghế
    if (house !== lit) { house += (lit - house) * (calm.matches ? 1 : 1 - Math.exp(-dt * 2.2)); if (Math.abs(house - lit) < 0.004) house = lit; moving = true; }
    // Khung dọc (điện thoại): nới góc nhìn dọc để thấy cùng bề ngang
    const asp = w / h, fov = asp < 1.4 ? 2 * Math.atan(Math.tan(view.fov / 2) * Math.min(1.75, 1.4 / asp)) : view.fov;
    V = { m: camera({ ...view, fov }, asp), asp, fov };
    paint(w, h);
    guide();
    if (moving || slip) draw();
  }
  function paint(w, h) {
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.012, 0.06, 0.11, 1); gl.depthMask(true); gl.disable(gl.BLEND); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(U.m, false, V.m); gl.uniform3f(U.e, view.x, view.y, view.z); gl.uniform1f(U.h, house);
    const still = () => { gl.uniform3f(U.o, 0, 0, 0); gl.uniform3f(U.k, 1, 1, 1); gl.uniform1f(U.w, 0); };
    const gone = { left: view.x < -room.X, right: view.x > room.X, top: view.y > room.top, rear: view.z > room.back, front: view.z < 0 };
    const run = (list) => { for (const g of list) if (!gone[g.name]) gl.drawArrays(gl.TRIANGLES, g.a, g.n); };
    const near = Math.hypot(view.x - seat.x, view.y - seat.y - room.eye, view.z - seat.z) < 0.6;
    still(); run(scene.groups);
    for (const e of room.seats) {
      const p = scene.parts[e.type === 'sweetbox' ? 'two' : 'one'];
      gl.uniform3f(U.o, e.x, e.y, e.z); gl.uniform3fv(U.k, seatTone(e)); gl.uniform1f(U.w, e === hover ? 0.55 : e === seat && whole ? 0.35 : 0);
      gl.drawArrays(gl.TRIANGLES, p.a, (e === seat && near ? p.b : p.c) - p.a);
    }
    gl.enable(gl.BLEND); gl.depthMask(false);
    for (const e of room.seats) { const p = scene.parts[e.type === 'sweetbox' ? 'two' : 'one']; gl.uniform3f(U.o, e.x, e.y, e.z); gl.drawArrays(gl.TRIANGLES, p.c, p.d - p.c); }
    still(); run(scene.blends);
  }

  // ---- Chỉ vào ghế: bắn tia từ mắt qua điểm trên khung, lấy ghế gần nhất ----
  function seatAt(cx, cy) {
    if (!V) return null;
    const r = gl.canvas.getBoundingClientRect(), ty = Math.tan(V.fov / 2);
    const a = (((cx - r.left) / r.width) * 2 - 1) * ty * V.asp, b = (1 - ((cy - r.top) / r.height) * 2) * ty;
    const sy = Math.sin(view.yaw), co = Math.cos(view.yaw), sp = Math.sin(view.pitch), cp = Math.cos(view.pitch), q = b * sp - cp;
    const d = [a * co + q * sy, b * cp + sp, -a * sy + q * co], o = [view.x, view.y, view.z];
    let best = null, at = 60;
    for (const e of room.seats) {
      if (e === seat && !whole) continue;
      const lo = [e.x - e.w / 2, e.y, e.z - 0.36], hi = [e.x + e.w / 2, e.y + 1.14, e.z + 0.42];
      let t0 = 0, t1 = at;
      for (let i = 0; i < 3; i++) { const u = (lo[i] - o[i]) / d[i], v = (hi[i] - o[i]) / d[i]; t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v)); }
      if (t0 <= t1 && t0 < at) { at = t0; best = e; }
    }
    return best;
  }
  function point(e) {
    if (e === hover) return;
    hover = e;
    gl.canvas.classList.toggle('on', !!e);
    draw();
  }
  // Nhãn ghế đang chỉ, và mũi nhìn trên sơ đồ nhỏ
  function guide() {
    const tip = $('.s3-tip'), m = V.m;
    if (hover) {
      const p = [hover.x, hover.y + 1.24, hover.z], q = (i) => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i], w = q(3), c = gl.canvas;
      if (tip.dataset.id !== hover.id) { tip.dataset.id = hover.id; const f = opt.info(hover.id); tip.innerHTML = '<b></b><span></span><span></span>'; [hover.id, f.type, f.note].forEach((x, i) => { tip.children[i].textContent = x; }); }
      tip.hidden = w <= 0;
      const half = tip.offsetWidth / 2 + 8;
      tip.style.transform = 'translate(' + clamp((q(0) / w + 1) / 2 * c.clientWidth, half, c.clientWidth - half).toFixed(1) + 'px,' + Math.max(48, (1 - q(1) / w) / 2 * c.clientHeight).toFixed(1) + 'px) translate(-50%,-100%)';
    } else { tip.hidden = true; tip.dataset.id = ''; }
    const eye = $('.s3-eye');
    eye.style.display = whole ? 'none' : '';
    eye.setAttribute('transform', 'translate(' + clamp(view.x, -room.X, room.X).toFixed(2) + ' ' + clamp(view.z, 0, room.back).toFixed(2) + ') rotate(' + (-view.yaw * 57.2958).toFixed(1) + ')');
  }
  function plan() {
    const X = room.X, s = room.screen, tone = (e) => 'rgb(' + seatTone(e).map((v) => Math.round(clamp(v * 1.15 + 0.06, 0, 1) * 255)).join(',') + ')';
    const map = $('.s3-map');
    map.setAttribute('viewBox', [-X, -0.3, X * 2, room.back + 0.3].join(' '));
    map.innerHTML = '<rect class="s3-scr" x="' + (-s.w / 2) + '" y="0" width="' + s.w + '" height=".32" rx=".1"/>'
      + room.seats.map((e) => '<rect' + (e === seat ? ' class="at"' : '') + ' x="' + (e.x - e.w / 2 + 0.05).toFixed(2) + '" y="' + (e.z - 0.4).toFixed(2) + '" width="' + (e.w - 0.1).toFixed(2) + '" height=".8" rx=".16" fill="' + tone(e) + '"/>').join('')
      + '<g class="s3-eye"><path d="M0 0L-1.9 -3.4A3.9 3.9 0 0 1 1.9 -3.4Z"/><circle r=".34"/></g>';
  }

  // Ngồi thử ghế khác: bay sang, đổi tên ghế, chữ mô tả và nút chọn
  function label() {
    const f = opt.info(seat.id), b = $('[data-s3="pick"]'), st = opt.stateOf(seat.id);
    $('#s3-title').textContent = 'Góc nhìn 3D từ ghế ' + seat.id;
    $('#s3-text').textContent = f.text;
    $('#s3-kind').textContent = f.type; $('#s3-note').textContent = f.note;
    b.disabled = st === 'taken';
    b.textContent = st === 'taken' ? 'Ghế đã có người' : st === 'mine' ? 'Bỏ chọn ghế' : 'Chọn ghế này';
    b.classList.toggle('btn-primary', st === 'free');
  }
  function say(text) { const n = $('.s3-say'); n.textContent = text || ''; n.hidden = !text; }
  function sit(e) {
    if (!e) return;
    seat = e; hover = null; say('');
    const s = room.screen;
    // Mắt nhìn vào giữa màn hình; ghế gần màn hình thì không ngửa quá mức một người ngồi thật
    seatView = lookAt(e.x, e.y + room.eye, e.z, s.x, s.y - s.h * 0.08, s.z);
    label(); plan(); go(false);
  }
  const step = (dx, dz) => {   // ghế kế bên theo hướng bấm phím
    let best = null, at = 1e9;
    for (const e of room.seats) { const x = (e.x - seat.x) * (dx || 1), z = (e.z - seat.z) * (dz || 1), main = dx ? x : z, off = Math.abs(dx ? z : x); if (main > 0.1 && (!dx || off < 0.1) && main * 3 + off < at) { at = main * 3 + off; best = e; } }
    return best;
  };

  function turn(dx, dy) {
    if (fly) { fly = null; want = { ...view, fov: want.fov }; }
    if (whole) { orbit.a = clamp(orbit.a + dx, -1.25, 1.25); orbit.b = clamp(orbit.b - dy, 0.24, 1.3); round(); } else { want.yaw += dx; want.pitch = clamp(want.pitch + dy, -1.15, 1.15); }
    draw();
  }
  function zoomBy(k) {
    zoom = clamp(zoom * k, whole ? 0.5 : 0.45, whole ? 1.4 : 1.25);
    if (whole) round(); else want.fov = HOME_FOV * zoom;
    draw();
  }
  // Nhìn cả phòng từ ngoài: đứng sau và trên cao, quay quanh giữa khu ghế
  function round() {
    const tall = gl.canvas.clientWidth / gl.canvas.clientHeight, far = room.back * 1.12 * zoom * (tall < 0.9 ? 1.12 : 1), ty = room.top * 0.3, tz = room.back * 0.47;
    const p = lookAt(Math.sin(orbit.a) * Math.cos(orbit.b) * far, ty + Math.sin(orbit.b) * far, tz + Math.cos(orbit.a) * Math.cos(orbit.b) * far, 0, ty, tz);
    want = { ...p, fov: 0.9 };
  }
  function go(toWhole) {
    whole = toWhole; zoom = 1; slip = null;
    if (whole) { orbit = { a: seat.x > 0 ? -0.55 : 0.55, b: 0.72 }; round(); } else want = { ...seatView, fov: HOME_FOV };
    if (view) {
      want.yaw += Math.round((view.yaw - want.yaw) / (2 * Math.PI)) * 2 * Math.PI;   // quay theo đường ngắn nhất
      const d = Math.hypot(want.x - view.x, want.z - view.z);
      fly = { from: { ...view }, t: 0, long: clamp(0.55 + d * 0.07, 0.6, 1.5), lift: whole || view.y > room.top ? 0 : Math.min(0.9, d * 0.14) };
    } else view = { ...want };
    $('[data-s3="whole"]').setAttribute('aria-pressed', String(whole));
    draw();
  }
  function light(on) { houseTo = on ? 1 : 0; const b = $('[data-s3="light"]'); b.setAttribute('aria-pressed', String(!!on)); draw(); }

  function make() {
    dlg = document.createElement('dialog');
    dlg.className = 's3'; dlg.setAttribute('aria-labelledby', 's3-title');
    dlg.innerHTML = '<div class="s3-head"><div aria-live="polite"><h2 id="s3-title"></h2><p><span id="s3-text"></span> <span class="s3-kind"><b id="s3-kind"></b> <span id="s3-note"></span></span></p></div><button type="button" class="s3-close" data-s3="close" aria-label="Đóng"><i class="ph-x" aria-hidden="true"></i></button></div>'
      + '<div class="s3-stage"><canvas tabindex="0" role="img" aria-label="Phòng chiếu 3D. Phím mũi tên để nhìn quanh, giữ Shift và mũi tên để sang ghế khác, dấu cộng và trừ để phóng to, thu nhỏ"></canvas>'
      + '<div class="s3-tip" aria-hidden="true" hidden></div><svg class="s3-map" aria-hidden="true"></svg><p class="s3-say" role="status" hidden></p><p class="s3-hint" aria-hidden="true">Kéo để nhìn quanh, bấm vào ghế khác để ngồi thử</p></div>'
      + '<div class="s3-foot"><button type="button" class="btn" data-s3="pick"></button><button type="button" class="btn" data-s3="screen">Nhìn màn hình</button><button type="button" class="btn" data-s3="whole" aria-pressed="false">Xem cả phòng</button><button type="button" class="btn" data-s3="light" aria-pressed="false">Bật đèn</button>'
      + '<span class="s3-zoom"><button type="button" class="btn" data-s3="out" aria-label="Thu nhỏ">−</button><button type="button" class="btn" data-s3="in" aria-label="Phóng to">+</button></span>'
      + '<small>Hình mô phỏng theo vị trí ghế, không phải số đo thật của phòng</small></div>';
    document.body.appendChild(dlg);
    const cv = $('canvas'), act = {
      close: () => dlg.close(), screen: () => go(false), whole: () => go(!whole), in: () => zoomBy(0.8), out: () => zoomBy(1.25), light: () => light(!houseTo),
      pick: () => { say(opt.pick(seat.id)); label(); plan(); draw(); }
    };
    dlg.addEventListener('click', (e) => { const b = e.target.closest('[data-s3]'); if (b) act[b.dataset.s3](); else if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => { view = null; if (opt.closed) opt.closed(); });
    // Kéo để nhìn quanh, hai ngón hoặc con lăn để phóng to, bấm (không kéo) vào ghế để ngồi thử
    const on = new Map(); let gap = 0, moved = 0, was = null;
    const spread = () => { const [a, b] = [...on.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    cv.addEventListener('pointerdown', (e) => {
      try { cv.setPointerCapture(e.pointerId); } catch (err) { /* con trỏ đã nhả */ }
      on.set(e.pointerId, { x: e.clientX, y: e.clientY }); slip = null; was = null;
      if (on.size === 1) moved = 0; else { gap = spread(); moved = 99; }
    });
    cv.addEventListener('pointermove', (e) => {
      const p = on.get(e.pointerId);
      if (!p) { if (e.pointerType === 'mouse') point(seatAt(e.clientX, e.clientY)); return; }
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
      if (on.size === 2) { const g = spread(); if (gap && g) zoomBy(gap / g); gap = g; return; }
      moved += Math.hypot(dx, dy);
      if (moved < 6) return;
      dlg.classList.add('used'); point(null);
      const k = (whole ? 2.6 : V.fov) / cv.clientHeight * (whole ? -1 : 1), t = e.timeStamp;
      turn(dx * k, dy * k * (whole ? -1 : 1));
      if (was && t > was) { const q = 1000 / (t - was); slip = { x: clamp(dx * k * q, -3, 3), y: clamp(dy * k * q * (whole ? -1 : 1), -2, 2), t }; }
      was = t;
    });
    cv.addEventListener('pointerup', (e) => {
      if (!on.delete(e.pointerId)) return;
      if (slip && (calm.matches || e.timeStamp - slip.t > 60)) slip = null;
      if (moved < 6 && !on.size) { const s = seatAt(e.clientX, e.clientY); if (s) { dlg.classList.add('used'); sit(s); } }
      draw();
    });
    cv.addEventListener('pointercancel', (e) => { on.delete(e.pointerId); slip = null; });
    cv.addEventListener('pointerleave', () => point(null));
    cv.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(Math.exp(clamp(e.deltaY, -100, 100) * 0.0015)); }, { passive: false });
    cv.addEventListener('keydown', (e) => {
      const k = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (k) { e.preventDefault(); if (e.shiftKey) sit(step(-k[0], -k[1])); else turn(k[0] * 0.12, k[1] * 0.1); } else if (e.key === '+' || e.key === '=') zoomBy(0.8); else if (e.key === '-') zoomBy(1.25);
    });
    // Sơ đồ nhỏ: bấm chỗ nào thì sang ghế gần chỗ đó nhất
    $('.s3-map').addEventListener('click', (e) => {
      const svg = e.currentTarget, m = svg.getScreenCTM(); if (!m) return;
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      const near = room.seats.reduce((a, s) => { const d = Math.hypot(Math.max(0, Math.abs(s.x - p.x) - s.w / 2), s.z - p.y); return d < a.d ? { d, s } : a; }, { d: 1.2, s: null });
      sit(near.s);
    });
    cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gl = null; dlg.close(); dlg.remove(); dlg = null; });   // máy thu hồi bộ nhớ hình: lần bấm sau dựng lại
    new ResizeObserver(() => { if (dlg && whole && view) { round(); } draw(); }).observe(cv);
    return init(cv);
  }

  // Dựng phòng một lần cho mỗi suất (o.key); mở lại hay đổi ghế thì dùng lại
  let built = '', shown = '';
  const pics = {};
  const photo = (o) => pics[o.poster + o.title] || (pics[o.poster + o.title] = picture(o.poster, o.title));
  function load(o) {
    if (!dlg) { built = shown = ''; if (!make()) { dlg.remove(); dlg = null; return false; } }
    opt = o;
    if (built !== o.key) {
      room = o.room; scene = build(room); built = o.key;
      gl.bufferData(gl.ARRAY_BUFFER, scene.data, gl.STATIC_DRAW);
      const s = room.screen;
      gl.uniform3f(U.s, s.x, s.y, s.z); gl.uniform2f(U.z, s.w, s.h);
    }
    return true;
  }
  async function hang(o) {
    const mine = gl, pic = await photo(o);
    if (gl !== mine || !gl) return false;
    if (shown !== o.poster + o.title) { setPicture(pic); shown = o.poster + o.title; }
    return true;
  }

  // Chụp một ảnh tĩnh nhìn từ ghế o.id lên o.canvas. Trả về false nếu không chụp được (không có WebGL, phòng 3D đang mở)
  window.seatShot3D = async function (o) {
    if ((dlg && dlg.open) || !load(o) || !await hang(o) || dlg.open) return false;
    const e = room.seats.find((x) => x.id === o.id), s = room.screen, c = gl.canvas, w = o.canvas.width, h = o.canvas.height;
    if (!e) return false;
    opt = o; seat = e; whole = false; hover = null; house = 0.22;
    view = { ...lookAt(e.x, e.y + room.eye, e.z, s.x * 0.8, s.y - s.h * 0.16, s.z), fov: 1.02 - 0.2 * clamp((e.z - room.rows[0].z) / (room.back - room.rows[0].z) * 1.4, 0, 1) };   // ghế xa thì khung hẹp lại, màn hình vẫn đủ to để xem
    c.width = w; c.height = h;
    V = { m: camera(view, w / h), asp: w / h, fov: view.fov };
    paint(w, h);
    o.canvas.getContext('2d').drawImage(c, 0, 0);
    view = null;
    return true;
  };

  // o: { id, key, room, stateOf(id) → mine|free|taken, info(id) → { type, note, text }, pick(id) → câu báo, poster, title, closed() }
  // Trả về false nếu máy không có WebGL
  window.openSeat3D = async function (o) {
    if (!load(o)) return false;
    const e = room.seats.find((x) => x.id === o.id);
    if (!e) return false;
    dlg.classList.remove('used');
    if (shown !== o.poster + o.title) { const blank = document.createElement('canvas'); blank.width = blank.height = 2; blank.getContext('2d').fillRect(0, 0, 2, 2); setPicture(blank); shown = ''; }
    view = null; fly = null; dlg.showModal(); sit(e);
    house = 1; light(false);   // vào chỗ thì đèn phòng tối dần như lúc phim bắt đầu
    $('canvas').focus({ preventScroll: true });
    if (await hang(o)) draw();
    return true;
  };
})();
