import { Vector2 } from "three";

// Every shader in the scene. Colours arrive as linear uniforms and leave as
// linear HDR; the last pass (GRADE) does the tone mapping.

const NOISE = /* glsl */ `
// The noise below only asks at whole-numbered corners, so integers give each corner its direction.
vec3 h3(vec3 p){
  uvec3 n=uvec3(ivec3(p)+32768);
  uvec3 h=(n.x*1597334673u+n.y*3812015803u+n.z*2798796413u)*uvec3(2246822519u,3266489917u,2029384663u);
  h^=h>>15u; h*=747796405u; h^=h>>16u;
  return vec3(h)/2147483647.5-1.;
}
float h1(vec3 p){ return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453); }
float noise(vec3 p){
  vec3 i=floor(p), f=fract(p), u=f*f*f*(f*(f*6.-15.)+10.);
  vec2 e=vec2(0.,1.);
  return mix(
    mix(mix(dot(h3(i),f), dot(h3(i+e.yxx),f-e.yxx),u.x), mix(dot(h3(i+e.xyx),f-e.xyx), dot(h3(i+e.yyx),f-e.yyx),u.x),u.y),
    mix(mix(dot(h3(i+e.xxy),f-e.xxy), dot(h3(i+e.yxy),f-e.yxy),u.x), mix(dot(h3(i+e.xyy),f-e.xyy), dot(h3(i+e.yyy),f-e.yyy),u.x),u.y),
    u.z);
}
float fbm(vec3 p){
  float a=.5, s=0.;
  for(int i=0;i<5;i++){ s+=a*noise(p); p=p*2.03+vec3(17.1,3.7,9.2); a*=.5; }
  return s;
}
`;

// ---------------------------------------------------------------- the sun

export const SUN_VERT = /* glsl */ `
uniform vec3 uFlareDir; uniform float uFlare, uFlow, uThink, uPulse;
varying vec3 vP, vD, vW;
${NOISE}
void main(){
  vP = normalize(position);
  vD = normalize(mat3(modelMatrix)*position);
  float face = smoothstep(.45,.8,vP.z);
  float b = noise(vD*2.6+uFlow*2.)*.05*(1.+uThink*.8)*(1.-face);
  b += uFlare*pow(max(dot(vD,uFlareDir),0.),16.)*.2 + uPulse*.02;
  vec4 w = modelMatrix*vec4(position*(1.+b),1.);
  vW = w.xyz;
  gl_Position = projectionMatrix*viewMatrix*w;
}`;

