import React from 'react';
import { Plus } from 'lucide-react';

interface FilterTabsProps {
  activeFilter: string;
  setActiveFilter: (filter: string) => void;
  unreadCount: number;
  requestCount?: number;
  customFilters: string[];
  onAddCategory: () => void;
}

export const FilterTabs: React.FC<FilterTabsProps> = ({
  activeFilter,
  setActiveFilter,
  unreadCount,
  requestCount = 0,
  customFilters,
  onAddCategory,
}) => {
  const tabs: Array<{ id: string; label: string; count?: number }> = [
    { id: 'all', label: 'All' },
    { id: 'unread', label: 'Unread', count: unreadCount },
    ...(requestCount > 0 || activeFilter === 'requests'
      ? [{ id: 'requests', label: 'Requests', count: requestCount }]
      : []),
    { id: 'favorites', label: 'Favorites' },
    { id: 'groups', label: 'Groups' },
    ...customFilters.map((f) => ({ id: `custom:${f}`, label: f })),
  ];

  return (
    <div className="flex items-center gap-2 px-4 pt-3 pb-3 overflow-x-auto no-scrollbar">
      {tabs.map((tab) => {
        const isActive = activeFilter === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveFilter(tab.id)}
            className={`h-9 px-4 rounded-full text-[13px] font-medium whitespace-nowrap shrink-0 flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366] ${
              isActive
                ? 'liquid-glass-green text-[#07130a] font-semibold'
                : 'liquid-glass-btn text-zinc-100'
            }`}
          >
            <span>{tab.label}</span>
            {tab.count !== undefined && tab.count > 0 && (
              <span
                className={`text-[12px] font-semibold tabular-nums ${
                  isActive ? 'text-[#07130a]' : 'text-[#25d366]'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}

      <button
        type="button"
        onClick={onAddCategory}
        aria-label="Add filter category"
        className="w-9 h-9 rounded-full liquid-glass-btn text-zinc-100 flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366]"
      >
        <Plus className="w-4 h-4" />
      </button>
    </div>
  );
};
