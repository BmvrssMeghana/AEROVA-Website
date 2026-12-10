import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { colorForSensorType, colorForZone } from './zoneColors.js';

const API = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '');

function polygonCenterAndRadius(pts) {
  const center = pts.reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1], acc[2] + p[2]], [0, 0, 0])
    .map(v => v / Math.max(1, pts.length));
  let maxDist = 4;
  for (const p of pts) {
    const d = Math.hypot(p[0] - center[0], p[2] - center[2]);
    if (d > maxDist) maxDist = d;
  }
  return { center, radius: maxDist };
}

function pointInPoly2D(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][2];
    const xj = poly[j][0], zj = poly[j][2];
    const intersect = ((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Analyzes uploaded real ground-level photos of a zone to extract honest structural cues:
 * - Average structural color & ground tone
 * - Vertical structural density (upper non-sky contrast vs flat ground)
 */
function analyzeZonePhotos(images) {
  if (!images.length) return { verticality: 0.25, reliefAmp: 0.9 };
  let totalVert = 0;
  for (const img of images) {
    const w = 48, h = 36;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    let upperStruct = 0;
    let upperTotal = 0;
    for (let y = 1; y < Math.floor(h * 0.55); y++) {
      for (let x = 1; x < w - 1; x++) {
        upperTotal++;
        const i = (y * w + x) * 4;
        const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / (Math.max(r, g, b) || 1);
        const iNext = (y * w + x + 1) * 4;
        const diff = Math.abs(px[i] - px[iNext]) / 255;
        const isSky = b >= r * 0.92 && lum > 0.62 && sat < 0.3 && diff < 0.08;
        if (!isSky) upperStruct++;
      }
    }
    totalVert += upperTotal ? upperStruct / upperTotal : 0.3;
  }
  const verticality = totalVert / images.length;
  return {
    verticality,
    reliefAmp: 1.4 + verticality * 3.8,
  };
}

/**
 * Builds a smooth, continuous 3D architectural terrain & structure heightfield mesh
 * from the uploaded site drawing + zone photo structural analysis.
 * Zero floating curtains, zero polka dots — crisp, unified 3D digital twin.
 */
function buildUnifiedSiteTerrainMesh(layoutImg, siteWidth, siteHeight, zonePolys, photoStatsByZone) {
  const segX = 110;
  const segZ = 84;
  const sw = segX + 1;
  const sh = segZ + 1;

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = sw;
  sampleCanvas.height = sh;
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(layoutImg, 0, 0, sw, sh);
  const px = ctx.getImageData(0, 0, sw, sh).data;

  // Compute grayscale luminance and local structural contrast
  const lum = new Float32Array(sw * sh);
  for (let i = 0; i < sw * sh; i++) {
    lum[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255;
  }

  const rawHeight = new Float32Array(sw * sh);
  for (let z = 0; z < sh; z++) {
    for (let x = 0; x < sw; x++) {
      const idx = z * sw + x;
      const gx = x > 0 && x < sw - 1 ? Math.abs(lum[idx + 1] - lum[idx - 1]) : 0;
      const gz = z > 0 && z < sh - 1 ? Math.abs(lum[idx + sw] - lum[idx - sw]) : 0;
      const edge = Math.min(1, (gx + gz) * 2.5);

      const wx = (x / segX - 0.5) * siteWidth;
      const wz = (z / segZ - 0.5) * siteHeight;

      // Determine zone relief multiplier from real uploaded photos
      let amp = 1.2;
      let isExcavation = false;
      for (const zp of zonePolys) {
        if (pointInPoly2D(wx, wz, zp.pts)) {
          const stats = photoStatsByZone.get(zp.zoneId);
          if (stats) amp = stats.reliefAmp;
          if (String(zp.zoneType || '').toUpperCase().includes('EXCAVATION')) isExcavation = true;
          break;
        }
      }

      // Bright concrete/roof surfaces + strong structural edges rise; dark/earthen pits recess slightly
      let h = (lum[idx] - 0.42) * amp * 0.65 + edge * amp * 0.55;
      if (isExcavation && lum[idx] < 0.52) {
        h -= 0.65;
      }
      rawHeight[idx] = Math.max(-0.9, Math.min(4.8, h));
    }
  }

  // Smooth heightfield with 2-pass box filter for clean architectural surfaces
  const smoothHeight = new Float32Array(rawHeight);
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? rawHeight : smoothHeight.slice();
    for (let z = 1; z < sh - 1; z++) {
      for (let x = 1; x < sw - 1; x++) {
        const idx = z * sw + x;
        smoothHeight[idx] = (
          src[idx] * 2 +
          src[idx - 1] + src[idx + 1] +
          src[idx - sw] + src[idx + sw]
        ) / 6;
      }
    }
  }

  const geo = new THREE.PlaneGeometry(siteWidth, siteHeight, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, smoothHeight[i]);
  }
  geo.computeVertexNormals();

  const tex = new THREE.Texture(layoutImg);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.86,
    metalness: 0.04,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return { mesh, sampleHeightAt: (wx, wz) => {
    const u = Math.max(0, Math.min(1, wx / siteWidth + 0.5));
    const v = Math.max(0, Math.min(1, wz / siteHeight + 0.5));
    const ix = Math.min(sw - 1, Math.round(u * segX));
    const iz = Math.min(sh - 1, Math.round(v * segZ));
    return smoothHeight[iz * sw + ix] || 0;
  }};
}

export default function SiteScene({
  layout,
  zones = [],
  devices = [],
  versions = [],
  boundaries = [],
  token,
  selectedZone = 'ALL',
  selectedDeviceId = null,
  cameraMode = 'AERIAL',
  onSelectZone,
  onSelectDevice,
}) {
  const hostRef = useRef(null);
  const cameraStateRef = useRef(null);
  const zoneMetaRef = useRef([]);
  const onSelectZoneRef = useRef(onSelectZone);
  const onSelectDeviceRef = useRef(onSelectDevice);
  const [sceneReady, setSceneReady] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    onSelectZoneRef.current = onSelectZone;
    onSelectDeviceRef.current = onSelectDevice;
  }, [onSelectZone, onSelectDevice]);

  const georefHeight = Number(layout?.georeference?.height_meters) || 0;
  const layoutMime = layout?.mime_type || '';
  const siteWidth = Number(layout?.georeference?.width_meters) > 0 ? Number(layout.georeference.width_meters) : 120;
  const siteHeight = georefHeight > 0 ? georefHeight : 90;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    let active = true;
    const objectUrls = [];
    const disposables = [];

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eef2ef');
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100000);
    camera.position.set(siteWidth * 0.72, Math.max(siteWidth, siteHeight) * 0.62, siteHeight * 0.82);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor('#eef2ef', 1);
    host.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight('#ffffff', '#6d7c72', 2.0));
    const sunlight = new THREE.DirectionalLight('#fffdf8', 1.75);
    sunlight.position.set(55, 85, 40);
    scene.add(sunlight);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.target.set(0, 0, 0);

    // Subtle ground metric grid + architectural plinth base
    const gridSpan = Math.max(siteWidth, siteHeight, 120);
    const grid = new THREE.GridHelper(gridSpan * 1.35, 24, '#cfd8d2', '#e2e8e4');
    grid.position.y = -1.25;
    scene.add(grid);
    disposables.push(grid);

    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(siteWidth + 1.6, 1.2, siteHeight + 1.6),
      new THREE.MeshStandardMaterial({ color: '#d9d5cc', roughness: 0.9 })
    );
    plinth.position.y = -0.65;
    scene.add(plinth);
    disposables.push(plinth);

    const bounds = new THREE.Box3();
    bounds.expandByPoint(new THREE.Vector3(-siteWidth / 2, -1, -siteHeight / 2));
    bounds.expandByPoint(new THREE.Vector3(siteWidth / 2, 6, siteHeight / 2));

    const interactiveZones = [];
    const interactiveDevices = [];
    const zoneRefs = [];
    const zoneCenters = new Map();
    const zonePolys = [];

    function resolveZoneVertices(zone) {
      const surveyed = boundaries.find(b => b.zone_id === zone.id);
      if (surveyed?.vertices?.length >= 3) {
        return surveyed.vertices.map(v => [Number(v[0]), 0.12, Number(v[2] ?? v[1] ?? 0)]);
      }
      const dp = zone.boundary_geojson?.drawing_polygon;
      if (Array.isArray(dp) && dp.length >= 3) {
        return dp.map(([u, v]) => [(u - 0.5) * siteWidth, 0.12, (v - 0.5) * siteHeight]);
      }
      return null;
    }

    zones.forEach(zone => {
      const pts = resolveZoneVertices(zone);
      if (!pts) return;
      const hex = colorForZone(zone.zone_code);
      const baseColor = new THREE.Color(hex);
      const { center } = polygonCenterAndRadius(pts);
      zoneCenters.set(zone.id, { center, pts });
      zonePolys.push({ zoneId: zone.id, zoneType: zone.zone_type || zone.type, pts });

      // Subtle translucent zone pad
      const shape = new THREE.Shape();
      pts.forEach(([x, , z], idx) => {
        if (idx === 0) shape.moveTo(x, -z);
        else shape.lineTo(x, -z);
      });
      shape.closePath();
      const padGeo = new THREE.ShapeGeometry(shape);
      padGeo.rotateX(-Math.PI / 2);
      const padMat = new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const padMesh = new THREE.Mesh(padGeo, padMat);
      padMesh.position.y = 0.25;
      padMesh.userData = { zoneId: zone.id, baseOpacity: 0.12 };
      scene.add(padMesh);
      interactiveZones.push(padMesh);
      disposables.push(padMesh);

      // Clean elevated architectural perimeter frame (Y = 0 .. 1.4m)
      const loopPts = pts.map(([x, , z]) => new THREE.Vector3(x, 1.45, z));
      const lineMat = new THREE.LineBasicMaterial({ color: baseColor, transparent: true, opacity: 0.95 });
      const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(loopPts), lineMat);
      line.userData = { zoneId: zone.id, baseColor: baseColor.getHexString() };
      scene.add(line);
      disposables.push(line);

      const wallVerts = [];
      for (let i = 0; i < pts.length; i++) {
        const [x1, , z1] = pts[i];
        const [x2, , z2] = pts[(i + 1) % pts.length];
        wallVerts.push(
          x1, -0.2, z1, x2, -0.2, z2, x2, 1.45, z2,
          x1, -0.2, z1, x2, 1.45, z2, x1, 1.45, z1
        );
      }
      const wallGeo = new THREE.BufferGeometry();
      wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallVerts, 3));
      const wallMat = new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0.18,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const wallMesh = new THREE.Mesh(wallGeo, wallMat);
      wallMesh.userData = { zoneId: zone.id };
      scene.add(wallMesh);
      disposables.push(wallMesh);

      // Corner posts for crisp architectural boundary definition
      pts.forEach(([x, , z]) => {
        const post = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.16, 1.75, 8),
          new THREE.MeshBasicMaterial({ color: baseColor })
        );
        post.position.set(x, 0.65, z);
        scene.add(post);
        disposables.push(post);
      });

      // Clean zone label pill floating above zone center
      const labelCanvas = document.createElement('canvas');
      labelCanvas.width = 512;
      labelCanvas.height = 88;
      const lctx = labelCanvas.getContext('2d');
      lctx.fillStyle = `${hex}f0`;
      lctx.fillRect(0, 0, 512, 88);
      lctx.font = 'bold 32px Manrope, sans-serif';
      lctx.textAlign = 'center';
      lctx.textBaseline = 'middle';
      lctx.fillStyle = '#ffffff';
      lctx.fillText(`${zone.zone_code} · ${zone.name}`, 256, 44, 480);
      const tex = new THREE.CanvasTexture(labelCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
      sprite.position.set(center[0], 4.4, center[2]);
      sprite.scale.set(Math.max(5.5, zone.name.length * 0.28), 0.95, 1);
      sprite.userData = { zoneId: zone.id };
      scene.add(sprite);
      interactiveZones.push(sprite);
      disposables.push(sprite);

      pts.forEach(([x, y, z]) => bounds.expandByPoint(new THREE.Vector3(x, y, z)));
      zoneRefs.push({ zoneId: zone.id, line, padMesh, wallMesh, center });
    });
    zoneMetaRef.current = zoneRefs;

    // Helper to place sleek color-coded 3D sensor markers (no text clutter!)
    const deviceMarkerEntries = [];
    const zoneDeviceCounts = new Map();
    devices.forEach(device => {
      let px = null;
      let pz = null;
      const uv = device.metadata?.drawing_uv;
      const lp = device.metadata?.local_position;
      if (Array.isArray(uv) && uv.length >= 2) {
        px = (Number(uv[0]) - 0.5) * siteWidth;
        pz = (Number(uv[1]) - 0.5) * siteHeight;
      } else if (Array.isArray(lp) && lp.length >= 3) {
        px = Number(lp[0]);
        pz = Number(lp[2]);
      } else if (device.zone_id && zoneCenters.has(device.zone_id)) {
        const zc = zoneCenters.get(device.zone_id).center;
        const count = zoneDeviceCounts.get(device.zone_id) || 0;
        zoneDeviceCounts.set(device.zone_id, count + 1);
        const angle = count * 1.75;
        px = zc[0] + Math.cos(angle) * 3.0;
        pz = zc[2] + Math.sin(angle) * 3.0;
      } else {
        const idx = deviceMarkerEntries.length;
        px = -siteWidth * 0.42 + idx * 5;
        pz = siteHeight * 0.42;
      }

      const typeColor = colorForSensorType(device.device_type, device.metadata);
      const markerGroup = new THREE.Group();
      markerGroup.position.set(px, 0, pz);

      // Ground ring
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.65, 1.05, 24),
        new THREE.MeshBasicMaterial({ color: typeColor, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.35;
      markerGroup.add(ring);

      // Slender sensor mast
      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.2, 2.8, 12),
        new THREE.MeshStandardMaterial({ color: '#1b3d38', roughness: 0.45 })
      );
      mast.position.y = 1.4;
      markerGroup.add(mast);

      // Color-coded glowing sensor head
      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.72, 16, 16),
        new THREE.MeshStandardMaterial({
          color: typeColor,
          emissive: typeColor,
          emissiveIntensity: device.status === 'CONNECTED' ? 0.45 : 0.15,
          roughness: 0.3,
        })
      );
      beacon.position.y = 3.0;
      beacon.userData = { deviceId: device.id };
      markerGroup.add(beacon);

      const hitMesh = new THREE.Mesh(
        new THREE.SphereGeometry(1.7, 8, 8),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitMesh.position.y = 2.2;
      hitMesh.userData = { deviceId: device.id };
      markerGroup.add(hitMesh);

      scene.add(markerGroup);
      interactiveDevices.push(beacon, hitMesh);
      disposables.push(markerGroup);
      deviceMarkerEntries.push({ markerGroup, px, pz });
    });

    function resize() {
      if (!host.clientWidth || !host.clientHeight) return;
      camera.aspect = host.clientWidth / host.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(host.clientWidth, host.clientHeight);
    }
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(host);
    resize();

    let frameId;
    const renderFrame = () => {
      frameId = requestAnimationFrame(renderFrame);
      controls.update();
      renderer.render(scene, camera);
    };
    renderFrame();

    const raycaster = new THREE.Raycaster();
    const pointerDownPos = { x: 0, y: 0 };
    const onPointerDown = ev => {
      pointerDownPos.x = ev.clientX;
      pointerDownPos.y = ev.clientY;
    };
    const onPointerUp = ev => {
      if (Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -((ev.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      const devHits = raycaster.intersectObjects(interactiveDevices, false);
      if (devHits.length && onSelectDeviceRef.current) {
        onSelectDeviceRef.current(devHits[0].object.userData.deviceId);
        return;
      }
      const zoneHits = raycaster.intersectObjects(interactiveZones, false);
      if (zoneHits.length && onSelectZoneRef.current) {
        onSelectZoneRef.current(zoneHits[0].object.userData.zoneId);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    async function fetchAuthImage(url) {
      const res = await fetch(`${API}${url}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`Unable to fetch image (${res.status})`);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      objectUrls.push(objUrl);
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = objUrl;
      });
    }

    // 1. Analyze zone photos first so terrain relief reflects real photo structural verticality
    const photoStatsByZone = new Map();
    const photoTasks = zones.map(async zone => {
      const photos = (zone.photos || []).slice(0, 4);
      if (!photos.length) return;
      const imgs = (await Promise.all(photos.map(p => fetchAuthImage(p.download_url).catch(() => null)))).filter(Boolean);
      if (imgs.length) {
        photoStatsByZone.set(zone.id, analyzeZonePhotos(imgs));
      }
    });

    const loader = new GLTFLoader();
    let sparkRenderer = null;
    const splatMeshes = [];

    const mainTask = Promise.allSettled(photoTasks).then(async () => {
      if (!active) return;

      // 2. Build unified 3D site terrain mesh from site drawing + photo structural analysis
      if (layout?.preview_url && layoutMime.startsWith('image/')) {
        try {
          const layoutImg = await fetchAuthImage(layout.preview_url);
          if (!active) return;
          const { mesh, sampleHeightAt } = buildUnifiedSiteTerrainMesh(
            layoutImg,
            siteWidth,
            siteHeight,
            zonePolys,
            photoStatsByZone
          );
          scene.add(mesh);
          disposables.push(mesh);
          bounds.expandByObject(mesh);

          // Seat sensor markers cleanly onto the terrain surface height
          deviceMarkerEntries.forEach(({ markerGroup, px, pz }) => {
            markerGroup.position.y = sampleHeightAt(px, pz);
          });
        } catch {
          // fallback: base plinth remains visible
        }
      }

      // 3. Load published GLB / Gaussian PLY models if available
      await Promise.allSettled(versions.filter(v => v.model_url).map(async version => {
        const response = await fetch(`${API}${version.model_url}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!response.ok) return;
        const objectUrl = URL.createObjectURL(await response.blob());
        objectUrls.push(objectUrl);
        if (version.model_format === 'ply') {
          const { SparkRenderer, SplatMesh } = await import('@sparkjsdev/spark');
          if (!sparkRenderer) {
            sparkRenderer = new SparkRenderer({ renderer });
            scene.add(sparkRenderer);
          }
          const splat = new SplatMesh({ url: objectUrl, fileName: `${version.id}.ply` });
          await splat.initialized;
          if (!active) { splat.dispose(); return; }
          splat.matrix.fromArray(version.spatial_alignment.transform);
          splat.matrixAutoUpdate = false;
          splat.updateMatrixWorld(true);
          scene.add(splat);
          splatMeshes.push(splat);
          bounds.union(splat.getBoundingBox().applyMatrix4(splat.matrixWorld));
        } else if (version.model_format === 'glb') {
          await new Promise((resolve, reject) => {
            loader.load(objectUrl, gltf => {
              if (!active) { resolve(); return; }
              const grp = new THREE.Group();
              grp.add(gltf.scene);
              grp.matrix.fromArray(version.spatial_alignment.transform);
              grp.matrixAutoUpdate = false;
              grp.userData.zoneId = version.zone_id;
              scene.add(grp);
              disposables.push(grp);
              bounds.union(new THREE.Box3().setFromObject(grp));
              resolve();
            }, undefined, reject);
          });
        }
      }));
    });

    mainTask.then(() => {
      if (!active) return;
      if (bounds.isEmpty()) bounds.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(siteWidth, 10, siteHeight));
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      const distance = Math.max(size.x, size.y, size.z, 20) * 1.1;
      camera.near = Math.max(distance / 10000, 0.1);
      camera.far = Math.max(distance * 100, 10000);
      camera.updateProjectionMatrix();
      controls.maxDistance = distance * 25;
      cameraStateRef.current = { camera, controls, center, distance, zoneCenters };
      setSceneReady(true);
    }).catch(err => {
      if (active) setLoadError(err.message || 'Unable to build 3D site scene.');
    });

    return () => {
      active = false;
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      cameraStateRef.current = null;
      zoneMetaRef.current = [];
      splatMeshes.forEach(m => { scene.remove(m); m.dispose(); });
      sparkRenderer?.dispose();
      disposables.forEach(obj => {
        scene.remove(obj);
        obj.traverse?.(child => {
          if (child.geometry) child.geometry.dispose();
          if (child.material) {
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach(m => { if (m.map) m.map.dispose(); m.dispose(); });
          }
        });
      });
      objectUrls.forEach(URL.revokeObjectURL);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [layout?.id, layout?.preview_url, layoutMime, georefHeight, siteWidth, siteHeight, zones, devices, versions, boundaries, token]);

  useEffect(() => {
    const view = cameraStateRef.current;
    if (!sceneReady || !view) return;
    let targetCenter = view.center;
    let dist = view.distance;

    if (selectedZone !== 'ALL' && view.zoneCenters.has(selectedZone)) {
      const zInfo = view.zoneCenters.get(selectedZone);
      targetCenter = new THREE.Vector3(zInfo.center[0], 1.2, zInfo.center[2]);
      const { radius } = polygonCenterAndRadius(zInfo.pts);
      dist = Math.max(radius * 2.2, 16);
    }

    const direction = cameraMode === 'TOP'
      ? new THREE.Vector3(0.01, 1, 0.01)
      : cameraMode === 'GROUND'
        ? new THREE.Vector3(1, 0.22, 1)
        : new THREE.Vector3(0.9, 0.72, 0.9);

    view.camera.position.copy(targetCenter).add(direction.normalize().multiplyScalar(dist));
    view.controls.target.copy(targetCenter);
    view.controls.update();
  }, [sceneReady, cameraMode, selectedZone]);

  useEffect(() => {
    zoneMetaRef.current.forEach(({ zoneId, line, padMesh, wallMesh }) => {
      const isSelected = selectedZone === zoneId;
      const showAll = selectedZone === 'ALL';
      line.material.color.set(isSelected ? '#ff6845' : `#${line.userData.baseColor}`);
      line.material.opacity = showAll ? 0.92 : isSelected ? 1 : 0.3;
      padMesh.material.opacity = showAll ? 0.12 : isSelected ? 0.28 : 0.05;
      wallMesh.material.opacity = showAll ? 0.18 : isSelected ? 0.38 : 0.06;
    });
  }, [selectedZone, sceneReady, selectedDeviceId]);

  return (
    <>
      <div className="site-viewer-canvas" ref={hostRef} aria-label="Interactive 3D construction site viewer" />
      {loadError && <p className="capture-message capture-error site-viewer-error" role="alert">{loadError}</p>}
    </>
  );
}
