import source from './foil.frag?raw';
import { opticalSize, type Finish } from './material';
const vertex = `#version 300 es
out vec2 uv;
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));uv=vec2(p.x,1.-p.y);gl_Position=vec4(p*2.-1.,0.,1.);}`;
// Reuse one context for all visible prints. Copy only a changed optical layer, never the photograph.
function createRenderer() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    premultipliedAlpha: false,
  });
  if (!gl) return null;
  const program = gl.createProgram()!;
  for (const [type, code] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, source],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader');
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program) ?? 'WebGL');
  gl.useProgram(program);
  const loc = (key: string) => gl.getUniformLocation(program, key);
  const locations = {
    mode: loc('mode'),
    detail: loc('detail'),
    aspect: loc('aspect'),
    response: loc('response'),
    tilt: loc('tilt'),
    tint: loc('tint'),
    engraved: loc('engraved'),
    gilt: loc('gilt'),
  };
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  let last = '';
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    renderer = null;
    window.dispatchEvent(new Event('cardlab-gpu'));
  });
  canvas.addEventListener('webglcontextrestored', () => {
    renderer = undefined;
    window.dispatchEvent(new Event('cardlab-gpu'));
  });
  return (
    dest: HTMLCanvasElement,
    mat: Finish,
    x: number,
    y: number,
    level: number,
    aspect: number,
    width: number,
    image?: HTMLImageElement,
  ) => {
    if (gl.isContextLost()) return false;
    const { w, h } = opticalSize(width, aspect, window.devicePixelRatio, level);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.uniform1i(locations.mode, mat.kind);
    gl.uniform1i(locations.gilt, Number(!!mat.gold || mat.kind === 4 || mat.kind === 5));
    gl.uniform1i(locations.detail, level);
    gl.uniform1f(locations.aspect, aspect);
    gl.uniform3f(locations.response, mat.gloss, mat.roughness, mat.relief);
    gl.uniform2f(locations.tilt, x, y);
    const rgb = parseInt(mat.tint.slice(1), 16);
    gl.uniform3f(locations.tint, (rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255);
    if (image && image.src !== last) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      last = image.src;
    }
    gl.uniform1i(locations.engraved, Number(!!image));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (dest.width !== w || dest.height !== h) {
      dest.width = w;
      dest.height = h;
    }
    const ctx = dest.getContext('2d')!;
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(canvas, 0, 0);
    return true;
  };
}
let renderer: ReturnType<typeof createRenderer> | undefined;
export function drawFoil(...args: Parameters<NonNullable<typeof renderer>>) {
  try {
    if (renderer === undefined) renderer = createRenderer();
    return renderer?.(...args) ?? false;
  } catch (error) {
    console.warn('使用兼容反光', error);
    renderer = null;
    return false;
  }
}
