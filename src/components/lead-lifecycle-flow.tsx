"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { formatDate } from "@/lib/format";
import type { Stage } from "@/db/schema";

/* ------------------------------------------------------------------ tipos */

interface FlowEvent {
  id: string;
  /** Categoria do nó no grafo. */
  kind:
    | "created"
    | "status_changed"
    | "delivery"
    | "message_user"
    | "message_assistant"
    | "note"
    | "updated";
  title: string;
  subtitle?: string;
  time: Date;
  /** Cor do nó no grafo. */
  color: number;
  /** Nivel vertical (Y) por categoria. */
  y: number;
  /** Deslocamento em Z para separar pistas visualmente. */
  z: number;
  /** Posicao calculada no espaco 3D. */
  position?: THREE.Vector3;
  /** Detalhe extra exibido ao selecionar o no. */
  detail?: string;
  actor?: string;
}

interface LeadLifecycleFlowProps {
  activities: Array<{
    id: string;
    type: string;
    title: string;
    description?: string | null;
    actor?: string | null;
    createdAt: Date;
    payload?: Record<string, unknown>;
  }>;
  deliveries: Array<{
    id: string;
    recipient: string;
    campaignName?: string | null;
    channel: string;
    status: string;
    sentAt?: Date | null;
    createdAt: Date;
  }>;
  messages: Array<{
    id: string;
    role: string;
    content: string;
    channel?: string | null;
    createdAt: Date;
  }>;
  stages: Stage[] | null | undefined;
  currentStatus?: string | null;
  className?: string;
}

/* ------------------------------------------------------------------ cores / niveis */

const NODE_COLOR: Record<string, number> = {
  created: 0xffd166, // ouro - criacao do lead
  status_changed: 0x38bdf8, // azul - mudanca de funil
  delivery: 0xa78bfa, // roxo - comunicacao enviada
  message_user: 0x4ade80, // verde - interacao do lead
  message_assistant: 0x60a5fa, // azul claro - resposta enviada
  note: 0x94a3b8, // cinza - nota
  updated: 0xcbd5e1, // cinza claro - atualizacao generica
};

const NODE_LEVEL: Record<string, number> = {
  created: 3,
  status_changed: 1.5,
  delivery: 0,
  message_user: -1.5,
  message_assistant: -1,
  note: -3,
  updated: -0.5,
};

const NODE_Z: Record<string, number> = {
  created: 0,
  status_changed: 0.4,
  delivery: -0.5,
  message_user: 0.8,
  message_assistant: 0.2,
  note: -0.8,
  updated: -0.3,
};

const KIND_LABEL: Record<string, string> = {
  created: "Criacao",
  status_changed: "Mudanca de funil",
  delivery: "Comunicacao enviada",
  message_user: "Interacao do lead",
  message_assistant: "Resposta enviada",
  note: "Nota",
  updated: "Atualizacao",
};

const KIND_COLOR_HEX: Record<string, string> = {
  created: "#ffd166",
  status_changed: "#38bdf8",
  delivery: "#a78bfa",
  message_user: "#4ade80",
  message_assistant: "#60a5fa",
  note: "#94a3b8",
  updated: "#cbd5e1",
};

/* ------------------------------------------------------------------ montagem da linha do tempo */

