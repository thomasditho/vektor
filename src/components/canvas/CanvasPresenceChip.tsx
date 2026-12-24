import { Users } from 'lucide-react';

export interface ActiveEditor {
  clientId: string;
  userName: string;
  updatedAt: number;
}

interface CanvasPresenceChipProps {
  editors: ActiveEditor[];
}

export function CanvasPresenceChip({ editors }: CanvasPresenceChipProps) {
  if (editors.length === 0) return null;
  const names = editors.map((e) => e.userName).join(', ');
  const label =
    editors.length === 1
      ? `${editors[0].userName} editando`
      : `${editors.length} pessoas editando`;

  return (
    <div
      title={`Editores ativos agora: ${names}`}
      className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-medium whitespace-nowrap shrink-0"
    >
      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
      <Users className="w-3.5 h-3.5 text-slate-500 shrink-0" />
      <span className="max-w-[160px] truncate">{label}</span>
    </div>
  );
}
