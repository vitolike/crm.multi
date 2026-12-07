"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { FlowNode } from "@/db/schema";

export interface FlowLink {
  id: string;
  source: string;
  target: string;
  handle: string;
  kind: "out" | "fallback" | "default" | "branch";
}

interface FlowCanvas3DProps {
  nodes: Record<string, FlowNode>;
  links: FlowLink[];
  selectedId: string | null;
  startId: string;
  typeColors: Record<string, string>;
  typeLabels: Record<string, string>;
  summaries: Record<string, string>;
  onSelect: (id: string | null) => void;
  onMoveNode: (id: string, position: { x: number; y: number }) => void;
  onConnect: (source: string, handle: string, target: string) => void;
}

const CARD_W = 2.35;
const CARD_H = 1.12;
const CARD_D = 0.26;
const SCALE = 140;

type Port = { handle: string; y: number; kind: FlowLink["kind"] };

function portsFor(node: FlowNode): Port[] {
  if (node.type === "end") return [];
  if (node.type === "condition") {
    const branches = node.branches ?? [];
    const handles: Port[] = [{ handle: "default", y: 0.3, kind: "default" }];
    const n = branches.length;
    const spacing = n > 1 ? Math.min(0.22, 0.66 / (n - 1)) : 0;
    const startY = ((n - 1) * spacing) / 2;
    branches.forEach((_, i) => handles.push({ handle: `branch-${i}`, y: 0.16 - (startY - i * spacing), kind: "branch" }));
    return handles;
  }
  if (node.type === "user_input" || node.type === "data_collection") {
    return [
      { handle: "out", y: 0.16, kind: "out" },
      { handle: "fallback", y: -0.18, kind: "fallback" },
    ];
  }
  return [{ handle: "out", y: 0, kind: "out" }];
}

function kindOfHandle(handle: string): FlowLink["kind"] {
  if (handle === "fallback") return "fallback";
  if (handle === "default") return "default";
  if (handle.startsWith("branch-")) return "branch";
  return "out";
}

function edgeColor(kind: FlowLink["kind"]): number {
  switch (kind) {
    case "fallback": return 0xf59e0b;
    case "default": return 0x38bdf8;
    case "branch": return 0xa78bfa;
    default: return 0x94a3b8;
  }
}

function depthForId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return ((h % 13) - 6) * 0.22;
}

function worldFromStored(pos: { x: number; y: number } | undefined, id: string): THREE.Vector3 {
  const x = (pos?.x ?? 80) / SCALE;
  const y = -((pos?.y ?? 80) / SCALE);
  return new THREE.Vector3(x, y, depthForId(id));
}

function storedFromWorld(v: THREE.Vector3): { x: number; y: number } {
  return { x: Math.round(v.x * SCALE), y: Math.round(-v.y * SCALE) };
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
      if (lines.length >= maxLines) break;
    } else line = test;
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.length) {
    const last = lines[maxLines - 1];
    if (last) lines[maxLines - 1] = last.length > 2 ? `${last.slice(0, -1)}…` : last;
  }
  return lines;
}

function makeNodeTexture(
  node: FlowNode,
  label: string,
  color: string,
  summary: string,
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 246;
  const ctx = canvas.getContext("2d")!;
  const w = canvas.width;
  const h = canvas.height;
  const r = 28;
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(w - r, 0);
    ctx.arcTo(w, 0, w, r, r);
    ctx.lineTo(w, h - r);
    ctx.arcTo(w, h, w - r, h, r);
    ctx.lineTo(r, h);
    ctx.arcTo(0, h, 0, h - r, r);
    ctx.lineTo(0, r);
    ctx.arcTo(0, 0, r, 0, r);
    ctx.closePath();
  };
  path();
  ctx.clip();
  ctx.fillStyle = "#0b1220";
  ctx.fillRect(0, 0, w, h);
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, "rgba(255,255,255,0.10)");
  grad.addColorStop(1, "rgba(0,0,0,0.08)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  // Header
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, 56);
  ctx.fillStyle = "#ffffff";
  ctx.font = "700 25px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText(label.toUpperCase().slice(0, 26), 22, 30);
  // Summary
  ctx.font = "400 27px system-ui, sans-serif";
  ctx.fillStyle = "#e5e7eb";
  const lines = wrapLines(ctx, summary || "—", w - 44, 4);
  lines.forEach((ln, i) => ctx.fillText(ln, 22, 96 + i * 34));
  // Footer hint
  ctx.font = "500 18px ui-monospace, monospace";
  ctx.fillStyle = "rgba(148,163,184,0.9)";
  const ports = portsFor(node).map((p) => (p.kind === "out" ? "saída" : p.handle)).join(" · ");
  if (ports) ctx.fillText(ports, 22, h - 24);
  ctx.restore?.();
  path();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = 3;
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