function buildEvents(
  activities: LeadLifecycleFlowProps["activities"],
  deliveries: LeadLifecycleFlowProps["deliveries"],
  messages: LeadLifecycleFlowProps["messages"],
  stages: Stage[] | null | undefined,
): FlowEvent[] {
  const events: FlowEvent[] = [];

  for (const a of activities) {
    if (a.type === "created") {
      events.push({
        id: `act-${a.id}`,
        kind: "created",
        title: a.title || "Lead criado",
        subtitle: a.description ?? undefined,
        time: new Date(a.createdAt),
        color: NODE_COLOR.created,
        y: NODE_LEVEL.created,
        z: NODE_Z.created,
        actor: a.actor ?? undefined,
      });
      continue;
    }
    if (a.type === "status_changed") {
      const payload = a.payload ?? {};
      const from = String(payload.from ?? "");
      const to = String(payload.to ?? "");
      const stageLabel = (key: string) =>
        stages?.find((s) => s.key === key)?.label ?? key;
      events.push({
        id: `act-${a.id}`,
        kind: "status_changed",
        title: `Funil: ${stageLabel(from)} → ${stageLabel(to)}`,
        subtitle: a.description ?? undefined,
        time: new Date(a.createdAt),
        color: NODE_COLOR.status_changed,
        y: NODE_LEVEL.status_changed,
        z: NODE_Z.status_changed,
        detail: `De ${stageLabel(from)} para ${stageLabel(to)}`,
        actor: a.actor ?? undefined,
      });
      continue;
    }
    if (a.type === "note") {
      events.push({
        id: `act-${a.id}`,
        kind: "note",
        title: "Nota adicionada",
        subtitle: a.description ?? undefined,
        time: new Date(a.createdAt),
        color: NODE_COLOR.note,
        y: NODE_LEVEL.note,
        z: NODE_Z.note,
        actor: a.actor ?? undefined,
      });
      continue;
    }
    // Atualizacoes genericas aparecem como um no secundario.
    events.push({
      id: `act-${a.id}`,
      kind: "updated",
      title: a.title || "Lead atualizado",
      subtitle: a.description ?? undefined,
      time: new Date(a.createdAt),
      color: NODE_COLOR.updated,
      y: NODE_LEVEL.updated,
      z: NODE_Z.updated,
      actor: a.actor ?? undefined,
    });
  }

  for (const d of deliveries) {
    const time = d.sentAt ? new Date(d.sentAt) : new Date(d.createdAt);
    events.push({
      id: `del-${d.id}`,
      kind: "delivery",
      title: `Enviado via ${d.channel.toUpperCase()}`,
      subtitle: d.campaignName ? `Campanha: ${d.campaignName}` : undefined,
      time,
      color: NODE_COLOR.delivery,
      y: NODE_LEVEL.delivery,
      z: NODE_Z.delivery,
      detail: `Status: ${d.status} · Destinatario: ${d.recipient}`,
    });
  }

  for (const m of messages) {
    const isUser = m.role === "user";
    events.push({
      id: `msg-${m.id}`,
      kind: isUser ? "message_user" : "message_assistant",
      title: isUser ? "Lead respondeu" : "Resposta enviada",
      subtitle: m.content.length > 60 ? `${m.content.slice(0, 60)}…` : m.content,
      time: new Date(m.createdAt),
      color: NODE_COLOR[isUser ? "message_user" : "message_assistant"],
      y: NODE_LEVEL[isUser ? "message_user" : "message_assistant"],
      z: NODE_Z[isUser ? "message_user" : "message_assistant"],
      detail: `Canal: ${m.channel ?? "—"}`,
    });
  }

  events.sort((a, b) => a.time.getTime() - b.time.getTime());
  return events;
}

/* ------------------------------------------------------------------ componente */

