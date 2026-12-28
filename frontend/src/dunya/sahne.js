import * as THREE from 'three';

// Uydu görüntüleri: NASA GIBS (Blue Marble, VIIRS City Lights 2012), public/dunya

export const DEPOLAR = [
  { ad: 'İstanbul', lat: 41.0082, lon: 28.9784 },
  { ad: 'Kocaeli', lat: 40.8028, lon: 29.4307 },
  { ad: 'Bursa', lat: 40.2185, lon: 28.9856 },
  { ad: 'Ankara', lat: 39.9334, lon: 32.8597 },
  { ad: 'İzmir', lat: 38.4237, lon: 27.1428 },
  { ad: 'Eskişehir', lat: 39.7667, lon: 30.5256 },
  { ad: 'Antalya', lat: 36.8969, lon: 30.7133 },
  { ad: 'Bakü', lat: 40.4093, lon: 49.8671 },
  { ad: 'Sumqayıt', lat: 40.5636, lon: 49.7125 }
];

const RAD = Math.PI / 180;
const TIFLIS = { lat: 41.6938, lon: 44.8015 };
// Varış noktası: Ege'den Hazar'a kadar bütün depolar kadrajda
const VARIS = { lat: 26, lon: 38.4, yukseklik: 0.345, bakisLat: 39.6, bakisLon: 38.4 };
// y kuzey; z eksi alınır, yoksa küre aynadaki gibi ters görünür
const konum = (lat, lon, r = 1) => {
  const a = lat * RAD;
  const b = lon * RAD;
  return new THREE.Vector3(r * Math.cos(a) * Math.cos(b), r * Math.sin(a), -r * Math.cos(a) * Math.sin(b));
};

function konumaYaz(out, lat, lon, r = 1) {
  const a = lat * RAD;
  const b = lon * RAD;
  return out.set(r * Math.cos(a) * Math.cos(b), r * Math.sin(a), -r * Math.cos(a) * Math.sin(b));
}

