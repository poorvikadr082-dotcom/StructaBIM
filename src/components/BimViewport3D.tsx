import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Focus,
  Layers,
  Maximize2,
  RotateCcw,
} from 'lucide-react';
import type { BimElement, CoordinationClash } from '../types/bim';

export interface BimViewport3DProps {
  mode: 'architectural' | 'structural' | 'coordination';
  elements: BimElement[];
  secondaryElements?: BimElement[]; // Used ONLY in coordination mode for structural overlay
  clashes?: CoordinationClash[];
  selectedElementId: string | null;
  onSelectElement: (element: BimElement | null) => void;
  focusClash?: CoordinationClash | null;
  activeStorey: string;
  onChangeStorey: (storey: string) => void;
  storeys: Array<{ name: string; elevation: number }>;
}

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export const BimViewport3D: React.FC<BimViewport3DProps> = ({
  mode,
  elements,
  secondaryElements = [],
  clashes = [],
  selectedElementId,
  onSelectElement,
  focusClash,
  activeStorey,
  onChangeStorey,
  storeys,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const [viewProjection, setViewProjection] = useState<'3d' | 'plan'>('3d');
  const [opacityPct, setOpacityPct] = useState<number>(100);
  const [archGhostInCoord, setArchGhostInCoord] = useState<boolean>(true);
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [isolatedId, setIsolatedId] = useState<string | null>(null);
  const [hiddenCategories, setHiddenCategories] = useState<Set<string>>(new Set());
  const [dockOpen, setDockOpen] = useState<boolean>(true);
  const [contextLost, setContextLost] = useState<boolean>(false);

  const allElements = useMemo(
    () => (mode === 'coordination' ? [...elements, ...secondaryElements] : elements),
    [mode, elements, secondaryElements],
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    allElements.forEach((e) => set.add(e.category));
    return Array.from(set).sort();
  }, [allElements]);

  const elementLookupRef = useRef<Map<string, BimElement>>(new Map());
  useEffect(() => {
    const map = new Map<string, BimElement>();
    allElements.forEach((e) => map.set(e.id, e));
    elementLookupRef.current = map;
  }, [allElements]);

  const onSelectRef = useRef(onSelectElement);
  useEffect(() => {
    onSelectRef.current = onSelectElement;
  }, [onSelectElement]);

  // Persistent Three.js scene references
  const threeRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    perspCam: THREE.PerspectiveCamera;
    orthoCam: THREE.OrthographicCamera;
    activeCam: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    controls: OrbitControls;
    modelGroup: THREE.Group;
    clashGroup: THREE.Group;
    meshById: Map<string, { mesh: THREE.Mesh; baseColor: THREE.Color; baseOpacity: number; isArchInCoord: boolean }>;
    boundsCenter: THREE.Vector3;
    boundsRadius: number;
    requestRender: () => void;
    transition: {
      active: boolean;
      targetPos: THREE.Vector3;
      targetLook: THREE.Vector3;
    };
    isSoftwareGl: boolean;
  } | null>(null);

  // Initialize Three.js WebGL once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = Math.max(container.clientWidth, 300);
    const height = Math.max(container.clientHeight, 300);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf1f5f9);
    scene.fog = new THREE.Fog(0xf1f5f9, 85, 220);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // 3-point studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0x94a3b8, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.35);
    keyLight.position.set(32, 46, 28);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -35;
      keyLight.shadow.camera.right = 35;
      keyLight.shadow.camera.top = 35;
      keyLight.shadow.camera.bottom = -35;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.55);
    rimLight.position.set(-28, 20, -24);
    scene.add(rimLight);

    // Architectural reference ground plane & grid
    const grid = new THREE.GridHelper(80, 40, 0xcbd5e1, 0xe2e8f0);
    grid.position.set(12, -0.02, -8);
    scene.add(grid);

    const groundGeo = new THREE.PlaneGeometry(160, 160);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0xe8edf3,
      roughness: 0.95,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.position.set(12, -0.03, -8);
    groundMesh.receiveShadow = !isSoftwareGl;
    scene.add(groundMesh);

    const perspCam = new THREE.PerspectiveCamera(45, width / height, 0.1, 500);
    perspCam.position.set(34, 24, 22);

    const aspect = width / height;
    const frustum = 26;
    const orthoCam = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      0.1,
      500,
    );
    orthoCam.position.set(12, 45, -8);
    orthoCam.lookAt(12, 0, -8);

    const controls = new OrbitControls(perspCam, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minDistance = 2;
    controls.maxDistance = 140;
    controls.target.set(12, 3.5, -8);
    controls.update();

    const modelGroup = new THREE.Group();
    const clashGroup = new THREE.Group();
    scene.add(modelGroup);
    scene.add(clashGroup);

    if (!isSoftwareGl) {
      renderer.compile(scene, perspCam);
    }

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

    const transition = {
      active: false,
      targetPos: new THREE.Vector3(34, 24, 22),
      targetLook: new THREE.Vector3(12, 3.5, -8),
    };

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        renderDirty = false;
        const now = performance.now();
        const delta = Math.min((now - lastTime) / 1000, 0.1);
        lastTime = now;

        const ref = threeRef.current;
        if (!ref) {
          renderBusy = false;
          return;
        }

        let keepGoing = false;
        if (transition.active) {
          const lambda = 7.5;
          ref.activeCam.position.x = THREE.MathUtils.damp(
            ref.activeCam.position.x,
            transition.targetPos.x,
            lambda,
            delta,
          );
          ref.activeCam.position.y = THREE.MathUtils.damp(
            ref.activeCam.position.y,
            transition.targetPos.y,
            lambda,
            delta,
          );
          ref.activeCam.position.z = THREE.MathUtils.damp(
            ref.activeCam.position.z,
            transition.targetPos.z,
            lambda,
            delta,
          );
          controls.target.x = THREE.MathUtils.damp(
            controls.target.x,
            transition.targetLook.x,
            lambda,
            delta,
          );
          controls.target.y = THREE.MathUtils.damp(
            controls.target.y,
            transition.targetLook.y,
            lambda,
            delta,
          );
          controls.target.z = THREE.MathUtils.damp(
            controls.target.z,
            transition.targetLook.z,
            lambda,
            delta,
          );

          const dist =
            ref.activeCam.position.distanceTo(transition.targetPos) +
            controls.target.distanceTo(transition.targetLook);
          if (dist < 0.04) {
            ref.activeCam.position.copy(transition.targetPos);
            controls.target.copy(transition.targetLook);
            transition.active = false;
          } else {
            keepGoing = true;
          }
        }

        controls.update();
        renderer.render(scene, ref.activeCam);

        const done = () => {
          renderBusy = false;
          if (renderDirty || keepGoing) {
            requestRender();
          }
        };

        if (isSoftwareGl) {
          afterDraw(done);
        } else {
          done();
        }
      });
    }

    controls.addEventListener('start', () => {
      transition.active = false;
    });
    controls.addEventListener('change', () => {
      requestRender();
    });

    // Click selection via Raycaster (distinguish click vs orbit drag)
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointerNdc = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const handlePointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const handlePointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (dist > 5) return; // User dragged to orbit/pan

      const ref = threeRef.current;
      if (!ref) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, ref.activeCam);
      const visibleMeshes = Array.from(ref.meshById.values())
        .map((m) => m.mesh)
        .filter((m) => m.visible);
      const hits = raycaster.intersectObjects(visibleMeshes, false);

      if (hits.length > 0) {
        const elId = hits[0].object.userData.elementId as string | undefined;
        const found = elId ? elementLookupRef.current.get(elId) || null : null;
        onSelectRef.current(found);
      } else {
        onSelectRef.current(null);
      }
    };

    const canvasEl = renderer.domElement;
    canvasEl.addEventListener('pointerdown', handlePointerDown);
    canvasEl.addEventListener('pointerup', handlePointerUp);

    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
      requestRender();
    };
    canvasEl.addEventListener('webglcontextlost', handleContextLost);
    canvasEl.addEventListener('webglcontextrestored', handleContextRestored);

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !threeRef.current) return;
      const w = Math.max(entry.contentRect.width, 200);
      const h = Math.max(entry.contentRect.height, 200);
      const asp = w / h;

      perspCam.aspect = asp;
      perspCam.updateProjectionMatrix();

      const f = 26;
      orthoCam.left = (-f * asp) / 2;
      orthoCam.right = (f * asp) / 2;
      orthoCam.top = f / 2;
      orthoCam.bottom = -f / 2;
      orthoCam.updateProjectionMatrix();

      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    threeRef.current = {
      renderer,
      scene,
      perspCam,
      orthoCam,
      activeCam: perspCam,
      controls,
      modelGroup,
      clashGroup,
      meshById: new Map(),
      boundsCenter: new THREE.Vector3(12, 3.5, -8),
      boundsRadius: 22,
      requestRender,
      transition,
      isSoftwareGl,
    };

    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      canvasEl.removeEventListener('pointerdown', handlePointerDown);
      canvasEl.removeEventListener('pointerup', handlePointerUp);
      canvasEl.removeEventListener('webglcontextlost', handleContextLost);
      canvasEl.removeEventListener('webglcontextrestored', handleContextRestored);
      controls.dispose();

      modelGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      groundGeo.dispose();
      groundMat.dispose();
      renderer.dispose();
      if (canvasEl.parentNode === container) {
        container.removeChild(canvasEl);
      }
      threeRef.current = null;
    };
  }, []);

  // Rebuild 3D geometry meshes when elements or clashes change
  useEffect(() => {
    const ref = threeRef.current;
    if (!ref) return;

    // Dispose old meshes
    ref.modelGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      const mat = (obj as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    ref.modelGroup.clear();
    ref.meshById.clear();

    const archSet = new Set(elements.map((e) => e.id));

    const addElements = (list: BimElement[], isArch: boolean) => {
      for (const el of list) {
        if (!el.mesh || el.mesh.positions.length === 0) continue;

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(el.mesh.positions, 3));
        if (el.mesh.normals.length === el.mesh.positions.length) {
          geo.setAttribute('normal', new THREE.Float32BufferAttribute(el.mesh.normals, 3));
        } else {
          geo.computeVertexNormals();
        }
        if (el.mesh.indices.length > 0) {
          geo.setIndex(el.mesh.indices);
        }
        geo.computeBoundingBox();
        geo.computeBoundingSphere();

        const c = el.mesh.color;
        let hexColor = new THREE.Color(c[0], c[1], c[2]);
        let roughness = 0.65;
        let metalness = 0.08;
        let baseOpacity = c[3] ?? 1.0;

        const t = el.ifcType.toUpperCase();
        if (t === 'IFCWINDOW' || t === 'IFCCURTAINWALL') {
          hexColor = new THREE.Color(0x60a5fa);
          roughness = 0.12;
          metalness = 0.25;
          baseOpacity = 0.45;
        } else if (t === 'IFCSPACE') {
          hexColor = new THREE.Color(0x38bdf8);
          roughness = 0.8;
          metalness = 0.0;
          baseOpacity = 0.16;
        } else if (t === 'IFCBEAM' || t === 'IFCMEMBER') {
          hexColor = mode === 'coordination' ? new THREE.Color(0xd97706) : new THREE.Color(0xb45309);
          roughness = 0.35;
          metalness = 0.65;
        } else if (t === 'IFCCOLUMN') {
          hexColor = mode === 'coordination' ? new THREE.Color(0xc2410c) : new THREE.Color(0x9a3412);
          roughness = 0.72;
          metalness = 0.1;
        } else if (t === 'IFCFOOTING') {
          hexColor = new THREE.Color(0x475569);
          roughness = 0.88;
          metalness = 0.05;
        } else if (t === 'IFCDOOR') {
          hexColor = new THREE.Color(0x92400e);
          roughness = 0.55;
          metalness = 0.12;
        }

        if (mode === 'coordination' && isArch && t !== 'IFCSPACE') {
          baseOpacity = Math.min(baseOpacity, 0.75);
        }

        const mat = new THREE.MeshStandardMaterial({
          color: hexColor.clone(),
          roughness,
          metalness,
          transparent: baseOpacity < 1,
          opacity: baseOpacity,
          depthWrite: baseOpacity >= 0.95,
          side: t === 'IFCSPACE' ? THREE.DoubleSide : THREE.FrontSide,
        });

        const mesh = new THREE.Mesh(geo, mat);
        mesh.layers.enable(1);
        mesh.castShadow = !ref.isSoftwareGl && baseOpacity >= 0.85;
        mesh.receiveShadow = !ref.isSoftwareGl;
        mesh.userData.elementId = el.id;

        if (t !== 'IFCSPACE') {
          const edges = new THREE.EdgesGeometry(geo, 22);
          const lineMat = new THREE.LineBasicMaterial({
            color: 0x334155,
            transparent: true,
            opacity: 0.24,
          });
          const wire = new THREE.LineSegments(edges, lineMat);
          mesh.add(wire);
        }

        ref.modelGroup.add(mesh);
        ref.meshById.set(el.id, {
          mesh,
          baseColor: hexColor,
          baseOpacity,
          isArchInCoord: mode === 'coordination' && archSet.has(el.id),
        });
      }
    };

    addElements(elements, true);
    if (mode === 'coordination' && secondaryElements.length > 0) {
      addElements(secondaryElements, false);
    }

    // Build static Clash Indicator boxes in Coordination Mode
    ref.clashGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      const mat = (obj as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    ref.clashGroup.clear();

    if (mode === 'coordination' && clashes.length > 0) {
      for (const cl of clashes) {
        const sx = Math.max(cl.overlapDimensions[0], 0.38);
        const sy = Math.max(cl.overlapDimensions[1], 0.38);
        const sz = Math.max(cl.overlapDimensions[2], 0.38);
        const boxGeo = new THREE.BoxGeometry(sx, sy, sz);
        const isResolved = cl.status === 'Resolved' || cl.status === 'Approved Solution';
        const markerColor = isResolved ? 0x16a34a : 0xdc2626;
        const boxMat = new THREE.MeshBasicMaterial({
          color: markerColor,
          transparent: true,
          opacity: 0.32,
          depthWrite: false,
        });
        const boxMesh = new THREE.Mesh(boxGeo, boxMat);
        boxMesh.position.set(cl.location[0], cl.location[1], cl.location[2]);
        const edgeGeo = new THREE.EdgesGeometry(boxGeo);
        const edgeLine = new THREE.LineSegments(
          edgeGeo,
          new THREE.LineBasicMaterial({ color: markerColor }),
        );
        boxMesh.add(edgeLine);
        ref.clashGroup.add(boxMesh);
      }
    }

    // Compute model bounding sphere to center camera cleanly
    _box.setFromObject(ref.modelGroup);
    if (!_box.isEmpty()) {
      _box.getCenter(_center);
      _box.getSize(_size);
      const radius = Math.max(_size.length() * 0.5, 8);
      ref.boundsCenter.copy(_center);
      ref.boundsRadius = radius;

      ref.transition.targetLook.copy(_center);
      ref.transition.targetPos.set(
        _center.x + radius * 1.15,
        _center.y + radius * 0.82,
        _center.z + radius * 1.15,
      );
      ref.transition.active = true;
    }

    ref.requestRender();
  }, [elements, secondaryElements, clashes, mode]);

  // Apply visibility, floor filter, isolation, ghosting, transparency, and selection highlight
  useEffect(() => {
    const ref = threeRef.current;
    if (!ref) return;

    ref.meshById.forEach((entry, id) => {
      const el = elementLookupRef.current.get(id);
      if (!el) return;

      const hiddenByUser = hiddenIds.has(id);
      const hiddenByCategory = hiddenCategories.has(el.category);
      const hiddenByStorey = activeStorey !== 'ALL' && el.storey !== activeStorey;
      const hiddenByIsolate = isolatedId !== null && isolatedId !== id;

      const visible = !hiddenByUser && !hiddenByCategory && !hiddenByStorey && !hiddenByIsolate;
      entry.mesh.visible = visible;

      const mat = entry.mesh.material as THREE.MeshStandardMaterial;
      const isSelected = selectedElementId === id;

      if (isSelected) {
        mat.color.setHex(0x2563eb);
        mat.emissive.setHex(0x1d4ed8);
        mat.emissiveIntensity = 0.45;
        mat.opacity = 1.0;
        mat.transparent = false;
        mat.depthWrite = true;
      } else {
        mat.color.copy(entry.baseColor);
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;

        let targetOpacity = entry.baseOpacity * (opacityPct / 100);
        if (mode === 'coordination' && entry.isArchInCoord && archGhostInCoord) {
          targetOpacity = Math.min(targetOpacity, 0.22);
        }
        mat.opacity = Math.max(0.06, targetOpacity);
        mat.transparent = mat.opacity < 0.99;
        mat.depthWrite = mat.opacity >= 0.95;
      }
      mat.needsUpdate = true;
    });

    ref.requestRender();
  }, [
    selectedElementId,
    activeStorey,
    hiddenIds,
    isolatedId,
    hiddenCategories,
    opacityPct,
    archGhostInCoord,
    mode,
  ]);

  // Camera projection switch (3D Perspective <-> 2D Top-Down Plan View)
  useEffect(() => {
    const ref = threeRef.current;
    if (!ref) return;

    const c = ref.boundsCenter;
    const r = ref.boundsRadius;

    if (viewProjection === 'plan') {
      ref.orthoCam.position.set(c.x, c.y + r * 2.2, c.z);
      ref.orthoCam.lookAt(c.x, c.y, c.z);
      ref.orthoCam.zoom = 1.0;
      ref.orthoCam.updateProjectionMatrix();
      ref.activeCam = ref.orthoCam;
      ref.controls.object = ref.orthoCam;
      ref.controls.enableRotate = false;
      ref.controls.target.set(c.x, c.y, c.z);
      ref.controls.update();
    } else {
      ref.activeCam = ref.perspCam;
      ref.controls.object = ref.perspCam;
      ref.controls.enableRotate = true;
      ref.transition.targetLook.copy(c);
      ref.transition.targetPos.set(c.x + r * 1.15, c.y + r * 0.82, c.z + r * 1.15);
      ref.transition.active = true;
    }
    ref.requestRender();
  }, [viewProjection]);

  // Smooth zoom to Clash location when user selects a clash in Coordination
  useEffect(() => {
    const ref = threeRef.current;
    if (!ref || !focusClash) return;

    setViewProjection('3d');
    const [cx, cy, cz] = focusClash.location;
    ref.transition.targetLook.set(cx, cy, cz);
    ref.transition.targetPos.set(cx + 5.5, cy + 4.2, cz + 5.5);
    ref.transition.active = true;
    ref.requestRender();
  }, [focusClash]);

  const handleCameraPreset = (preset: 'iso' | 'front' | 'side' | 'reset') => {
    const ref = threeRef.current;
    if (!ref) return;
    setViewProjection('3d');
    const c = ref.boundsCenter;
    const r = ref.boundsRadius;

    ref.transition.targetLook.copy(c);
    if (preset === 'iso' || preset === 'reset') {
      ref.transition.targetPos.set(c.x + r * 1.15, c.y + r * 0.82, c.z + r * 1.15);
    } else if (preset === 'front') {
      ref.transition.targetPos.set(c.x, c.y + r * 0.2, c.z + r * 1.55);
    } else if (preset === 'side') {
      ref.transition.targetPos.set(c.x + r * 1.55, c.y + r * 0.2, c.z);
    }
    ref.transition.active = true;
    ref.requestRender();
  };

  const toggleCategory = (cat: string) => {
    setHiddenCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  return (
    <div className="relative w-full h-full min-h-[540px] bg-slate-100 rounded-xl border border-slate-200 overflow-hidden select-none">
      {/* Isolated WebGL mount container */}
      <div ref={mountRef} className="w-full h-full" />

      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-900/80 text-white z-20 p-6 text-center">
          <div>
            <p className="font-display font-semibold text-base">3D Viewport Context Interrupted</p>
            <p className="text-xs text-slate-300 mt-1">
              WebGL context is recovering. Click Reset Camera if geometry does not reappear.
            </p>
          </div>
        </div>
      )}

      {allElements.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="bg-white/95 border border-slate-200 rounded-xl px-6 py-5 text-center max-w-sm">
            <p className="font-display text-sm font-semibold text-slate-900">No 3D BIM Geometry Loaded</p>
            <p className="text-xs text-slate-500 mt-1">
              Upload an IFC2x3 or IFC4 file to extract and inspect real architectural or structural 3D geometry.
            </p>
          </div>
        </div>
      )}

      {/* Minimal Top-Left Floor & View Status Strip (no backdrop-blur over WebGL) */}
      <div className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2 pointer-events-auto">
        <div className="bg-white/95 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center gap-2 text-xs text-slate-700">
          <Layers className="w-3.5 h-3.5 text-slate-500" />
          <select
            aria-label="Filter building storey"
            value={activeStorey}
            onChange={(e) => onChangeStorey(e.target.value)}
            className="bg-transparent font-medium text-slate-800 focus:outline-none cursor-pointer"
          >
            <option value="ALL">All Levels ({storeys.length})</option>
            {storeys.map((s) => (
              <option key={s.name} value={s.name}>
                {s.name} ({s.elevation.toFixed(1)}m)
              </option>
            ))}
          </select>
        </div>

        <div className="bg-white/95 border border-slate-200 rounded-lg p-0.5 flex items-center text-xs">
          <button
            type="button"
            onClick={() => setViewProjection('3d')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewProjection === '3d'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            3D Model
          </button>
          <button
            type="button"
            onClick={() => setViewProjection('plan')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewProjection === 'plan'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Floor Plan
          </button>
        </div>
      </div>

      {/* Collapsible Bottom Control Dock (Zero Mid-Screen Occlusion) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 w-[min(920px,95%)] pointer-events-auto flex flex-col items-center">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="mb-1.5 px-3 py-1 bg-white/95 border border-slate-200 rounded-md text-[11px] font-medium text-slate-700 hover:text-slate-900 flex items-center gap-1.5 cursor-pointer"
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          <span>{dockOpen ? 'Hide Viewer Controls' : 'Show Viewer Controls'}</span>
        </button>

        {dockOpen && (
          <div className="w-full bg-white/95 border border-slate-200 rounded-xl px-4 py-3 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Camera Presets */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleCameraPreset('iso')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Iso 3D
                </button>
                <button
                  type="button"
                  onClick={() => handleCameraPreset('front')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Front
                </button>
                <button
                  type="button"
                  onClick={() => handleCameraPreset('side')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Side
                </button>
                <button
                  type="button"
                  onClick={() => handleCameraPreset('reset')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>

              {/* Selection Actions: Hide / Isolate / Show All */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!selectedElementId}
                  onClick={() => {
                    if (!selectedElementId) return;
                    setHiddenIds((prev) => new Set(prev).add(selectedElementId));
                    onSelectElement(null);
                  }}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <EyeOff className="w-3 h-3" />
                  <span>Hide Selected</span>
                </button>
                <button
                  type="button"
                  disabled={!selectedElementId}
                  onClick={() => {
                    if (!selectedElementId) return;
                    setIsolatedId((prev) => (prev === selectedElementId ? null : selectedElementId));
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                    isolatedId
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40'
                  }`}
                >
                  <Focus className="w-3 h-3" />
                  <span>{isolatedId ? 'Exit Isolate' : 'Isolate'}</span>
                </button>
                {(hiddenIds.size > 0 || isolatedId !== null || hiddenCategories.size > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setHiddenIds(new Set());
                      setIsolatedId(null);
                      setHiddenCategories(new Set());
                    }}
                    className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Eye className="w-3 h-3" />
                    <span>Show All</span>
                  </button>
                )}
              </div>

              {/* Opacity / X-Ray Slider */}
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <Maximize2 className="w-3.5 h-3.5 text-slate-400" />
                <span className="whitespace-nowrap">Opacity</span>
                <input
                  type="range"
                  min={15}
                  max={100}
                  value={opacityPct}
                  onChange={(e) => setOpacityPct(Number(e.target.value))}
                  className="w-20 accent-slate-900 cursor-pointer"
                />
                <span className="font-mono tabular-nums w-8 text-right">{opacityPct}%</span>
              </div>

              {mode === 'coordination' && (
                <button
                  type="button"
                  onClick={() => setArchGhostInCoord((v) => !v)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                    archGhostInCoord
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {archGhostInCoord ? 'Arch Ghosted (22%)' : 'Arch Solid'}
                </button>
              )}
            </div>

            {/* Category Visibility Filters */}
            {categories.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pt-1 border-t border-slate-100">
                <span className="text-[11px] text-slate-500 whitespace-nowrap mr-1">Layers:</span>
                {categories.map((cat) => {
                  const isHidden = hiddenCategories.has(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategory(cat)}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isHidden
                          ? 'bg-slate-50 text-slate-400 border-slate-200 line-through'
                          : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
