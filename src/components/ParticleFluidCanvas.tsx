import { useEffect, useRef } from 'react';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    THREE?: any;
  }
}

/**
 * Full-screen WebGL GPU particle cloud shaped like a sculpted twisted hollow ring,
 * stirred by the cursor through a classic GPU fluid simulation.
 * Runs silently on z-index 0 behind EXTRACTER's monospace UI layer.
 */
export function ParticleFluidCanvas({ dimmed = false }: { dimmed?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Skip WebGL setup in jsdom test environments or if Three.js CDN isn't available
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return;
    const THREE = window.THREE;
    if (!THREE) return;

    let rafId = 0;
    let disposed = false;

    const isMobile =
      /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 760;
    const TEX_SIZE = isMobile ? 96 : 256; // 9,216 mobile | 65,536 desktop (smooth 60fps)
    const PARTICLE_COUNT = TEX_SIZE * TEX_SIZE;
    const DPR = Math.min(window.devicePixelRatio || 1, 1.5);

    function createMatcapDataURI(): string {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext('2d');
      if (!ctx) return '';
      const g1 = ctx.createRadialGradient(24, 20, 2, 32, 32, 31);
      g1.addColorStop(0.0, '#f2f2f2');
      g1.addColorStop(0.32, '#c8c8c8');
      g1.addColorStop(0.7, '#6b6b6b');
      g1.addColorStop(1.0, '#181818');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, 64, 64);
      const g2 = ctx.createRadialGradient(46, 46, 1, 44, 44, 20);
      g2.addColorStop(0.0, 'rgba(200, 190, 230, 0.35)');
      g2.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, 64, 64);
      return c.toDataURL('image/png');
    }

    let renderer: any;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(DPR);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(0x000000, 1);

    const gl = renderer.getContext();
    const supportsFloat = renderer.capabilities.isWebGL2
      ? !!gl.getExtension('EXT_color_buffer_float')
      : !!(gl.getExtension('OES_texture_float') && gl.getExtension('WEBGL_color_buffer_float'));
    const simType = supportsFloat ? THREE.FloatType : THREE.HalfFloatType;
    const fluidType = THREE.HalfFloatType;

    const matcapTexture = new THREE.TextureLoader().load(createMatcapDataURI());
    matcapTexture.needsUpdate = true;

    const createRT = (w: number, h: number, type: any, filter?: any) =>
      new THREE.WebGLRenderTarget(w, h, {
        minFilter: filter || THREE.LinearFilter,
        magFilter: filter || THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type,
        depthBuffer: false,
        stencilBuffer: false,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
      });

    const createPingPong = (w: number, h: number, type: any, filter?: any) => ({
      read: createRT(w, h, type, filter),
      write: createRT(w, h, type, filter),
      swap() {
        const tmp = this.read;
        this.read = this.write;
        this.write = tmp;
      },
      dispose() {
        this.read.dispose();
        this.write.dispose();
      },
    });

    const fsScene = new THREE.Scene();
    const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const fsGeo = new THREE.PlaneGeometry(2, 2);
    const fsMesh = new THREE.Mesh(fsGeo);
    fsScene.add(fsMesh);

    const pass = (mat: any, target: any) => {
      fsMesh.material = mat;
      renderer.setRenderTarget(target || null);
      renderer.render(fsScene, fsCam);
    };

    const BASE_VERT = `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `;

    // Fluid simulation constants (tuned for responsive 60fps without blocking UI)
    const SIM_RES = 128;
    const DYE_RES = 256;
    const VEL_DISSIPATION = 0.98;
    const DENSITY_DISSIPATION = 0.96;
    const PRESSURE_DISSIPATION = 0.95;
    const PRESSURE_ITERATIONS = 3;
    const CURL_STRENGTH = 24.0;
    const FLUID_DT = 1 / 60;

    const velocity = createPingPong(SIM_RES, SIM_RES, fluidType, THREE.LinearFilter);
    const density = createPingPong(DYE_RES, DYE_RES, fluidType, THREE.LinearFilter);
    const pressure = createPingPong(SIM_RES, SIM_RES, fluidType, THREE.NearestFilter);
    const divergenceRT = createRT(SIM_RES, SIM_RES, fluidType, THREE.NearestFilter);
    const curlRT = createRT(SIM_RES, SIM_RES, fluidType, THREE.NearestFilter);
    let maskRT = createRT(window.innerWidth, window.innerHeight, fluidType, THREE.LinearFilter);

    const fluidTexel = new THREE.Vector2(1 / SIM_RES, 1 / SIM_RES);
    const dyeTexel = new THREE.Vector2(1 / DYE_RES, 1 / DYE_RES);

    const splatMat = new THREE.ShaderMaterial({
      vertexShader: BASE_VERT,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uTarget;
        uniform float uAspect;
        uniform vec3 uColor;
        uniform vec2 uPoint;
        uniform float uRadius;
        uniform float uAdditive;
        void main() {
          vec2 p = vUv - uPoint;
          p.x *= uAspect;
          vec3 splat = exp(-dot(p, p) / max(uRadius, 1e-6)) * uColor;
          vec3 base = texture2D(uTarget, vUv).xyz;
          gl_FragColor = vec4(uAdditive > 0.5 ? base + splat : max(base, splat), 1.0);
        }
      `,
      uniforms: {
        uTarget: { value: null },
        uAspect: { value: window.innerWidth / Math.max(1, window.innerHeight) },
        uColor: { value: new THREE.Vector3() },
        uPoint: { value: new THREE.Vector2() },
        uRadius: { value: 0.005 },
        uAdditive: { value: 1.0 },
      },
    });

    const curlMat = new THREE.ShaderMaterial({
      vertexShader: BASE_VERT,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uVelocity;
        uniform vec2 uTexel;
        void main() {
          float L = texture2D(uVelocity, vUv - vec2(uTexel.x, 0.0)).y;
          float R = texture2D(uVelocity, vUv + vec2(uTexel.x, 0.0)).y;
          float T = texture2D(uVelocity, vUv + vec2(0.0, uTexel.y)).x;
          float B = texture2D(uVelocity, vUv - vec2(0.0, uTexel.y)).x;
          gl_FragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
        }
      `,
      uniforms: { uVelocity: { value: null }, uTexel: { value: fluidTexel } },
    });

    const vorticityMat = new THREE.ShaderMaterial({
      vertexShader: BASE_VERT,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uVelocity;
        uniform sampler2D uCurl;
        uniform vec2 uTexel;
        uniform float uCurlStrength;
        uniform float uDt;
        void main() {
          float L = texture2D(uCurl, vUv - vec2(uTexel.x, 0.0)).x;
          float R = texture2D(uCurl, vUv + vec2(uTexel.x, 0.0)).x;
          float T = texture2D(uCurl, vUv + vec2(0.0, uTexel.y)).x;
          float B = texture2D(uCurl, vUv - vec2(0.0, uTexel.y)).x;
          float C = texture2D(uCurl, vUv).x;
          vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
          force /= length(force) + 0.0001;
          force *= uCurlStrength * C;
          force.y *= -1.0;
          vec2 vel = texture2D(uVelocity, vUv).xy;
          gl_FragColor = vec4(vel + force * uDt, 0.0, 1.0);
        }
      `,
      uniforms: {
        uVelocity: { value: null },
        uCurl: { value: null },
        uTexel: { value: fluidTexel },
        uCurlStrength: { value: CURL_STRENGTH },
        uDt: { value: FLUID_DT },
      },
    });

    const divergenceMat = new THREE.ShaderMaterial({
      vertexShader: BASE_VERT,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uVelocity;
        uniform vec2 uTexel;
        void main() {
          float L = texture2D(uVelocity, vUv - vec2(uTexel.x, 0.0)).x;
          float R = texture2D(uVelocity, vUv + vec2(uTexel.x, 0.0)).x;
          float T = texture2D(uVelocity, vUv + vec2(0.0, uTexel.y)).y;
          float B = texture2D(uVelocity, vUv - vec2(0.0, uTexel.y)).y;
          gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
        }
      `,
      uniforms: { uVelocity: { value: null }, uTexel: { value: fluidTexel } },
    });

    const clearMat = new THREE.ShaderMaterial({
      vertexShader: BASE_VERT,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uTexture;
        uniform float uValue;
        void main() { gl_FragColor = uValue * texture2D(uTexture, vUv); }
      `,
      uniforms: { uTexture: { value: null }, uValue: { value: PRESSURE_DISSIPATION } },
    });

    const pressureMat = new THREE.ShaderMaterial({
      vertexShader: BASE_VERT,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uPressure;
        uniform sampler2D uDivergence;
        uniform vec2 uTexel;
        void main() {
          float L = texture2D(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
          float R = texture2D(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
          float T = texture2D(uPressure, vUv + vec2(0.0, uTexel.y)).x;
          float B = texture2D(uPressure, vUv - vec2(0.0, uTexel.y)).x;
          float div = texture2D(uDivergence, vUv).x;
          gl_FragColor = vec4((L + R + B + T - div) * 0.25, 0.0, 0.0, 1.0);
        }
      `,
      uniforms: { uPressure: { value: null }, uDivergence: { value: null }, uTexel: { value: fluidTexel } },
    });

    const gradSubMat = new THREE.ShaderMaterial({
      vertexShader: BASE_VERT,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uPressure;
        uniform sampler2D uVelocity;
        uniform vec2 uTexel;
        void main() {
          float L = texture2D(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
          float R = texture2D(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
          float T = texture2D(uPressure, vUv + vec2(0.0, uTexel.y)).x;
          float B = texture2D(uPressure, vUv - vec2(0.0, uTexel.y)).x;
          gl_FragColor = vec4(texture2D(uVelocity, vUv).xy - vec2(R - L, T - B), 0.0, 1.0);
        }
      `,
      uniforms: { uPressure: { value: null }, uVelocity: { value: null }, uTexel: { value: fluidTexel } },
    });

    const advectMat = new THREE.ShaderMaterial({
      vertexShader: BASE_VERT,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uVelocity;
        uniform sampler2D uSource;
        uniform vec2 uTexel;
        uniform float uDt;
        uniform float uDissipation;
        void main() {
          vec2 coord = vUv - uDt * texture2D(uVelocity, vUv).xy * uTexel;
          gl_FragColor = uDissipation * texture2D(uSource, coord);
        }
      `,
      uniforms: {
        uVelocity: { value: null },
        uSource: { value: null },
        uTexel: { value: fluidTexel },
        uDt: { value: FLUID_DT },
        uDissipation: { value: VEL_DISSIPATION },
      },
    });

    const maskDisplayMat = new THREE.ShaderMaterial({
      vertexShader: BASE_VERT,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uDensity;
        void main() {
          vec3 c = texture2D(uDensity, vUv).rgb;
          gl_FragColor = vec4(c, max(c.r, max(c.g, c.b)));
        }
      `,
      uniforms: { uDensity: { value: null } },
    });

    const clampMap = (val: number, inMin: number, inMax: number, outMin: number, outMax: number) =>
      outMin + Math.max(0, Math.min(1, (val - inMin) / (inMax - inMin))) * (outMax - outMin);

    const applyFluidSplat = (xPx: number, yPx: number, dx: number, dy: number, radiusUv: number, mult: number) => {
      splatMat.uniforms.uAspect.value = window.innerWidth / Math.max(1, window.innerHeight);
      splatMat.uniforms.uPoint.value.set(
        xPx / Math.max(1, window.innerWidth),
        1.0 - yPx / Math.max(1, window.innerHeight)
      );
      splatMat.uniforms.uRadius.value = radiusUv * radiusUv;

      splatMat.uniforms.uTarget.value = velocity.read.texture;
      splatMat.uniforms.uColor.value.set(dx * mult, -dy * mult, 1.0);
      splatMat.uniforms.uAdditive.value = 1.0;
      pass(splatMat, velocity.write);
      velocity.swap();

      splatMat.uniforms.uTarget.value = density.read.texture;
      splatMat.uniforms.uColor.value.set(1.0, 1.0, 1.0);
      splatMat.uniforms.uAdditive.value = 0.0;
      pass(splatMat, density.write);
      density.swap();
    };

    const stepFluid = () => {
      curlMat.uniforms.uVelocity.value = velocity.read.texture;
      pass(curlMat, curlRT);

      vorticityMat.uniforms.uVelocity.value = velocity.read.texture;
      vorticityMat.uniforms.uCurl.value = curlRT.texture;
      pass(vorticityMat, velocity.write);
      velocity.swap();

      divergenceMat.uniforms.uVelocity.value = velocity.read.texture;
      pass(divergenceMat, divergenceRT);

      clearMat.uniforms.uTexture.value = pressure.read.texture;
      pass(clearMat, pressure.write);
      pressure.swap();

      pressureMat.uniforms.uDivergence.value = divergenceRT.texture;
      for (let i = 0; i < PRESSURE_ITERATIONS; i++) {
        pressureMat.uniforms.uPressure.value = pressure.read.texture;
        pass(pressureMat, pressure.write);
        pressure.swap();
      }

      gradSubMat.uniforms.uPressure.value = pressure.read.texture;
      gradSubMat.uniforms.uVelocity.value = velocity.read.texture;
      pass(gradSubMat, velocity.write);
      velocity.swap();

      advectMat.uniforms.uVelocity.value = velocity.read.texture;
      advectMat.uniforms.uSource.value = velocity.read.texture;
      advectMat.uniforms.uTexel.value = fluidTexel;
      advectMat.uniforms.uDissipation.value = VEL_DISSIPATION;
      pass(advectMat, velocity.write);
      velocity.swap();

      advectMat.uniforms.uVelocity.value = velocity.read.texture;
      advectMat.uniforms.uSource.value = density.read.texture;
      advectMat.uniforms.uTexel.value = dyeTexel;
      advectMat.uniforms.uDissipation.value = DENSITY_DISSIPATION;
      pass(advectMat, density.write);
      density.swap();

      maskDisplayMat.uniforms.uDensity.value = density.read.texture;
      pass(maskDisplayMat, maskRT);
    };

    // Main scene, gaze camera & points group
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 1000);
    const baseCamPos = new THREE.Vector3(-1.17, 0, 6);
    camera.position.copy(baseCamPos);
    camera.lookAt(0, 0, 0);

    const group = new THREE.Group();
    group.position.set(0.343, 0.16, -1);
    group.rotation.set(
      THREE.MathUtils.degToRad(-28.4),
      THREE.MathUtils.degToRad(390),
      THREE.MathUtils.degToRad(4.92)
    );
    group.scale.set(5, 5, 6);
    scene.add(group);
    group.updateMatrixWorld(true);

    const originData = new Float32Array(PARTICLE_COUNT * 4);
    const randAttrData = new Float32Array(PARTICLE_COUNT * 4);
    const uvPosData = new Float32Array(PARTICLE_COUNT * 3);

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const i4 = i * 4;
      const i3 = i * 3;
      originData[i4] = Math.random() * 2 - 1;
      originData[i4 + 1] = Math.random() * 2 - 1;
      originData[i4 + 2] = Math.random() * 2 - 1;
      originData[i4 + 3] = 1.0;

      randAttrData[i4] = Math.random();
      randAttrData[i4 + 1] = Math.random();
      randAttrData[i4 + 2] = Math.random();
      randAttrData[i4 + 3] = Math.random();

      uvPosData[i3] = ((i % TEX_SIZE) + 0.5) / TEX_SIZE;
      uvPosData[i3 + 1] = (Math.floor(i / TEX_SIZE) + 0.5) / TEX_SIZE;
      uvPosData[i3 + 2] = 0;
    }

    const originTex = new THREE.DataTexture(originData, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat, THREE.FloatType);
    originTex.minFilter = THREE.NearestFilter;
    originTex.magFilter = THREE.NearestFilter;
    originTex.needsUpdate = true;

    const posPingPong = createPingPong(TEX_SIZE, TEX_SIZE, simType, THREE.NearestFilter);
    const copyMat = new THREE.ShaderMaterial({
      vertexShader: BASE_VERT,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uSrc;
        void main() { gl_FragColor = texture2D(uSrc, vUv); }
      `,
      uniforms: { uSrc: { value: originTex } },
    });
    pass(copyMat, posPingPong.read);
    pass(copyMat, posPingPong.write);

    const simMat = new THREE.ShaderMaterial({
      vertexShader: BASE_VERT,
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uPos;
        uniform sampler2D uOrigin;
        uniform sampler2D uFluidVel;
        uniform sampler2D uFluidDensity;
        uniform float uTime;
        uniform float uHz;
        uniform mat4 uProjMatrix;
        uniform mat4 uModelMatrix;
        uniform mat3 uCamRot;

        vec3 rotateQuat(vec3 v, vec4 q) {
          return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
        }

        float sdfShape(vec3 p) {
          p.z = sqrt(p.z * p.z + 0.0215) - sqrt(0.012);
          p = rotateQuat(p, vec4(0.5, 0.5, 0.5, 0.5));
          float r = length(p);
          if (r > 0.8) return r - 0.7;

          float a = p.y * 2.15;
          float ca = cos(a), sa = sin(a);
          p.xz = mat2(ca, -sa, sa, ca) * p.xz;

          vec2 q = vec2(length(p.xz) - 0.34, p.y * 1.15);
          float ring = length(q) - 0.14;
          float lobes = 0.045 * sin(p.x * 5.0 + 0.4) * cos(p.y * 4.0)
                      + 0.032 * sin(p.z * 6.0 - 0.7);
          return ring + lobes;
        }

        vec3 sdfNormal(vec3 p) {
          const float e = 0.002;
          float d = sdfShape(p);
          return normalize(vec3(
            sdfShape(p + vec3(e, 0.0, 0.0)) - d,
            sdfShape(p + vec3(0.0, e, 0.0)) - d,
            sdfShape(p + vec3(0.0, 0.0, e)) - d
          ));
        }

        vec3 curlNoise(vec3 p) {
          vec3 a = vec3(
            sin(p.y * 3.1 + 1.2) + sin(p.z * 2.7 - 0.5),
            sin(p.z * 3.3 + 0.7) + sin(p.x * 2.9 + 1.9),
            sin(p.x * 2.8 - 1.1) + sin(p.y * 3.4 + 0.3)
          );
          vec3 b = vec3(
            cos(p.z * 2.7 - 0.5) * 2.7 - cos(p.y * 3.4 + 0.3) * 3.4,
            cos(p.x * 2.9 + 1.9) * 2.9 - cos(p.z * 3.3 + 0.7) * 3.3,
            cos(p.y * 3.1 + 1.2) * 3.1 - cos(p.x * 2.8 - 1.1) * 2.8
          );
          vec3 c = a + b;
          float l = length(c);
          return l > 0.0001 ? c / l : vec3(0.0);
        }

        void main() {
          vec3 pos = texture2D(uPos, vUv).xyz;
          vec3 origin = texture2D(uOrigin, vUv).xyz;

          if (length(pos) > 0.7) pos /= 2.0;

          pos += curlNoise(pos * 0.1 + uTime * 0.05) * 0.0002 * uHz;

          vec3 gradient = sdfNormal(pos);
          float sdf = sdfShape(pos);
          float pl = length(pos);
          vec3 dirPos = pl > 0.0001 ? pos / pl : vec3(0.0, 1.0, 0.0);
          pos += cross(dirPos, gradient) * 0.0005;
          pos += -gradient * sdf * 0.5;
          pos += (origin - pos) * 0.0002 * uHz;

          vec4 clip = uProjMatrix * (uModelMatrix * vec4(pos, 1.0));
          vec2 screenUV = (clip.xy / max(clip.w, 0.0001)) * 0.5 + 0.5;
          if (screenUV.x >= 0.0 && screenUV.x <= 1.0 && screenUV.y >= 0.0 && screenUV.y <= 1.0) {
            vec3 flow = uCamRot * vec3(texture2D(uFluidVel, screenUV).xy, 0.0);
            float mask = texture2D(uFluidDensity, screenUV).r;
            pos += flow * 0.0001 * uHz * 0.4 * mask;
          }

          gl_FragColor = vec4(pos, 1.0);
        }
      `,
      uniforms: {
        uPos: { value: posPingPong.read.texture },
        uOrigin: { value: originTex },
        uFluidVel: { value: velocity.read.texture },
        uFluidDensity: { value: maskRT.texture },
        uTime: { value: 0 },
        uHz: { value: 1 },
        uProjMatrix: { value: new THREE.Matrix4() },
        uModelMatrix: { value: group.matrixWorld },
        uCamRot: { value: new THREE.Matrix3() },
      },
    });

    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(uvPosData, 3));
    particleGeo.setAttribute('aRandom', new THREE.BufferAttribute(randAttrData, 4));

    const particleMat = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec4 aRandom;
        uniform sampler2D uPositions;
        uniform float uDpr;
        varying vec4 vRandom;
        varying float vScale;
        void main() {
          vRandom = aRandom;
          vec3 pos = texture2D(uPositions, position.xy).xyz;
          pos *= mix(1.0, 1.5, pow(aRandom.y, 150.0));
          vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
          float viewDist = max(-mvPosition.z, 0.01);
          float scale = smoothstep(3.0, 15.0, length(mvPosition.xyz)) * mix(0.5, 1.0, aRandom.z);
          vScale = scale;
          gl_PointSize = 0.04 * uDpr * 2.0 * scale * (1000.0 / viewDist);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uMatcap;
        uniform float uTime;
        varying vec4 vRandom;
        varying float vScale;

        vec3 blendSoftLight(vec3 base, vec3 blend) {
          return mix(
            sqrt(base) * (2.0 * blend - 1.0) + 2.0 * base * (1.0 - blend),
            2.0 * base * blend + base * base * (1.0 - 2.0 * blend),
            step(blend, vec3(0.5))
          );
        }

        vec3 blendOverlay(vec3 base, vec3 blend) {
          return mix(
            1.0 - 2.0 * (1.0 - base) * (1.0 - blend),
            2.0 * base * blend,
            step(base, vec3(0.5))
          );
        }

        void main() {
          vec2 centered = gl_PointCoord - 0.5;
          if (length(centered) > 0.5) discard;
          if (vScale < 0.1) discard;

          float angle = sin(uTime + vRandom.z * 20.0) * 0.5 + 1.0;
          float ca = cos(angle), sa = sin(angle);
          vec2 mUv = mat2(ca, -sa, sa, ca) * centered + 0.5;
          vec3 mat = texture2D(uMatcap, clamp(mUv, 0.0, 1.0)).rgb;

          vec3 grey = vec3(mix(0.0, 0.2, vRandom.x));
          vec3 col = mix(grey, vec3(0.6, 0.45, 1.0), pow(vRandom.z, 100.0));
          float sparkle = 0.5 + (0.4 + sin(uTime * 4.0 + vRandom.y * 20.0)) * pow(vRandom.z, 10.0) * 2.5;
          col *= sparkle;

          col = mix(col, blendSoftLight(col, mat), 0.8);
          col = mix(col, blendOverlay(col, mat), 0.2);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
      uniforms: {
        uPositions: { value: posPingPong.read.texture },
        uMatcap: { value: matcapTexture },
        uDpr: { value: DPR },
        uTime: { value: 0 },
      },
    });

    const points = new THREE.Points(particleGeo, particleMat);
    points.frustumCulled = false;
    group.add(points);

    const mouse = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5 };
    const prevMouse = { x: mouse.x, y: mouse.y };
    let lastSplatTime = 0;

    const onMouseMove = (e: MouseEvent) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches[0]) {
        mouse.x = e.touches[0].clientX;
        mouse.y = e.touches[0].clientY;
        prevMouse.x = mouse.x;
        prevMouse.y = mouse.y;
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches[0]) {
        mouse.x = e.touches[0].clientX;
        mouse.y = e.touches[0].clientY;
      }
    };
    const onResize = () => {
      const w = window.innerWidth;
      const h = Math.max(1, window.innerHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      maskRT.dispose();
      maskRT = createRT(w, h, fluidType, THREE.LinearFilter);
      simMat.uniforms.uFluidDensity.value = maskRT.texture;
    };

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('resize', onResize);

    const projViewMat = new THREE.Matrix4();
    const targetCamPos = new THREE.Vector3();
    const camRotMat = new THREE.Matrix3();
    let prevTime = performance.now();

    const animate = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(animate);
      const dt = Math.min((now - prevTime) / 1000, 0.05);
      prevTime = now;
      const timeSec = now * 0.001;
      const hz = dt * 60.0;

      const nx = (mouse.x / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (mouse.y / Math.max(1, window.innerHeight)) * 2 - 1;
      targetCamPos.set(baseCamPos.x - nx * 1.0, baseCamPos.y + ny * 2.0, baseCamPos.z);
      camera.position.lerp(targetCamPos, 0.05);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);

      const dx = mouse.x - prevMouse.x;
      const dy = mouse.y - prevMouse.y;
      const len = Math.hypot(dx, dy);
      if (len > 0.01) {
        const radiusPx = clampMap(len, 0, 5, 0, 60) * 0.6 * (isMobile ? 0.8 : 1.0);
        const mult = clampMap(len, 0, 15, 0, 10);
        const radiusUv = Math.max(0.015, radiusPx / 200);
        const steps = now - lastSplatTime > 50 ? 1 : Math.min(3, Math.max(1, Math.ceil(len / 12)));
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          applyFluidSplat(prevMouse.x + dx * t, prevMouse.y + dy * t, dx, dy, radiusUv, mult);
        }
        lastSplatTime = now;
      }
      prevMouse.x = mouse.x;
      prevMouse.y = mouse.y;

      // Only run expensive fluid solver passes while pointer recently moved
      if (now - lastSplatTime < 2200) {
        stepFluid();
      }

      projViewMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      camRotMat.setFromMatrix4(camera.matrixWorld);

      simMat.uniforms.uPos.value = posPingPong.read.texture;
      simMat.uniforms.uFluidVel.value = velocity.read.texture;
      simMat.uniforms.uFluidDensity.value = maskRT.texture;
      simMat.uniforms.uTime.value = timeSec;
      simMat.uniforms.uHz.value = hz;
      simMat.uniforms.uProjMatrix.value.copy(projViewMat);
      simMat.uniforms.uModelMatrix.value.copy(group.matrixWorld);
      simMat.uniforms.uCamRot.value.copy(camRotMat);
      pass(simMat, posPingPong.write);
      posPingPong.swap();

      particleMat.uniforms.uPositions.value = posPingPong.read.texture;
      particleMat.uniforms.uTime.value = timeSec;
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('resize', onResize);
      velocity.dispose();
      density.dispose();
      pressure.dispose();
      posPingPong.dispose();
      divergenceRT.dispose();
      curlRT.dispose();
      maskRT.dispose();
      originTex.dispose();
      matcapTexture.dispose();
      particleGeo.dispose();
      fsGeo.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <canvas
      id="bg"
      ref={canvasRef}
      className="fixed inset-0 z-0 h-full w-full transition-opacity duration-500"
      style={{ opacity: dimmed ? 0.35 : 1 }}
    />
  );
}
