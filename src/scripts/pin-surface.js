// The first screen of the home page: a surface of small pins, drawn with WebGL 2, that takes the shape of a hand
// or of a robot gripper and gives way under the pointer or a finger. Markup and styles: components/PinSurface.astro
import HAND_PNG from "../assets/home/hand-height.png?url";

const root = document.documentElement;
const $ = (id) => document.getElementById(id);
const canvas = $("pins"), first = $("first"), stage = $("stage"), copy = $("copy");
const hero = first.querySelector(".hero");
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => (root.dataset.theme || (systemDark.matches ? "dark" : "light")) === "dark";
let gl;

// ---------- Two shapes, in millimetres, wrist near the origin, fingers towards +y ----------
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const capsule = (x, y, ax, ay, ar, bx, by, br) => {
  const ux = bx - ax, uy = by - ay, t = clamp(((x - ax) * ux + (y - ay) * uy) / (ux * ux + uy * uy)), dx = x - ax - t * ux, dy = y - ay - t * uy;
  return Math.sqrt(dx * dx + dy * dy) - (ar + (br - ar) * t);
};
const slab = (x, y, cx, cy, hw, hh, r) => { // rounded box
  const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r;
  return Math.sqrt(Math.max(qx, 0) ** 2 + Math.max(qy, 0) ** 2) + Math.min(Math.max(qx, qy), 0) - r;
};
// Each shape is worked out once, on a grid of one millimetre; laying out the pins only looks it up
const MAP = { x: -104, y: -130, w: 194, h: 346 };
const over = (x0, x1, y0, y1, fn) => { // every grid point inside a box
  const i0 = Math.max(0, Math.floor(x0 - MAP.x)), i1 = Math.min(MAP.w - 1, Math.ceil(x1 - MAP.x)), j1 = Math.min(MAP.h - 1, Math.ceil(y1 - MAP.y));
  for (let j = Math.max(0, Math.floor(y0 - MAP.y)); j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * MAP.w + i, i + MAP.x, j + MAP.y);
};
function lookup(map, x, y) { // below the grid the arm simply goes on
  const u = x - MAP.x, v = Math.max(0, y - MAP.y); if (!(u >= 0 && u < MAP.w - 1 && v < MAP.h - 1)) return 0;
  const i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * MAP.w + i;
  return (map[k] * (1 - a) + map[k + 1] * a) * (1 - b) + (map[k + MAP.w] * (1 - a) + map[k + MAP.w + 1] * a) * b;
}
// The hand is a height map of a real-proportioned hand model, one pixel per millimetre, first row at the forearm.
// Made from the generic hand of the WebXR Input Profiles (MIT License, Copyright (c) 2019 Amazon),
// see public/third-party-notices.txt
async function handMap() {
  const im = new Image(); im.src = HAND_PNG; await im.decode();
  const c = document.createElement("canvas"); c.width = MAP.w; c.height = MAP.h;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(im, 0, 0);
  const px = g.getImageData(0, 0, MAP.w, MAP.h).data;
  return Float32Array.from({ length: MAP.w * MAP.h }, (_, k) => px[4 * k] / 255 * 1.7);
}
function gripMap() {
  const h = new Float32Array(MAP.w * MAP.h);
  over(GX, GX + 78, -1e3, 1e3, (k, x, y) => { h[k] = h[k - 2 * (x - GX)] = gripAt(x, y); }); // both halves are alike
  return h;
}
// Where there is anything at all, in cells of 8 mm: most pins of the field need no closer look
const NEAR = Math.ceil(MAP.w / 8) + 1;
const lookupNear = (x, y) => { const i = (x - MAP.x) >> 3, j = Math.max(0, (y - MAP.y) >> 3); return i >= 0 && i < NEAR && j * 8 < MAP.h ? j * NEAR + i : -1; };
function nearMap() {
  const n = new Uint8Array(NEAR * (Math.ceil(MAP.h / 8) + 2));
  over(-1e3, 1e3, -1e3, 1e3, (k, x, y) => { if (maps.hand[k] || maps.grip[k]) for (const a of [-8, 8]) for (const b of [-8, 8]) { const q = lookupNear(x + a, y + b); if (q >= 0) n[q] = 1; } });
  return n;
}
// How much of its height a pin gives under a full press. A finger is dented but never cut; the broad palm takes a deep bowl.
const giveHand = (x, y) => 0.56 + 0.3 * smooth(4, -14, capsule(x, y, 0, 8, 26, -2, 62, 40));
const giveGrip = () => 0.56;
// A two-finger adaptive gripper seen from the front: arm, flange, housing, two four-bar linkages, fingers with pads
const GX = -3;
function gripAt(x0, y) {
  const x = Math.abs(x0 - GX); let h = 0;
  const part = (d, top, bevel = 3, edge = 0.75) => { if (d < 0) h = Math.max(h, top * (edge + (1 - edge) * Math.sin(Math.PI / 2 * Math.min(1, -d / bevel)))); };
  part(slab(x, y, 0, -72, 25, 70, 2), 0.95, 22, 0.35);      // wrist of the arm, a round tube
  part(slab(x, y, 0, 6, 33, 7, 3), 1.2, 9, 0.55);           // coupling ring
  part(slab(x, y, 0, 42, 31 - (y - 42) * 0.02, 28, 9), 1, 12, 0.5); // body
  if (slab(x, y, 0, 41, 15, 18, 4) < 0) h = 1.32 - 0.12 * smooth(2.5, 0, -slab(x, y, 0, 41, 15, 18, 4)); // cover plate
  part(capsule(x, y, 14, 68, 5, 37, 104, 5), 0.72, 5, 0.6); // inner link
  part(capsule(x, y, 31, 62, 7.5, 53, 100, 7.5), 0.95, 7, 0.55); // outer link
  part(capsule(x, y, 38, 106, 7, 53, 101, 8), 1.05, 7, 0.55); // knuckle
  part(slab(x, y, 50 - Math.max(0, y - 160) * 0.12, 144, 8.5, 42, 5), 1.12, 7, 0.55); // finger
  const pad = slab(x, y, 38, 151, 5, 29, 2); if (pad < 0) h = Math.max(h, 0.8 - 0.26 * smooth(0.35, 0.75, Math.abs((y / 9 % 1) - 0.5) * 2)); // ribbed pad
  part(Math.hypot(x - 31, y - 62) - 9.5, 1.4, 6, 0.6);      // lower pivot
  part(Math.hypot(x - 53, y - 101) - 9.5, 1.4, 6, 0.6);     // upper pivot
  return h;
}

// ---------- Scene ----------
const PITCH = 2.9;       // millimetres of hand between two pins
const HAND_MM = 12.4;    // height of the raised hand
let MM, HAND_H, eye;     // millimetres per pin pitch; hand height and camera position in pitches
const SWELLS = 0.5;      // height of the waves around the hand
const REST = 4.4;        // height of a resting pin: depth to press into
const FLOOR = 0.9;       // as far down as a pin goes
const TILT = -8 * Math.PI / 180;
const ELEV = 56 * Math.PI / 180, AZ = -21 * Math.PI / 180;
let DIST;
const LIGHT = norm([-0.74, 0.2, 0.68]);
const RAD = 0.44, RES = 2, ROW = Math.sqrt(3) / 2;

