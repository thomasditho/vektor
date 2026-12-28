import { useState } from 'react';
import {
  BoxSelect,
  Eye,
  EyeOff,
  GitFork,
  Hand,
  LayoutGrid,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Route,
  Spline,
} from 'lucide-react';
import type { EdgeRoutingStyle } from '../shared/funnelMath.ts';
import type { FunnelNode, LeadRecord } from '../shared/types.ts';

interface PublicShareCanvasDockProps {
  tool: 'pan' | 'select';
  onChangeTool: (tool: 'pan' | 'select') => void;
  zoom: number;
  minZoom?: number;
  maxZoom?: number;
  onZoomChange: (next: number) => void;
  onFitView: () => void;
  onResetZoom: () => void;
  isAligned: boolean;
  onToggleAlign: () => void;
  hideBackEdges: boolean;
  onToggleHideBackEdges: () => void;
  backEdgesCount: number;
  leads: LeadRecord[];
  nodes: FunnelNode[];
  activeTraceKey: string | null;
  onSelectTrace: (trace: { kind: 'lead'; id: string } | { kind: 'node'; id: string } | null) => void;
  edgeRoutingStyle?: EdgeRoutingStyle;
  onToggleEdgeRouting?: () => void;
  happyPathOnly?: boolean;
  onToggleHappyPath?: () => void;
}

