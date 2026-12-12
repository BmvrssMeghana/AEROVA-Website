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

function minDistToPolyEdge(x, z, poly) {
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [x1, , z1] = poly[i];
    const [x2, , z2] = poly[(i + 1) % poly.length];
    const dx = x2 - x1, dz = z2 - z1;
    const lenSq = dx * dx + dz * dz || 1e-6;
    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (z - z1) * dz) / lenSq));
    const d = Math.hypot(x - (x1 + t * dx), z - (z1 + t * dz));
    if (d < minD) minD = d;
  }
  return minD;
}

function seededHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function scatterPointsInPolygon(poly, count, seedStr) {
  if (!poly || poly.length < 3 || count <= 0) return [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, , z] of poly) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const spanX = Math.max(2, maxX - minX);
  const spanZ = Math.max(2, maxZ - minZ);
  let state = seededHash(seedStr) || 123456789;
  const rand = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const minSep = Math.max(2.2, Math.min(spanX, spanZ) / Math.max(3, Math.sqrt(count) * 1.4));
  const chosen = [];
  let attempts = 0;
  while (chosen.length < count && attempts < count * 80) {
    attempts++;
    const x = minX + spanX * 0.08 + rand() * Math.max(1, spanX * 0.84);
    const z = minZ + spanZ * 0.08 + rand() * Math.max(1, spanZ * 0.84);
    if (!pointInPoly2D(x, z, poly)) continue;
    const tooClose = chosen.some(([cx, cz]) => Math.hypot(cx - x, cz - z) < minSep);
    if (!tooClose || attempts > count * 50) chosen.push([x, z]);
  }
  return chosen;
}

function analyzeZonePhotos(images) {
  if (!images.length) return { verticality: 0.35, concreteHex: '#b8b5ad', earthHex: '#a87c4f' };
  let totalVert = 0;
  let cR = 0, cG = 0, cB = 0, cN = 0;
  let eR = 0, eG = 0, eB = 0, eN = 0;

  for (const img of images) {
    const w = 48, h = 36;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    let upperStruct = 0, upperTotal = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = (y * w + x) * 4;
        const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / (Math.max(r, g, b) || 1);
        const diff = Math.abs(px[i] - px[(y * w + x + 1) * 4]) / 255;
        const isSky = y < h * 0.55 && b >= r * 0.92 && lum > 0.62 && sat < 0.3 && diff < 0.08;
        if (y < h * 0.58) {
          upperTotal++;
          if (!isSky) upperStruct++;
        }
        if (!isSky && sat < 0.22 && lum > 0.3 && lum < 0.82) {
          cR += px[i]; cG += px[i + 1]; cB += px[i + 2]; cN++;
        }
        if (y > h * 0.5 && r > b * 1.15 && lum > 0.2 && lum < 0.72) {
          eR += px[i]; eG += px[i + 1]; eB += px[i + 2]; eN++;
        }
      }
    }
    totalVert += upperTotal ? upperStruct / upperTotal : 0.35;
  }

  const toHex = (r, g, b, n, fb) => (n > 8 ? `#${[r / n, g / n, b / n].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}` : fb);
  return {
    verticality: totalVert / images.length,
    concreteHex: toHex(cR, cG, cB, cN, '#b8b5ad'),
    earthHex: toHex(eR, eG, eB, eN, '#a87c4f'),
  };
}

/* ---------- 3D Construction Element Builders ---------- */