export const SUN_FRAG = /* glsl */ `
uniform float uFlow, uThink, uPulse, uFlare, uOpen, uHappy, uBrow, uTilt, uEyeW, uEyeH;
uniform float uWink, uMouth, uBlush, uEyes, uSpiral, uSpin, uPair, uPairTurn, uDark, uDim, uBright, uListen, uHeard;
uniform vec2 uGaze; uniform sampler2D uName;
uniform vec3 uFlareDir, uCam, uDeep, uMid, uHot, uWhite, uEye;
varying vec3 vP, vD, vW;
${NOISE}
float box(vec2 q, vec2 r){ float k=min(r.x,r.y); return length(max(abs(q)-(r-k),0.))-k; }

float eye(vec2 p, float side){
  float open = uOpen*(side>0.?1.-uWink:1.);
  vec2 r = vec2(.094*uEyeW*(1.+.45*uHappy), max(.165*uEyeH*open*(1.-.12*uHappy), .011));
  r.x *= 1.+.3*(1.-min(open,1.));
  // As a pair of stars the eyes circle each other, one passing in front.
  vec2 at = mix(vec2(side*.31,.05), vec2(side*cos(uPairTurn)*.30, .04-side*sin(uPairTurn)*.09), uPair);
  r = mix(r, vec2(.105+side*sin(uPairTurn)*.03), uPair);
  vec2 q = p - at - uGaze*vec2(.17,.11);
  float d = box(q, r);
  // The upper lid, level or slanted: inward is focus, outward is worry.
  d = max(d, (q.y-(r.y*(1.02-1.15*uBrow)+side*uTilt*q.x+step(uBrow,.001)*.2))*.92);
  // Smiling: the light bends into an arc.
  vec2 k = vec2(abs(q.x), q.y+.055), sc = vec2(.93,.37);
  float arc = (sc.y*k.x>sc.x*k.y ? length(k-sc*.112) : abs(length(k)-.112))-.031;
  return mix(d, arc, uHappy*(1.-uPair));
}

void main(){
  vec3 V = normalize(cameraPosition-vW);
  float ndv = max(dot(vD,V),0.);

  // Plasma: warped currents, bright filaments, fine granulation.
  vec3 q = vD*1.9+vec3(0.,uFlow,0.);
  vec3 w = vec3(noise(q*1.4+uFlow*1.3), noise(q*1.4+11.3-uFlow), noise(q*1.4+27.7));
  float n = fbm(q*1.25+w*1.15);
  float fil = max(1.-abs(noise(vD*6.+w*2.3+uFlow*1.6))*3.2,0.);
  float cell = noise(vD*21.+w*4.+uFlow*2.);
  float near = pow(max(dot(vD,uFlareDir),0.),10.)*uFlare;
  float h = .36+n*1.35+fil*fil*.2+cell*.13+uThink*.13+near*.5;
  vec3 col = mix(uDeep,uMid,smoothstep(.1,.5,h));
  col = mix(col,uHot,smoothstep(.48,.84,h));
  col = mix(col,uWhite,smoothstep(.84,1.2,h));
  col *= .42+.80*smoothstep(.2,1.1,h)+uThink*.35+near*1.4;
  float rim = pow(1.-ndv,2.4);
  col += mix(uMid,uHot,.3)*rim*1.25;
  // As a black hole only a thin ring of light is left at the edge.
  col = mix(col, vec3(.0012)+uHot*pow(1.-ndv,7.)*1.8, uDark);

  // The face: the plasma parts around a dark, curved pane of glass.
  float px = clamp(length(fwidth(vP))*.6,.0008,.02); // one pixel, measured on the sun
  if(vP.z>.2){
    float ang = acos(clamp(vP.z,-1.,1.));
    vec2 uv = vP.xy/max(length(vP.xy),1e-4)*ang;
    vec2 a = abs(uv-vec2(0.,.03))/vec2(.86,.55);
    float s0 = pow(pow(a.x,3.)+pow(a.y,3.),1./3.)-1.;
    // A slim solid frame holds the glass, taller at the brow, where the name sits.
    float gap = s0/clamp(length(a*a/vec2(.86,.55))/max((s0+1.)*(s0+1.),1e-3),.2,2.); // how far outside the glass
    float brow = smoothstep(.40,.25,abs(uv.x))*step(0.,uv.y);
    float wide = mix(.032,.222,brow);
    float glass = 1.-smoothstep(-px,px,gap);
    float s = (gap-wide)*1.7+n*.11+cell*.02;

    // Everything behind the glass sits deeper than its surface.
    vec3 v = normalize(uCam-vP);
    vec2 e = uv-v.xy/max(v.z,.35)*.13;

    vec3 g = mix(vec3(.004,.002,.008), vec3(.030,.008,.012), smoothstep(-.75,0.,s0));
    vec2 cellUv = e*27.; vec2 id = floor(cellUv)+.5; vec2 f = fract(cellUv)-.5;
    float dotm = smoothstep(.24,.12,length(f));
    float wave = smoothstep(.02,.45,noise(vec3(id*.13,uFlow*7.)));
    float inside = smoothstep(0.,-.3,s0);
    g += uEye*dotm*(.012+wave*(.03+.42*uThink)+uListen*.05+uHeard*.16)*inside;
    if(uSpiral>.001){
      vec2 c=id/27.-vec2(0.,.03); float cr=length(c), ca=atan(c.y,c.x);
      float arm=pow(.5+.5*cos(2.*(ca+2.3*log(cr*7.+.25)-uSpin)),3.);
      vec3 hue=mix(vec3(1.,.72,.42),uEye,smoothstep(.05,.5,cr));
      float far=length(e-vec2(0.,.03));
      g += hue*uSpiral*inside*(dotm*(arm*exp(-cr*1.7)*3.6+exp(-cr*cr*70.)*3.)+arm*exp(-far*3.2)*.16+exp(-far*far*60.)*.5);
    }

    float d = min(eye(e,-1.),eye(e,1.));
    float fill = 1.-smoothstep(-px,px,d);
    float out0 = max(d,0.);
    vec3 lit = uEye*(exp(-out0*30.)*.34+exp(-out0*9.)*.055)*(1.-fill)*min(1.,uOpen*2.2+.15);
    lit += mix(uEye,vec3(1.),.30+.35*smoothstep(0.,-.06,d))*fill*1.35;
    vec2 m = (e-vec2(0.,-.235))/vec2(.075,.02+.105*uMouth);
    lit += uEye*uMouth*(1.-smoothstep(.06,.14,abs(length(m)-.86)))*.9;
    lit *= uEyes;
    vec2 ck = vec2(abs(e.x)-.47, e.y+.17);
    g += vec3(1.,.22,.26)*uBlush*exp(-dot(ck*vec2(1.,1.5),ck*vec2(1.,1.5))*90.)*.55;
    g += lit;

    // Heat bleeding in from the edge, then the reflections on the pane.
    g += uMid*exp(min(s0,0.)*13.)*.32;
    vec2 dir = uv/max(length(uv),1e-3);
    float sheen = exp(-pow((s0+.17)/.035,2.))*smoothstep(.35,1.,dot(dir,normalize(vec2(-.75,.66))));
    sheen += .5*exp(-pow((s0+.13)/.025,2.))*smoothstep(.8,1.,dot(dir,normalize(vec2(.8,-.6))));
    g += mix(uHot,vec3(1.),.5)*sheen*.20;

    col += uHot*exp(-abs(s)*24.)*(.75+.5*uThink);
    col = mix(col,mix(g,lit*.8,uDark),glass);

    float into = min(gap-wide,0.);
    vec2 at = vec2(uv.x/.44,(gap-wide*.5)/.235)+.5;
    vec3 metal = vec3(.010,.010,.016)+uEye*.16*exp(-max(gap,0.)/.007)+uHot*(1.-uDark)*(.45*exp(into/.009)+.05*exp(into/.05));
    metal += mix(uEye,vec3(1.),.45*uHeard)*(texture2D(uName,at).r*(.85+1.5*uHeard)+texture2D(uName,at,4.).r*(.14+.75*uHeard))*step(0.,uv.y);
    col = mix(col,metal,smoothstep(-px,px,gap)*(1.-smoothstep(wide-px,wide+px,gap)));
  }
  col *= (1.+uPulse*.55+uBright*.9)*(1.-uDim);
  gl_FragColor = vec4(col,1.);
}`;