export default function LeadLifecycleFlow({
  activities,
  deliveries,
  messages,
  stages,
  currentStatus,
  className,
}: LeadLifecycleFlowProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<FlowEvent | null>(null);
  const latest = activities[activities.length - 1]?.createdAt
    ? new Date(activities[activities.length - 1].createdAt)
    : null;

  const events = buildEvents(activities, deliveries, messages, stages);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const nodesRef = useRef<{ mesh: THREE.Mesh; event: FlowEvent }[]>([]);
  const lineRef = useRef<THREE.Line | null>(null);

  const init = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0d12);
    scene.fog = new THREE.FogExp2(0x0b0d12, 0.18);

    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 200);
    camera.position.set(0, 4, 12);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio ?? 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    container.appendChild(renderer.domElement);

    const ambient = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(ambient);
    const dir = new THREE.DirectionalLight(0x38bdf8, 0.8);
    dir.position.set(5, 10, 7);
    scene.add(dir);
    const fill = new THREE.DirectionalLight(0xffd166, 0.4);
    fill.position.set(-5, 2, -5);
    scene.add(fill);

    let frame = 0;
    const render = () => {
      const renderer = rendererRef.current;
      const camera = cameraRef.current;
      const sceneRefCur = sceneRef.current;
      const controls = controlsRef.current;
      if (renderer && camera && sceneRefCur) {
        if (controls) controls.update();
        renderer.render(sceneRefCur, camera);
      }
      frame = requestAnimationFrame(render);
    };

    // Grade de referencia (linha do tempo no chao).
    const grid = new THREE.GridHelper(20, 20, 0x1f2937, 0x111827);
    grid.position.y = -3.5;
    scene.add(grid);
    const axes = new THREE.AxesHelper(3);
    axes.position.y = -3.5;
    scene.add(axes);

    if (events.length === 0) {
      sceneRef.current = scene;
      cameraRef.current = camera;
      rendererRef.current = renderer;
      render();
      return () => {
        cancelAnimationFrame(frame);
        if (renderer.domElement.parentNode) {
          renderer.domElement.parentNode.removeChild(renderer.domElement);
        }
        renderer.dispose();
      };
    }

    const firstTime = events[0].time.getTime();
    const lastTime = events[events.length - 1].time.getTime();
    const span = events.length === 1 ? 0 : lastTime - firstTime;
    const xSpan = 10;

    // Nos (esferas) + ligacoes cronologicas.
    const nodeMeshes: { mesh: THREE.Mesh; event: FlowEvent }[] = [];
    const edgePoints: number[] = [];

    const materialCache = new Map<number, THREE.MeshStandardMaterial>();

    const getMaterial = (color: number) => {
      let m = materialCache.get(color);
      if (!m) {
        m = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.15 });
        materialCache.set(color, m);
      }
      return m;
    };

    events.forEach((ev, i) => {
      const t = span === 0 ? 0 : (ev.time.getTime() - firstTime) / span;
      const x = (t - 0.5) * xSpan;
      ev.position = new THREE.Vector3(x, ev.y, ev.z);

      const isLatest = i === events.length - 1;
      const isCurrentStage =
        ev.kind === "status_changed" && currentStatus && ev.detail?.includes(currentStatus);

      const geo = new THREE.SphereGeometry(isLatest || isCurrentStage ? 0.17 : 0.13, 16, 16);
      const mat = getMaterial(ev.color);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(ev.position);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { eventId: ev.id };
      scene.add(mesh);

      // Anel de destaque para o no mais recente / estagio atual.
      if (isLatest || isCurrentStage) {
        const ringGeo = new THREE.RingGeometry(
          (isLatest || isCurrentStage ? 0.17 : 0.13) + 0.06,
          (isLatest || isCurrentStage ? 0.17 : 0.13) + 0.12,
          32,
        );
        const ringMat = new THREE.MeshBasicMaterial({
          color: ev.color,
          transparent: true,
          opacity: 0.45,
          side: THREE.DoubleSide,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.position.copy(ev.position);
        ring.rotation.x = Math.PI / 2;
        scene.add(ring);
      }

      edgePoints.push(ev.position.x, ev.position.y, ev.position.z);
      nodeMeshes.push({ mesh, event: ev });
    });

    // Linha cronologica ligando os eventos.
    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(edgePoints, 3));
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.5 });
    const line = new THREE.Line(edgeGeo, edgeMat);
    scene.add(line);

    sceneRef.current = scene;
    cameraRef.current = camera;
    rendererRef.current = renderer;
    nodesRef.current = nodeMeshes;
    lineRef.current = line;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.6;
    controls.minDistance = 6;
    controls.maxDistance = 40;
    controls.target.set(0, 0, 0);
    controlsRef.current = controls;

    // Selecao por clique (raycaster).
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const meshes = nodeMeshes.map((n) => n.mesh);

    const onClick = (event: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const intersects = raycaster.intersectObjects(meshes);
      if (intersects.length > 0) {
        const hit = intersects[0].object as THREE.Mesh;
        const hitEvent = nodeMeshes.find((n) => n.mesh === hit)?.event ?? null;
        setSelected(hitEvent);
      } else {
        setSelected(null);
      }
    };
    renderer.domElement.addEventListener("click", onClick);

    render();

    return () => {
      cancelAnimationFrame(frame);
      if (renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
      renderer.domElement.removeEventListener("click", onClick);
      controls.dispose();
      renderer.dispose();
    };
  }, [activities, deliveries, messages, stages, currentStatus]);

  // Dimensoes iniciais e redimensionamento.
  useEffect(() => {
    const unsub = init();
    const onResize = () => {
      const container = containerRef.current;
      const camera = cameraRef.current;
      const renderer = rendererRef.current;
      if (!container || !camera || !renderer) return;
      const { width, height } = container.getBoundingClientRect();
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (unsub) unsub();
    };
  }, [init]);

  const stats = {
    total: events.length,
    deliveries: deliveries.length,
    interactions: messages.filter((m) => m.role === "user").length,
  };

  const stageLabel = (key: string) => stages?.find((s) => s.key === key)?.label ?? key;
  const currentStageLabel = currentStatus ? stageLabel(currentStatus) : "—";

  return (
    <section className={`relative space-y-3 ${className ?? ""}`}>
      <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-400">
        <span>
          {stats.total} evento{stats.total !== 1 ? "s" : ""} na linha do tempo
        </span>
        <span className="border-l border-zinc-800/50 pl-3">
          {stats.deliveries} comunicacao{stats.deliveries !== 1 ? "s" : ""} enviada{stats.deliveries !== 1 ? "s" : ""}
        </span>
        <span className="border-l border-zinc-800/50 pl-3">
          {stats.interactions} interacao{stats.interactions !== 1 ? "s" : ""} do lead
        </span>
        <span className="border-l border-zinc-800/50 pl-3">
          Estagio: {currentStageLabel}
        </span>
      </div>

      <div
        ref={containerRef}
        className={`w-full h-[420px] rounded-xl border border-zinc-800/60 bg-[#080a0f]/60 relative ${className ? "" : ""}`}
      />

      {/* Legenda */}
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
        {Object.entries(KIND_LABEL).map(([kind, label]) => (
          <span key={kind} className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: KIND_COLOR_HEX[kind] }} aria-hidden />
            {label}
          </span>
        ))}
      </div>

      {/* Painel de detalhe do no selecionado */}
      {selected && (
        <div className="rounded-xl border border-zinc-800 bg-[#080a0f]/80 p-4 shadow-lg">
          <div className="flex items-start gap-2 mb-1">
            <span className="h-2 w-2 rounded-full shrink-0 mt-0.5" style={{ backgroundColor: KIND_COLOR_HEX[selected.kind] }} aria-hidden />
            <h3 className="text-sm font-semibold text-zinc-100">{selected.title}</h3>
          </div>
          {selected.subtitle && (
            <p className="text-xs text-zinc-400 mb-2">{selected.subtitle}</p>
          )}
          <dl className="grid gap-x-3 gap-y-1 text-xs text-zinc-400 sm:grid-cols-2">
            <dt>Ocorrido em</dt>
            <dd className="text-zinc-200">{formatDate(selected.time)}</dd>
            {selected.actor && (
              <>
                <dt>Autor</dt>
                <dd className="text-zinc-200">{selected.actor}</dd>
              </>
            )}
            {selected.detail && (
              <>
                <dt>Detalhe</dt>
                <dd className="text-zinc-200">{selected.detail}</dd>
              </>
            )}
          </dl>
          <p className="mt-3 text-[11px] text-zinc-500">
            Clique em outro no do grafo para ver detalhes.
          </p>
        </div>
      )}
    </section>
  );
}
