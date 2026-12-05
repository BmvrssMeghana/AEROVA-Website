import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const API = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '');

export default function SiteScene({ versions, boundaries, token, selectedZone, cameraMode }) {
  const hostRef = useRef(null);
  const cameraStateRef = useRef(null);
  const boundaryLinesRef = useRef([]);
  const [sceneReady, setSceneReady] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    let active = true;
    const objectUrls = [];
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eef2ef');
    const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 100000);
    camera.position.set(24, 20, 24);
    const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor('#eef2ef', 1);
    host.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight('#ffffff', '#69796f', 2));
    const sunlight = new THREE.DirectionalLight('#ffffff', 2.2);
    sunlight.position.set(10, 20, 8);
    scene.add(sunlight);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, 0, 0);
    const modelGroups = [];
    const splatMeshes = [];
    const boundaryObjects = [];
    const boundaryLines = [];
    const bounds = new THREE.Box3();
    const loader = new GLTFLoader();
    let sparkRenderer = null;
    const palette = ['#36a89c', '#e58c45', '#8474c9', '#d56f87', '#7d9d3e', '#4288c8'];

    function colorForZone(zoneCode) {
      const code = String(zoneCode || '');
      const index = [...code].reduce((sum, character) => sum + character.charCodeAt(0), 0);
      return palette[index % palette.length];
    }

    boundaries.forEach(boundary => {
      const base = new THREE.Color(colorForZone(boundary.zone_code));
      const group = new THREE.Group();
      group.add(new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(boundary.vertices.map(point => new THREE.Vector3(...point))),
        new THREE.LineBasicMaterial({
          color: base,
          transparent: true,
          opacity: 0.9,
          depthTest: false
        })
      ));
      group.userData.zoneId = boundary.zone_id;
      group.children[0].userData.zoneId = boundary.zone_id;
      group.children[0].userData.baseColor = base.getHexString();
      scene.add(group);
      boundaryObjects.push(group);
      boundaryLines.push(group.children[0]);
      boundary.vertices.forEach(point => bounds.expandByPoint(new THREE.Vector3(...point)));

      const labelCanvas = document.createElement('canvas');
      labelCanvas.width = 512;
      labelCanvas.height = 96;
      const context = labelCanvas.getContext('2d');
      context.fillStyle = `${colorForZone(boundary.zone_code)}dd`;
      context.fillRect(0, 0, labelCanvas.width, labelCanvas.height);
      context.font = 'bold 38px sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = '#ffffff';
      context.fillText(`${boundary.zone_code} · ${boundary.zone_name}`, 256, 48, 490);
      const texture = new THREE.CanvasTexture(labelCanvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }));
      const center = boundary.vertices.reduce(
        (sum, point) => sum.add(new THREE.Vector3(...point)),
        new THREE.Vector3()
      ).multiplyScalar(1 / boundary.vertices.length);
      label.position.copy(center);
      label.position.y += 1.5;
      label.scale.set(Math.max(3, boundary.zone_name.length * 0.24), 0.7, 1);
      scene.add(label);
      boundaryObjects.push(label);
    });
    boundaryLinesRef.current = boundaryLines;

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

    Promise.all(versions.map(async version => {
      const response = await fetch(`${API}${version.model_url}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error(`Could not load Zone ${version.zone_name} model`);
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
        if (!active) {
          splat.dispose();
          return null;
        }
        splat.matrix.fromArray(version.spatial_alignment.transform);
        splat.matrixAutoUpdate = false;
        splat.updateMatrixWorld(true);
        scene.add(splat);
        splatMeshes.push(splat);
        bounds.union(splat.getBoundingBox().applyMatrix4(splat.matrixWorld));
        return splat;
      }
      if (version.model_format !== 'glb') {
        throw new Error(`Unsupported reconstruction format: ${version.model_format}`);
      }
      return new Promise((resolve, reject) => {
        loader.load(objectUrl, gltf => {
          if (!active) {
            resolve(null);
            return;
          }
          const group = new THREE.Group();
          group.add(gltf.scene);
          group.matrix.fromArray(version.spatial_alignment.transform);
          group.matrixAutoUpdate = false;
          group.userData.zoneId = version.zone_id;
          scene.add(group);
          modelGroups.push(group);
          bounds.union(new THREE.Box3().setFromObject(group));
          resolve(gltf);
        }, undefined, reject);
      });
    })).then(() => {
      if (!active) return;
      if (bounds.isEmpty()) bounds.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(10, 5, 10));
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      const distance = Math.max(size.x, size.y, size.z, 3) * 1.6;
      camera.near = Math.max(distance / 10000, 0.01);
      camera.far = Math.max(distance * 100, 10000);
      camera.updateProjectionMatrix();
      controls.maxDistance = distance * 30;
      cameraStateRef.current = { camera, controls, center, distance };
      setSceneReady(true);
    }).catch(error => {
      if (active) setLoadError(error.message || 'A reconstruction model could not be loaded.');
    });

    return () => {
      active = false;
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      controls.dispose();
      cameraStateRef.current = null;
      boundaryLinesRef.current = [];
      boundaryObjects.forEach(object => {
        scene.remove(object);
        object.traverse?.(child => {
          if (child.geometry) child.geometry.dispose();
          if (child.material) {
            const materials = Array.isArray(child.material) ? child.material : [child.material];
            materials.forEach(material => {
              if (material.map) material.map.dispose();
              material.dispose();
            });
          }
        });
      });
      splatMeshes.forEach(mesh => {
        scene.remove(mesh);
        mesh.dispose();
      });
      sparkRenderer?.dispose();
      modelGroups.forEach(group => {
        scene.remove(group);
        group.traverse(object => {
          if (!object.isMesh) return;
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach(material => material.dispose());
        });
      });
      objectUrls.forEach(URL.revokeObjectURL);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [versions, boundaries, token]);

  useEffect(() => {
    const view = cameraStateRef.current;
    if (!sceneReady || !view) return;
    const direction = cameraMode === 'AERIAL'
      ? new THREE.Vector3(1, 0.82, 1)
      : new THREE.Vector3(1, 0.14, 1);
    view.camera.position.copy(view.center).add(direction.normalize().multiplyScalar(view.distance));
    view.controls.target.copy(view.center);
    view.controls.update();
  }, [sceneReady, cameraMode]);

  useEffect(() => {
    boundaryLinesRef.current.forEach(line => {
      const selected = line.userData.zoneId === selectedZone;
      line.material.color.set(selected ? '#ff795f' : `#${line.userData.baseColor}`);
      line.material.opacity = selectedZone === 'ALL' ? 0.9 : selected ? 1 : 0.28;
    });
  }, [selectedZone, sceneReady]);

  return (
    <>
      <div className="site-viewer-canvas" ref={hostRef} aria-label="Interactive 3D construction site viewer" />
      {loadError && <p className="capture-message capture-error site-viewer-error" role="alert">{loadError}</p>}
    </>
  );
}