function buildMultiStoreyBuilding(cx, cz, width, depth, stories, concreteHex = '#b9b6ae') {
  const grp = new THREE.Group();
  grp.position.set(cx, 0, cz);
  const slabMat = new THREE.MeshStandardMaterial({ color: concreteHex, roughness: 0.78, metalness: 0.05 });
  const colMat = new THREE.MeshStandardMaterial({ color: '#96948c', roughness: 0.82 });
  const beamMat = new THREE.MeshStandardMaterial({ color: '#a5a299', roughness: 0.8 });
  const wallMat = new THREE.MeshStandardMaterial({ color: '#c7beb2', roughness: 0.88 });
  const scaffoldMat = new THREE.MeshStandardMaterial({ color: '#d49d38', roughness: 0.6, metalness: 0.25 });
  const rebarMat = new THREE.MeshStandardMaterial({ color: '#4d4844', roughness: 0.55, metalness: 0.5 });

  const storyH = 2.85;
  const colsX = Math.max(3, Math.min(5, Math.round(width / 3.2)));
  const colsZ = Math.max(2, Math.min(4, Math.round(depth / 3.2)));

  for (let s = 0; s < stories; s++) {
    const y0 = s * storyH;
    // Floor slab
    const slab = new THREE.Mesh(new THREE.BoxGeometry(width, 0.28, depth), slabMat);
    slab.position.y = y0 + 0.14;
    slab.castShadow = true;
    slab.receiveShadow = true;
    grp.add(slab);

    // Edge beams
    const beamF = new THREE.Mesh(new THREE.BoxGeometry(width, 0.35, 0.28), beamMat);
    beamF.position.set(0, y0 + storyH - 0.18, depth * 0.46);
    const beamB = beamF.clone();
    beamB.position.z = -depth * 0.46;
    grp.add(beamF, beamB);

    // Partial masonry/block infill walls on completed lower floors
    if (stories >= 2 && s < stories - 1) {
      const infill = new THREE.Mesh(new THREE.BoxGeometry(width * 0.52, storyH * 0.72, 0.22), wallMat);
      infill.position.set(-width * 0.16, y0 + storyH * 0.42, depth * 0.44);
      infill.castShadow = true;
      grp.add(infill);
    }

    // Columns
    for (let ix = 0; ix < colsX; ix++) {
      for (let iz = 0; iz < colsZ; iz++) {
        const px = -width * 0.44 + (colsX > 1 ? (ix / (colsX - 1)) * width * 0.88 : 0);
        const pz = -depth * 0.44 + (colsZ > 1 ? (iz / (colsZ - 1)) * depth * 0.88 : 0);
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.34, storyH, 0.34), colMat);
        col.position.set(px, y0 + storyH * 0.5, pz);
        col.castShadow = true;
        col.receiveShadow = true;
        grp.add(col);

        // Top-floor rebar dowels extending upward
        if (s === stories - 1) {
          const dowel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.15, 6), rebarMat);
          dowel.position.set(px, y0 + storyH + 0.55, pz);
          grp.add(dowel);
        }
      }
    }

    // Scaffolding perimeter rails on upper floors
    if (s >= 1) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(width + 0.3, 0.16, depth + 0.3), scaffoldMat);
      rail.position.y = y0 + storyH * 0.45;
      grp.add(rail);
    }
  }

  // Top slab
  const topSlab = new THREE.Mesh(new THREE.BoxGeometry(width, 0.26, depth), slabMat);
  topSlab.position.y = stories * storyH + 0.13;
  topSlab.castShadow = true;
  topSlab.receiveShadow = true;
  grp.add(topSlab);

  return grp;
}

function buildFoundationZoneRig(cx, cz, width, depth, concreteHex = '#b5b2aa') {
  const grp = new THREE.Group();
  grp.position.set(cx, 0, cz);
  const concreteMat = new THREE.MeshStandardMaterial({ color: concreteHex, roughness: 0.85 });
  const formworkMat = new THREE.MeshStandardMaterial({ color: '#8f6c45', roughness: 0.88 });
  const rebarMat = new THREE.MeshStandardMaterial({ color: '#453e3a', roughness: 0.55, metalness: 0.5 });

  // Foundation mat & concrete footings
  const pad = new THREE.Mesh(new THREE.BoxGeometry(width, 0.45, depth), concreteMat);
  pad.position.y = 0.2;
  pad.receiveShadow = true;
  grp.add(pad);

  // Footing pedestals + rebar starter cages
  const nx = 3, nz = 2;
  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) {
      const px = -width * 0.36 + (ix / (nx - 1)) * width * 0.72;
      const pz = -depth * 0.32 + (iz / (nz - 1)) * depth * 0.64;
      const footing = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.75, 1.8), formworkMat);
      footing.position.set(px, 0.6, pz);
      footing.castShadow = true;
      grp.add(footing);

      const cage = new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.1, 0.65), rebarMat);
      cage.position.set(px, 1.45, pz);
      cage.castShadow = true;
      grp.add(cage);
    }
  }

  // Rebar stock bundle
  const bundle = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, width * 0.45, 8), rebarMat);
  bundle.rotation.z = Math.PI / 2;
  bundle.position.set(0, 0.55, depth * 0.42);
  grp.add(bundle);

  return grp;
}

function buildTowerCrane(cx, cz, height = 18) {
  const grp = new THREE.Group();
  grp.position.set(cx, 0, cz);
  const yellow = new THREE.MeshStandardMaterial({ color: '#e0a526', roughness: 0.5, metalness: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: '#3b4046', roughness: 0.6 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.8, 2.4), dark);
  base.position.y = 0.4; grp.add(base);

  const mast = new THREE.Mesh(new THREE.BoxGeometry(0.95, height, 0.95), yellow);
  mast.position.y = height * 0.5; mast.castShadow = true; grp.add(mast);

  const jib = new THREE.Mesh(new THREE.BoxGeometry(18, 0.85, 0.85), yellow);
  jib.position.set(4.5, height + 0.2, 0); jib.castShadow = true; grp.add(jib);

  const counterWeight = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.3, 1.3), dark);
  counterWeight.position.set(-4.0, height + 0.1, 0); grp.add(counterWeight);

  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.3), new THREE.MeshStandardMaterial({ color: '#f3f5f7', roughness: 0.4 }));
  cab.position.set(0.9, height - 0.5, 0); grp.add(cab);

  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 5.5, 6), dark);
  cable.position.set(9.5, height - 2.6, 0); grp.add(cable);

  return grp;
}

