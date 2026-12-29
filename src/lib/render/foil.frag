#version 300 es
precision highp float;
in vec2 uv;
out vec4 pixel;
uniform vec2 tilt;
uniform vec3 tint;
uniform vec3 response; // gloss, roughness, emboss depth
uniform float aspect;
uniform int mode;
uniform int detail;
uniform sampler2D pattern;
uniform bool engraved;
uniform bool gilt;
const float tau = 6.2831853;

float noise(vec2 p) {
  vec3 s = fract(vec3(p.xyx) * vec3(.1031, .103, .0973));
  s += dot(s, s.yzx + 33.33);
  return fract((s.x + s.y) * s.z);
}

vec3 spectrum(float phase) {
  return .51 + .48 * cos(tau * (vec3(0., .67, .34) + phase));
}

// Integrate a small repeating structure out at thumbnail sizes rather than
// letting the engraved lines beat against the screen's pixel grid.
float resolveLine(float frequency) {
  return 1. - smoothstep(.23, .48, fwidth(frequency));
}

void main() {
  vec2 p = (uv - .5) * vec2(1., aspect);
  float facet = 0., relief = 0., engraving = 0.;
  if (mode == 2 || mode == 6) {
    vec2 q = p * (mode == 6 ? 25. : 10.);
    q.x += q.y * .51;
    vec2 r = fract(q);
    vec2 cell = floor(q);
    float diagonal = noise(cell);
    if (diagonal < .5) r.x = 1. - r.x;
    facet = noise(cell + step(r.x, r.y) * 17.) - .5;
    relief = noise(cell.yx - facet) - .5;
    vec2 edge = min(r, 1. - r);
    float dist = min(abs(r.x - r.y), min(edge.x, edge.y));
    engraving = 1. - smoothstep(0., max(.018, fwidth(q.y)), dist);
  } else if (mode == 3) {
    // Same quadratic wave as the printed ridge. Tilt changes its shine,
    // never the location or spacing of the embossed grooves.
    float x = uv.x * 4.;
    float f = fract(x);
    float signY = 1. - 2. * mod(floor(x), 2.);
    float row = uv.y * 25. + signY * 2.2 * f * (1. - f);
    float slope = signY * .352 * (1. - 2. * f) * aspect;
    float amplitude = resolveLine(row);
    relief = sin((row - .125) * tau) * amplitude;
    facet = relief * slope + .11 * cos(row * tau);
    engraving = pow(.5 + .5 * cos((row - .35) * tau), 7.) * amplitude;
  } else if (mode == 5) {
    // Radial brushing. The surface normal is fixed in the card's own UVs.
    vec2 rotor = fract((p + .5 * vec2(1., aspect)) / .11) - .5;
    float radius = length(rotor);
    float theta = atan(rotor.y, rotor.x + 1e-6) + radius * 4.;
    facet = .55 * cos(theta);
    relief = .55 * sin(theta);
    engraving = (.5 + .5 * cos(radius * tau * 22.)) * resolveLine(radius * 22.);
  }
  vec2 microNormal = vec2(facet, relief) * response.z;
  if (engraved) {
    vec4 texel = texture(pattern, uv);
    float h = dot(texel.rgb, vec3(.2126, .7152, .0722)) * texel.a;
    microNormal += vec2(dFdx(h), dFdy(h)) * response.z;
    engraving += h * .4;
  }

  // Softboxes are fixed off-axis in the studio. Reflect the view vector in
  // the embossed surface; their position sweeps as the card rotates.
  vec3 N = normalize(vec3(microNormal * .65, 1.));
  vec3 V = normalize(vec3(tilt * .76 + p * .42, 1.));
  vec3 R = reflect(-V, N);
  vec2 ray = -R.xy / max(.38, R.z);
  float rough = response.y;
  float axis = dot(ray, normalize(vec2(.90, .43)));
  float stripe = exp(-pow(abs(axis + .108) / (.068 + rough * .21), 2.));
  float rim = exp(-pow(abs(axis - .42) / (.12 + rough * .17), 2.));
  vec3 L = normalize(vec3(-.19, .14, 1.));
  float nh = max(dot(N, normalize(L + V)), 0.);
  float a2 = max(.006, rough * rough * .48);
  float d = nh * nh * (a2 - 1.) + 1.;
  float spec = a2 * a2 / (d * d);
  float fresnel = .05 + .95 * pow(1. - max(dot(N, V), 0.), 5.);

  float phase = dot(p, vec2(.84, -.46)) + dot(tilt, vec2(-.81, .56)) + facet * .75;
  vec3 dispersed = spectrum(phase + .13 * sin(p.y * 6. + tilt.x * 2.));
  float grooves = detail >= 3 ? (.5 + .5 * sin(uv.y * 900.)) * resolveLine(uv.y * 143.) : 0.;
  float sparkle = 0.;
  if (detail >= 3 && (mode == 5 || mode == 6)) {
    vec2 q = p * 92.;
    float r = noise(floor(q));
    sparkle = smoothstep(.96, 1., r) * pow(max(0., 1. - length(fract(q) - .5) * 2.), 3.)
      * stripe * resolveLine(q.y);
  }
  vec3 base = pow(tint, vec3(2.2));
  vec3 metal = mix(base, dispersed, gilt ? .12 : .77);
  if (mode == 0) metal = vec3(.89, .94, 1.);
  if (mode == 5) metal = mix(metal, vec3(1., .53, .065), .55);
  float energy = .08 + stripe * .89 + rim * .45 + spec * .37 + engraving * .13 + grooves * .035;
  vec3 radiance = metal * energy + vec3(spec * (.30 + fresnel) + engraving * .10 + sparkle);
  // Soft roll-off at bright ridges, then one transfer into the display layer.
  vec3 display = pow(1. - exp(-radiance * 1.6), vec3(1. / 2.2));
  float alpha = response.x * (.19 + stripe * .61 + rim * .34 + spec * .27 + sparkle + .21 * abs(facet));
  pixel = vec4(display, clamp(alpha, 0., .93));
}
