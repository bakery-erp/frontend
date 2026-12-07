'use client';

import React, { useState } from 'react';
import { AppDatePicker } from './AppDatePicker';
import { Button } from './ui/button';

export interface CollapsibleDateFilterProps {
  specificDate: string;
  fromDate: string;
  toDate: string;
  onSpecificDateChange: (val: string) => void;
  onFromDateChange: (val: string) => void;
  onToDateChange: (val: string) => void;
  onClear: () => void;
  className?: string;
}

export function CollapsibleDateFilter({
  specificDate,
  fromDate,
  toDate,
  onSpecificDateChange,
  onFromDateChange,
  onToDateChange,
  onClear,
  className = '',
}: CollapsibleDateFilterProps) {
  const [isOpen, setIsOpen] = useState(false);
  const hasActiveFilter = Boolean(specificDate || fromDate || toDate);

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border cursor-pointer whitespace-nowrap shrink-0 ${
          isOpen || hasActiveFilter
            ? 'bg-[#4A2E1B] text-white border-[#4A2E1B]'
            : 'bg-white text-[#4A2E1B] border-[#EDE4D5] hover:bg-[#FAF6F0]'
        }`}
        title="Filter by date"
      >
        <span>🔍</span> Filter
      </button>

      {isOpen && (
        <div className="mt-3 p-3.5 bg-white border border-[#EDE4D5] rounded-2xl shadow-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end w-full min-w-[280px] sm:min-w-[540px] relative z-30">
          <div>
            <label className="text-[11px] font-bold text-[#8C7361] block mb-1">Specific Date</label>
            <AppDatePicker
              value={specificDate}
              onChange={(val) => {
                onSpecificDateChange(val);
                if (val) {
                  onFromDateChange('');
                  onToDateChange('');
                }
              }}
              className="w-full h-9 text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-bold text-[#8C7361] block mb-1">From Date</label>
            <AppDatePicker
              value={fromDate}
              onChange={(val) => {
                onFromDateChange(val);
                if (val) onSpecificDateChange('');
              }}
              className="w-full h-9 text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] font-bold text-[#8C7361] block mb-1">To Date</label>
            <AppDatePicker
              value={toDate}
              onChange={(val) => {
                onToDateChange(val);
                if (val) onSpecificDateChange('');
              }}
              className="w-full h-9 text-xs"
            />
          </div>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full h-9 text-xs"
              onClick={onClear}
            >
              Clear Filters
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