function buildExcavator(cx, cz, yaw = 0.4) {
  const grp = new THREE.Group();
  grp.position.set(cx, 0, cz);
  grp.rotation.y = yaw;
  const yellow = new THREE.MeshStandardMaterial({ color: '#e5a41c', roughness: 0.45, metalness: 0.2 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2b2f33', roughness: 0.75 });
  const tracks = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.6, 2.0), dark);
  tracks.position.y = 0.3; tracks.castShadow = true; grp.add(tracks);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.35, 1.55), yellow);
  cab.position.set(-0.25, 1.25, 0); cab.castShadow = true; grp.add(cab);
  const boom = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.42, 0.42), yellow);
  boom.position.set(1.3, 2.0, 0); boom.rotation.z = 0.48; boom.castShadow = true; grp.add(boom);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.36, 2.1, 0.36), yellow);
  arm.position.set(2.55, 1.45, 0); arm.rotation.z = -0.35; arm.castShadow = true; grp.add(arm);
  return grp;
}

function buildDumpTruck(cx, cz, yaw = -0.5, isWaterTanker = false) {
  const grp = new THREE.Group();
  grp.position.set(cx, 0, cz);
  grp.rotation.y = yaw;
  const bodyColor = isWaterTanker ? '#2678b8' : '#d99a26';
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.45 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2a2d30', roughness: 0.8 });
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.5, 1.65), dark);
  chassis.position.y = 0.5; chassis.castShadow = true; grp.add(chassis);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.25, 1.55), new THREE.MeshStandardMaterial({ color: '#e8eaed', roughness: 0.5 }));
  cab.position.set(1.25, 1.25, 0); cab.castShadow = true; grp.add(cab);
  if (isWaterTanker) {
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.8, 2.4, 14), bodyMat);
    tank.rotation.z = Math.PI / 2; tank.position.set(-0.6, 1.35, 0); tank.castShadow = true; grp.add(tank);
  } else {
    const bed = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.05, 1.55), bodyMat);
    bed.position.set(-0.6, 1.2, 0); bed.castShadow = true; grp.add(bed);
  }
  return grp;
}

function buildSiteCabin(cx, cz, width = 5.4, depth = 3.2, roofHex = '#2a6cb0') {
  const grp = new THREE.Group();
  grp.position.set(cx, 0, cz);
  const body = new THREE.Mesh(new THREE.BoxGeometry(width, 2.4, depth), new THREE.MeshStandardMaterial({ color: '#eef0f2', roughness: 0.7 }));
  body.position.y = 1.2; body.castShadow = true; body.receiveShadow = true; grp.add(body);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(width + 0.3, 0.25, depth + 0.3), new THREE.MeshStandardMaterial({ color: roofHex, roughness: 0.55 }));
  roof.position.y = 2.52; roof.castShadow = true; grp.add(roof);
  return grp;
}

function buildSoilOrAggregatePile(cx, cz, radius, height, colorHex = '#9b8362') {
  const mesh = new THREE.Mesh(
    new THREE.ConeGeometry(radius, height, 14),
    new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.96 })
  );
  mesh.position.set(cx, height * 0.45, cz);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Reconstructs the unified 3D construction site environment:
 * - Master aerial ground mesh with deep terraced excavation pits (-4.6m)
 * - Activity-accurate 3D buildings, foundation rigs, machinery, cabins & stockpiles
 */
