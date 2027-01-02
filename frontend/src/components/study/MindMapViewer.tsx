import { useMemo, useRef, useState, type PointerEvent } from "react";
import {
  Download,
  FileImage,
  Loader2,
  Maximize2,
  Network,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { exportStudyPdfApi } from "../../services/api";
import type { MindMapNode, MindMapRoot, StudyMindMapResponse } from "../../types/api";

interface PositionedNode {
  id: string;
  parentId: string | null;
  label: string;
  summary: string;
  formula?: string;
  example: string;
  x: number;
  y: number;
  depth: number;
}

const NODE_W = 192;
const NODE_H = 56;
const COL_GAP = 250;
const ROW_GAP = 78;

function computeTreeLayout(root: MindMapRoot, nodes: MindMapNode[]): {
  items: PositionedNode[];
  edges: Array<{ from: PositionedNode; to: PositionedNode }>;
  width: number;
  height: number;
} {
  const childrenMap = new Map<string, MindMapNode[]>();
  const validIds = new Set<string>(["root", ...nodes.map((n) => n.id)]);
  for (const n of nodes) {
    const pid = validIds.has(n.parent_id) ? n.parent_id : "root";
    const list = childrenMap.get(pid) ?? [];
    list.push(n);
    childrenMap.set(pid, list);
  }

  let nextLeafRow = 0;
  const coords = new Map<string, { x: number; y: number; depth: number }>();

  const visit = (id: string, depth: number, visited: Set<string>): number => {
    if (visited.has(id)) return nextLeafRow++;
    visited.add(id);
    const kids = childrenMap.get(id) ?? [];
    let yIndex: number;
    if (kids.length === 0) {
      yIndex = nextLeafRow;
      nextLeafRow += 1;
    } else {
      const childYs = kids.map((k) => visit(k.id, depth + 1, visited));
      yIndex = (childYs[0] + childYs[childYs.length - 1]) / 2;
    }
    coords.set(id, {
      x: 40 + depth * COL_GAP,
      y: 40 + yIndex * ROW_GAP,
      depth,
    });
    return yIndex;
  };

  visit("root", 0, new Set());

  const items: PositionedNode[] = [];
  const rootPos = coords.get("root") ?? { x: 40, y: 40, depth: 0 };
  items.push({
    id: "root",
    parentId: null,
    label: root.label,
    summary: root.summary,
    example: root.example,
    x: rootPos.x,
    y: rootPos.y,
    depth: 0,
  });

  for (const n of nodes) {
    const p = coords.get(n.id);
    if (!p) continue;
    items.push({
      id: n.id,
      parentId: validIds.has(n.parent_id) ? n.parent_id : "root",
      label: n.label,
      summary: n.summary,
      formula: n.formula_or_key_term,
      example: n.example,
      x: p.x,
      y: p.y,
      depth: p.depth,
    });
  }

  const itemById = new Map(items.map((it) => [it.id, it]));
  const edges: Array<{ from: PositionedNode; to: PositionedNode }> = [];
  for (const it of items) {
    if (it.parentId && itemById.has(it.parentId)) {
      edges.push({ from: itemById.get(it.parentId)!, to: it });
    }
  }

  const maxX = Math.max(640, ...items.map((i) => i.x + NODE_W + 48));
  const maxY = Math.max(280, ...items.map((i) => i.y + NODE_H + 48));
  return { items, edges, width: maxX, height: maxY };
}

function truncateLabel(text: string, maxLen = 26): string {
  return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;
}

interface MindMapViewerProps {
  data: StudyMindMapResponse;
}

export function MindMapViewer({ data }: MindMapViewerProps) {
  const { accessToken } = useAuth();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const [selectedId, setSelectedId] = useState<string>("root");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [exportingPdf, setExportingPdf] = useState(false);

  const layout = useMemo(
    () => computeTreeLayout(data.root, data.nodes),
    [data.root, data.nodes]
  );

  const selectedNode =
    layout.items.find((it) => it.id === selectedId) ?? layout.items[0];

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("g[data-node]")) return;
    dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    setPan({
      x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
    });
  };

  const handlePointerUp = () => {
    dragStartRef.current = null;
  };

  const handleExportSvg = () => {
    if (!svgRef.current) return;
    const serialized = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sarvaai-mind-map.svg";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPng = () => {
    if (!svgRef.current) return;
    const serialized = new XMLSerializer().serializeToString(svgRef.current);
    const svgBlob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = layout.width * 2;
      canvas.height = layout.height * 2;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#09090B";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL("image/png");
        const a = document.createElement("a");
        a.href = pngUrl;
        a.download = "sarvaai-mind-map.png";
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  };

  const handleExportPdf = async () => {
    if (!accessToken) return;
    setExportingPdf(true);
    try {
      const sections = [
        {
          heading: data.root.label,
          body: `${data.root.summary}${data.root.example ? `\nExample: ${data.root.example}` : ""}`,
          items: [],
        },
        ...data.nodes.map((n) => ({
          heading: n.label,
          body: [
            n.summary,
            n.formula_or_key_term ? `Key Term / Formula: ${n.formula_or_key_term}` : "",
            n.example ? `Example: ${n.example}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
          items: [],
        })),
      ];
      const blob = await exportStudyPdfApi(accessToken, {
        title: `Mind Map — ${data.root.label}`,
        subtitle: `Concept hierarchy · ${data.nodes.length + 1} nodes · ${data.language.toUpperCase()}`,
        language: data.language,
        sections,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "sarvaai-mind-map.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExportingPdf(false);
    }
  };

  const langAttr = data.language === "te" ? "te" : undefined;

  return (
    <section
      lang={langAttr}
      className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm sm:p-6"
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-border pb-3">
        <div className="flex items-center gap-2">
          <Network className="h-4 w-4 text-ink-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-ink-primary">
            Mind Map: {data.root.label}
          </h3>
          <span className="rounded-full border border-surface-border bg-surface-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary">
            {layout.items.length} nodes
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
            aria-label="Zoom out"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-surface-border bg-surface-bg text-ink-primary hover:bg-surface-subtle"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <span className="w-10 text-center font-mono text-[11px] text-ink-secondary">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
            aria-label="Zoom in"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-surface-border bg-surface-bg text-ink-primary hover:bg-surface-subtle"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            aria-label="Reset view"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-surface-border bg-surface-bg text-ink-primary hover:bg-surface-subtle"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={handleExportSvg}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-surface-border bg-surface-bg px-2.5 text-xs font-medium text-ink-primary hover:bg-surface-subtle"
          >
            <FileImage className="h-3.5 w-3.5" aria-hidden="true" />
            SVG
          </button>
          <button
            type="button"
            onClick={handleExportPng}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-surface-border bg-surface-bg px-2.5 text-xs font-medium text-ink-primary hover:bg-surface-subtle"
          >
            <FileImage className="h-3.5 w-3.5" aria-hidden="true" />
            PNG
          </button>
          <button
            type="button"
            onClick={() => void handleExportPdf()}
            disabled={exportingPdf || !accessToken}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-neutral-900 px-2.5 text-xs font-semibold text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
          >
            {exportingPdf ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-current" aria-hidden="true" />
            ) : (
              <Download className="h-3.5 w-3.5 text-current" aria-hidden="true" />
            )}
            PDF
          </button>
        </div>
      </div>

      {/* Pannable & Zoomable Monochrome SVG Canvas */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        className="h-[360px] w-full cursor-grab overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 active:cursor-grabbing sm:h-[420px]"
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          width={layout.width}
          height={layout.height}
          xmlns="http://www.w3.org/2000/svg"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: "0 0",
          }}
        >
          <rect width={layout.width} height={layout.height} fill="#09090B" />
          {/* Curved Connectors */}
          {layout.edges.map(({ from, to }) => {
            const x1 = from.x + NODE_W;
            const y1 = from.y + NODE_H / 2;
            const x2 = to.x;
            const y2 = to.y + NODE_H / 2;
            const mx = (x1 + x2) / 2;
            const isActiveEdge = selectedId === to.id || selectedId === from.id;
            return (
              <path
                key={`${from.id}-${to.id}`}
                d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke={isActiveEdge ? "#FFFFFF" : "#52525B"}
                strokeWidth={isActiveEdge ? 2.4 : 1.5}
              />
            );
          })}

          {/* Nodes */}
          {layout.items.map((node) => {
            const isRoot = node.id === "root";
            const isSelected = node.id === selectedId;
            const fill = isRoot ? "#FFFFFF" : isSelected ? "#FFFFFF" : "#18181B";
            const textColor = isRoot || isSelected ? "#09090B" : "#F4F4F5";
            const stroke = isSelected ? "#FFFFFF" : isRoot ? "#FFFFFF" : "#3F3F46";
            return (
              <g
                key={node.id}
                data-node="true"
                onClick={() => setSelectedId(node.id)}
                style={{ cursor: "pointer" }}
              >
                <rect
                  x={node.x}
                  y={node.y}
                  width={NODE_W}
                  height={NODE_H}
                  rx={12}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={isSelected ? 2.5 : 1.2}
                />
                <text
                  x={node.x + NODE_W / 2}
                  y={node.y + NODE_H / 2 + 5}
                  textAnchor="middle"
                  fill={textColor}
                  fontSize={isRoot ? 13 : 12}
                  fontWeight={isRoot || isSelected ? 700 : 500}
                  fontFamily="Inter, Noto Sans Telugu, system-ui, sans-serif"
                >
                  {truncateLabel(node.label, isRoot ? 22 : 25)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected Node Detail Card */}
      {selectedNode && (
        <div className="space-y-2 rounded-xl border border-surface-border bg-surface-bg p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-ink-primary">
              {selectedNode.label}
            </h4>
            <span className="rounded-full border border-surface-border bg-surface-card px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">
              {selectedNode.id === "root" ? "Central Topic" : `Level ${selectedNode.depth}`}
            </span>
          </div>

          {selectedNode.summary && (
            <p className="text-xs leading-relaxed text-ink-primary sm:text-sm">
              {selectedNode.summary}
            </p>
          )}

          {selectedNode.formula && (
            <p className="rounded-lg border border-surface-border bg-surface-card px-3 py-1.5 font-mono text-xs text-ink-primary">
              Key Term / Formula: {selectedNode.formula}
            </p>
          )}

          {selectedNode.example && (
            <p className="border-l-2 border-ink-primary pl-3 text-xs leading-relaxed text-ink-secondary sm:text-sm">
              <span className="font-semibold text-ink-primary">Example: </span>
              {selectedNode.example}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