export const CORONA_FRAG = /* glsl */ `
uniform sampler2D uCloud; uniform float uFlow, uThink, uPulse, uDark, uDim, uBright, uListen, uHush; uniform vec3 uMid, uRose;
varying vec2 vUv;
void main(){
  vec2 p = (vUv-.5)*7.;
  float r = length(p);
  if(r<.8||r>3.5) discard;
  vec2 d = p/r;
  float ray = pow(max(.52+texture2D(uCloud,d*.42+vec2(r*.035-uFlow*.20,.3)).r*1.35,0.),2.4);
  float fine = pow(max(.5+texture2D(uCloud,d*.95+vec2(.7,r*.05-uFlow*.34)).g*1.1,0.),2.);
  float o = max(r-1.,0.);
  float g = exp(-o*7.)*.80 + exp(-o*1.55)*.20*(.18+ray*1.5+fine*ray*1.1);
  g *= smoothstep(3.5,1.9,r);
  vec3 c = mix(mix(uMid,vec3(1.,.42,.10),.55),uRose,smoothstep(.25,1.7,o)*.8);
  vec3 lit = c*g*(.8+.55*uThink+uPulse*.7+uBright*.9)*(1.-uDim*.92)*(1.-uHush*.5)*(1.+uListen);
  // Round a black hole: the photon ring, and the far side of the disk bent up over the top.
  float side = 1.-.45*p.x/r;
  float bent = exp(-pow((r-1.13)/.030,2.))*1.5 + exp(-pow((r-1.36)/.13,2.))*(.35+.65*smoothstep(-.35,.6,p.y/r))*(.7+fine*.5);
  lit = mix(lit, vec3(1.,.56,.24)*bent*side*1.15 + c*exp(-o*2.4)*.10, uDark);
  gl_FragColor = vec4(lit,1.);
}`;

export const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;