const vertexShader = `
varying vec3 vObject;
varying vec3 vWorld;
void main() {
  vObject = normalize(position);
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const fragmentShader = `
uniform sampler2D uWorld;
uniform sampler2D uRegion;
uniform sampler2D uNight;
uniform vec3 uSun;
varying vec3 vObject;
varying vec3 vWorld;
void main() {
  vec3 p = normalize(vObject);
  float lon = atan(-p.z, p.x);
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float lonDeg = lon * 57.2957795;
  float latDeg = lat * 57.2957795;
  vec2 worldUv = vec2(fract(lon / 6.2831853 + 0.5), 0.5 + lat / 3.14159265);
  vec2 regionUv = vec2((lonDeg - 16.0) / 40.0, (latDeg - 28.0) / 20.0);
  vec3 worldDay = texture2D(uWorld, worldUv).rgb;
  vec3 regionDay = texture2D(uRegion, regionUv).rgb;
  vec3 nightTex = texture2D(uNight, regionUv).rgb;
  float inside = step(16.0, lonDeg) * step(lonDeg, 56.0) * step(28.0, latDeg) * step(latDeg, 48.0);
  float edge = min(min(lonDeg - 16.0, 56.0 - lonDeg), min(latDeg - 28.0, 48.0 - latDeg));
  float regional = inside * smoothstep(0.0, 2.5, edge);
  vec3 dayColor = mix(worldDay, regionDay, regional);
  vec3 seaTone = vec3(dayColor.r * 0.40, dayColor.g * 0.42, dayColor.b * 0.46);
  float landHint = smoothstep(0.12, 0.25, dayColor.r - dayColor.b * 0.42);
  dayColor = mix(seaTone, dayColor * 0.88, landHint);
  float facing = dot(p, normalize(uSun));
  float daylight = smoothstep(-0.06, 0.11, facing);
  vec3 darkOutside = dayColor * vec3(0.045, 0.055, 0.09);
  vec3 nightColor = mix(darkOutside, nightTex * vec3(1.9, 1.35, 0.8) + dayColor * vec3(0.10, 0.13, 0.20), regional);
  vec3 color = mix(nightColor, dayColor, daylight);
  // Alacakaranlıkta da en parlak şehirler seçilsin
  color += smoothstep(0.35, 0.9, nightTex.r) * vec3(0.75, 0.46, 0.18) * regional * (1.0 - daylight) * daylight * 2.0;
  float twilight = 1.0 - smoothstep(0.0, 0.10, abs(facing - 0.03));
  color += dayColor * vec3(0.55, 0.20, 0.0) * twilight;
  vec3 viewDir = normalize(cameraPosition - vWorld);
  float fresnel = pow(1.0 - max(dot(p, viewDir), 0.0), 5.0);
  color += vec3(0.025, 0.28, 0.72) * fresnel * 0.78;
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

const atmosphereVertex = `
varying vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;
// Parıltı, bakış ışınının yüzeyin ne kadar üstünden geçtiğine göre söner
const atmosphereFragment = `
varying vec3 vWorld;
void main() {
  float height = max(length(cross(cameraPosition, normalize(vWorld - cameraPosition))) - 1.0, 0.0);
  float glow = exp(-height / 0.0028) * 0.95 + exp(-height / 0.012) * 0.3;
  gl_FragColor = vec4(mix(vec3(0.05, 0.25, 0.9), vec3(0.45, 0.75, 1.0), exp(-height / 0.0015)), glow);
}`;
const routeFragment = `
uniform float uTime;
uniform float uPhase;
uniform float uDash;
uniform float uMove;
uniform vec3 uColor;
varying float vAlong;
void main() {
  float cycle = fract(uTime * 0.03 + uPhase) * 2.0;
  float direction = cycle < 1.0 ? 1.0 : -1.0;
  float mover = cycle < 1.0 ? cycle : 2.0 - cycle;
  float behind = (mover - vAlong) * direction;
  float light = uMove * step(0.0, behind) * exp(-behind * 14.0);
  float dash = uDash > 0.5 ? step(0.5, fract(vAlong * 26.0)) : 1.0;
  float alpha = max(dash * 0.5, light);
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(mix(uColor, vec3(1.0), light), alpha);
}`;

function routeRibbon(points, width, material, parent) {
  const vertices = [];
  const along = [];
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    const tangent = next.clone().sub(prev).normalize();
    const side = new THREE.Vector3().crossVectors(p, tangent).normalize().multiplyScalar(width / 2);
    vertices.push(p.x + side.x, p.y + side.y, p.z + side.z, p.x - side.x, p.y - side.y, p.z - side.z);
    const t = i / (points.length - 1);
    along.push(t, t);
  }
  const indices = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const n = i * 2;
    indices.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 3;
  parent.add(mesh);
  return mesh;
}

function greatCircle(a, b, count = 100, lift = 0.0015) {
  const start = konum(a.lat, a.lon);
  const end = konum(b.lat, b.lon);
  const angle = start.angleTo(end);
  const points = [];
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    points.push(start.clone().multiplyScalar(Math.sin((1 - t) * angle) / Math.sin(angle)).addScaledVector(end, Math.sin(t * angle) / Math.sin(angle)).normalize().multiplyScalar(1 + lift));
  }
  return points;
}

export class DunyaSahnesi {
  constructor(canvas, etiketKutusu, { hareketAzalt }) {
    this.canvas = canvas;
    this.etiketKutusu = etiketKutusu;
    this.hareketAzalt = hareketAzalt;
    this.renderer = null;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#03060a');
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.001, 30);
    this.target = new THREE.Vector3();
    this.cameraPos = new THREE.Vector3();
    this.startTime = performance.now();
    this.lastTime = this.startTime;
    this.frame = 0;
    this.varisYukseklik = VARIS.yukseklik;
    this.closed = false;
    this.loaded = false;
    this.resources = [];
    this.labels = [];
    this.pointer = { x: 0, y: 0, sx: 0, sy: 0 };
    this.projector = new THREE.Vector3();
    this.acceptedLabels = Array.from({ length: DEPOLAR.length }, () => ({ left: 0, top: 0, w: 0, h: 0 }));
    this.acceptedCount = 0;
    // Uçuş gündüz başlar, varışta Türkiye'nin güneydoğusu geceye girer
    this.sun = konum(35, 5);
    this.sunStart = konum(35, 5);
    this.sunEnd = konum(40, -86);
    this.frameTarget = new THREE.Vector3();
    this.up = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.depotPositions = DEPOLAR.map((d) => konum(d.lat, d.lon, 1.0012));
    this.animate = this.animate.bind(this);
    this.onPointer = this.onPointer.bind(this);
    this.onVisibility = this.onVisibility.bind(this);
  }

  async yukle() {
    if (this.closed) return;
    const renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: false, antialias: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor('#03060a', 1);
    const loader = new THREE.TextureLoader();
    const load = (url) => new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject));
    const results = await Promise.allSettled([load('/dunya/dunya.jpg'), load('/dunya/bolge.jpg'), load('/dunya/bolge-gece.jpg')]);
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) {
      results.forEach((result) => {
        if (result.status === 'fulfilled') result.value.dispose();
      });
      throw failed.reason;
    }
    const [world, region, night] = results.map((result) => result.value);
    if (this.closed) {
      [world, region, night].forEach((texture) => texture.dispose());
      return;
    }
    for (const texture of [world, region, night]) {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
      texture.needsUpdate = true;
      this.resources.push(texture);
    }
    const earthMaterial = new THREE.ShaderMaterial({ uniforms: { uWorld: { value: world }, uRegion: { value: region }, uNight: { value: night }, uSun: { value: this.sun } }, vertexShader, fragmentShader });
    const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 384, 192), earthMaterial);
    earth.renderOrder = 0;
    this.scene.add(earth);
    this.resources.push(earth.geometry, earthMaterial);
    const atmosphereMaterial = new THREE.ShaderMaterial({ vertexShader: atmosphereVertex, fragmentShader: atmosphereFragment, side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.08, 192, 96), atmosphereMaterial);
    atmosphere.renderOrder = 1;
    this.scene.add(atmosphere);
    this.resources.push(atmosphere.geometry, atmosphereMaterial);
    this.makeStars();
    this.makeDepotsAndRoutes();
    this.makeLabels();
    this.boyutla();
    this.cameraPose(this.hareketAzalt ? 1 : 0);
    this.loaded = true;
    this.startTime = performance.now();
    if (!this.hareketAzalt) {
      window.addEventListener('pointermove', this.onPointer, { passive: true });
      document.addEventListener('visibilitychange', this.onVisibility);
      this.animate();
    } else this.draw(0);
  }

  makeStars() {
    const positions = [];
    const brightness = [];
    for (let i = 0; i < 900; i += 1) {
      const y = Math.random() * 2 - 1;
      const phi = Math.random() * Math.PI * 2;
      const radius = 7 + Math.random() * 8;
      const ring = Math.sqrt(1 - y * y);
      positions.push(radius * ring * Math.cos(phi), radius * y, radius * ring * Math.sin(phi));
      brightness.push(0.22 + Math.random() * 0.5);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('aBrightness', new THREE.Float32BufferAttribute(brightness, 1));
    const material = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, vertexShader: 'attribute float aBrightness; varying float vB; void main(){vB=aBrightness; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=1.0+aBrightness*1.2; gl_Position=projectionMatrix*mv;}', fragmentShader: 'varying float vB; void main(){gl_FragColor=vec4(0.67,0.78,0.94,vB*0.55);}' });
    const stars = new THREE.Points(geometry, material);
    stars.renderOrder = -1;
    this.scene.add(stars);
    this.resources.push(geometry, material);
  }

  makeDepotsAndRoutes() {
    this.depotGroups = [];
    DEPOLAR.forEach((depot, index) => {
      const center = this.depotPositions[index];
      const normal = center.clone().normalize();
      const group = new THREE.Group();
      group.position.copy(center);
      group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
      const main = index === 0;
      const radius = main ? 0.0105 : (index === 1 || index === 2 || index >= 7 ? 0.0045 : 0.0075);
      const color = main ? '#F2B600' : '#3DB07F';
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.88, depthWrite: false, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 0.93, radius, 72), mat);
      ring.position.z = 0.00005;
      group.add(ring);
      const fillMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
      const fill = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.72, 48), fillMat);
      fill.position.z = 0.00004;
      group.add(fill);
      const dot = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.17, 20), new THREE.MeshBasicMaterial({ color, depthWrite: false }));
      dot.position.z = 0.00008;
      group.add(dot);
      const arcs = new THREE.Group();
      const arcMat = new THREE.MeshBasicMaterial({ color, depthWrite: false, side: THREE.DoubleSide });
      for (const start of [0, Math.PI]) {
        const arc = new THREE.Mesh(new THREE.RingGeometry(radius * 1.08, radius * 1.17, 24, 1, start, 0.7), arcMat);
        arcs.add(arc);
        this.resources.push(arc.geometry, arcMat);
      }
      arcs.position.z = 0.00009;
      group.add(arcs);
      if (main) {
        const sectorMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
        const sector = new THREE.Mesh(new THREE.CircleGeometry(radius * 2.6, 36, 0, Math.PI * 0.42), sectorMat);
        sector.position.z = 0.00003;
        group.add(sector);
        group.userData.sector = sector;
        this.resources.push(sectorMat, sector.geometry);
      }
      group.userData = { ...group.userData, ring, arcs, visibleAt: this.hareketAzalt ? 0 : 3.2 + index * 0.08 };
      this.depotGroups.push(group);
      this.scene.add(group);
      this.resources.push(...group.children.flatMap((child) => [child.geometry, child.material]));
    });

    const routeMaterial = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: { value: 0 }, uPhase: { value: 0 }, uMove: { value: this.hareketAzalt ? 0 : 1 }, uDash: { value: 1 }, uColor: { value: new THREE.Color('#8edcc0') } }, vertexShader: 'attribute float aAlong; varying float vAlong; void main(){vAlong=aAlong; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}', fragmentShader: routeFragment });
    const planeMaterial = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uTime: { value: 0 }, uPhase: { value: 0 }, uMove: { value: this.hareketAzalt ? 0 : 1 }, uDash: { value: 0 }, uColor: { value: new THREE.Color('#F2B600') } }, vertexShader: 'attribute float aAlong; varying float vAlong; void main(){vAlong=aAlong; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}', fragmentShader: routeFragment });
    this.routeMaterials = [routeMaterial, planeMaterial];
    this.resources.push(routeMaterial, planeMaterial);
    const truckRoutes = [[0, 1], [1, 5], [5, 3], [0, 2], [2, 4], [2, 5], [5, 6], [4, 6], [3, 7], [7, 8]];
    this.routeMeshes = [];
    truckRoutes.forEach(([a, b], index) => {
      // Bakü tırları Gürcistan üzerinden gider
      const yol = b === 7
        ? [...greatCircle(DEPOLAR[a], TIFLIS), ...greatCircle(TIFLIS, DEPOLAR[b]).slice(1)]
        : greatCircle(DEPOLAR[a], DEPOLAR[b]);
      const mesh = routeRibbon(yol, 0.0007, routeMaterial, this.scene);
      mesh.material = routeMaterial.clone();
      mesh.material.uniforms.uPhase.value = index * 0.117;
      mesh.visible = false;
      mesh.userData.visibleAt = 3.2 + DEPOLAR.length * 0.08 + index * 0.08;
      this.routeMeshes.push(mesh);
      this.resources.push(mesh.geometry, mesh.material);
    });
    [[0, 3], [0, 6], [0, 7]].forEach(([a, b], index) => {
      const points = greatCircle(DEPOLAR[a], DEPOLAR[b], 120, 0.0015);
      for (let i = 0; i < points.length; i += 1) {
        const t = i / (points.length - 1);
        const lift = Math.sin(Math.PI * t) * 0.02;
        points[i].multiplyScalar((1 + lift) / points[i].length());
      }
      const mesh = routeRibbon(points, 0.00055, planeMaterial, this.scene);
      mesh.material = planeMaterial.clone();
      mesh.material.uniforms.uPhase.value = 0.21 + index * 0.33;
      mesh.visible = false;
      mesh.userData.visibleAt = 3.2 + DEPOLAR.length * 0.08 + (truckRoutes.length + index) * 0.08;
      this.routeMeshes.push(mesh);
      this.resources.push(mesh.geometry, mesh.material);
    });
  }

  makeLabels() {
    // yukseklik: halkadan karta çizginin boyu (px); hiza: çizginin karta değdiği yer (0 sol, 1 sağ)
    const yerler = [
      { yukseklik: 92, hiza: 0.85 }, { yukseklik: 62, hiza: 0.12 }, { yukseklik: 12, hiza: 1 },
      { yukseklik: 46, hiza: 0.5 }, { yukseklik: 46, hiza: 0.5 }, { yukseklik: 10, hiza: 0 }, { yukseklik: 46, hiza: 0.5 },
      { yukseklik: 24, hiza: 0.1 }, { yukseklik: 52, hiza: 0.75 }
    ];
    DEPOLAR.forEach((depot, index) => {
      const el = document.createElement('div');
      el.className = `dunya-etiket${index === 0 ? ' is-main' : ''}`;
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = index === 0 ? '<strong>İstanbul</strong><span>Ana depo</span>' : `<strong>${depot.ad}</strong>`;
      el.style.setProperty('--hiza', `${yerler[index].hiza * 100}%`);
      this.etiketKutusu.appendChild(el);
      this.labels.push({ el, ...yerler[index], w: 0, h: 0, cizgi: 0 });
    });
    // Yazı tipi sonradan gelirse kart boyları değişir
    document.fonts.ready.then(() => this.boyutla());
  }

  onPointer(event) {
    this.pointer.x = (event.clientX / Math.max(window.innerWidth, 1) - 0.5) * 2;
    this.pointer.y = (event.clientY / Math.max(window.innerHeight, 1) - 0.5) * 2;
  }

  onVisibility() {
    if (document.hidden) cancelAnimationFrame(this.frame);
    else if (!this.closed) this.animate();
  }

  boyutla() {
    if (!this.renderer || this.closed) return;
    const width = Math.max(this.canvas.clientWidth, 1);
    const height = Math.max(this.canvas.clientHeight, 1);
    const narrow = width <= 860;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    if (!narrow) {
      const left = Math.min(460, width * 0.48);
      this.camera.setViewOffset(width, height, -left * 0.46, 0, width, height);
    } else this.camera.clearViewOffset();
    // Dar kadrajda kamera uzaklaşır, yoksa İzmir ve Bakü dışarıda kalır
    const bosEn = (narrow ? width : width - 460) / height;
    this.varisYukseklik = VARIS.yukseklik * Math.max(1, 1.09 / bosEn) ** 1.6;
    if (this.loaded && this.hareketAzalt) this.cameraPose(1);
    for (let i = 0; i < this.labels.length; i += 1) {
      const label = this.labels[i];
      label.w = label.el.offsetWidth;
      label.h = label.el.offsetHeight;
      label.cizgi = Math.round(label.yukseklik * (narrow ? 0.45 : 1));
      label.el.style.setProperty('--cizgi', `${label.cizgi}px`);
    }
    if (this.loaded && this.hareketAzalt) this.draw(0);
  }

  cameraPose(progress) {
    const ease = progress * progress * (3 - 2 * progress);
    const altitude = 1.6 * (1 - ease) + this.varisYukseklik * ease;
    konumaYaz(this.cameraPos, 20 + (VARIS.lat - 20) * ease, 15 + (VARIS.lon - 15) * ease, 1 + altitude);
    konumaYaz(this.frameTarget, 20 + (VARIS.bakisLat - 20) * ease, 15 + (VARIS.bakisLon - 15) * ease);
    this.sun.copy(this.sunStart).lerp(this.sunEnd, ease).normalize();
    this.camera.position.copy(this.cameraPos);
    this.camera.up.copy(this.cameraPos).normalize();
    this.camera.lookAt(this.frameTarget);
    this.camera.updateMatrixWorld();
  }

  placeLabels(elapsed) {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    this.acceptedCount = 0;
    for (let i = 0; i < this.labels.length; i += 1) {
      const label = this.labels[i];
      const group = this.depotGroups[i];
      const visible = this.hareketAzalt || elapsed / 1000 >= group.userData.visibleAt;
      this.projector.copy(this.depotPositions[i]).project(this.camera);
      const left = (this.projector.x * 0.5 + 0.5) * width - label.w * label.hiza;
      const top = (-this.projector.y * 0.5 + 0.5) * height - label.cizgi - label.h;
      const panelRight = width > 860 ? 440 : 0;
      let show = visible && this.projector.z < 1 && left > panelRight && left + label.w < width && top > 0;
      for (let j = 0; j < this.acceptedCount; j += 1) {
        const other = this.acceptedLabels[j];
        if (left < other.left + other.w && left + label.w > other.left && top < other.top + other.h && top + label.h > other.top) show = false;
      }
      label.el.style.visibility = show ? 'visible' : 'hidden';
      if (show) {
        label.el.style.transform = `translate3d(${left}px, ${top}px, 0)`;
        const accepted = this.acceptedLabels[this.acceptedCount];
        accepted.left = left;
        accepted.top = top;
        accepted.w = label.w;
        accepted.h = label.h;
        this.acceptedCount += 1;
      }
    }
  }

  draw(elapsed) {
    if (!this.renderer || this.closed) return;
    const seconds = elapsed / 1000;
    if (this.routeMaterials) {
      for (let i = 0; i < this.routeMaterials.length; i += 1) this.routeMaterials[i].uniforms.uTime.value = seconds;
    }
    if (this.routeMeshes) {
      for (let i = 0; i < this.routeMeshes.length; i += 1) this.routeMeshes[i].material.uniforms.uTime.value = seconds;
    }
    if (!this.hareketAzalt && elapsed > 3200) {
      const sway = Math.sin((seconds - 3.2) * Math.PI * 2 / 40) * 1.2;
      const lon = VARIS.lon + sway + this.pointer.sx * 0.6;
      const lat = VARIS.lat - this.pointer.sy * 0.35;
      konumaYaz(this.cameraPos, lat, lon, 1 + this.varisYukseklik);
      konumaYaz(this.frameTarget, VARIS.bakisLat - this.pointer.sy * 0.2, VARIS.bakisLon + sway * 0.2);
      this.camera.position.copy(this.cameraPos);
      this.camera.up.copy(this.cameraPos).normalize();
      this.camera.lookAt(this.frameTarget);
      this.camera.updateMatrixWorld();
    }
    if (this.depotGroups) {
      for (let i = 0; i < this.depotGroups.length; i += 1) {
        const group = this.depotGroups[i];
        const shown = this.hareketAzalt || seconds >= group.userData.visibleAt;
        group.visible = shown;
        if (shown && !this.hareketAzalt) {
          group.userData.arcs.rotation.z = seconds * 0.25 + i;
          if (group.userData.sector) group.userData.sector.rotation.z = -seconds * 0.12;
        }
      }
      if (this.hareketAzalt || elapsed >= 3200) this.placeLabels(elapsed);
    }
    if (this.routeMeshes) {
      for (let i = 0; i < this.routeMeshes.length; i += 1) {
        this.routeMeshes[i].visible = this.hareketAzalt || seconds >= this.routeMeshes[i].userData.visibleAt;
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  animate(now = performance.now()) {
    if (this.closed || document.hidden) return;
    this.frame = requestAnimationFrame(this.animate);
    const elapsed = now - this.startTime;
    if (elapsed < 3200) {
      const t = Math.min(elapsed / 3200, 1);
      this.cameraPose(t);
    } else {
      const ease = Math.min((elapsed - 3200) / 500, 1);
      if (ease < 1) this.cameraPose(1);
      if (ease >= 1) {
        const amount = 0.04;
        this.pointer.sx += (this.pointer.x - this.pointer.sx) * amount;
        this.pointer.sy += (this.pointer.y - this.pointer.sy) * amount;
      }
    }
    this.draw(elapsed);
  }

  kapat() {
    if (this.closed) return;
    this.closed = true;
    cancelAnimationFrame(this.frame);
    window.removeEventListener('pointermove', this.onPointer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.resources.forEach((resource) => resource?.dispose?.());
    this.labels.forEach(({ el }) => el.remove());
    this.renderer?.dispose();
    this.renderer = null;
  }
}