function norm(v) { const l = Math.hypot(...v); return v.map((x) => x / l); }
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// Camera axes: looks down at the surface from the front
const back = [Math.cos(ELEV) * Math.sin(AZ), -Math.cos(ELEV) * Math.cos(AZ), Math.sin(ELEV)];
const right = norm(cross([0, 0, 1], back)), up = cross(back, right);
const setPitch = (mm) => { MM = mm; HAND_H = HAND_MM / mm; DIST = 1010 / mm; eye = back.map((v) => v * DIST); };
// world pitch units <-> shape millimetres (tilt keeps the hand near upright on screen)
const HROT = TILT + AZ, HC = [-8, 72], COS = Math.cos(HROT), SIN = Math.sin(HROT);
const fromShape = (hx, hy) => { const X = hx - HC[0], Y = hy - HC[1]; return [(COS * X - SIN * Y) / MM, (SIN * X + COS * Y) * 1.17 / MM]; };

const VS_COMMON = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uF; uniform vec4 uFm; uniform float uRest;
float F(vec2 p, float l){ return textureLod(uF,(p-uFm.xy)*uFm.zw,l).r; }
`;
const PIN_VS = VS_COMMON + `
layout(location=0) in vec4 aV;   // unit circle xy, radial scale, up (0..1 dome, <0 = foot)
layout(location=1) in vec3 aI;   // x, y, tone
layout(location=2) in vec3 aK;   // width at rest, height at rest, width when raised
layout(location=3) in vec3 aH;   // height now, the height its tone goes by, depth of the dent
uniform mat4 uM; uniform float uR, uD;
centroid out vec3 vP; centroid out vec3 vN; flat out float vT; flat out float vH; flat out float vD;
void main(){
  float h=aH.x, rest=aK.y, size=mix(aK.x,aK.z,smoothstep(.25,1.4,aH.y-rest)); // pins shrink to nothing at the edge
  float rad=uR*size, dome=rad*uD;
  vec3 p; p.xy=aI.xy+aV.xy*aV.z*rad;
  // where the pins get small they get short as well, so that a raised arm runs out in dots and not in needles
  p.z= aV.w<0. ? min(mix(h-dome-.5,-.4,smoothstep(.5,.85,size)),h-dome-.4) : h-dome+dome*aV.w;
  vN = aV.w<=0. ? vec3(aV.xy,0.) : normalize(vec3(aV.xy*aV.z*uD, aV.w));
  vP=p; vD=max(aH.z,0.); vT=min(.05*aI.z+.05*vD,.25); vH=max(aH.y,0.); // pins pushed down turn darker
  gl_Position=uM*vec4(p,1.);
}`;
const PLANE_VS = VS_COMMON + `
layout(location=0) in vec2 aP; uniform mat4 uM; centroid out vec3 vP; centroid out vec3 vN; flat out float vT; flat out float vH; flat out float vD;
void main(){ vD=0.; vP=vec3(aP,0.); vN=vec3(0,0,1); vT=0.; vH=-1.; gl_Position=uM*vec4(vP,1.); }`;
const FS = VS_COMMON + `
precision highp sampler2DShadow;
centroid in vec3 vP; centroid in vec3 vN; flat in float vT; flat in float vH; flat in float vD; out vec4 o;
uniform sampler2DShadow uS; uniform mat4 uSM; uniform vec3 uL, uEye, uBg, uBgOut, uPin; uniform float uR, uKey, uExpo;
uniform sampler2D uK; uniform float uBounce, uSlit, uSoft; uniform vec3 uField; uniform vec4 uCalm; uniform vec2 uView; // shadow softness, colour of the resting pins
uniform int uSky, uSun;                                          // samples for the sky and for the shadow
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
void main(){
  vec3 N=normalize(vN), P=vP; bool plane=vH<-.5; float k=0.;
  if(plane){ k=textureLod(uK,(P.xy-uFm.xy)*uFm.zw,0.).r; if(k<.02){ o=vec4(uBgOut,1.); return; } }
  vec3 V=normalize(uEye-P);
  float rot=ign(gl_FragCoord.xy)*6.2831;
  // sky light: how much of the softbox above this point can see
  float amb=0., wsum=0., turn=6.2831853/float(uSky);
  for(int i=0;i<uSky;i++){
    float a=(float(i)+rot/6.2831)*turn; vec2 d=vec2(cos(a),sin(a));
    float w=plane?1.:max(.0,dot(d,N.xy)*(1.-N.z*N.z*.7)+N.z*.9+.1);
    float s=0.;
    s=max(s,(F(P.xy+d*1.1,0.)-P.z)/1.1);
    s=max(s,(F(P.xy+d*2.3,0.)-P.z)/2.3);
    s=max(s,(F(P.xy+d*4.6,1.)-P.z)/4.6);
    s=max(s,(F(P.xy+d*9.,2.)-P.z)/9.);
    s=max(s,(F(P.xy+d*17.,3.)-P.z)/17.);
    amb+=w/(1.+s*s*1.4); wsum+=w;
  }
  amb/=max(wsum,1e-3);
  if(!plane){
    amb*=.56+.44*N.z;
    float lh=length(N.xy);              // darker in the slits between neighbouring pins
    if(lh>.02){ float dn=max(0.,F(P.xy+N.xy/lh*(1.-uR),0.)-P.z); amb*=mix(1.,.42,1.-exp(-uSlit*dn)); }
  }
  amb=amb/(1.-uBounce*(1.-amb));            // light bounced between white pins
  // key light: crisp near contact, soft far away
  vec4 sp=uSM*vec4(P+N*.07,1.); float sh=0.;
  for(int i=0;i<uSun;i++){ float r=sqrt((float(i)+.5)/float(uSun)), a=float(i)*2.3999632+rot; sh+=textureLod(uS,vec3(sp.xy+vec2(cos(a),sin(a))*r*uSoft,sp.z-.0006),0.); }
  sh/=float(uSun);
  float far=1.; vec2 ld=uL.xy/length(uL.xy); float ls=uL.z/length(uL.xy);
  float jit=ign(gl_FragCoord.yx+7.), stp=12.6/float(uSun-4);
  for(int i=0;i<uSun-4;i++){ float t=1.2+(float(i)+jit)*stp; float c=P.z+t*ls-F(P.xy+ld*t,1.); far=min(far,.5+c*1.5/(.35*t+.6)); }
  far=smoothstep(0.,1.,far);
  float key=min(sh,far);
  float ndl=plane?1.:max(0.,(dot(N,uL)+.22)/1.22)/((uL.z+.22)/1.22);
  vec3 kc=vec3(1.0,.99,.978), ac=vec3(.965,.976,1.);
  vec3 wh=kc*uKey+ac*(1.-uKey);
  vec3 light=(kc*uKey*key*ndl+ac*(1.-uKey)*amb)/wh;
  vec3 col;
  if(plane) col=mix(uBg,uField*.8,smoothstep(.1,.75,k))*mix(vec3(1.),light*mix(1.,.6,k),k*k); // paper white where the pins thin out
  else {
    vec3 alb=uPin*(1.-vT)*mix(uField/uPin*(1.+mix(.18,.36,step(vH,uRest))*clamp((vH-uRest)*2.,-1.,1.)),vec3(1.),step(uRest+.75,vH)*(1.-smoothstep(.1,1.5,vD))); // blue field, white hand, blue again where it is touched
    vec3 H=normalize(uL+V); float nh=max(dot(N,H),0.);
    float fr=pow(1.-max(dot(N,V),0.),4.);
    col=alb*light*uExpo+(pow(nh,60.)*.35*key+fr*.10*amb)*uExpo;
  }
  vec2 at=vec2(gl_FragCoord.x,uView.y-gl_FragCoord.y)/uView.x; // CSS pixels from the upper left corner
  float quiet=1.-smoothstep(uCalm.z,uCalm.w,dot(at,uCalm.xy));
  col=mix(min(col,vec3(1.)),uField,quiet*.45*(1.-.75*smoothstep(.2,1.8,vD))*(1.-step(uRest+.75,vH)));
  o=vec4(mix(col*12.92,1.055*pow(max(col,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,col)),1.);
  if(!plane) o.rgb+=(ign(gl_FragCoord.xy+3.)-.5)/255.;
}`;
const DEPTH_FS = `#version 300 es
precision mediump float; void main(){}`;

let prog, pprog, sprog, U, PU, SU, pinMesh, plainMesh, shadowMesh, planeVao, instBuf, highBuf, planeBuf, fieldTex, sizeTex, shadowTex, shadowFbo;
const SHN = 2048;
function program(v, f) { // only asks for the program; the driver compiles while the fonts load
  const p = gl.createProgram(), parts = [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]].map(([t, s]) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); gl.attachShader(p, o); return o; });
  gl.linkProgram(p);
  return (ask) => {
    if (ask) return gl.getProgramParameter(p, ask); // ready yet?
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) + parts.map((o) => gl.getShaderInfoLog(o)).join(""));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i).name; u[a] = gl.getUniformLocation(p, a); }
    return [p, u];
  };
}
function mesh(SEG, DOME) {
  const verts = [], idx = [];
  const ring = (rad, upv) => { for (let i = 0; i < SEG; i++) { const a = i / SEG * Math.PI * 2; verts.push(Math.cos(a), Math.sin(a), rad, upv); } };
  ring(1, -1); ring(1, 0);
  for (let j = 1; j <= DOME; j++) { const f = j / (DOME + 0.5) * Math.PI / 2; ring(Math.cos(f), Math.sin(f)); }
  const rings = DOME + 2, top = rings * SEG; verts.push(1, 0, 0, 1);
  for (let r = 0; r < rings - 1; r++) for (let i = 0; i < SEG; i++) { const a = r * SEG + i, b = r * SEG + (i + 1) % SEG; idx.push(a, b, a + SEG, b, b + SEG, a + SEG); }
  for (let i = 0; i < SEG; i++) idx.push((rings - 1) * SEG + i, (rings - 1) * SEG + (i + 1) % SEG, top);
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
  for (const [at, off] of [[1, 0], [2, 12]]) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 24, off); gl.vertexAttribDivisor(at, 1); }
  gl.bindBuffer(gl.ARRAY_BUFFER, highBuf);
  gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(3, 1);
  return () => { gl.bindVertexArray(vao); gl.drawElementsInstanced(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0, pins); };
}
const params = (list) => { for (const [k, v] of list) gl.texParameteri(gl.TEXTURE_2D, k, v); };
const clampLinear = (min) => [[gl.TEXTURE_MIN_FILTER, min], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]];
const order = () => [program(PIN_VS, FS), program(PLANE_VS, FS), program(PIN_VS, DEPTH_FS)];
function setup() {
  instBuf = gl.createBuffer(); highBuf = gl.createBuffer();
  pinMesh = mesh(14, 2); plainMesh = mesh(9, 1); shadowMesh = mesh(8, 1); // slow chips and the shadow pass get by with a rougher pin
  planeVao = gl.createVertexArray(); gl.bindVertexArray(planeVao);
  planeBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, planeBuf);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  shadowTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHN, SHN);
  params([...clampLinear(gl.LINEAR), [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]);
  shadowFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

// ---------- Layout: fit the shapes into #stage, keep the field calm behind the text ----------
const setStage = () => {
  root.style.setProperty("--stage-top", copy.offsetTop + copy.offsetHeight + 64 + "px");
};
let calm = [1, 0, 0, 1], W = 0, H = 0, cl = 0, ct = 0, f = 1, cx = 0, cy = 0, M, SM, shadowScale, coarse = 1;
let gx0, gy0, gw, gh, field, mips = [], lat, latW, latH, latI, latJ, seat; // height texture, and the pin lattice it is filled from
// one entry per pin: place, share of the field, target heights, wave delay, spring class
let pins = 0, X, Y, share, flat, rowOf, slot, relief, give, body, delay, kind;
// and its state: shape height + speed + target, dent + speed in a slow and a quick part, height and tone to draw;
// how deep the fingers want it now, and how deep at least because one has just passed
let S, SV, T, turned, D, DV, Q, QV, Z, G, P, rowStart;
let ease = {}; // coarse, blurred copies of both shapes, to find out where the pointer meets the relief
const LEVELS = 4, CLASSES = 8;
// weights over the footprint of a pin and a little more: a sunflower of 19 points, denser and heavier in the middle
const OFF = Array.from({ length: 19 }, (_, i) => { const r = Math.sqrt((i + 0.5) / 19), a = i * 2.39996; return [Math.cos(a) * r * 1.35, Math.sin(a) * r * 1.35, (1 - 0.6 * r * r) / 13.3]; });
let PX = 0, PY = 0; // result of see()
const see = (x, y, z) => {
  const a = x - eye[0], b = y - eye[1], c = z - eye[2], k = f / -(a * back[0] + b * back[1] + c * back[2]);
  PX = cx + (a * right[0] + b * right[1] + c * right[2]) * k; PY = cy - (a * up[0] + b * up[1] + c * up[2]) * k;
};
const maps = {}, extents = new Map();
function ground(sx, sy, z = 0) {
  const a = (sx - cx) / f, b = -(sy - cy) / f;
  const d = [0, 1, 2].map((i) => right[i] * a + up[i] * b - back[i]), t = (z - eye[2]) / d[2];
  return [eye[0] + d[0] * t, eye[1] + d[1] * t];
}
function fitShapes(box, stacked) {
  const id = MM + "," + stacked; let e = extents.get(id);
  if (!e) { // outline of the raised hand as the camera sees it, needed once per pitch
    f = 1; cx = cy = 0; e = [1e9, -1e9, 1e9, -1e9];
    for (let hy = 3; hy < 214; hy += 2) for (let hx = -100; hx < 84; hx += 2) {
      const h = lookup(maps.hand, hx, hy); if (h <= 0) continue;
      const [x, y] = fromShape(hx, hy); see(x, y, REST + h * HAND_H);
      e[0] = Math.min(e[0], PX); e[1] = Math.max(e[1], PX); e[2] = Math.min(e[2], PY); e[3] = Math.max(e[3], PY);
    }
    extents.set(id, e);
  }
  f = Math.min(box[2] / (e[1] - e[0]), box[3] / (e[3] - e[2]));
  cx = box[0] + box[2] / 2 - f * (e[0] + e[1]) / 2; cy = box[1] + box[3] - f * e[3]; // the wrist always ends at the lower edge
}
function area(r, rel) { // the part of the first screen that the canvas covers
  const c = rel(copy), cr = c.r, cb = c.b, stacked = rel(stage).t > cb - 60, bottom = rel(hero).b;
  W = r.width; H = Math.ceil(bottom);
  cl = ct = 0;
  return { cr, cb, stacked, bottom };
}
function layout() {
  setStage();
  const r = first.getBoundingClientRect(), rel = (e) => { const b = e.getBoundingClientRect(); return { l: b.left - r.left, t: b.top - r.top, r: b.right - r.left, b: b.bottom - r.top }; };
  const s = rel(stage), { cr, cb, stacked, bottom } = area(r, rel), sl = stacked ? s.l : Math.max(s.l, cr + 14 + W * 0.012), box = [sl, s.t, s.r - sl, s.b - s.t]; // the thumb never touches the headline
  // Fit the hand into the stage. Where that would make the pins too small to see, use fewer and larger ones.
  const oldMM = MM; setPitch(PITCH * coarse); fitShapes(box, stacked);
  if (f / DIST < 5.8 * coarse) { setPitch(Math.min(4.2, Math.ceil(PITCH * 5.8 * DIST / f * 10) / 10) * coarse); fitShapes(box, stacked); }
  // part of the plane the pins can occupy
  const L = -40, top = 0;
  const cs = [[L, top], [W + 40, top], [L, H + 40], [W + 40, H + 40]].flatMap(([a, b]) => [ground(a, b), ground(a, b, REST)]);
  gx0 = Math.floor(Math.min(...cs.map((p) => p[0]))) - 3; gy0 = Math.floor(Math.min(...cs.map((p) => p[1]))) - 3;
  const gx1 = Math.ceil(Math.max(...cs.map((p) => p[0]))) + 3, gy1 = Math.ceil(Math.max(...cs.map((p) => p[1]))) + 3;
  const pad = 1 << (LEVELS - 1);
  gw = Math.ceil((gx1 - gx0) * RES / pad) * pad; gh = Math.ceil((gy1 - gy0) * RES / pad) * pad;
  // The surface goes on past every edge of the screen. Where the text stands it is calmer, so that the text stays easy to read.
  const px = f / DIST, fl = 0, shareAt = () => 1;
  calm = stacked ? [0, 1, cb + 10, cb + 10 + Math.max(70, 9 * px)] : [1, 0, cr - 30, cr + Math.max(150, W * 0.13)];
  const width = (m) => Math.pow(Math.min(1, m / 0.8), 0.75);
  // low at the thin edge, where one sees between the pins, and deep enough to press into further in
  const restAt = (m) => 0.9 * m + (REST - 0.9) * smooth(0, 0.95, m);
  // along an outline, average over the footprint of a pin so that the edge steps down instead of jumping
  const foot = (r) => OFF.map(([x, y, w]) => { const X = x * r * MM, Y = y * r * MM / 1.17; return [COS * X + SIN * Y, -SIN * X + COS * Y, w]; });
  const wideFoot = foot(1.12), fineFoot = foot(0.55);
  const soft = (map, hx, hy, F) => { let h = 0; for (let i = 0; i < F.length; i++) h += F[i][2] * lookup(map, hx + F[i][0], hy + F[i][1]); return h; };
  const was = S && oldMM === MM ? { S, SV, T, D, DV, Q, QV, turned, seat, latI, latJ, latW, latH } : null;
  // pins on a hexagonal lattice
  latI = gx0 - 1; latJ = Math.ceil(gy0 / ROW) - 1; latW = gw / RES + 4; latH = Math.ceil(gh / RES / ROW) + 4;
  const most = latW * latH, mg = 14 * f / DIST, A = () => new Float32Array(most), inst = new Float32Array(most * 6);
  X = A(); Y = A(); share = A(); flat = A(); body = A(); delay = A(); rowOf = new Int32Array(most); slot = new Int32Array(most); kind = new Uint8Array(most); seat = new Int32Array(most).fill(-1);
  relief = { hand: A(), grip: A() }; give = { hand: A(), grip: A() }; rowStart = new Int32Array(latH + 1);
  const x0 = stacked ? 0 : fl; let n = 0;
  for (let j = latJ; j < latJ + latH; j++) {
    rowStart[j - latJ] = n;
    for (let i = latI; i < latI + latW - 1; i++) {
      const x = i + (j & 1) * 0.5, y = j * ROW; see(x, y, REST); const sx = PX, sy = PY;
      if (sx < cl - mg || sx > W + mg || sy < ct - mg || sy > H + mg * 1.4) continue;
      const m = shareAt(sx, sy); const U = x * MM, V = y * MM / 1.17, hx = COS * U + SIN * V + HC[0], hy = -SIN * U + COS * V + HC[1];
      const any = maps.near[lookupNear(hx, hy)], a = any ? soft(maps.hand, hx, hy, wideFoot) : 0, b = any ? soft(maps.grip, hx, hy, fineFoot) : 0;
      const up = a || b ? 1 : 0; // a raised pin always has its full width
      if (m < 0.02 && up < 0.02) continue;
      const s0 = Math.sin(i * 127.1 + j * 311.7) * 43758.5453, tone = s0 - Math.floor(s0), low = restAt(m);
      X[n] = x; Y[n] = y; share[n] = Math.max(m, up); flat[n] = low; body[n] = smooth(0.25, 0.9, up); rowOf[n] = j; slot[n] = (j - latJ) * latW + i - latI; seat[slot[n]] = n; kind[n] = tone * CLASSES;
      const far = Math.hypot(hx - 4, hy - 70) / MM, wave = SWELLS * Math.cos((far - 22) / 15 * Math.PI) * smooth(14, 30, far) * (1 - 0.45 * smooth(60, 200, far));
      relief.hand[n] = low + wave * (1 - smooth(0, 0.3, a)) + a * HAND_H; relief.grip[n] = low + wave * (1 - smooth(0, 0.3, b)) + b * HAND_H;
      give.hand[n] = giveHand(hx, hy); give.grip[n] = giveGrip(hx, hy);
      // the wave runs away from the headline, a little slanted, never quite even
      delay[n] = WAVE * clamp((sx - x0) / (W - x0) * 0.86 + (sy - ct) / (H - ct) * 0.14) + tone * 0.045;
      inst.set([x, y, tone, width(m), low, width(up)], n * 6); n++;
    }
  }
  rowStart[latH] = pins = n;
  const N = () => new Float32Array(pins), goal = relief[shape];
  S = goal.slice(0, pins); T = goal.slice(0, pins); SV = N(); D = N(); DV = N(); Q = N(); QV = N(); G = N(); P = N(); Z = new Float32Array(pins * 3); turned = new Uint8Array(pins).fill(1);
  if (intro && !intro.on) for (let i = 0; i < pins; i++) S[i] = T[i] = flat[i] + (relief.grip[i] - flat[i]) * 0.3; // the very first frame: a shallow impression
  else if (was && !reduce.matches) for (let i = 0; i < pins; i++) { // a changed window keeps whatever is moving
    const c = X[i] - (rowOf[i] & 1) * 0.5 - was.latI, j = rowOf[i] - was.latJ, k = c >= 0 && c < was.latW && j >= 0 && j < was.latH ? was.seat[j * was.latW + c] : -1; if (k < 0) continue;
    S[i] = was.S[k]; SV[i] = was.SV[k]; D[i] = was.D[k]; DV[i] = was.DV[k]; Q[i] = was.Q[k]; QV[i] = was.QV[k]; turned[i] = was.turned[k]; if (!turned[i]) T[i] = was.T[k];
  }
  field = new Float32Array(gw * gh); lat = new Float32Array(most); dirty = [0, latH];
  for (const k of ["hand", "grip"]) ease[k] = blur(relief[k]);
  gl.bindBuffer(gl.ARRAY_BUFFER, instBuf); gl.bufferData(gl.ARRAY_BUFFER, inst, gl.STATIC_DRAW, 0, pins * 6);
  gl.bindBuffer(gl.ARRAY_BUFFER, highBuf); gl.bufferData(gl.ARRAY_BUFFER, Z, gl.DYNAMIC_DRAW);
  // plane covering the canvas
  const pc = [[cl - 60, ct - 60], [W + 60, ct - 60], [cl - 60, H + 60], [W + 60, H + 60]].flatMap(([a, b]) => ground(a, b));
  gl.bindBuffer(gl.ARRAY_BUFFER, planeBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pc), gl.STATIC_DRAW);
  // height texture + mips, and the share of the field
  if (fieldTex) gl.deleteTexture(fieldTex);
  fieldTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, fieldTex);
  gl.texStorage2D(gl.TEXTURE_2D, LEVELS, gl.R16F, gw, gh); params(clampLinear(gl.LINEAR_MIPMAP_LINEAR));
  mips = []; for (let l = 1; l < LEVELS; l++) mips.push(new Float32Array((gw >> l) * (gh >> l)));
  if (sizeTex) gl.deleteTexture(sizeTex);
  sizeTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, sizeTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const sw = gw >> 1, sh = gh >> 1, sz = new Uint8Array(sw * sh);
  for (let j = 0; j < sh; j++) for (let i = 0; i < sw; i++) { see(gx0 + (i + 0.5) * 2 / RES, gy0 + (j + 0.5) * 2 / RES, 0); sz[j * sw + i] = 255 * shareAt(PX, PY); }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, sw, sh, 0, gl.RED, gl.UNSIGNED_BYTE, sz); params(clampLinear(gl.LINEAR));
  // camera matrix with the principal point placed anywhere on the canvas
  const near = DIST * 0.35, fr = DIST * 2.4, cw = W - cl, ch = H - ct, KX = 2 * f / cw, KY = 2 * f / ch, ox = 2 * (cx - cl) / cw - 1, oy = 1 - 2 * (cy - ct) / ch;
  const z1 = (fr + near) / (fr - near), z0 = -2 * fr * near / (fr - near);
  const rows = [
    [0, 1, 2].map((i) => KX * right[i] - ox * back[i]), [0, 1, 2].map((i) => KY * up[i] - oy * back[i]), [0, 1, 2].map((i) => -z1 * back[i]), [0, 1, 2].map((i) => -back[i]),
  ];
  const tr = rows.map((q) => -dot(q, eye)); tr[2] += z0;
  M = new Float32Array(16); for (let c2 = 0; c2 < 3; c2++) for (let q = 0; q < 4; q++) M[c2 * 4 + q] = rows[q][c2]; for (let q = 0; q < 4; q++) M[12 + q] = tr[q];
  // light matrix
  const lr = norm(cross([0, 0, 1], LIGHT)), lu = cross(LIGHT, lr);
  const b = [[1e9, -1e9], [1e9, -1e9], [1e9, -1e9]];
  for (const x of [gx0, gx0 + gw / RES]) for (const y of [gy0, gy0 + gh / RES]) for (const z of [-1, REST + HAND_H * 1.7]) [lr, lu, LIGHT].forEach((a, i) => { const v = dot(a, [x, y, z]); b[i][0] = Math.min(b[i][0], v); b[i][1] = Math.max(b[i][1], v); });
  const sc = b.map(([l, h]) => 1 / (h - l));
  SM = new Float32Array(16);
  [lr, lu, LIGHT.map((v) => -v)].forEach((a, i) => { for (let c2 = 0; c2 < 3; c2++) SM[c2 * 4 + i] = a[c2] * sc[i]; });
  SM[12] = -b[0][0] * sc[0]; SM[13] = -b[1][0] * sc[1]; SM[14] = b[2][1] * sc[2]; SM[15] = 1;
  shadowScale = 0.8 * Math.max(sc[0], sc[1]);
}
// A smoothed copy of a shape: a fingertip rides over the relief, it does not trip over single pins
function blur(z) {
  const w = gw >> 2, h = gh >> 2, sum = new Float32Array(w * h), cnt = new Float32Array(w * h);
  for (let i = 0; i < pins; i++) {
    const u = (X[i] - gx0) * RES / 4 - 0.5, v = (Y[i] - gy0) * RES / 4 - 0.5, i0 = Math.floor(u), j0 = Math.floor(v);
    for (let j = j0; j < j0 + 2; j++) for (let k = i0; k < i0 + 2; k++) if (k >= 0 && j >= 0 && k < w && j < h) { const q = (1 - Math.abs(u - k)) * (1 - Math.abs(v - j)); sum[j * w + k] += q * z[i]; cnt[j * w + k] += q; }
  }
  return sum.map((s, i) => cnt[i] > 0.05 ? s / cnt[i] : 0);
}
function easeAt(x, y) {
  const w = gw >> 2, h = gh >> 2, e = ease[shape], u = clamp((x - gx0) * RES / 4 - 0.5, 0, w - 1.001), v = clamp((y - gy0) * RES / 4 - 0.5, 0, h - 1.001);
  const i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * w + i;
  return (e[k] * (1 - a) + e[k + 1] * a) * (1 - b) + (e[k + w] * (1 - a) + e[k + w + 1] * a) * b;
}

let key = "";
const TIERS = [[1, 10, 16], [0.8, 10, 16], [0.8, 6, 10], [0.64, 6, 10], [0.52, 5, 9]]; // share of the pixels, sky and shadow samples
let tier = 1; // the surface is large: start one step down, a machine that keeps up gets the full picture, and so does every still moment
const place = () => `left:${cl}px;top:${ct}px;width:${W - cl}px;height:${H - ct}px`;
function fitCanvas(s = TIERS[tier][0]) {
  const want = Math.min(2, Math.max(devicePixelRatio || 1, 1.5)) * s;
  canvas.style.cssText = place();
  const w = Math.round((W - cl) * want), h = Math.round((H - ct) * want);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}
let resizing = 0, resizedAt = -1e9;
function resize(force) {
  const r = first.getBoundingClientRect(), c = copy.getBoundingClientRect(), k = [r.width, r.height, c.right, c.height, devicePixelRatio].join();
  if (k === key && force !== true) return; // phones fire resize whenever the address bar moves
  key = k; clearTimeout(resizing); layout(); fitCanvas(); wake();
}
function resized() { // while somebody drags the edge of the window the picture is only stretched; the pins follow when it stops
  const now = performance.now(), steady = now - resizedAt > 400; resizedAt = now;
  if (steady) return resize();
  setStage(); const r = first.getBoundingClientRect(); area(r, (e) => { const b = e.getBoundingClientRect(); return { l: b.left - r.left, t: b.top - r.top, r: b.right - r.left, b: b.bottom - r.top }; });
  canvas.style.cssText = place(); clearTimeout(resizing); resizing = setTimeout(() => resize(), 150);
}

// ---------- Motion ----------
// Every pin has two layers: the shape it belongs to, and the dent somebody presses into it.
const WAVE = 0.44;                   // seconds the change of shape needs to cross the field
const TURN = { w: 12, z: 0.84 };     // spring that carries a pin to its new height
const SWELL = 17;                    // the wave lifts every pin a touch as it passes
const HEAL = { w: 2.8, z: 0.92 };    // the slow one that lets a dent rise again
const SNAP = { w: 31, z: 0.45 };     // and the springy one that answers at once when the finger leaves
const QUICK = 0.26;                  // share of a dent that snaps back
let shape = "hand", front = -1;      // shape on show; age of the travelling wave
let intro = reduce.matches ? null : { on: false, t: 0 };
let last = 0, raf = 0, seen = true, dirty = [0, 0];
const touches = new Map();           // fingers and pointers now on the surface

// exact solution of a damped spring over dt, one per class, so that no two neighbours move quite alike
function springs({ w, z }, dt, spread) {
  return Array.from({ length: CLASSES }, (_, c) => {
    const o = w * (1 + spread * (c / (CLASSES - 1) - 0.5)), wd = o * Math.sqrt(1 - z * z), E = Math.exp(-z * o * dt), C = Math.cos(wd * dt), N = Math.sin(wd * dt) / wd;
    return [E * (C + z * o * N), E * N, -E * o * o * N, E * (C - z * o * N)];
  });
}
function setShape(to) {
  if (to === shape) return;
  shape = to; if (!pins) return; // not on show yet
  front = 0; turned.fill(0); wake();
}
function pressDown(t, x0, y0, x1, y1) { // the path of one fingertip during this frame
  const e = easeAt(x1, y1), p = t.p, wide = t.wide, soft = give[shape];
  const r1 = (4.4 + 5.6 * p) * wide, deep = (0.8 + 2.7 * p) * (1 + 0.14 * Math.max(0, e - REST)) + t.sag;
  const light = Math.min(1, p / HOVER), firm = smooth(HOVER, 1, p); // a light touch, up to a full press
  const ux = x1 - x0, uy = y1 - y0, len = ux * ux + uy * uy || 1e-9, passed = 0.72 * Math.min(1, Math.sqrt(len) / (0.4 * r1));
  const j0 = clamp(Math.floor((Math.min(y0, y1) - r1) / ROW) - latJ, 0, rowStart.length - 1), j1 = clamp(Math.ceil((Math.max(y0, y1) + r1) / ROW) - latJ + 1, 0, rowStart.length - 1);
  for (let i = rowStart[j0], n = rowStart[j1]; i < n; i++) {
    const q = clamp(((X[i] - x0) * ux + (Y[i] - y0) * uy) / len), dx = X[i] - x0 - q * ux, dy = Y[i] - y0 - q * uy, d = dx * dx + dy * dy;
    if (d >= r1 * r1) continue;
    // a round bowl; the finger rests on the relief, so what lies lower than its tip gives way less
    const c = 1 - d / (r1 * r1), w = c * c * (1.35 - 0.35 * c), want = deep * w + Math.min(0, S[i] - e) * 0.8 * smooth(0, 0.7, w);
    if (want <= 0) continue;
    // the field can be pushed down to the floor, a raised shape only by a share of its height: dented, never cut through
    const up = Math.max(0, S[i] - flat[i]), most = (flat[i] - FLOOR) * (1 - smooth(0.1, 1.2, up)) + up * soft[i] * (0.58 * light + (1 - 0.58 * light) * firm);
    if (most < 0.01) continue;
    const s = want / most, g = want / Math.sqrt(Math.sqrt(1 + s * s * s * s));
    if (g > G[i]) G[i] = g;
    if (g * passed > P[i]) P[i] = g * passed; // a fast stroke leaves its trail at once, however rarely the mouse reports
  }
}
function pick(px, py, lift) { // where the pointer meets the relief
  let z = REST + HAND_H * 1.7;
  for (; z > 0; z -= 0.2) { const [x, y] = ground(px, py, z); if (easeAt(x, y) >= z) break; }
  return ground(px, py, Math.max(0, z - lift)); // aim at the bottom of the dent, so that it sits under the finger
}
function step(dt) {
  let moving = false;
  // the shape
  if (front >= 0) {
    const goal = relief[shape], still = reduce.matches; front += dt; moving = true;
    let left = 0;
    for (let i = 0; i < pins; i++) if (!turned[i]) {
      if (still || front >= delay[i]) { turned[i] = 1; T[i] = goal[i]; if (!still) SV[i] += SWELL * share[i]; } else left++;
    }
    if (!left) front = -1;
  }
  const A = springs(reduce.matches ? { w: 20, z: 0.98 } : TURN, dt, reduce.matches ? 0 : 0.16), B = springs(reduce.matches ? { w: 10, z: 0.98 } : HEAL, dt, 0.16), C = springs(reduce.matches ? { w: 20, z: 0.98 } : SNAP, dt, 0.2);
  // the fingers
  G.fill(0); P.fill(0);
  if (intro) stroke(dt);
  for (const [id, t] of touches) {
    const rate = t.goal > t.p ? 0.036 : 0.03, before = t.p;
    t.p += (t.goal - t.p) * (1 - Math.exp(-dt / rate)); if (Math.abs(t.goal - t.p) < 0.004) t.p = t.goal;
    const sag = t.goal >= 0.9 ? 0.6 : 0; t.sag += (sag - t.sag) * (1 - Math.exp(-dt / 0.3)); if (Math.abs(sag - t.sag) < 0.01) t.sag = sag; // held down, it keeps giving a little
    if (t.p !== before || t.p !== t.goal || t.sag !== sag) moving = true;
    if (t.path.length || t.x === undefined || t.p !== before) {
      const pts = t.path.length ? t.path : [t.at];
      for (const q of pts) { const [x, y] = q.length === 3 ? q : pick(q[0], q[1], (0.3 + 1.2 * t.p)); if (t.x !== undefined) pressDown(t, t.x, t.y, x, y); t.x = x; t.y = y; }
      t.path.length = 0;
    }
    pressDown(t, t.x, t.y, t.x, t.y);
  }
  // the pins
  const push = 1 - Math.exp(-dt / 0.026); let lo = pins, hi = -1;
  for (let i = 0; i < pins; i++) {
    const c = kind[i]; let live = false;
    let e = S[i] - T[i], v = SV[i];
    if (e || v) {
      const a = A[c], n = a[0] * e + a[1] * v; v = a[2] * e + a[3] * v; e = n; live = true;
      if (Math.abs(e) < 0.004 && Math.abs(v) < 0.03) e = v = 0;
      S[i] = T[i] + e; SV[i] = v;
    }
    const g = G[i], all = D[i] + Q[i];
    if (g - all > 0.004) { // sinking
      const n = Math.max(P[i], g + (all - g) * (1 - push)), to = g - n < 0.004 ? g : n;
      Q[i] = to * QUICK; D[i] = to - Q[i]; DV[i] = QV[i] = 0; live = true;
    } else {               // rising: a quick part and a slow part
      const gq = Math.fround(g * QUICK), gd = Math.fround(g - gq); // rounded like the stored values, so that rest is really rest
      e = D[i] - gd; v = DV[i];
      if (e || v) { const b = B[c], n = b[0] * e + b[1] * v; v = b[2] * e + b[3] * v; e = n; if (Math.abs(e) < 0.015 && Math.abs(v) < 0.05) e = v = 0; D[i] = gd + e; DV[i] = v; live = true; }
      e = Q[i] - gq; v = QV[i];
      if (e || v) { const b = C[c], n = b[0] * e + b[1] * v; v = b[2] * e + b[3] * v; e = n; if (Math.abs(e) < 0.004 && Math.abs(v) < 0.08) e = v = 0; Q[i] = gq + e; QV[i] = v; live = true; }
    }
    if (live) { moving = true; if (i < lo) lo = i; hi = i; }
  }
  if (hi >= 0) dirty = [Math.min(dirty[0], rowOf[lo] - latJ), Math.max(dirty[1], rowOf[hi] - latJ + 1)];
  return moving;
}


// ---------- Loading: up as the gripper, then the hand, then one unseen finger across the palm ----------
const STROKE = [[-27, 42], [-17, 57], [-3, 63], [10, 58], [18, 45]];
function stroke(dt) {
  if (!intro.on) return;
  const before = intro.t, t = (intro.t += dt), at = (s) => before < s && t >= s;
  if (at(1.3)) setShape("hand");
  const u = t - 2.4, land = 0.16, way = 0.95; // seconds: it lands, waits a moment, strokes across the palm and lifts off before the edge
  if (u >= 0 && u < land + way) {
    let g = touches.get("unseen");
    if (!g) touches.set("unseen", (g = { p: 0, goal: 0, sag: 0, wide: 0.82, path: [] }));
    const s = smooth(-0.04, 1.04, (u - land) / way) * (STROKE.length - 1), k = Math.min(STROKE.length - 2, Math.floor(s)), q = s - k;
    const P = (i) => STROKE[clamp(i, 0, STROKE.length - 1)], cr = (c) => { const [p0, p1, p2, p3] = [P(k - 1)[c], P(k)[c], P(k + 1)[c], P(k + 2)[c]]; return p1 + 0.5 * q * (p2 - p0 + q * (2 * p0 - 5 * p1 + 4 * p2 - p3 + q * (3 * (p1 - p2) + p3 - p0))); };
    g.goal = 0.74 * (1 - smooth(land + way - 0.16, land + way, u)); g.path.push([...fromShape(cr(0), cr(1)), 1]);
  } else touches.delete("unseen");
  if (u >= land + way) intro = null;
}
function skipIntro() {
  if (!intro) return;
  const on = intro.on; intro = null; touches.delete("unseen");
  if (!on) return;
  setShape(wanted());
}

// ---------- Drawing ----------
const TINT = 0.4;
function upload() {
  for (let i = 0; i < pins; i++) {
    const s = S[i], z = Math.max(s - D[i] - Q[i], 0.05), l = flat[i];
    Z[3 * i] = z; Z[3 * i + 1] = z + (s - z) * TINT; Z[3 * i + 2] = s - z; // a dent in the hand stays part of the hand: its tone does not follow all the way down
    lat[slot[i]] = z > l ? l + (z - l) * body[i] : z;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, highBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, Z);
  if (dirty[1] <= dirty[0]) return;
  // only the rows of the height texture that changed, plus their neighbours
  const pad = 1 << (LEVELS - 1), row = (j) => ((j + latJ) * ROW - gy0) * RES;
  const a = Math.max(0, Math.floor(row(dirty[0] - 1.5) / pad) * pad), b = Math.min(gh, Math.ceil(row(dirty[1] + 0.5) / pad) * pad);
  dirty = [1e9, -1e9]; if (b <= a) return;
  for (let j = a; j < b; j++) {
    const y = (gy0 + (j + 0.5) / RES) / ROW, r = Math.floor(y), v = y - r, o0 = (r & 1) * 0.5, o1 = 0.5 - o0;
    const p0 = (r - latJ) * latW, p1 = p0 + latW;
    for (let i = 0, k = j * gw; i < gw; i++, k++) {
      const x = gx0 + (i + 0.5) / RES - latI, x0 = x - o0, x1 = x - o1, i0 = x0 | 0, i1 = x1 | 0, f0 = x0 - i0, f1 = x1 - i1;
      field[k] = ((lat[p0 + i0] || 0) * (1 - f0) + (lat[p0 + i0 + 1] || 0) * f0) * (1 - v) + ((lat[p1 + i1] || 0) * (1 - f1) + (lat[p1 + i1 + 1] || 0) * f1) * v;
    }
  }
  gl.bindTexture(gl.TEXTURE_2D, fieldTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, a, gw, b - a, gl.RED, gl.FLOAT, field, a * gw);
  let src = field, w = gw;
  for (let l = 1; l < LEVELS; l++) {
    const m = mips[l - 1], mw = gw >> l, ma = a >> l, mb = b >> l;
    for (let j = ma; j < mb; j++) for (let i = 0; i < mw; i++) { const q = 2 * j * w + 2 * i; m[j * mw + i] = (src[q] + src[q + 1] + src[q + w] + src[q + w + 1]) / 4; }
    gl.texSubImage2D(gl.TEXTURE_2D, l, 0, ma, mw, mb - ma, gl.RED, gl.FLOAT, m, ma * mw); src = m; w = mw;
  }
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const lin = (hex) => rgb(hex).map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
function draw(samples = TIERS[tier]) {
  upload();
  const dark = isDark(), bg = dark ? "#0062b8" : "#0072ce";
  const common = (u, m) => {
    gl.uniformMatrix4fv(u.uM, false, m); gl.uniform1i(u.uF, 0); gl.uniform4f(u.uFm, gx0, gy0, RES / gw, RES / gh);
    gl.uniform1f(u.uRest, REST); gl.uniform1f(u.uR, RAD); gl.uniform1f(u.uD, 0.7);
  };
  gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, fieldTex);
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo); gl.viewport(0, 0, SHN, SHN); gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.useProgram(sprog);
  const clip = new Float32Array(SM); for (let c = 0; c < 4; c++) for (let q = 0; q < 3; q++) clip[c * 4 + q] = SM[c * 4 + q] * 2 - (c === 3 ? 1 : 0);
  common(SU, clip); shadowMesh();
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(...rgb(bg), 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, sizeTex); gl.activeTexture(gl.TEXTURE0);
  for (const [p, u] of [[prog, U], [pprog, PU]]) {
    gl.useProgram(p); common(u, M);
    gl.uniform1i(u.uS, 1); gl.uniform1i(u.uK, 2); gl.uniform1i(u.uSky, samples[1]); gl.uniform1i(u.uSun, samples[2]);
    gl.uniformMatrix4fv(u.uSM, false, SM); gl.uniform3fv(u.uL, LIGHT); gl.uniform3fv(u.uEye, eye);
    gl.uniform3fv(u.uBg, lin(bg)); gl.uniform3fv(u.uBgOut, rgb(bg)); gl.uniform3fv(u.uPin, dark ? [0.8, 0.81, 0.83] : [0.9, 0.905, 0.915]);
    gl.uniform1f(u.uKey, 0.48); gl.uniform1f(u.uExpo, dark ? 0.92 : 1.33);
    gl.uniform1f(u.uBounce, 0.86); gl.uniform1f(u.uSlit, 1.1); gl.uniform1f(u.uSoft, shadowScale); gl.uniform4fv(u.uCalm, calm); gl.uniform2f(u.uView, canvas.width / (W - cl), canvas.height); gl.uniform3fv(u.uField, lin(dark ? "#0062b8" : "#0072ce"));
    if (p === prog) (samples[1] < 10 ? plainMesh : pinMesh)();
    else { gl.disable(gl.CULL_FACE); gl.bindVertexArray(planeVao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
  }
  gl.bindVertexArray(null);
}

// Slower graphics chips get fewer pixels and samples, then fewer pins, never fewer frames
let pace = 16, late = 0, good = 0, firstPace = 0, retried = false, thin = false, capped = false;
function watch(gap) {
  if (gap > 250 || capped) return;
  pace += (gap - pace) * 0.15;
  late = pace > 17.8 ? late + 1 : 0; good = pace < 17.6 ? good + 1 : 0;
  if (late > 8) {
    if (!firstPace) firstPace = pace;
    late = 0;
    if (tier < TIERS.length - 1) { tier++; fitCanvas(); }
    else if (firstPace < 40 && pace > firstPace * 0.93) { capped = true; tier = 0; fitCanvas(); } // nothing helped: the browser itself runs at 30 (battery saver)
    else if (coarse < 1.4) thin = true;
    pace = 16;
  } else if (good > 240 && tier && !retried) { retried = true; good = 0; tier--; fitCanvas(); } // loading may have been the reason
}
function frame(now) {
  if (!seen) { raf = last = 0; return; }
  raf = -1; // busy: a change made from in here must not start a second loop
  const gap = last ? now - last : 0; last = now;
  if (gap) watch(gap);
  const moving = step(gap ? Math.min(0.25, gap / 1000) : 0.008); // the first frame after a rest answers at once
  draw();
  if (moving || intro?.on) raf = requestAnimationFrame(frame);
  else { raf = last = 0; setTimeout(settle, 160); }
}
function settle() { // at rest: one last frame at full sharpness, then no work at all
  if (raf) return;
  if (thin) { thin = false; coarse *= 1.2; resize(true); return; }
  if (tier) { fitCanvas(1); draw(TIERS[0]); }
}
function wake() { if (!raf && seen) { fitCanvas(); raf = requestAnimationFrame(frame); } }

// ---------- Fingers ----------
const HOVER = 0.3;
function put(id, x, y, goal, wide = 1) {
  const r = first.getBoundingClientRect(), at = [x - r.left, y - r.top];
  let t = touches.get(id);
  if (!t) touches.set(id, (t = { p: 0, sag: 0, path: [], at }));
  t.goal = goal; t.wide = wide; t.at = at; t.path.push(at);
}
function listen() {
  const pen = (e) => e.buttons & 1 ? 1 : HOVER;
  const at = (e) => {
    if (e.pointerType === "touch") return;
    skipIntro();
    for (const c of e.getCoalescedEvents?.() ?? []) put("mouse", c.clientX, c.clientY, pen(e));
    put("mouse", e.clientX, e.clientY, pen(e)); wake();
  };
  for (const n of ["pointermove", "pointerdown", "pointerup"]) canvas.addEventListener(n, at);
  canvas.addEventListener("pointerdown", (e) => { if (e.pointerType !== "touch") canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("mousedown", (e) => e.preventDefault()); // a drag strokes the pins, it does not select text
  for (const n of ["pointerleave", "pointercancel"]) canvas.addEventListener(n, (e) => { if (e.pointerType !== "touch") { touches.delete("mouse"); wake(); } });
  // every finger on the glass presses; passive listeners, so the page still scrolls
  const fingers = (e) => {
    skipIntro();
    const wide = Math.max(0.8, 50 / (10 * f / DIST)), here = new Set();
    for (const t of e.targetTouches) { here.add(t.identifier); put(t.identifier, t.clientX, t.clientY, 1, wide); }
    for (const id of touches.keys()) if (id !== "mouse" && !here.has(id)) touches.delete(id);
    wake();
  };
  for (const n of ["touchstart", "touchmove", "touchend", "touchcancel"]) canvas.addEventListener(n, fingers, { passive: true });
}

// ---------- The headline chooses the shape ----------
const lines = [...document.querySelectorAll("[data-shape]")];
let pointed = null, focused = null, held = null, holdTimer = 0, pointTimer = 0;
const wanted = () => pointed || focused || held || "hand";
const point = (to, wait) => { clearTimeout(pointTimer); pointTimer = setTimeout(() => { if (pointed !== to) { pointed = to; choose(); } }, wait); };
function choose() {
  const to = wanted();
  for (const l of lines) { l.setAttribute("aria-pressed", String(l.dataset.shape === to)); l.toggleAttribute("data-on", l.dataset.shape === (pointed || focused || held)); }
  canvas.setAttribute("aria-label", canvas.dataset[to]);
  if (intro) { intro.on ? skipIntro() : (intro = null); }
  setShape(to);
}
function hold(to) { // a tap or click keeps the shape for a while, so that it can be touched too
  held = to === "hand" || held === to ? null : to; clearTimeout(holdTimer);
  const release = () => { if (touches.size) { holdTimer = setTimeout(release, 2500); return; } held = null; choose(); };
  if (held) holdTimer = setTimeout(release, 6000);
}
function headline() {
  // on the surface it stays for as long as it is being touched
  canvas.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch" && pointed === "grip") clearTimeout(pointTimer); });
  canvas.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch" && pointed === "grip") point(null, 500); });
  for (const l of lines) {
    const s = l.dataset.shape;
    l.tabIndex = 0; l.setAttribute("role", "button");
    // a pointer that only rushes across, on its way to the surface, changes nothing; one that slows down does
    let last = null;
    l.addEventListener("pointerenter", (e) => { if (e.pointerType === "touch") return; last = e; point(s, 60); });
    l.addEventListener("pointermove", (e) => { if (e.pointerType === "touch" || pointed === s) return; const v = last ? Math.hypot(e.clientX - last.clientX, e.clientY - last.clientY) / Math.max(1, e.timeStamp - last.timeStamp) : 0; last = e; if (v > 0.55) point(s, 60); });
    // the gripper waits a little, long enough to go over and feel it
    l.addEventListener("pointerleave", (e) => { if (e.pointerType === "touch") return; pointed === "grip" ? point(null, 700) : point(pointed && null, 120); });
    l.addEventListener("focus", () => { if (l.matches(":focus-visible")) { focused = s; choose(); } });
    l.addEventListener("blur", () => { focused = null; choose(); });
    l.addEventListener("click", () => { hold(s); choose(); });
    l.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); hold(s); choose(); } });
  }
  for (const l of lines) l.setAttribute("aria-pressed", String(l.dataset.shape === "hand"));
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test) => { for (let i = 0; i < 300 && !test(); i++) await wait(12); };
async function begin() {
  await new Promise((r) => { try { new PerformanceObserver(r).observe({ type: "paint", buffered: true }); } catch {} setTimeout(r, 700); }); // the page itself is on screen first
  gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
  if (!gl || software()) { picture(); addEventListener("resize", setStage); return; }
  canvas.addEventListener("webglcontextlost", picture);
  // the driver compiles on its own time; ask only when the answer is there, because asking early would block the page
  const done = gl.getExtension("KHR_parallel_shader_compile")?.COMPLETION_STATUS_KHR, ordered = order(), sent = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
  const compiled = async () => { await until(() => gl.getSyncParameter(sent, gl.SYNC_STATUS) === gl.SIGNALED); if (done) await until(() => ordered.every((ready) => ready(done))); };
  maps.hand = await handMap(); maps.grip = gripMap(); maps.near = nearMap(); headline();
  // laid out once, when the lines have their final width
  await Promise.all([Promise.race([document.fonts ? document.fonts.ready : 0, wait(600)]), compiled()]);
  const made = []; for (const ready of ordered) { made.push(ready()); await wait(0); }
  if (root.classList.contains("still")) return; // lost meanwhile
  [[prog, U], [pprog, PU], [sprog, SU]] = made;
  setup(); resize(true); addEventListener("resize", resized); listen(); root.classList.add("live");
  if (intro) { intro.on = true; shape = "hand"; setShape("grip"); }
  document.fonts?.addEventListener?.("loadingdone", () => resize());
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) wake(); }).observe(canvas);
  reduce.addEventListener("change", () => { if (reduce.matches) skipIntro(); });
  systemDark.addEventListener("change", wake);
  new MutationObserver(wake).observe(root, { attributeFilter: ["data-theme"] });
}
// Without a graphics chip, or when it goes away, the still picture of the same surface is shown instead
const picture = () => { cancelAnimationFrame(raf); raf = 1; root.classList.add("still"); for (const l of lines) { l.removeAttribute("tabindex"); l.removeAttribute("role"); l.removeAttribute("aria-pressed"); } setStage(); };
const software = () => { const e = gl.getExtension("WEBGL_debug_renderer_info"); return e && /swiftshader|llvmpipe|software|basic render/i.test(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)); };
begin().catch((e) => { console.warn(e); picture(); });