export const LOOP_VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vN, vW;
void main(){
  vUv=uv; vN=normalize(mat3(modelMatrix)*normal);
  vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}`;
export const LOOP_FRAG = /* glsl */ `
uniform float uFlow, uLife, uSeed; uniform vec3 uHot, uMid;
varying vec2 vUv; varying vec3 vN, vW;
${NOISE}
void main(){
  float body = pow(abs(dot(normalize(vN),normalize(cameraPosition-vW))),1.4);
  float n = .5+noise(vec3(vUv.x*7.-uFlow*7.,vUv.y*2.,uSeed))*1.3;
  float grow = smoothstep(0.,.35,uLife)*smoothstep(1.,.6,uLife);
  float tip = smoothstep(vUv.x-.12,vUv.x,uLife*2.6);
  float ends = mix(1.,.35,sin(vUv.x*3.1416));
  gl_FragColor = vec4(mix(uMid,uHot,ends*n)*body*body*max(n,0.)*max(n,0.)*grow*tip*1.5*ends,1.);
}`;

export const COLLAR_VERT = /* glsl */ `
attribute float aI; varying float vI; varying vec3 vN, vW;
void main(){
  vI=aI;
  mat4 m = modelMatrix*instanceMatrix;
  vN = normalize(mat3(m)*normal);
  vec4 w = m*vec4(position,1.); vW=w.xyz;
  gl_Position = projectionMatrix*viewMatrix*w;
}`;
export const COLLAR_FRAG = /* glsl */ `
uniform float uFlow, uThink, uListen, uGlint; uniform vec3 uHot, uEye;
varying float vI; varying vec3 vN, vW;
${NOISE}
void main(){
  vec3 toSun = normalize(-vW);
  float in0 = max(dot(vN,toSun),0.);
  float edge = pow(1.-abs(dot(vN,toSun)),2.);
  vec3 c = vec3(.012,.010,.017)+uHot*(in0*.55+edge*.10);
  float outer = max(-dot(vN,toSun),0.);
  float on = smoothstep(.08,.3,noise(vec3(vI*.21,uFlow*9.,2.)));
  c += uEye*on*outer*(.10+.75*uThink)*(1.-min(uListen*3.,1.));
  c += uEye*uListen*1.5;
  float run = abs(fract(vI/150.-uFlow*4.)-.5)*2.;
  c += vec3(1.,.9,.7)*uGlint*(.12+1.6*smoothstep(.90,1.,run));
  gl_FragColor = vec4(c,1.);
}`;

// ---------------------------------------------------------------- the disc

// The arms are a density wave: each mote rides its own ellipse, and the
// ellipses turn with radius, so dust flows through arms that never wind up.
const DISC = /* glsl */ `
uniform float uTime;
float twist(float r){ return -2.05*log(r/4.)+uTime*.012; }
float armAt(float r, float phi){ return .5+.5*cos(2.*(phi-twist(r))); }
`;

export const DUST_VERT = /* glsl */ `
attribute vec4 aS; attribute float aHue; // aS: orbit size, start angle, height, grain size
uniform float uPx, uHush; uniform vec3 uC0,uC1,uC2,uC3;
varying vec3 vC; varying float vA;
${DISC}
void main(){
  float a=aS.x;
  float ecc=.24*smoothstep(4.5,11.,a);
  float th=aS.y+uTime*1.05*pow(a,-1.25);
  vec2 e=vec2(a*cos(th),a*(1.-ecc)*sin(th));
  float t=twist(a), c=cos(t), s=sin(t);
  vec2 p=vec2(c*e.x-s*e.y, s*e.x+c*e.y);
  float r=length(p);
  float arm=pow(armAt(r,atan(p.y,p.x)),2.2);
  float y=aS.z*(.12+.024*a)*(1.+arm*.5);
  vec4 mv=viewMatrix*vec4(p.x,y,p.y,1.);
  gl_Position=projectionMatrix*mv;

  float k=clamp((r-4.)/38.+(aHue-.5)*.22,0.,1.);
  vC=mix(uC0,uC1,smoothstep(0.,.2,k));
  vC=mix(vC,uC2,smoothstep(.16,.5,k));
  vC=mix(vC,uC3,smoothstep(.45,1.,k));
  float bright=mix(.16,1.25,arm)*(1.+2.6*pow(aHue,14.));
  vC*=bright*(1.-.62*uHush);

  float px=aS.w*uPx/-mv.z;
  vA=min(px,1.)*smoothstep(1.5,7.,-mv.z)*smoothstep(4.1,5.4,a)*smoothstep(47.,34.,a);
  gl_PointSize=clamp(px,1.,18.);
}`;
export const DUST_FRAG = /* glsl */ `
varying vec3 vC; varying float vA;
void main(){
  float d=length(gl_PointCoord-.5)*2.;
  float a=exp(-d*d*3.2)*smoothstep(1.,.7,d);
  gl_FragColor=vec4(vC*a*vA*.80,1.);
}`;

/** A message on its way to the sun: every grain has its own start, delay and path. */
export const SWARM_VERT = /* glsl */ `
attribute vec4 aR; uniform vec3 uFrom, uWide, uVia, uTo, uRight, uUp, uMid, uHot, uWhite; uniform float uT, uMany, uRise, uSpread, uDpr;
varying vec3 vC; varying float vA;
void main(){
  // Most set off together; the rest trail behind.
  float t=clamp((uT-pow(aR.x,1.5)*uSpread)/(uRise*(.82+.36*aR.w)),0.,1.), k=t*t*(3.-2.*t);
  // They leave as wide as the sentence, then draw together into a loose, slowly turning stream.
  float side=aR.z*2.-1.;
  vec3 from=uFrom+uWide*(side+.12*sin(aR.w*50.))+uUp*(aR.y-.5)*length(uWide)*.3;
  vec3 p=mix(mix(from,uVia,k),mix(uVia,uTo,k),k);
  float far=-(viewMatrix*vec4(p,1.)).z, turn=aR.w*6.2831853+k*(2.5+3.*aR.y);
  float loose=(.15+.85*sqrt(aR.y))*smoothstep(0.,.3,k)*(1.-.72*smoothstep(.55,1.,k));
  p+=(uRight*cos(turn)+uUp*sin(turn))*loose*far*.024;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  float big=pow(fract(aR.w*7.31+aR.x*3.7),5.);
  gl_PointSize=max((4.2+6.*big)*uDpr,4.6); // any smaller and a grain turns into a square
  float pale=fract(aR.z*5.13+aR.y);
  // The sun's own colours: mostly fire, a few grains nearly white.
  vC=mix(mix(uMid,uHot,smoothstep(-.15,.45,pale)),uWhite,smoothstep(.7,1.,pale)*.7)*(2.9+2.6*big);
  float blink=.72+.28*sin(uT*(9.+8.*aR.z)+aR.w*40.);
  vA=step(fract(aR.x*9.7+aR.z*3.3),uMany)*blink*smoothstep(0.,.14,t)*(1.-smoothstep(.95,1.,t));
}`;
export const SWARM_FRAG = /* glsl */ `
varying vec3 vC; varying float vA;
void main(){ float d=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vC*vA*exp(-d*d*6.)*smoothstep(1.,.6,d),1.); }`;

export const HAZE_VERT = /* glsl */ `
varying vec2 vP; varying float vD;
void main(){
  vP=position.xy;
  vec4 mv=viewMatrix*vec4(vP.x,0.,vP.y,1.); vD=-mv.z;
  gl_Position=projectionMatrix*mv;
}`;
export const CLOUD_FRAG = /* glsl */ `
varying vec2 vUv;
${NOISE}
void main(){ vec3 p=vec3(vUv*7.,1.); gl_FragColor=vec4(fbm(p),fbm(p*1.6+vec3(31.,7.,3.)),0.,1.); }`;

export const HAZE_FRAG = /* glsl */ `
uniform sampler2D uCloud; uniform float uHush; uniform vec3 uC0,uC1,uC2,uC3;
varying vec2 vP; varying float vD;
${DISC}
void main(){
  float r=length(vP), phi=atan(vP.y,vP.x);
  float arm=pow(armAt(r,phi),1.6);
  float t=uTime*.02, c=cos(t), s=sin(t);
  vec2 q=mat2(c,-s,s,c)*vP;
  float n=texture2D(uCloud,q*.030).r+.35*texture2D(uCloud,vP*.071+uTime*.0016).g;
  float lane=smoothstep(.02,.32,texture2D(uCloud,q*.043+.37).g);
  float a=(.10+arm*.95)*max(.42+n*1.7,0.)*(1.-lane*.65);
  a*=smoothstep(4.2,8.,r)*smoothstep(45.,20.,r)*smoothstep(2.,9.,vD);
  float k=clamp((r-4.)/38.,0.,1.);
  vec3 col=mix(uC0,uC1,smoothstep(0.,.2,k)); col=mix(col,uC2,smoothstep(.16,.5,k)); col=mix(col,uC3,smoothstep(.45,1.,k));
  gl_FragColor=vec4(col*a*.115*(1.-.6*uHush),1.);
}`;

/** The fog painted at half size, laid back over the disc so planets still stand in front of it. */
export const FOG_FRAG = /* glsl */ `
uniform sampler2D uFog; uniform vec2 uTexel;
void main(){ gl_FragColor=vec4(texture2D(uFog,gl_FragCoord.xy*uTexel).rgb,1.); }`;

// ---------------------------------------------------------------- the sky

export const SKY_VERT = /* glsl */ `
varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;
export const SKY_FRAG = /* glsl */ `
varying vec3 vP;
${NOISE}
void main(){
  vec3 d=normalize(vP);
  float n=fbm(d*2.1+4.), m=fbm(d*3.4+n*1.6+20.);
  float band=exp(-pow(dot(d,normalize(vec3(.35,.8,-.48)))*2.4,2.));
  vec3 c=vec3(.0022,.0016,.0050);
  c+=vec3(.020,.007,.026)*smoothstep(.0,.55,n+.18)*(.35+band);
  c+=vec3(.004,.010,.026)*smoothstep(.0,.5,m+.12)*(.3+band*.9);
  c*=1.-.6*smoothstep(.05,.4,fbm(d*5.+9.))*band;
  gl_FragColor=vec4(c,1.);
}`;
export const STAR_VERT = /* glsl */ `
attribute vec3 aC; attribute vec2 aS; uniform float uTime, uDpr, uHush; varying vec3 vC;
void main(){
  vC=aC*(1.+2.2*uHush)*(.75+.25*sin(uTime*aS.y+aS.y*40.));
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  gl_PointSize=aS.x*uDpr;
}`;
export const STAR_FRAG = /* glsl */ `
varying vec3 vC;
void main(){ float d=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vC*exp(-d*d*4.)*smoothstep(1.,.6,d),1.); }`;