interface Pulse {
  mesh: THREE.Mesh;
  curve: THREE.CubicBezierCurve3;
  offset: number;
  speed: number;
}

export function FlowCanvas3D(props: FlowCanvas3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const callbacksRef = useRef(props);
  callbacksRef.current = props;

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const graphRef = useRef<THREE.Group | null>(null);
  const ringRef = useRef<THREE.LineSegments | null>(null);
  const markerRef = useRef<THREE.Mesh | null>(null);
  const previewRef = useRef<THREE.Line | null>(null);

  const groupMapRef = useRef(new Map<string, THREE.Group>());
  const nodeHitRef = useRef<THREE.Mesh[]>([]);
  const portHitRef = useRef<THREE.Mesh[]>([]);
  const pulsesRef = useRef<Pulse[]>([]);
  const birthRef = useRef(new Map<string, number>());
  const texCacheRef = useRef(new Map<string, THREE.CanvasTexture>());
  const sharedRef = useRef<{
    boxGeo: THREE.BoxGeometry;
    planeGeo: THREE.PlaneGeometry;
    sphereGeo: THREE.SphereGeometry;
    hitGeo: THREE.SphereGeometry;
    pulseGeo: THREE.SphereGeometry;
  } | null>(null);

  // ---------- init (uma vez) ----------
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x05070d, 18, 46);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.touchAction = "none";
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    sharedRef.current = {
      boxGeo: new THREE.BoxGeometry(CARD_W, CARD_H, CARD_D),
      planeGeo: new THREE.PlaneGeometry(CARD_W - 0.02, CARD_H - 0.02),
      sphereGeo: new THREE.SphereGeometry(0.09, 20, 20),
      hitGeo: new THREE.SphereGeometry(0.24, 10, 10),
      pulseGeo: new THREE.SphereGeometry(0.075, 14, 14),
    };

    scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const dir = new THREE.DirectionalLight(0xffffff, 1.4);
    dir.position.set(6, 9, 12);
    scene.add(dir);
    const fill = new THREE.DirectionalLight(0x7dd3fc, 0.5);
    fill.position.set(-8, -6, 8);
    scene.add(fill);

    // Grade de fundo (plano XY)
    const grid = new THREE.GridHelper(48, 48, 0x1e293b, 0x111827);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = -3.2;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.5;
    scene.add(grid);

    // Partículas
    const pCount = reduceMotion ? 0 : 320;
    if (pCount) {
      const pos = new Float32Array(pCount * 3);
      for (let i = 0; i < pCount; i++) {
        pos[i * 3] = (Math.random() - 0.5) * 26;
        pos[i * 3 + 1] = (Math.random() - 0.5) * 16;
        pos[i * 3 + 2] = -4 + Math.random() * 9;
      }
      const pg = new THREE.BufferGeometry();
      pg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const points = new THREE.Points(
        pg,
        new THREE.PointsMaterial({ color: 0x64748b, size: 0.05, transparent: true, opacity: 0.75 }),
      );
      points.name = "particles";
      scene.add(points);
    }

    const graph = new THREE.Group();
    graph.name = "graph";
    scene.add(graph);
    graphRef.current = graph;

    // Anel de seleção
    const ring = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(CARD_W + 0.22, CARD_H + 0.22, CARD_D + 0.16)),
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.95 }),
    );
    ring.visible = false;
    scene.add(ring);
    ringRef.current = ring;

    // Marcador de início
    const marker = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.17),
      new THREE.MeshBasicMaterial({ color: 0x22c55e }),
    );
    marker.visible = false;
    scene.add(marker);
    markerRef.current = marker;

    // Linha de preview de conexão
    const previewGeo = new THREE.BufferGeometry();
    previewGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
    const preview = new THREE.Line(
      previewGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.95 }),
    );
    preview.visible = false;
    preview.frustumCulled = false;
    scene.add(preview);
    previewRef.current = preview;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const drag: {
      mode: "none" | "move" | "connect";
      nodeId?: string;
      handle?: string;
      offset: THREE.Vector3;
      downX: number;
      downY: number;
      moved: boolean;
    } = { mode: "none", offset: new THREE.Vector3(), downX: 0, downY: 0, moved: false };
    let hoverId: string | null = null;

    const setPointer = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const planePoint = (z: number): THREE.Vector3 | null => {
      raycaster.setFromCamera(pointer, camera);
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -z);
      const out = new THREE.Vector3();
      return raycaster.ray.intersectPlane(plane, out) ? out : null;
    };

    const pick = () => {
      raycaster.setFromCamera(pointer, camera);
      scene.updateMatrixWorld();
      const portHit = raycaster.intersectObjects(portHitRef.current, false)[0];
      if (portHit) return { kind: "port" as const, obj: portHit.object };
      const nodeHit = raycaster.intersectObjects(nodeHitRef.current, false)[0];
      if (nodeHit) return { kind: "node" as const, obj: nodeHit.object };
      return null;
    };

    const ud = (o: THREE.Object3D) => o.userData as { nodeId?: string; handle?: string; kind?: string };

    const onPointerDown = (ev: PointerEvent) => {
      setPointer(ev);
      drag.downX = ev.clientX;
      drag.downY = ev.clientY;
      drag.moved = false;
      const hit = pick();
      const controls = controlsRef.current;
      if (hit?.kind === "port") {
        const data = ud(hit.obj);
        if (data.nodeId && data.handle && data.handle !== "in") {
          drag.mode = "connect";
          drag.nodeId = data.nodeId;
          drag.handle = data.handle;
          const g = groupMapRef.current.get(data.nodeId);
          if (g && previewRef.current) {
            const pos = previewRef.current.geometry.getAttribute("position") as THREE.BufferAttribute;
            pos.setXYZ(0, g.position.x + CARD_W / 2, g.position.y, g.position.z);
            pos.setXYZ(1, g.position.x + CARD_W / 2, g.position.y, g.position.z);
            pos.needsUpdate = true;
            previewRef.current.visible = true;
          }
          if (controls) controls.enabled = false;
          renderer.domElement.setPointerCapture(ev.pointerId);
          return;
        }
      }
      if (hit?.kind === "node") {
        const data = ud(hit.obj);
        const id = data.nodeId;
        if (id) {
          const g = groupMapRef.current.get(id);
          callbacksRef.current.onSelect(id);
          if (g) {
            const p = planePoint(g.position.z);
            if (p) drag.offset.copy(p).sub(g.position);
            drag.mode = "move";
            drag.nodeId = id;
            if (controls) controls.enabled = false;
            renderer.domElement.setPointerCapture(ev.pointerId);
          }
          return;
        }
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      setPointer(ev);
      if (Math.abs(ev.clientX - drag.downX) + Math.abs(ev.clientY - drag.downY) > 4) drag.moved = true;

      if (drag.mode === "move" && drag.nodeId) {
        const g = groupMapRef.current.get(drag.nodeId);
        if (g) {
          const p = planePoint(g.position.z);
          if (p) g.position.set(p.x - drag.offset.x, p.y - drag.offset.y, g.position.z);
        }
        return;
      }

      if (drag.mode === "connect" && previewRef.current) {
        const p = planePoint(0);
        if (p) {
          const pos = previewRef.current.geometry.getAttribute("position") as THREE.BufferAttribute;
          pos.setXYZ(1, p.x, p.y, p.z);
          pos.needsUpdate = true;
        }
        return;
      }

      // Hover (cursor + destaque)
      const hit = pick();
      const id = hit ? ud(hit.obj).nodeId ?? null : null;
      hoverId = id;
      renderer.domElement.style.cursor = hit ? (hit.kind === "port" ? "crosshair" : "grab") : "default";
    };

    const onPointerUp = (ev: PointerEvent) => {
      setPointer(ev);
      const controls = controlsRef.current;
      try {
        if (drag.mode === "move" && drag.nodeId) {
          const g = groupMapRef.current.get(drag.nodeId);
          if (g) callbacksRef.current.onMoveNode(drag.nodeId, storedFromWorld(g.position));
        } else if (drag.mode === "connect" && drag.nodeId && drag.handle) {
          const hit = pick();
          const targetId = hit ? ud(hit.obj).nodeId : undefined;
          if (targetId && targetId !== drag.nodeId) {
            callbacksRef.current.onConnect(drag.nodeId, drag.handle, targetId);
          }
        } else if (!drag.moved) {
          const hit = pick();
          if (!hit) callbacksRef.current.onSelect(null);
        }
      } finally {
        drag.mode = "none";
        drag.nodeId = undefined;
        drag.handle = undefined;
        if (previewRef.current) previewRef.current.visible = false;
        if (controls) controls.enabled = true;
        try {
          renderer.domElement.releasePointerCapture(ev.pointerId);
        } catch {
          /* noop */
        }
      }
    };

    const dom = renderer.domElement;
    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerup", onPointerUp);
    dom.addEventListener("pointercancel", onPointerUp);

    const controls = new OrbitControls(camera, dom);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 4;
    controls.maxDistance = 34;
    controlsRef.current = controls;

    // Enquadra câmera inicial conforme os nós atuais.
    fitCamera();

    function fitCamera() {
      const nodes = callbacksRef.current.nodes;
      const pts = Object.values(nodes).map((n) => worldFromStored(n.position, ""));
      let cx = 1;
      let cy = -1.5;
      let radius = 6;
      if (pts.length) {
        cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
        cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
        radius = Math.max(5, ...pts.map((p) => Math.hypot(p.x - cx, p.y - cy))) * 1.35;
      }
      camera.position.set(cx, cy + radius * 0.35, radius * 1.9);
      controls.target.set(cx, cy, 0);
      controls.update();
    }

    const resize = () => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const particles = scene.getObjectByName("particles");
    const clock = new THREE.Clock();
    const tmp = new THREE.Vector3();
    let raf = 0;

    const easeOutBack = (t: number) => {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    };

    const animate = () => {
      raf = requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      const nowMs = performance.now();

      // Nós: entrada + flutuação sutil + hover
      for (const [id, group] of groupMapRef.current) {
        const birth = birthRef.current.get(id) ?? nowMs;
        const age = Math.min(1, Math.max(0, (nowMs - birth) / 550));
        const ease = reduceMotion ? 1 : easeOutBack(age);
        const udata = group.userData as { baseZ?: number; hoverT?: number; phase?: number };
        const targetHover = hoverId === id ? 1 : 0;
        udata.hoverT = (udata.hoverT ?? 0) + (targetHover - (udata.hoverT ?? 0)) * 0.18;
        const s = Math.max(0.001, ease * (1 + (udata.hoverT ?? 0) * 0.045));
        group.scale.setScalar(s);
        const inner = group.getObjectByName("inner");
        if (inner && !reduceMotion) {
          inner.position.z = Math.sin(t * 1.1 + (udata.phase ?? 0)) * 0.035;
        }
      }

      // Pulsos das arestas
      if (!reduceMotion) {
        for (const p of pulsesRef.current) {
          const u = (t * p.speed + p.offset) % 1;
          p.curve.getPointAt(u, tmp);
          p.mesh.position.copy(tmp);
          const sc = 0.75 + Math.sin(u * Math.PI) * 0.7;
          p.mesh.scale.setScalar(sc);
        }
      }

      // Seleção
      const ring = ringRef.current;
      const selId = callbacksRef.current.selectedId;
      if (ring) {
        const g = selId ? groupMapRef.current.get(selId) : undefined;
        if (g) {
          ring.visible = true;
          ring.position.copy(g.position);
          const pulse = reduceMotion ? 1 : 1 + Math.sin(t * 3.2) * 0.03;
          ring.scale.setScalar(pulse);
          (ring.material as THREE.LineBasicMaterial).opacity = 0.75 + Math.sin(t * 3.2) * 0.2;
        } else ring.visible = false;
      }

      // Marcador de início
      const marker = markerRef.current;
      if (marker) {
        const g = groupMapRef.current.get(callbacksRef.current.startId);
        if (g) {
          marker.visible = true;
          marker.position.set(g.position.x - CARD_W / 2 + 0.2, g.position.y + CARD_H / 2 + 0.32 + (reduceMotion ? 0 : Math.sin(t * 2) * 0.05), g.position.z);
          marker.rotation.y = t * (reduceMotion ? 0 : 1.4);
        } else marker.visible = false;
      }

      if (particles) particles.rotation.z = t * 0.012;

      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("pointermove", onPointerMove);
      dom.removeEventListener("pointerup", onPointerUp);
      dom.removeEventListener("pointercancel", onPointerUp);
      controls.dispose();
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && mesh.geometry !== sharedRef.current?.boxGeo && mesh.geometry !== sharedRef.current?.planeGeo) {
          mesh.geometry.dispose();
        }
        const mat = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
        for (const m of mats) {
          const withMap = m as THREE.MeshBasicMaterial;
          if (withMap.map) withMap.map.dispose();
          m.dispose();
        }
      });
      for (const tex of texCacheRef.current.values()) tex.dispose();
      texCacheRef.current.clear();
      sharedRef.current?.boxGeo.dispose();
      sharedRef.current?.planeGeo.dispose();
      sharedRef.current?.sphereGeo.dispose();
      sharedRef.current?.hitGeo.dispose();
      sharedRef.current?.pulseGeo.dispose();
      renderer.dispose();
      if (dom.parentElement === container) container.removeChild(dom);
      sceneRef.current = null;
      cameraRef.current = null;
      rendererRef.current = null;
      controlsRef.current = null;
      graphRef.current = null;
      ringRef.current = null;
      markerRef.current = null;
      previewRef.current = null;
      sharedRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- rebuild do grafo ----------
  useEffect(() => {
    const graph = graphRef.current;
    const shared = sharedRef.current;
    if (!graph || !shared) return;
    const { nodes, links, typeColors, typeLabels, summaries } = callbacksRef.current;

    // Limpa grupo anterior (dispoe geometrias/materiais próprios; texturas em cache ficam).
    for (let i = graph.children.length - 1; i >= 0; i--) {
      const child = graph.children[i];
      child.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          const g = mesh.geometry;
          if (g !== shared.boxGeo && g !== shared.planeGeo && g !== shared.sphereGeo && g !== shared.hitGeo && g !== shared.pulseGeo) g.dispose();
          const mat = mesh.material as THREE.Material | THREE.Material[];
          const mats = Array.isArray(mat) ? mat : [mat];
          for (const m of mats) {
            // materiais de porta/pulso são compartilhados por tipo: não dispõe aqui
            if ((m as THREE.MeshBasicMaterial).color && (m as { __shared?: boolean }).__shared) continue;
            const withMap = m as THREE.MeshBasicMaterial;
            if (withMap.map) continue; // textura em cache: preserva
            m.dispose();
          }
        }
      });
      graph.remove(child);
    }
    groupMapRef.current.clear();
    nodeHitRef.current = [];
    portHitRef.current = [];
    pulsesRef.current = [];

    const kindMats = new Map<string, THREE.MeshBasicMaterial>();
    const matForKind = (kind: FlowLink["kind"]) => {
      let m = kindMats.get(kind);
      if (!m) {
        m = new THREE.MeshBasicMaterial({ color: edgeColor(kind) });
        (m as unknown as { __shared: boolean }).__shared = true;
        kindMats.set(kind, m);
      }
      return m;
    };
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    (hitMat as unknown as { __shared: boolean }).__shared = true;

    const portWorld = (nodeId: string, handle: string): THREE.Vector3 | null => {
      const g = groupMapRef.current.get(nodeId);
      const node = nodes[nodeId];
      if (!g || !node) return null;
      if (handle === "in") return new THREE.Vector3(g.position.x - CARD_W / 2 - 0.04, g.position.y, g.position.z);
      const port = portsFor(node).find((p) => p.handle === handle) ?? portsFor(node)[0];
      return new THREE.Vector3(g.position.x + CARD_W / 2 + 0.04, g.position.y + (port?.y ?? 0), g.position.z);
    };

    // Nós
    for (const [id, node] of Object.entries(nodes)) {
      const color = typeColors[node.type] ?? "#475569";
      const label = typeLabels[node.type] ?? node.type;
      const summary = summaries[id] ?? "";
      const cacheKey = `${id}|${color}|${label}|${summary}`;
      let tex = texCacheRef.current.get(cacheKey);
      if (!tex) {
        tex = makeNodeTexture(node, label, color, summary);
        texCacheRef.current.set(cacheKey, tex);
      }

      const group = new THREE.Group();
      const world = worldFromStored(node.position, id);
      group.position.copy(world);
      group.userData = { nodeId: id, baseZ: world.z, hoverT: 0, phase: (id.length * 37) % 10 };
      if (!birthRef.current.has(id)) birthRef.current.set(id, performance.now());

      const inner = new THREE.Group();
      inner.name = "inner";
      group.add(inner);

      const boxMat = new THREE.MeshStandardMaterial({
        color: 0x0b1220,
        roughness: 0.38,
        metalness: 0.18,
        emissive: new THREE.Color(color),
        emissiveIntensity: 0.07,
      });
      const box = new THREE.Mesh(shared.boxGeo, boxMat);
      box.userData = { nodeId: id, kind: "node" };
      inner.add(box);

      const face = new THREE.Mesh(shared.planeGeo, new THREE.MeshBasicMaterial({ map: tex }));
      face.position.z = CARD_D / 2 + 0.012;
      face.userData = { nodeId: id, kind: "node" };
      inner.add(face);

      // Porta de entrada
      const inPort = new THREE.Mesh(shared.sphereGeo, new THREE.MeshBasicMaterial({ color: 0x94a3b8 }));
      inPort.position.set(-CARD_W / 2 - 0.04, 0, 0);
      inPort.userData = { nodeId: id, handle: "in", kind: "in" };
      inner.add(inPort);
      const inHit = new THREE.Mesh(shared.hitGeo, hitMat);
      inHit.position.copy(inPort.position);
      inHit.userData = { nodeId: id, handle: "in", kind: "in" };
      inner.add(inHit);
      portHitRef.current.push(inHit);

      // Portas de saída
      for (const port of portsFor(node)) {
        const sphere = new THREE.Mesh(shared.sphereGeo, matForKind(port.kind));
        sphere.position.set(CARD_W / 2 + 0.04, port.y, 0);
        sphere.userData = { nodeId: id, handle: port.handle, kind: "out" };
        inner.add(sphere);
        const hit = new THREE.Mesh(shared.hitGeo, hitMat);
        hit.position.copy(sphere.position);
        hit.userData = { nodeId: id, handle: port.handle, kind: "out" };
        inner.add(hit);
        portHitRef.current.push(hit);
      }

      nodeHitRef.current.push(box, face);
      groupMapRef.current.set(id, group);
      graph.add(group);
    }

    // Arestas
    for (const link of links) {
      const start = portWorld(link.source, link.handle);
      const end = portWorld(link.target, "in");
      if (!start || !end) continue;
      const c1 = start.clone().add(new THREE.Vector3(1.15, 0, 0.55));
      const c2 = end.clone().add(new THREE.Vector3(-1.15, 0, 0.55));
      const curve = new THREE.CubicBezierCurve3(start, c1, c2, end);
      const geo = new THREE.TubeGeometry(curve, 42, 0.032, 8, false);
      const tube = new THREE.Mesh(geo, matForKind(link.kind));
      graph.add(tube);
      for (let k = 0; k < 2; k++) {
        const pulse = new THREE.Mesh(shared.pulseGeo, matForKind(link.kind));
        graph.add(pulse);
        pulsesRef.current.push({
          mesh: pulse,
          curve,
          offset: (link.id.length + k * 0.5) % 1,
          speed: 0.22 + (k === 0 ? 0 : 0.07),
        });
      }
    }
  }, [props.nodes, props.links, props.typeColors, props.typeLabels, props.summaries]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 overflow-hidden bg-[radial-gradient(1200px_700px_at_30%_20%,#0d1b33_0%,#05070d_55%)]"
      aria-label="Canvas do fluxo em 3D"
    />
  );
}
