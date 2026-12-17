// Liquid image: a WebGL canvas that draws an image (object-fit: cover), smears it where
// the cursor moves (a decaying velocity trail, like propagande.studio), and can melt into
// another image through rippled glass (like lottie-portfolio).
// Returns null when WebGL is missing, so callers keep the plain <img>.
function Liquid(canvas, src, { strength = .09, listen = canvas.parentElement, focus = [.5, .5] } = {}) {
  const gl = canvas.getContext('webgl', { premultipliedAlpha: false, antialias: false });
  if (!gl) return null;

  const vert = `attribute vec2 p; varying vec2 v; void main(){ v = p * .5 + .5; gl_Position = vec4(p, 0, 1); }`;
  // trail: velocity in rg (0.5 = still); it drifts along itself, fades, and the cursor adds a soft splat
  const trailFrag = `precision highp float; varying vec2 v;
    uniform sampler2D prev; uniform vec2 pt, vel; uniform float aspect;
    vec2 get(vec2 q){ return texture2D(prev, q).rg * 2. - 1.; }
    void main(){
      vec2 s = get(v);
      vec2 p = get(v - s * .012);
      p -= sign(p) * min(abs(p), .010); p *= .965; // 8-bit textures need the subtract or small values never reach 0
      vec2 d = v - pt; d.x *= aspect;
      p += vel * exp(-dot(d, d) / .006);
      gl_FragColor = vec4(clamp(p, -1., 1.) * .5 + .5, 0, 1);
    }`;
  const drawFrag = `precision highp float; varying vec2 v;
    uniform sampler2D a, b, trail; uniform vec2 ra, rb; uniform float prog, time, strength; uniform vec2 focus;
    float h(vec2 q){ return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
    float n(vec2 q){ vec2 i = floor(q), f = fract(q); f = f * f * (3. - 2. * f);
      return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + 1.), f.x), f.y); }
    vec2 cover(vec2 q, vec2 r){ return (q - .5) * r + .5 + (focus - .5) * (1. - r); } // like object-position
    void main(){
      vec2 t = texture2D(trail, v).rg * 2. - 1.;
      vec2 q = v - t * strength;
      // transition (after lottie-portfolio): the next image rises from the bottom while the current one is pushed up,
      // and a band of horizontal fluted glass rides the seam between them. v.y runs bottom (0) to top (1).
      float g = sin(prog * 3.14159);
      float seam = mix(-.3, 1.3, prog) + (n(vec2(v.x * 1.6, time * .4)) - .5) * .12 * g;  // a gentle wave
      float near = exp(-abs(v.y - seam) * 5.) * g;               // 1 at the seam, fading away from it
      // a few wide horizontal flutes, measured from the seam so they travel up with the slide
      float rib = sin((v.y - seam) * 6.28318 * 4.5) * .5;
      vec2 glass = vec2((n(v * 3. + time * .3) - .5) * .01, rib * .07) * near;
      float m = 1. - smoothstep(seam - .015, seam + .015, v.y);  // below the seam: the next image
      vec2 qa = cover(q + glass - vec2(0, prog * .28), ra);       // pushed up
      vec2 qb = cover(q + glass + vec2(0, (1. - prog) * .28), rb); // rising in
      float ca = length(t) * .012 + near * .012; // colour fringe where it moves
      vec3 A = vec3(texture2D(a, qa + vec2(ca, 0)).r, texture2D(a, qa).g, texture2D(a, qa - vec2(ca, 0)).b);
      vec3 B = vec3(texture2D(b, qb + vec2(ca, 0)).r, texture2D(b, qb).g, texture2D(b, qb - vec2(ca, 0)).b);
      gl_FragColor = vec4(mix(A, B, m) + near * .06 * rib, 1);
    }`;

  function prog(fs) {
    const pr = gl.createProgram();
    for (const [type, s] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(type); gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(pr, sh);
    }
    gl.linkProgram(pr);
    const u = {}; const n = gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(pr, i).name; u[name] = gl.getUniformLocation(pr, name); }
    return { pr, u };
  }
  let P, T;
  try { P = prog(drawFrag); T = prog(trailFrag); } catch (e) { console.warn(e); return null; }

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  function tex(w, h, data) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return t;
  }
  // ping-pong trail at a fixed small size: it is blurry by nature
  const TW = 128, TH = 128, still = new Uint8Array(TW * TH * 4).fill(128);
  const trails = [0, 1].map(() => { const t = tex(TW, TH, still); const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, fb }; });
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  const imgs = {}; // src -> {t, w, h}
  function load(s) {
    if (imgs[s]) return Promise.resolve(imgs[s]);
    return new Promise((ok, no) => { const im = new Image(); im.onload = () => {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
      ok(imgs[s] = { t, w: im.naturalWidth, h: im.naturalHeight }); }; im.onerror = no; im.src = s; });
  }

  let cur, next, p = 0, animStart = 0, pending = null;
  let pt = [.5, .5], vel = [0, 0], last = null, visible = true, alive = true;
  const r = { ready: load(src).then(i => { cur = next = i; }) };

  listen.addEventListener('pointermove', e => {
    const b = canvas.getBoundingClientRect();
    const x = (e.clientX - b.left) / b.width, y = 1 - (e.clientY - b.top) / b.height;
    if (last) { vel[0] += (x - last[0]) * 9; vel[1] += (y - last[1]) * 9; }
    pt = [x, y]; last = [x, y];
  }, { passive: true });
  listen.addEventListener('pointerleave', () => { last = null; });
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(canvas);

  function size() {
    const d = Math.min(devicePixelRatio, 1.5), w = canvas.clientWidth * d | 0, h = canvas.clientHeight * d | 0;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }
  const ratio = (i, ca) => { const ia = i.w / i.h; return ca > ia ? [1, ia / ca] : [ca / ia, 1]; };

  r.to = s => {
    pending = s;
    load(s).then(i => { if (pending !== s) return; if (i === next && p === 0) return;
      cur = p > .5 ? next : cur; next = i; p = 0; animStart = performance.now(); });
  };

  let k = 0;
  (function frame(now) {
    if (!alive) return;
    requestAnimationFrame(frame);
    if (!visible || !cur) return;
    size();
    // trail pass
    const [src0, dst] = k ? [trails[1], trails[0]] : [trails[0], trails[1]]; k ^= 1;
    gl.useProgram(T.pr); gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb); gl.viewport(0, 0, TW, TH);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src0.t); gl.uniform1i(T.u.prev, 0);
    gl.uniform2f(T.u.pt, pt[0], pt[1]); gl.uniform2f(T.u.vel, Math.max(-1, Math.min(1, vel[0])), Math.max(-1, Math.min(1, vel[1])));
    gl.uniform1f(T.u.aspect, canvas.width / canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    vel = [0, 0];
    // draw pass
    if (next !== cur) { p = Math.min((now - animStart) / 1300, 1); if (p >= 1) { cur = next; p = 0; } }
    const ca = canvas.width / canvas.height;
    gl.useProgram(P.pr); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
    [[cur, 'a'], [next, 'b']].forEach(([i, nm], u) => { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, i.t); gl.uniform1i(P.u[nm], u); });
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, dst.t); gl.uniform1i(P.u.trail, 2);
    gl.uniform2f(P.u.ra, ...ratio(cur, ca)); gl.uniform2f(P.u.rb, ...ratio(next, ca));
    // ease the melt: slow start and finish
    const e = p < .5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
    gl.uniform1f(P.u.prog, next === cur ? 0 : e); gl.uniform1f(P.u.time, now / 1000); gl.uniform1f(P.u.strength, strength); gl.uniform2f(P.u.focus, focus[0], 1 - focus[1]); // texture is flipped: y runs up
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  })(performance.now());
  r.stop = () => { alive = false; };
  return r;
}