// ---------------------------------------------------------------- planets

export const PLANET_VERT = /* glsl */ `
varying vec3 vP, vN, vW;
void main(){
  vP=normalize(position); vN=normalize(mat3(modelMatrix)*normal);
  vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}`;

export const PLANET_FRAG = /* glsl */ `
uniform int uType; uniform float uSeed, uHeat, uWork, uFail, uDone, uTime, uDim, uTok;
uniform vec3 uA, uB, uC, uAir, uStatus;
varying vec3 vP, vN, vW;
${NOISE}
vec2 voro(vec3 p){
  vec3 i=floor(p), f=fract(p); float a=9., b=9.;
  for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)for(int z=-1;z<=1;z++){
    vec3 g=vec3(x,y,z), o=h3(i+g)*.5+.5; float d=length(g+o-f);
    if(d<a){b=a;a=d;} else if(d<b) b=d;
  }
  return vec2(a,b-a);
}
void main(){
  vec3 V=normalize(cameraPosition-vW), N0=normalize(vN), L=normalize(-vW), p=vP, s=vec3(uSeed);
  float h=0., gloss=0., cloud=0.; vec3 col, emit=vec3(0.);

  if(uType==0){            // oceans, land, cloud
    h=fbm(p*2.3+s);
    float land=smoothstep(.0,.05,h);
    col=mix(uA*(.7+.6*smoothstep(-.3,0.,h)), mix(uB,uC,smoothstep(.08,.32,h)), land);
    col=mix(col,vec3(.86,.9,.95),smoothstep(.8,.9,abs(p.y)+h*.25));
    gloss=1.-land; h=max(h,0.);
    vec3 cp=p*2.6+s+vec3(uTime*.02,0.,0.);
    cloud=smoothstep(.06,.36,fbm(cp+fbm(cp*1.4)*.9));
    col=mix(col,vec3(.92),cloud*.8);
  } else if(uType==1){     // gas bands and a storm
    float w=fbm(p*vec3(1.6,3.,1.6)+s+vec3(uTime*.015,0.,0.));
    float b=p.y*4.6+w*1.15;
    col=mix(uA,uB,.5+.5*sin(b*3.+uSeed));
    col=mix(col,uC,smoothstep(.1,.42,fbm(vec3(p.x*1.6,p.y*13.,p.z*1.6)+s+w)));
    vec3 c=normalize(vec3(.72,-.32,.6));
    float st=length((p-c)*vec3(1.,1.9,1.));
    col=mix(col,uC*1.15,smoothstep(.34,.2,st)*(.65+.35*sin(st*46.-uTime*.4)));
  } else if(uType==2){     // ice, split by long fractures
    float w=fbm(p*2.+s);
    float cr=pow(max(1.-abs(noise(p*2.7+w*1.3+s))*3.4,0.),5.)+.6*pow(max(1.-abs(noise(p*5.6-w+s))*3.2,0.),6.);
    col=mix(uA,uB,smoothstep(-.25,.3,w)); col=mix(col,uC,clamp(cr,0.,1.)*.85);
    gloss=.7; h=w*.35-cr*.12;
  } else if(uType==3){     // cratered rock
    vec2 v=voro(p*3.+s), v2=voro(p*7.+s);
    float c1=smoothstep(.42,.28,v.x), rimr=smoothstep(.08,0.,abs(v.x-.40));
    h=fbm(p*3.+s)*.5-c1*.18+rimr*.12-smoothstep(.36,.2,v2.x)*.08;
    col=mix(uA,uB,smoothstep(-.35,.35,h)); col=mix(col,uC,rimr*.6);
  } else {                 // plated world, light in the seams
    vec2 v=voro(p*2.6+s);
    float seam=smoothstep(.09,.015,v.y);
    h=smoothstep(.0,.14,v.y)*.3+fbm(p*6.+s)*.08;
    col=mix(uA,uB,.5+.5*sin(v.x*7.+uSeed));
    col=mix(col,uA*.3,seam); emit+=uC*seam*.55; gloss=.6;
  }

  // Relief from screen-space slopes, kept soft so small planets don't sparkle.
  vec3 dx=dFdx(vW), dy=dFdy(vW), r1=cross(dy,N0), r2=cross(N0,dx);
  float det=dot(dx,r1), b=h*(1.-cloud)*.11;
  vec3 N=normalize(abs(det)*N0-sign(det)*(dFdx(b)*r1+dFdy(b)*r2)+N0*1e-7);

  float sun=smoothstep(-.12,1.,dot(N,L)), day=smoothstep(-.2,.3,dot(N0,L)), ndv=max(dot(N0,V),0.);
  vec3 light=vec3(1.,.80,.60)*2.5*sun;
  vec3 c=col*(light+vec3(.05,.05,.09)+vec3(.20,.21,.30)*max(dot(N,normalize(V+vec3(-.5,.8,0.))),0.));
  c+=vec3(1.,.82,.6)*pow(max(dot(reflect(-L,N),V),0.),42.)*gloss*1.3*(1.-cloud);

  // The dark side shows the work: lit veins that pulse while the agent runs.
#ifdef SAVER
  if(day<1.&&uWork>0.){
#endif
  float vn=noise(p*2.1+s*1.7);
  float vein=pow(max(1.-abs(vn)*8.,0.),3.)*(.45+.55*sin(vn*34.+noise(p*2.+s)*16.-uTime*3.4));
  vec3 cid=floor(p*13.); float city=step(.80,h1(cid+s))*smoothstep(.42,.12,length(fract(p*13.)-.5));
  emit+=uStatus*(max(vein,0.)*.95+city*1.3*smoothstep(-.1,.25,vn))*(1.-day)*uWork;
#ifdef SAVER
  }
#endif

  // Newborn planets are molten; failing ones crack open again.
#ifdef SAVER
  if(uHeat>0.||uFail>0.){
#endif
  float cr=pow(max(1.-abs(fbm(p*3.1+s+uTime*.05))*4.2,0.),3.);
  float lv=cr+.5+fbm(p*4.+s)*1.1;
  vec3 lava=mix(vec3(.10,.008,.006),vec3(1.25,.20,.03),smoothstep(.35,.95,lv)); lava=mix(lava,vec3(1.9,.85,.28),smoothstep(1.,1.6,lv));
  float hot=smoothstep(1.05-uHeat*1.35,1.5-uHeat*1.1,lv*.75+.1);
  c=mix(c,lava,clamp(hot*step(.001,uHeat)+uHeat*uHeat*.8,0.,1.));
  c=mix(c*(1.-uFail*.65),c+vec3(3.2,.22,.12)*cr*2.,uFail);
#ifdef SAVER
  }
#endif
  emit+=vec3(1.6,.10,.08)*uFail*pow(1.-ndv,2.);

  float fres=pow(1.-ndv,3.);
  c+=mix(uAir,uStatus,.35)*fres*(.09+day*.60)*(1.-uHeat*.6);
  c=c*(1.+.35*uTok)+emit*(1.+1.4*uTok)+uStatus*uTok*(.10+.55*fres);
  c=mix(c,uStatus*(1.1+1.5*fres),uDone*.62);
  gl_FragColor=vec4(c*uDim,1.);
}`;

