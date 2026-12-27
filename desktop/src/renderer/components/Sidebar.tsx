import { Clock, Home, Package, Settings } from 'lucide-react';
import { cn } from '@/lib/utils';

export type NavPage = 'inicio' | 'anuncios' | 'historial' | 'ajustes';

interface SidebarProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  selectedCount: number;
  reminderDue: boolean;
}

const NAV_ITEMS: Array<{ id: NavPage; label: string; icon: typeof Home }> = [
  { id: 'inicio', label: 'Inicio', icon: Home },
  { id: 'anuncios', label: 'Anuncios', icon: Package },
  { id: 'historial', label: 'Historial', icon: Clock },
  { id: 'ajustes', label: 'Ajustes', icon: Settings },
];

export function Sidebar({ activePage, onNavigate, selectedCount, reminderDue }: SidebarProps) {
  return (
    <aside className="flex w-[220px] shrink-0 flex-col justify-between border-r border-[#202420] bg-[#121312] px-3.5 py-5">
      <div>
        <div className="mb-7 px-2.5">
          <div className="text-[22px] font-bold tracking-[-0.04em] text-[#f3f5f3]">
            sellnoww<span className="text-[#B9FA58]">.</span>
          </div>
          <p className="mt-1 text-[11px] text-[#737b73]">
            Gestión local de anuncios
          </p>
        </div>

        <nav className="space-y-1" aria-label="Navegación principal">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={cn(
                  'flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors cursor-pointer',
                  isActive
                    ? 'bg-[#B9FA58]/12 text-[#B9FA58]'
                    : 'text-[#98a098] hover:bg-[#1a1d1a] hover:text-[#f3f5f3]',
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" strokeWidth={isActive ? 2.2 : 1.8} />
                  {item.label}
                </span>
                {item.id === 'anuncios' && selectedCount > 0 && (
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                      isActive ? 'bg-[#B9FA58] text-[#101110]' : 'bg-[#222622] text-[#c2c9c2]',
                    )}
                  >
                    {selectedCount}
                  </span>
                )}
                {item.id === 'inicio' && reminderDue && (
                  <span className="h-2 w-2 rounded-full bg-[#B9FA58]" aria-label="Recordatorio pendiente" />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="rounded-lg border border-[#222622] bg-[#161816] px-3 py-2.5">
        <div className="flex items-center gap-2 text-[11px] font-medium text-[#c2c9c2]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#737b73]" />
          Modo local
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-[#737b73]">
          Sin conexión API con Wallapop. Datos guardados en este equipo.
        </p>
      </div>
    </aside>
  );
}
