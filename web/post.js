'use strict';
// Post-processing pass: glow, RGB split, glitch, moving scan line, noise.
function createPost(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const VS = `#version 300 es
  out vec2 uv; void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); uv = vec2(p.x, 1.-p.y); gl_Position = vec4(p*2.-1.,0,1); }`;
  const FS = `#version 300 es
  precision highp float;
  in vec2 uv; out vec4 o;
  uniform sampler2D tex; uniform vec2 res; uniform float t, amt, burst, seed;
  float h1(float n){ return fract(sin(n*127.1)*43758.5453); }
  float h2(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  // One soft particle per grid cell, drifting and twinkling continuously.
  float dust(vec2 p, float cell, float r, float k){
    vec2 id = floor(p/cell), f = p-id*cell;
    float a = h2(id+k), b = h2(id+k+31.7);
    if (a > .62) return 0.;
    vec2 q = cell*(.5+.3*vec2(sin(t*(.25+b*.35)+a*40.), cos(t*(.2+a*.5)+b*40.)));
    return smoothstep(r,r*.25,length(f-q))*(.5+.5*sin(t*(.6+b)+a*60.));
  }
  void main(){
    vec2 px = uv*vec2(1280.,720.);
    vec2 p = uv;
    // Small constant line jitter, strongest near the sweeping scan line.
    float sweep = mod(t*13.+95., 800.)-40.;
    float near = exp(-abs(px.y-sweep)*.2);
    float line = floor(px.y/1.5);
    p.x += (h1(line+floor(t*24.))-.5)*near*.007*amt;
    // Bursts shift whole horizontal bands.
    float band = floor(px.y/9.);
    float on = step(.80, h1(band*3.7+seed*11.))*burst;
    p.x += (h1(band+seed)-.5)*.045*on*amt;
    float ca = (1.15 + 5.*on + 1.6*near)/1280.*amt;
    vec3 c = vec3(texture(tex,p+vec2(ca,0)).r, texture(tex,p).g, texture(tex,p-vec2(ca,0)).b);
    // Mip levels act as a cheap wide blur for the glow.
    vec3 g = textureLod(tex,p,2.).rgb*.28 + textureLod(tex,p,3.).rgb*.34 + textureLod(tex,p,4.).rgb*.28;
    g = max(g-vec3(.11,.09,.11),0.);
    g *= 1.-smoothstep(.22,.55,g.g)*.92; // large filled areas stay crisp
    c += g*vec3(.35,1.05,.42);
    // Bursts smear long green streaks from the left edge.
    float sl = floor(px.y/2.);
    float st = step(.86,h1(sl*1.3+seed*7.))*burst*step(uv.x,.25+.75*h1(sl+seed*3.));
    vec3 sm = texture(tex, vec2(h1(sl+seed)*.3+.02, uv.y)).rgb;
    c += st*(sm*.35+vec3(.02,.24,.15))*amt;
    // Sweeping line.
    c += vec3(.35,.8,.72)*smoothstep(1.,0.,abs(px.y-sweep))*.65*step(.12,h1(floor(px.x/40.)+floor(t*5.)));
    // Scan lines and dust.
    c *= .93+.07*sin(px.y*6.28318/2.);
    float d = dust(px+vec2(-t*7.,t*3.),34.,1.5,1.)*.8 + dust(px+vec2(-t*13.,-t*4.),58.,2.1,9.) + dust(px+vec2(t*4.,t*6.),23.,1.1,23.)*.6;
    c += d*vec3(.16,.55,.32)*min(amt,1.);
    vec2 q = uv-.5; c *= 1.-dot(q,q)*.38;
    o = vec4(c,1);
  }`;
  const sh = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
  gl.useProgram(pr); gl.bindVertexArray(gl.createVertexArray());
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const u = {}; for (const n of ['t', 'amt', 'burst', 'seed']) u[n] = gl.getUniformLocation(pr, n);
  return {
    render(src, t, amt, burst, seed) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform1f(u.t, t % 3600); gl.uniform1f(u.amt, amt); gl.uniform1f(u.burst, burst); gl.uniform1f(u.seed, seed);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  };
}