export const AIR_FRAG = /* glsl */ `
uniform vec3 uAir, uStatus; uniform float uHeat, uGlow;
varying vec3 vP, vN, vW;
void main(){
  vec3 V=normalize(cameraPosition-vW), N=normalize(vN);
  float k=clamp(-dot(N,V)/.507,0.,1.);
  float day=smoothstep(-.45,.6,dot(N,normalize(-vW)));
  vec3 c=mix(mix(uAir,uStatus,.5),vec3(1.6,.5,.12),uHeat*.8);
  gl_FragColor=vec4(c*pow(k,2.4)*(.05+.62*day*day+uHeat*.3)*uGlow,1.);
}`;

export const RING_VERT = /* glsl */ `
varying vec2 vL; varying vec3 vW;
void main(){ vL=position.xy; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;
export const RING_FRAG = /* glsl */ `
uniform vec3 uA, uC, uPos; uniform float uSeed, uFade, uR;
varying vec2 vL; varying vec3 vW;
${NOISE}
void main(){
  float r=length(vL);
  float b=.5+noise(vec3(r*13.,uSeed,0.))*1.2+noise(vec3(r*41.,uSeed,4.))*.5;
  b*=smoothstep(1.32,1.42,r)*smoothstep(2.15,2.02,r)*(1.-.85*smoothstep(.035,.015,abs(r-1.78)));
  // The planet's own shadow falls across its ring.
  vec3 L=normalize(-vW), o=vW-uPos; float t=dot(o,L);
  float sh=t<0.?smoothstep(uR*.85,uR*1.08,length(o-L*t)):1.;
  gl_FragColor=vec4(mix(uA,uC,b)*(.12+1.5*sh),clamp(b,0.,1.)*.8*uFade);
}`;

export const HALO_FRAG = /* glsl */ `
uniform float uTime, uWait, uSel, uCheck; uniform vec3 uColor;
varying vec2 vUv;
void main(){
  vec2 p=(vUv-.5)*2.; float r=length(p), a=atan(p.y,p.x), w=fwidth(r)*1.1, o=0.;
  for(int i=0;i<2;i++){
    float k=fract(uTime*.42+float(i)*.5), rr=mix(.36,.92,k);
    o+=smoothstep(w*1.6,0.,abs(r-rr))*(1.-k)*smoothstep(0.,.12,k)*1.1*uWait;
  }
  o+=smoothstep(w*1.4,0.,abs(r-.40))*.75*uWait;
  float tick=smoothstep(.55,.62,abs(cos(a*2.+uTime*.25)));
  o+=smoothstep(w*1.3,0.,abs(r-.52))*tick*.8*uSel;
  if(uCheck>.001){
    float dash=smoothstep(-.15,.15,sin(a*14.)), arc=smoothstep(1.1,.0,mod(uTime*1.1-a,6.2831853));
    o+=smoothstep(w*1.4,0.,abs(r-.43))*(dash*.42+arc*1.2)*uCheck;
  }
  vec3 c=uColor*o;
  gl_FragColor=vec4(c,1.);
}`;

export const TRAIL_VERT = /* glsl */ `
attribute float aT; varying float vT; varying float vD;
void main(){ vT=aT; vec4 mv=modelViewMatrix*vec4(position,1.); vD=-mv.z; gl_Position=projectionMatrix*mv; }`;
export const TRAIL_FRAG = /* glsl */ `
uniform float uAng, uFade, uRush; uniform vec3 uStatus; varying float vT; varying float vD;
void main(){
  float b=mod(uAng-vT,6.2831853)/6.2831853;
  float a=.045+.75*pow(1.-b,7.)*(1.+1.2*uRush);
  gl_FragColor=vec4(uStatus*a*uFade*smoothstep(2.,8.,vD),1.);
}`;

export const SPARK_VERT = /* glsl */ `
attribute vec3 aV; attribute vec3 aC; attribute vec4 aB; // birth, life, size, drag
uniform float uTime, uPx; varying vec3 vC;
void main(){
  float age=uTime-aB.x, u=age/aB.y;
  if(age<0.||u>=1.){ gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=0.; vC=vec3(0.); return; }
  vec3 p=position+aV*(1.-exp(-aB.w*age))/aB.w;
  vec4 mv=viewMatrix*vec4(p,1.);
  gl_Position=projectionMatrix*mv;
  float px=aB.z*(1.-u*.6)*uPx/-mv.z;
  vC=aC*pow(1.-u,1.6)*min(px,1.);
  gl_PointSize=clamp(px,1.,40.);
}`;

/** Lines that say how agents relate: a reviewer's tie, a moon ring with its share done. */
export const LINE_FRAG = /* glsl */ `
uniform float uFade, uShare, uFlowing, uTime; uniform vec3 uColor, uLit; varying float vT; varying float vD;
void main(){
  float a=.20+uFlowing*(.15+.75*pow(1.-abs(fract(vT-uTime*.55)-.5)*2.,8.));
  vec3 c=vT<uShare?uLit*1.0:uColor*a;
  gl_FragColor=vec4(c*uFade*smoothstep(1.5,6.,vD),1.);
}`;

export const GLOW_FRAG = /* glsl */ `
uniform vec3 uColor; uniform float uFade; varying vec2 vUv;
void main(){ float r=length(vUv-.5)*2.; gl_FragColor=vec4(uColor*uFade*(exp(-r*r*26.)*.9+exp(-r*4.6)*.20)*smoothstep(1.,.5,r),1.); }`;

// ---------------------------------------------------------------- the shows

/** A flat ring round the sun: ice for Saturn, fire for the black hole. */
export const BAND_FRAG = /* glsl */ `
uniform float uK, uHeat, uTime; varying vec2 vL; varying vec3 vW;
${NOISE}
void main(){
  float r=length(vL), a=atan(vL.y,vL.x);
  float ice=.5+noise(vec3(r*15.,3.,0.))*1.2+noise(vec3(r*47.,3.,4.))*.5;
  ice*=1.-.85*smoothstep(.035,.012,abs(r-1.80));
  float turn=a-uTime*2.6/pow(r,1.5);
  float gas=pow(max(.55+noise(vec3(cos(turn)*3.4,sin(turn)*3.4,r*7.))*1.3,0.),1.6)*exp(-(r-1.3)*1.7)*1.7;
  vec3 V=normalize(cameraPosition-vW), along=normalize(vec3(-vW.z,0.,vW.x));
  gas*=1.+.75*dot(along,V);          // the side coming toward you is brighter
  vec3 c=mix(vec3(.92,.80,.64)*ice*.75, mix(vec3(1.,.22,.05),vec3(1.,.74,.42),clamp(gas,0.,1.))*gas*1.35, uHeat);
  float edge=smoothstep(1.30,1.36,r)*smoothstep(2.15,1.95,r);
  gl_FragColor=vec4(c*edge*uK,1.);
}`;

/** What rushes past while the sun looks down a wormhole. */
export const WARP_FRAG = /* glsl */ `
uniform float uK, uSpin; uniform vec2 uSize; varying vec2 vUv;
${NOISE}
void main(){
  vec2 p=(vUv-.5)*uSize; vec3 c=vec3(0.);
  float r=length(p)+1e-3, a=atan(p.y,p.x);
  float z=log(r/2.6);
  vec3 d=vec3(cos(a)*2.1,sin(a)*2.1,z*1.5-uSpin*.9);
  float wall=pow(max(.5+noise(d)*1.1+noise(d*2.3)*.45,0.),3.);
  c+=mix(vec3(.10,.16,.95),vec3(.62,.16,.85),.5+.5*sin(z*1.7-uSpin*.6))*wall*.30*smoothstep(-.1,1.2,z);
  for(int i=0;i<3;i++){
    float n=70.+float(i)*46., q=(a/6.2831853+.5)*n, id=floor(q), h=h1(vec3(id,float(i),1.));
    float s=fract(z*.34*(.6+h)-uSpin*(.16+.22*h)+h1(vec3(id,float(i),12.)));
    float thin=exp(-pow((fract(q)-.5)*r*6.2831853/n/(.022+.012*r*.2),2.));
    c+=mix(vec3(.62,.80,1.),vec3(1.,.86,.72),h)*thin*smoothstep(0.,.06,s)*smoothstep(.42,.08,s)*.75*smoothstep(.05,.9,z);
  }
  vec2 e=abs(vUv-.5)*2.; c*=smoothstep(1.,.8,max(e.x,e.y));
  gl_FragColor=vec4(c*uK,1.);
}`;

/** Draws a figure stroke by stroke beside the sun: a check mark, or stars being joined. */
export const SKETCH_FRAG = /* glsl */ `
uniform vec4 uSeg[16]; uniform vec3 uDot[14]; uniform int uSegs, uDots; uniform float uK, uDraw, uWide, uTime; uniform vec3 uColor;
varying vec2 vUv;
void main(){
  vec2 p=(vUv-.5)*10.; vec3 c=vec3(0.); float pen=uDraw*float(uSegs);
  for(int i=0;i<16;i++){
    if(i>=uSegs) break;
    float k=clamp(pen-float(i),0.,1.); if(k<=0.) break;
    vec2 a=uSeg[i].xy, b=mix(a,uSeg[i].zw,k), pa=p-a, ba=b-a;
    float d=length(pa-ba*clamp(dot(pa,ba)/max(dot(ba,ba),1e-5),0.,1.));
    c+=uColor*(smoothstep(uWide,uWide*.45,d)*(uWide>.05?1.5:.55)+exp(-d*(uWide>.05?6.:14.))*(uWide>.05?.30:.10));
    if(k<1.) c+=vec3(1.)*exp(-dot(p-b,p-b)*60.)*1.4;
  }
  for(int i=0;i<14;i++){
    if(i>=uDots) break;
    vec2 q=p-uDot[i].xy; float s=uDot[i].z, on=smoothstep(float(i)/float(uDots)*.8,float(i)/float(uDots)*.8+.2,uDraw*1.4), tw=.88+.12*sin(uTime*2.+float(i)*2.4);
    c+=mix(uColor,vec3(1.),.6)*on*tw*(exp(-dot(q,q)/(s*s*.012))*2.2+exp(-length(q)*7./s)*.30+exp(-abs(q.x)*40.)*exp(-abs(q.y)*5./s)*.35+exp(-abs(q.y)*40.)*exp(-abs(q.x)*5./s)*.35);
  }
  gl_FragColor=vec4(min(c,vec3(2.4))*uK,1.);
}`;

// ---------------------------------------------------------------- the grade

export const GRADE = {
  uniforms: { tDiffuse: { value: null }, tGlow: { value: null }, uTime: { value: 0 }, uTexel: { value: new Vector2(1, 1) }, uClear: { value: 0 } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse, tGlow; uniform float uTime, uClear; uniform vec2 uTexel; varying vec2 vUv;
// Krzysztof Narkowicz's fit of the ACES film curve; its terms are in NOTICE.
vec3 film(vec3 x){ return clamp(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),0.,1.); }
vec3 glow=vec3(0.);
vec3 at(vec2 uv){ return film(texture2D(tDiffuse,uv).rgb+glow); }
float luma(vec3 c){ return sqrt(dot(c,vec3(.299,.587,.114))); }
void main(){
#ifdef SAVER
  glow=texture2D(tGlow,vUv).rgb;
#endif
  // Edge smoothing (the short form of FXAA), on tone-mapped colour.
  // Copyright (c) 2011 Armin Ronacher, Copyright (c) 2014 Matt DesLauriers; their terms are in NOTICE.
  vec3 m=at(vUv);
  float lm=luma(m), nw=luma(at(vUv+uTexel*vec2(-1.,-1.))), ne=luma(at(vUv+uTexel*vec2(1.,-1.))),
        sw=luma(at(vUv+uTexel*vec2(-1.,1.))), se=luma(at(vUv+uTexel*vec2(1.,1.)));
  float lo=min(lm,min(min(nw,ne),min(sw,se))), hi=max(lm,max(max(nw,ne),max(sw,se)));
  vec3 x=m;
  if(hi-lo>.06){
    vec2 d=vec2((sw+se)-(nw+ne),(nw+sw)-(ne+se));
    float k=1./(min(abs(d.x),abs(d.y))+max((nw+ne+sw+se)*.03125,.0078));
    d=clamp(d*k,-8.,8.)*uTexel;
    vec3 a=.5*(at(vUv-d/6.)+at(vUv+d/6.)), b=a*.5+.25*(at(vUv-d*.5)+at(vUv+d*.5));
    float lb=luma(b); x=(lb<lo||lb>hi)?a:b;
  }
  vec2 c=vUv-.5; x*=1.-dot(c,c)*.62;
  x=mix(x*12.92, 1.055*pow(x,vec3(1./2.4))-.055, step(.0031308,x));
  float g=fract(sin(dot(gl_FragCoord.xy+fract(uTime)*61.,vec2(12.9898,78.233)))*43758.5453)-.5;
  if(uClear>.5){
    float a=max(texture2D(tDiffuse,vUv).a, clamp(max(x.r,max(x.g,x.b))*1.15,0.,1.));
    gl_FragColor=vec4(min(x,vec3(a)),a);
  } else gl_FragColor=vec4(x+g*.016,1.);
}`,
};
