import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

interface DifficultyDrawerProps {
  label: string;
  labelId?: string;
  selectedLabel: string;
  children: ReactNode;
}

export function DifficultyDrawer({ label, labelId, selectedLabel, children }: DifficultyDrawerProps) {
  return (
    <details className="group rounded-lg border border-white/[0.08] bg-[#0D0E11]">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-[13px] transition-colors hover:bg-white/[0.05] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-emerald-500/60 [&::-webkit-details-marker]:hidden">
        <span id={labelId} className="font-medium text-zinc-200">{label}</span>
        <span className="flex items-center gap-2">
          <span className="text-[12px] font-medium text-emerald-300">{selectedLabel}</span>
          <ChevronDown aria-hidden="true" className="h-4 w-4 text-zinc-400 motion-safe:transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="border-t border-white/[0.06] p-3">
        {children}
      </div>
    </details>
  );
}
