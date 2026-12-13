/**
 * RONIN-ISR Wave 3 — Interactive Cross-Domain Entity Graph Modal Renderer
 * Pure SVG radial layout with domain color-coding and node inspector.
 */

import { DOMAIN_META } from '../engines/graph.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function openEntityGraphModal(modalEl, graph) {
  const { nodes, edges, summary } = graph;
  const W = 740;
  const H = 460;
  const cx = W / 2;
  const cy = H / 2;

  const positions = new Map();
  const root = nodes[0];
  positions.set(root.id, { x: cx, y: cy });

  const satNodes = nodes.slice(1);
  const count = Math.max(1, satNodes.length);
  satNodes.forEach((n, idx) => {
    const angle = (idx / count) * Math.PI * 2 - Math.PI / 2;
    const radius = idx % 2 === 0 ? 168 : 132;
    positions.set(n.id, {
      x: cx + Math.cos(angle) * radius * 1.32,
      y: cy + Math.sin(angle) * radius * 0.94
    });
  });

  const edgeSvg = edges
    .map((e) => {
      const a = positions.get(e.source);
      const b = positions.get(e.target);
      if (!a || !b) return '';
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const isSecondary = e.source !== root.id;
      return `
        <line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"
              stroke="${isSecondary ? '#f59e0b' : 'rgba(100,160,200,0.42)'}"
              stroke-width="${isSecondary ? 1.8 : 1.1}"
              stroke-dasharray="${isSecondary ? '4 3' : ''}" />
        <text x="${mx.toFixed(1)}" y="${(my - 3).toFixed(1)}" text-anchor="middle"
              fill="#6f8ca3" font-size="8" font-family="JetBrains Mono, monospace">${esc(e.relation)}</text>
      `;
    })
    .join('');

  const nodeSvg = nodes
    .map((n) => {
      const pos = positions.get(n.id);
      const meta = DOMAIN_META[n.domain] || { color: '#94a3b8', label: n.domain };
      const r = n.id === root.id ? 20 : 12 + Math.min(5, n.weight || 1);
      return `
        <g class="graph-node" data-node-id="${esc(n.id)}" style="cursor:pointer;">
          <circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="${r + 4}" fill="${meta.color}" opacity="0.16" />
          <circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="${r}" fill="#070e16" stroke="${meta.color}" stroke-width="2" />
          <text x="${pos.x.toFixed(1)}" y="${(pos.y + 3).toFixed(1)}" text-anchor="middle"
                fill="${meta.color}" font-size="8" font-weight="700" font-family="JetBrains Mono, monospace">${esc(meta.label.slice(0, 6))}</text>
          <text x="${pos.x.toFixed(1)}" y="${(pos.y + r + 13).toFixed(1)}" text-anchor="middle"
                fill="#e6f0f8" font-size="10" font-weight="600">${esc(n.label)}</text>
        </g>
      `;
    })
    .join('');

  modalEl.innerHTML = `
    <div class="modal-card">
      <div class="dossier-header">
        <div>
          <div class="dossier-eyebrow">WAVE 3 // CROSS-DOMAIN ENTITY GRAPH</div>
          <h2 class="dossier-title">${esc(root.label)} — ${summary.nodeCount} Nodes · ${summary.edgeCount} Links · ${summary.domainCount} Domains</h2>
        </div>
        <div class="dossier-header-actions">
          <button id="btn-export-graph" class="btn-chip">EXPORT JSON</button>
          <button id="btn-close-graph" class="btn-icon" aria-label="Close graph">✕</button>
        </div>
      </div>
      <div class="graph-canvas-wrap">
        <svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" role="img" aria-label="Cross-Domain Entity Graph">
          ${edgeSvg}
          ${nodeSvg}
        </svg>
      </div>
      <div id="graph-inspector" class="graph-inspector mono">
        CLICK ANY NODE TO INSPECT CORRELATION TELEMETRY
      </div>
    </div>
  `;

  modalEl.classList.add('visible');

  modalEl.querySelector('#btn-close-graph')?.addEventListener('click', () => {
    modalEl.classList.remove('visible');
  });

  modalEl.querySelector('#btn-export-graph')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(graph, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RONIN-ISR-GRAPH-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  const inspector = modalEl.querySelector('#graph-inspector');
  modalEl.querySelectorAll('.graph-node').forEach((g) => {
    g.addEventListener('click', () => {
      const node = nodes.find((n) => n.id === g.dataset.nodeId);
      if (node && inspector) {
        inspector.innerHTML = `<strong>[${esc(node.domain)}] ${esc(node.label)}</strong> · ${esc(node.detail)}`;
      }
    });
  });
}