export function PublicShareCanvasDock({
  tool,
  onChangeTool,
  zoom,
  minZoom = 0.2,
  maxZoom = 1.8,
  onZoomChange,
  onFitView,
  onResetZoom,
  isAligned,
  onToggleAlign,
  hideBackEdges,
  onToggleHideBackEdges,
  backEdgesCount,
  leads,
  nodes,
  activeTraceKey,
  onSelectTrace,
  edgeRoutingStyle = 'orthogonal',
  onToggleEdgeRouting,
  happyPathOnly = false,
  onToggleHappyPath,
}: PublicShareCanvasDockProps) {
  const [pickerOpen, setPickerOpen] = useState(false);

  return (
    <div
      data-share-card="true"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute bottom-4 left-4 z-20 flex items-center gap-1 bg-[#18181B]/95 backdrop-blur-md border border-[#CBD5E1]/25 rounded-xl p-1 shadow-2xl max-w-[calc(100%-2rem)] overflow-visible"
    >
      <button
        type="button"
        onClick={() => onChangeTool('pan')}
        title="Arrastar tela (Pan)"
        className={`p-1.5 rounded-lg cursor-pointer transition-colors shrink-0 ${
          tool === 'pan'
            ? 'bg-white text-[#09090B]'
            : 'text-[#94A3B8] hover:text-white hover:bg-white/[0.08]'
        }`}
      >
        <Hand className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onChangeTool('select')}
        title="Modo inspeção (clique para ver detalhes da etapa)"
        className={`p-1.5 rounded-lg cursor-pointer transition-colors shrink-0 ${
          tool === 'select'
            ? 'bg-white text-[#09090B]'
            : 'text-[#94A3B8] hover:text-white hover:bg-white/[0.08]'
        }`}
      >
        <BoxSelect className="w-3.5 h-3.5" />
      </button>

      <div className="h-4 w-px bg-white/[0.12] mx-0.5 shrink-0" />

      <button
        type="button"
        onClick={() => onZoomChange(Math.max(minZoom, Number((zoom - 0.1).toFixed(2))))}
        title="Diminuir zoom"
        className="p-1.5 text-[#CBD5E1] hover:text-white hover:bg-white/[0.08] rounded cursor-pointer shrink-0"
      >
        <Minus className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={onResetZoom}
        title="Voltar para 100%"
        className="text-xs font-mono tabular-nums text-white px-1.5 min-w-[44px] text-center hover:bg-white/[0.08] rounded py-1 cursor-pointer shrink-0"
      >
        {Math.round(zoom * 100)}%
      </button>
      <button
        type="button"
        onClick={() => onZoomChange(Math.min(maxZoom, Number((zoom + 0.1).toFixed(2))))}
        title="Aumentar zoom"
        className="p-1.5 text-[#CBD5E1] hover:text-white hover:bg-white/[0.08] rounded cursor-pointer shrink-0"
      >
        <Plus className="w-3.5 h-3.5" />
      </button>

      <div className="h-4 w-px bg-white/[0.12] mx-0.5 shrink-0" />

      <button
        type="button"
        onClick={onFitView}
        title="Ajustar funil à tela"
        className="px-2 py-1 text-xs font-medium text-[#CBD5E1] hover:text-white hover:bg-white/[0.08] rounded flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
      >
        <Maximize2 className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Ajustar</span>
      </button>

      <button
        type="button"
        onClick={onToggleAlign}
        title={
          isAligned
            ? 'Voltar às posições originais salvas'
            : 'Reorganizar etapas em colunas limpas (somente nesta visualização)'
        }
        className={`px-2 py-1 text-xs font-medium rounded flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
          isAligned
            ? 'bg-white text-[#09090B] font-semibold'
            : 'text-[#D4D4D8] hover:text-white hover:bg-white/[0.08]'
        }`}
      >
        {isAligned ? <RotateCcw className="w-3.5 h-3.5" /> : <LayoutGrid className="w-3.5 h-3.5" />}
        <span className="hidden sm:inline">{isAligned ? 'Original' : 'Alinhar'}</span>
      </button>

      {onToggleEdgeRouting && (
        <button
          type="button"
          onClick={onToggleEdgeRouting}
          title={
            edgeRoutingStyle === 'orthogonal'
              ? 'Linhas em cotovelo (clique para curva suave)'
              : 'Linhas em curva suave (clique para cotovelo)'
          }
          className="px-2 py-1 text-xs font-medium text-[#D4D4D8] hover:text-white hover:bg-white/[0.08] rounded flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
        >
          <Spline className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">{edgeRoutingStyle === 'orthogonal' ? 'Cotovelo' : 'Curva'}</span>
        </button>
      )}

      {onToggleHappyPath && (
        <button
          type="button"
          onClick={onToggleHappyPath}
          title="Modo foco: destacar apenas o caminho principal"
          className={`px-2 py-1 text-xs font-medium rounded flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
            happyPathOnly
              ? 'bg-[#10B981] text-[#052E16] font-semibold'
              : 'text-[#D4D4D8] hover:text-white hover:bg-white/[0.08]'
          }`}
        >
          <GitFork className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Principal</span>
        </button>
      )}

      {backEdgesCount > 0 && (
        <button
          type="button"
          onClick={onToggleHideBackEdges}
          title={
            hideBackEdges
              ? 'Mostrar linhas de retorno e objeção'
              : 'Ocultar linhas de retorno/loop para leitura limpa'
          }
          className={`px-2 py-1 text-xs font-medium rounded flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
            hideBackEdges
              ? 'bg-white/15 text-white'
              : 'text-[#D4D4D8] hover:text-white hover:bg-white/[0.08]'
          }`}
        >
          {hideBackEdges ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span className="hidden md:inline">
            {hideBackEdges ? `Retornos (${backEdgesCount})` : 'Retornos'}
          </span>
        </button>
      )}

      <div className="h-4 w-px bg-white/[0.12] mx-0.5 shrink-0" />

      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => setPickerOpen((v) => !v)}
          title="Iluminar o caminho percorrido até uma etapa"
          className={`px-2 py-1 text-xs font-medium rounded flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
            activeTraceKey
              ? 'bg-[#F4F4F5] text-[#09090B] font-semibold'
              : 'text-[#D4D4D8] hover:text-white hover:bg-white/[0.08]'
          }`}
        >
          <Route className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Rastro Lead</span>
        </button>

        {pickerOpen && (
          <div
            className="absolute bottom-full right-0 sm:left-0 sm:right-auto mb-2 w-72 rounded-xl bg-[#18181B] border border-[#D4D4D8]/22 shadow-2xl p-2 z-50 space-y-1 max-h-72 overflow-y-auto"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-2 py-1 flex items-center justify-between text-[10.5px] font-semibold text-[#A1A1AA]">
              <span>Rastrear jornada no funil</span>
              {activeTraceKey && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectTrace(null);
                    setPickerOpen(false);
                  }}
                  className="text-rose-300 hover:underline cursor-pointer"
                >
                  Limpar
                </button>
              )}
            </div>

            {leads.length > 0 && (
              <div className="pb-1.5 border-b border-white/[0.08] space-y-0.5">
                <div className="px-2 pt-0.5 pb-1 text-[10px] text-[#71717A] font-medium">
                  Jornadas reais (anônimas)
                </div>
                {leads.map((lead) => {
                  const key = `lead:${lead.id}`;
                  const active = activeTraceKey === key;
                  const nodeName =
                    nodes.find((n) => n.id === lead.currentNodeId)?.label ?? 'Etapa';
                  return (
                    <button
                      key={lead.id}
                      type="button"
                      onClick={() => {
                        onSelectTrace(active ? null : { kind: 'lead', id: lead.id });
                        setPickerOpen(false);
                      }}
                      className={`w-full px-2 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#F4F4F5] text-[#09090B]'
                          : 'hover:bg-[#27272A] text-[#F4F4F5]'
                      }`}
                    >
                      <div className="text-[11.5px] font-semibold truncate">{lead.name}</div>
                      <div
                        className={`text-[10px] truncate ${
                          active ? 'text-[#52525B]' : 'text-[#A1A1AA]'
                        }`}
                      >
                        {nodeName}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="space-y-0.5">
              <div className="px-2 pt-1 pb-1 text-[10px] text-[#71717A] font-medium">
                {leads.length > 0 ? 'Simular caminho até etapa' : 'Simular percurso por etapa'}
              </div>
              {nodes.length === 0 ? (
                <div className="px-2 py-2 text-[11px] text-[#A1A1AA]">
                  Nenhuma etapa disponível neste fluxo.
                </div>
              ) : (
                nodes.map((node) => {
                  const key = `node:${node.id}`;
                  const active = activeTraceKey === key;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => {
                        onSelectTrace(active ? null : { kind: 'node', id: node.id });
                        setPickerOpen(false);
                      }}
                      className={`w-full px-2 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#F4F4F5] text-[#09090B]'
                          : 'hover:bg-[#27272A] text-[#F4F4F5]'
                      }`}
                    >
                      <div className="text-[11.5px] font-medium truncate">{node.label}</div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