function buildArchitecturalSiteEnvironment(layoutImg, siteWidth, siteHeight, zonePolys, photoStatsByZone) {
  const envGroup = new THREE.Group();
  const segX = 140;
  const segZ = 104;
  const sw = segX + 1;
  const sh = segZ + 1;

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = sw;
  sampleCanvas.height = sh;
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(layoutImg, 0, 0, sw, sh);
  const px = ctx.getImageData(0, 0, sw, sh).data;

  const lum = new Float32Array(sw * sh);
  const coolScore = new Float32Array(sw * sh);
  const blueRoof = new Float32Array(sw * sh);

  for (let i = 0; i < sw * sh; i++) {
    const r = px[i * 4] / 255;
    const g = px[i * 4 + 1] / 255;
    const b = px[i * 4 + 2] / 255;
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    coolScore[i] = 1 - Math.min(1, Math.abs(r - b) * 3.5);
    blueRoof[i] = b > r * 1.25 && b > 0.35 ? 1 : 0;
  }

  // Carve deep terraced excavation pits & subtle terrain grading
  const rawH = new Float32Array(sw * sh);
  for (let z = 0; z < sh; z++) {
    for (let x = 0; x < sw; x++) {
      const idx = z * sw + x;
      const wx = (x / segX - 0.5) * siteWidth;
      const wz = (z / segZ - 0.5) * siteHeight;

      let matchedZone = null;
      for (const zp of zonePolys) {
        if (pointInPoly2D(wx, wz, zp.pts)) {
          matchedZone = zp;
          break;
        }
      }

      if (matchedZone) {
        const tag = `${matchedZone.zoneType || ''} ${matchedZone.zoneName || ''}`.toUpperCase();
        const edgeDist = minDistToPolyEdge(wx, wz, matchedZone.pts);
        if (tag.includes('EXCAV') || tag.includes('PIT')) {
          // Terraced excavation pit: flat haul rim at outer 3m, stepping down to -4.6m pit floor
          const depthFactor = Math.max(0, Math.min(1, (edgeDist - 2.5) / 5.5));
          rawH[idx] = -4.6 * depthFactor + (lum[idx] - 0.5) * 0.7;
        } else if (tag.includes('FOUNDATION') || tag.includes('SUBSTRUCT')) {
          const depthFactor = Math.max(0, Math.min(1, (edgeDist - 2.0) / 3.5));
          rawH[idx] = -1.8 * depthFactor + (lum[idx] - 0.5) * 0.35;
        } else {
          rawH[idx] = (lum[idx] - 0.5) * 0.45;
        }
      } else {
        rawH[idx] = (lum[idx] - 0.5) * 0.45;
      }
    }
  }

  const smoothH = new Float32Array(rawH);
  for (let pass = 0; pass < 3; pass++) {
    const src = pass === 0 ? rawH : smoothH.slice();
    for (let z = 1; z < sh - 1; z++) {
      for (let x = 1; x < sw - 1; x++) {
        const idx = z * sw + x;
        smoothH[idx] = (src[idx] * 2 + src[idx - 1] + src[idx + 1] + src[idx - sw] + src[idx + sw]) / 6;
      }
    }
  }

  const groundGeo = new THREE.PlaneGeometry(siteWidth, siteHeight, segX, segZ);
  groundGeo.rotateX(-Math.PI / 2);
  const gPos = groundGeo.attributes.position;
  for (let i = 0; i < gPos.count; i++) gPos.setY(i, smoothH[i]);
  groundGeo.computeVertexNormals();

  const groundTex = new THREE.Texture(layoutImg);
  groundTex.colorSpace = THREE.SRGBColorSpace;
  groundTex.anisotropy = 8;
  groundTex.needsUpdate = true;

  const groundMesh = new THREE.Mesh(
    groundGeo,
    new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.9, metalness: 0.02 })
  );
  groundMesh.receiveShadow = true;
  envGroup.add(groundMesh);

  const sampleHeightAt = (wx, wz) => {
    const u = Math.max(0, Math.min(1, wx / siteWidth + 0.5));
    const v = Math.max(0, Math.min(1, wz / siteHeight + 0.5));
    const ix = Math.min(sw - 1, Math.round(u * segX));
    const iz = Math.min(sh - 1, Math.round(v * segZ));
    return smoothH[iz * sw + ix] || 0;
  };

  // Place activity-accurate 3D structures & machinery per zone
  zonePolys.forEach(zp => {
    const tag = `${zp.zoneType || ''} ${zp.zoneName || ''}`.toUpperCase();
    const isUpperStruct = tag.includes('STRUCT') || tag.includes('BUILDING') || tag.includes('TOWER') || tag.includes('UPPER');
    const isFoundation = tag.includes('FOUNDATION') || tag.includes('SUBSTRUCT') || tag.includes('GROUND');
    const isExcav = tag.includes('EXCAV') || tag.includes('PIT') || tag.includes('EARTH');
    const isLogistics = tag.includes('LOGISTIC') || tag.includes('STAGING') || tag.includes('HAUL') || tag.includes('ROAD') || tag.includes('BOUNDARY');

    const photoStats = photoStatsByZone.get(zp.zoneId);
    const stories = photoStats ? Math.max(2, Math.min(4, Math.round(1.5 + photoStats.verticality * 3.5))) : 3;
    const concreteHex = photoStats?.concreteHex || '#b9b6ae';
    const earthHex = photoStats?.earthHex || '#a67b4f';

    const { center, radius } = polygonCenterAndRadius(zp.pts);
    const cx = center[0], cz = center[2];
    const baseH = sampleHeightAt(cx, cz);

    if (isUpperStruct) {
      // Multi-storey building(s) + tower crane
      const b1 = buildMultiStoreyBuilding(cx, cz, Math.min(16, radius * 0.95), Math.min(12, radius * 0.75), stories, concreteHex);
      b1.position.y = baseH;
      envGroup.add(b1);
      const crane = buildTowerCrane(cx + radius * 0.35, cz - radius * 0.2, stories * 2.85 + 7);
      crane.position.y = sampleHeightAt(cx + radius * 0.35, cz - radius * 0.2);
      envGroup.add(crane);
    } else if (isFoundation && !tag.includes('GROUNDWORK')) {
      // Ground-floor / foundation footings, formwork & rebar cages + excavator
      const fRig = buildFoundationZoneRig(cx, cz, Math.min(15, radius * 0.9), Math.min(11, radius * 0.72), concreteHex);
      fRig.position.y = baseH;
      envGroup.add(fRig);
      const truck = buildDumpTruck(cx + radius * 0.35, cz + radius * 0.3, -0.4, false);
      truck.position.y = sampleHeightAt(cx + radius * 0.35, cz + radius * 0.3);
      envGroup.add(truck);
    } else if (isExcav || tag.includes('GROUNDWORK')) {
      // Deep excavation zone: earth piles + excavator + dump truck
      const ex1 = buildExcavator(cx - radius * 0.18, cz, 0.4);
      ex1.position.y = sampleHeightAt(cx - radius * 0.18, cz);
      envGroup.add(ex1);
      const tr1 = buildDumpTruck(cx + radius * 0.25, cz + radius * 0.18, -0.7, false);
      tr1.position.y = sampleHeightAt(cx + radius * 0.25, cz + radius * 0.18);
      envGroup.add(tr1);
      const pile1 = buildSoilOrAggregatePile(cx - radius * 0.25, cz + radius * 0.25, 4.2, 2.4, earthHex);
      pile1.position.y = sampleHeightAt(cx - radius * 0.25, cz + radius * 0.25) + 1.0;
      envGroup.add(pile1);
    } else if (isLogistics) {
      // Logistics / haul road: site cabins + aggregate stockpiles + water tanker
      const tanker = buildDumpTruck(cx, cz, 0.3, true);
      tanker.position.y = baseH;
      envGroup.add(tanker);
      const cabin = buildSiteCabin(cx - radius * 0.28, cz - radius * 0.2, 5.4, 3.2, '#2a6cb0');
      cabin.position.y = sampleHeightAt(cx - radius * 0.28, cz - radius * 0.2);
      envGroup.add(cabin);
      const pile = buildSoilOrAggregatePile(cx + radius * 0.25, cz + radius * 0.22, 4.5, 2.6, '#9c968d');
      pile.position.y = sampleHeightAt(cx + radius * 0.25, cz + radius * 0.22) + 1.1;
      envGroup.add(pile);
    } else {
      // General/custom zone: detect from aerial image whether concrete structure or earthwork dominates
      const gx = Math.min(sw - 1, Math.max(0, Math.round((cx / siteWidth + 0.5) * segX)));
      const gz = Math.min(sh - 1, Math.max(0, Math.round((cz / siteHeight + 0.5) * segZ)));
      const i = gz * sw + gx;
      if (coolScore[i] > 0.65 && lum[i] > 0.45) {
        const b = buildMultiStoreyBuilding(cx, cz, Math.min(13, radius * 0.8), Math.min(10, radius * 0.65), 2, concreteHex);
        b.position.y = baseH;
        envGroup.add(b);
      } else if (blueRoof[i] > 0.1) {
        const cab = buildSiteCabin(cx, cz, 5.4, 3.2, '#2a6cb0');
        cab.position.y = baseH;
        envGroup.add(cab);
      } else {
        const ex = buildExcavator(cx, cz, 0.3);
        ex.position.y = baseH;
        envGroup.add(ex);
      }
    }
  });

  // Green construction perimeter safety fence around site edge
  const fenceMat = new THREE.MeshStandardMaterial({
    color: '#1b8a5a',
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    roughness: 0.7,
  });
  const fw = siteWidth * 0.96, fh = siteHeight * 0.96, fenceH = 1.6;
  [
    [0, -fh / 2, fw, 0.14],
    [0, fh / 2, fw, 0.14],
    [-fw / 2, 0, 0.14, fh],
    [fw / 2, 0, 0.14, fh],
  ].forEach(([ex, ez, ew, ed]) => {
    const fMesh = new THREE.Mesh(new THREE.BoxGeometry(ew, fenceH, ed), fenceMat);
    fMesh.position.set(ex, fenceH * 0.5, ez);
    envGroup.add(fMesh);
  });

  return { envGroup, sampleHeightAt };
}

export default function SiteScene({
  layout,
  aerialPhotos = [],
  zones = [],
  devices = [],
  versions = [],
  boundaries = [],
  token,
  selectedZone = 'ALL',
  selectedDeviceId = null,
  cameraMode = 'AERIAL',
  showBoundaries = true,
  showSensors = true,
  showLabels = true,
  dustRiskData = null,
  showHeatmap = true,
  heatmapLayer = 'COMBINED',
  showWind = true,
  onSelectZone,
  onSelectDevice,
  onHoverDevice,
}) {
  const hostRef = useRef(null);
  const sceneRef = useRef(null);
  const cameraStateRef = useRef(null);
  const zoneMetaRef = useRef([]);
  const sensorGroupsRef = useRef([]);
  const heatmapGroupRef = useRef(null);
  const onSelectZoneRef = useRef(onSelectZone);
  const onSelectDeviceRef = useRef(onSelectDevice);
  const onHoverDeviceRef = useRef(onHoverDevice);
  const [sceneReady, setSceneReady] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    onSelectZoneRef.current = onSelectZone;
    onSelectDeviceRef.current = onSelectDevice;
    onHoverDeviceRef.current = onHoverDevice;
  }, [onSelectZone, onSelectDevice, onHoverDevice]);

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
    scene.background = new THREE.Color('#dfe9f2');
    sceneRef.current = scene;
    scene.fog = new THREE.Fog('#dfe9f2', Math.max(siteWidth, siteHeight) * 2.2, Math.max(siteWidth, siteHeight) * 5.8);

    const camera = new THREE.PerspectiveCamera(40, 1, 0.2, 100000);
    camera.position.set(siteWidth * 0.72, Math.max(siteWidth, siteHeight) * 0.36, siteHeight * 0.88);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor('#dfe9f2', 1);
    host.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight('#f5faff', '#857d70', 1.45));
    const sunlight = new THREE.DirectionalLight('#fff8eb', 2.05);
    sunlight.position.set(siteWidth * 0.55, 88, siteHeight * 0.45);
    sunlight.castShadow = true;
    sunlight.shadow.mapSize.set(1024, 1024);
    sunlight.shadow.camera.near = 10;
    sunlight.shadow.camera.far = 260;
    const d = Math.max(siteWidth, siteHeight) * 0.75;
    sunlight.shadow.camera.left = -d;
    sunlight.shadow.camera.right = d;
    sunlight.shadow.camera.top = d;
    sunlight.shadow.camera.bottom = -d;
    scene.add(sunlight);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.target.set(0, 0, 0);

    const gridSpan = Math.max(siteWidth, siteHeight, 120);
    const grid = new THREE.GridHelper(gridSpan * 1.4, 24, '#c3d0cc', '#d4deda');
    grid.position.y = -6.2;
    scene.add(grid);
    disposables.push(grid);

    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(siteWidth + 1.8, 2.2, siteHeight + 1.8),
      new THREE.MeshStandardMaterial({ color: '#c8c2b6', roughness: 0.92 })
    );
    plinth.position.y = -5.8;
    plinth.receiveShadow = true;
    scene.add(plinth);
    disposables.push(plinth);

    const bounds = new THREE.Box3();
    bounds.expandByPoint(new THREE.Vector3(-siteWidth / 2, -4, -siteHeight / 2));
    bounds.expandByPoint(new THREE.Vector3(siteWidth / 2, 16, siteHeight / 2));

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
      zonePolys.push({ zoneId: zone.id, zoneType: zone.zone_type || zone.type, zoneName: zone.name, pts });

      // Clickable zone pad: 0 opacity when unselected so construction site stays 100% clear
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
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const padMesh = new THREE.Mesh(padGeo, padMat);
      padMesh.position.y = 0.25;
      padMesh.userData = { zoneId: zone.id };
      scene.add(padMesh);
      interactiveZones.push(padMesh);
      disposables.push(padMesh);

      // Thin, crisp colored boundary line (no obscuring walls)
      const loopPts = pts.map(([x, , z]) => new THREE.Vector3(x, 0.35, z));
      const lineMat = new THREE.LineBasicMaterial({ color: baseColor, transparent: true, opacity: 0.85 });
      const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(loopPts), lineMat);
      line.userData = { zoneId: zone.id, baseColor: baseColor.getHexString() };
      scene.add(line);
      disposables.push(line);

      const labelCanvas = document.createElement('canvas');
      labelCanvas.width = 512;
      labelCanvas.height = 76;
      const lctx = labelCanvas.getContext('2d');
      lctx.fillStyle = `${hex}e0`;
      lctx.fillRect(0, 0, 512, 76);
      lctx.font = 'bold 28px Manrope, sans-serif';
      lctx.textAlign = 'center';
      lctx.textBaseline = 'middle';
      lctx.fillStyle = '#ffffff';
      lctx.fillText(`${zone.zone_code} · ${zone.name}`, 256, 38, 480);
      const tex = new THREE.CanvasTexture(labelCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
      sprite.position.set(center[0], 13.5, center[2]);
      sprite.scale.set(Math.max(5.2, zone.name.length * 0.25), 0.82, 1);
      sprite.userData = { zoneId: zone.id };
      scene.add(sprite);
      interactiveZones.push(sprite);
      disposables.push(sprite);

      pts.forEach(([x, y, z]) => bounds.expandByPoint(new THREE.Vector3(x, y, z)));
      zoneRefs.push({ zoneId: zone.id, line, padMesh, sprite, center });
    });
    zoneMetaRef.current = zoneRefs;

    // Scatter sensors cleanly across each zone's polygon
    const devicesByZone = new Map();
    devices.forEach(d => {
      const hasExplicitPin = (Array.isArray(d.metadata?.drawing_uv) && d.metadata.drawing_uv.length >= 2)
        || (Array.isArray(d.metadata?.local_position) && d.metadata.local_position.length >= 3);
      if (!hasExplicitPin && d.zone_id && zoneCenters.has(d.zone_id)) {
        const list = devicesByZone.get(d.zone_id) || [];
        list.push(d);
        devicesByZone.set(d.zone_id, list);
      }
    });

    const scatteredCoords = new Map();
    devicesByZone.forEach((devList, zid) => {
      const zPts = zoneCenters.get(zid)?.pts;
      const pts = scatterPointsInPolygon(zPts, devList.length, `${zid}:${devList.map(d => d.id).join(',')}`);
      devList.forEach((dev, i) => {
        if (pts[i]) scatteredCoords.set(dev.id, pts[i]);
      });
    });

    const deviceMarkerEntries = [];
    devices.forEach((device, globalIdx) => {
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
      } else if (scatteredCoords.has(device.id)) {
        [px, pz] = scatteredCoords.get(device.id);
      } else if (device.zone_id && zoneCenters.has(device.zone_id)) {
        const zc = zoneCenters.get(device.zone_id).center;
        px = zc[0];
        pz = zc[2];
      } else {
        px = -siteWidth * 0.4 + (globalIdx % 8) * (siteWidth * 0.1);
        pz = siteHeight * 0.42;
      }

      const typeColor = colorForSensorType(device.device_type, device.metadata);
      const markerGroup = new THREE.Group();
      markerGroup.position.set(px, 0, pz);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.4, 0.7, 20),
        new THREE.MeshBasicMaterial({ color: typeColor, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.25;
      markerGroup.add(ring);

      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.12, 2.0, 10),
        new THREE.MeshStandardMaterial({ color: '#1b3d38', roughness: 0.45 })
      );
      mast.position.y = 1.0;
      mast.castShadow = true;
      markerGroup.add(mast);

      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.46, 16, 16),
        new THREE.MeshStandardMaterial({
          color: typeColor,
          emissive: typeColor,
          emissiveIntensity: device.status === 'CONNECTED' ? 0.55 : 0.2,
          roughness: 0.25,
        })
      );
      beacon.position.y = 2.15;
      beacon.castShadow = true;
      beacon.userData = { deviceId: device.id, device };
      markerGroup.add(beacon);

      const hitMesh = new THREE.Mesh(
        new THREE.SphereGeometry(1.5, 8, 8),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitMesh.position.y = 1.7;
      hitMesh.userData = { deviceId: device.id, device };
      markerGroup.add(hitMesh);

      scene.add(markerGroup);
      interactiveDevices.push(beacon, hitMesh);
      disposables.push(markerGroup);
      deviceMarkerEntries.push({ markerGroup, beacon, px, pz });
    });
    sensorGroupsRef.current = deviceMarkerEntries.map(e => e.markerGroup);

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
    let hoveredBeacon = null;

    const onPointerMove = ev => {
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((ev.clientX - rect.left) / rect.width) * 2 - 1,
        -((ev.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      const devHits = raycaster.intersectObjects(interactiveDevices, false);
      if (devHits.length) {
        const hitObj = devHits[0].object;
        const entry = deviceMarkerEntries.find(e => e.beacon === hitObj || e.markerGroup === hitObj.parent);
        if (hoveredBeacon && hoveredBeacon !== entry?.beacon) hoveredBeacon.scale.set(1, 1, 1);
        if (entry?.beacon) {
          entry.beacon.scale.set(1.3, 1.3, 1.3);
          hoveredBeacon = entry.beacon;
        }
        renderer.domElement.style.cursor = 'pointer';
        onHoverDeviceRef.current?.({
          device: hitObj.userData.device,
          x: ev.clientX - rect.left,
          y: ev.clientY - rect.top,
        });
        return;
      }
      if (hoveredBeacon) {
        hoveredBeacon.scale.set(1, 1, 1);
        hoveredBeacon = null;
      }
      const zoneHits = raycaster.intersectObjects(interactiveZones, false);
      renderer.domElement.style.cursor = zoneHits.length ? 'pointer' : 'grab';
      onHoverDeviceRef.current?.(null);
    };

    const onPointerLeave = () => {
      if (hoveredBeacon) {
        hoveredBeacon.scale.set(1, 1, 1);
        hoveredBeacon = null;
      }
      onHoverDeviceRef.current?.(null);
    };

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

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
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
    const masterAerialUrl = aerialPhotos[0]?.download_url || (layout?.preview_url && layoutMime.startsWith('image/') ? layout.preview_url : null);

    const mainTask = Promise.allSettled(photoTasks).then(async () => {
      if (!active) return;

      if (masterAerialUrl) {
        try {
          const layoutImg = await fetchAuthImage(masterAerialUrl);
          if (!active) return;
          const { envGroup, sampleHeightAt } = buildArchitecturalSiteEnvironment(
            layoutImg,
            siteWidth,
            siteHeight,
            zonePolys,
            photoStatsByZone
          );
          scene.add(envGroup);
          disposables.push(envGroup);
          bounds.expandByObject(envGroup);

          deviceMarkerEntries.forEach(({ markerGroup, px, pz }) => {
            markerGroup.position.y = sampleHeightAt(px, pz);
          });
        } catch {
          // fallback: base plinth remains visible
        }
      }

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
      if (bounds.isEmpty()) bounds.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(siteWidth, 16, siteHeight));
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      const distance = Math.max(size.x, size.y, size.z, 24) * 1.05;
      camera.near = Math.max(distance / 10000, 0.2);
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
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      cameraStateRef.current = null;
      zoneMetaRef.current = [];
      sensorGroupsRef.current = [];
      if (heatmapGroupRef.current) {
        scene.remove(heatmapGroupRef.current);
        heatmapGroupRef.current = null;
      }
      sceneRef.current = null;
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
  }, [layout?.id, layout?.preview_url, layoutMime, aerialPhotos, georefHeight, siteWidth, siteHeight, zones, devices, versions, boundaries, token]);

  useEffect(() => {
    const view = cameraStateRef.current;
    if (!sceneReady || !view) return;
    let targetCenter = view.center;
    let dist = view.distance;

    if (selectedZone !== 'ALL' && view.zoneCenters.has(selectedZone)) {
      const zInfo = view.zoneCenters.get(selectedZone);
      targetCenter = new THREE.Vector3(zInfo.center[0], 1.5, zInfo.center[2]);
      const { radius } = polygonCenterAndRadius(zInfo.pts);
      dist = Math.max(radius * 2.1, 18);
    }

    const direction = cameraMode === 'TOP'
      ? new THREE.Vector3(0.01, 1, 0.01)
      : cameraMode === 'GROUND'
        ? new THREE.Vector3(0.85, 0.2, 0.85)
        : new THREE.Vector3(0.72, 0.36, 0.88);

    view.camera.position.copy(targetCenter).add(direction.normalize().multiplyScalar(dist));
    view.controls.target.copy(targetCenter);
    view.controls.update();
  }, [sceneReady, cameraMode, selectedZone]);

  useEffect(() => {
    zoneMetaRef.current.forEach(({ zoneId, line, padMesh, sprite }) => {
      const isSelected = selectedZone === zoneId;
      const showAll = selectedZone === 'ALL';
      line.visible = showBoundaries;
      if (sprite) sprite.visible = showLabels;
      line.material.color.set(isSelected ? '#ff6845' : `#${line.userData.baseColor}`);
      line.material.opacity = showAll ? 0.82 : isSelected ? 1 : 0.28;

      const RISK_COLORS = { LOW: '#22c55e', MODERATE: '#eab308', HIGH: '#f97316', CRITICAL: '#ef4444' };
      const zRisk = dustRiskData?.zones?.find(zr => zr.zone_id === zoneId);
      const lvl = heatmapLayer === 'PM10'
        ? zRisk?.pm10_level
        : heatmapLayer === 'PM25'
          ? zRisk?.pm25_level
          : zRisk?.combined_level;

      if (showHeatmap && lvl && RISK_COLORS[lvl]) {
        padMesh.visible = true;
        padMesh.material.color.set(RISK_COLORS[lvl]);
        const staleMult = zRisk?.freshness === 'LIVE' ? 1.0 : 0.65;
        padMesh.material.opacity = (isSelected ? 0.42 : 0.28) * staleMult;
      } else {
        padMesh.visible = showBoundaries;
        padMesh.material.color.set(`#${line.userData.baseColor}`);
        padMesh.material.opacity = isSelected ? 0.08 : 0.0;
      }
    });
    sensorGroupsRef.current.forEach(g => {
      g.visible = showSensors;
    });

    // Interpolated spatial grid + 3D wind arrow
    const scene = sceneRef.current;
    if (scene) {
      if (heatmapGroupRef.current) {
        scene.remove(heatmapGroupRef.current);
        heatmapGroupRef.current.traverse?.(c => {
          if (c.geometry) c.geometry.dispose();
          if (c.material) c.material.dispose();
        });
        heatmapGroupRef.current = null;
      }
      const grp = new THREE.Group();
      const RISK_COLORS = { LOW: '#22c55e', MODERATE: '#eab308', HIGH: '#f97316', CRITICAL: '#ef4444' };
      if (showHeatmap && dustRiskData?.grid?.length) {
        const discGeo = new THREE.CircleGeometry(4.8, 20);
        discGeo.rotateX(-Math.PI / 2);
        dustRiskData.grid.forEach(pt => {
          const hex = RISK_COLORS[pt.combined_level];
          if (!hex) return;
          const mat = new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.16, depthWrite: false });
          const m = new THREE.Mesh(discGeo, mat);
          m.position.set(pt.x, 0.29, pt.z);
          grp.add(m);
        });
      }
      if (showWind && dustRiskData?.wind?.direction_deg != null) {
        const rad = (dustRiskData.wind.direction_deg * Math.PI) / 180;
        const dir = new THREE.Vector3(Math.sin(rad), 0, -Math.cos(rad)).normalize();
        const len = Math.max(6, Math.min(16, (dustRiskData.wind.speed_kmh || 10) * 0.55));
        const arrow = new THREE.ArrowHelper(dir, new THREE.Vector3(-18, 11, -14), len, 0x0ea5e9, 2.2, 1.4);
        grp.add(arrow);
      }
      scene.add(grp);
      heatmapGroupRef.current = grp;
    }
  }, [selectedZone, sceneReady, selectedDeviceId, showBoundaries, showSensors, showLabels, dustRiskData, showHeatmap, heatmapLayer, showWind]);

  return (
    <>
      <div className="site-viewer-canvas" ref={hostRef} aria-label="Interactive 3D construction site viewer" />
      {loadError && <p className="capture-message capture-error site-viewer-error" role="alert">{loadError}</p>}
    </>
  );
}
