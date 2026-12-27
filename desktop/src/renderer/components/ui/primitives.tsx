import type * as React from 'react';
import { cn } from '@/lib/utils';

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'flex h-9 w-full rounded-lg border border-[#2a2f2a] bg-[#121412] px-3 py-1.5 text-sm text-[#f3f5f3] placeholder:text-[#697069] transition-colors focus:border-[#B9FA58]/70 focus:outline-none focus:ring-1 focus:ring-[#B9FA58]/40 disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'flex min-h-[110px] w-full rounded-lg border border-[#2a2f2a] bg-[#121412] px-3 py-2 text-sm text-[#f3f5f3] placeholder:text-[#697069] transition-colors focus:border-[#B9FA58]/70 focus:outline-none focus:ring-1 focus:ring-[#B9FA58]/40 disabled:opacity-50 resize-y',
        className,
      )}
      {...props}
    />
  );
}

export function Select({
  className,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'flex h-9 w-full rounded-lg border border-[#2a2f2a] bg-[#121412] px-3 py-1.5 text-sm text-[#f3f5f3] transition-colors focus:border-[#B9FA58]/70 focus:outline-none focus:ring-1 focus:ring-[#B9FA58]/40 disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export function Badge({
  className,
  variant = 'neutral',
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  variant?: 'neutral' | 'accent' | 'warning' | 'success';
}) {
  const styles: Record<string, string> = {
    neutral: 'bg-[#1c1f1c] text-[#b4bcb4] border-[#2a2f2a]',
    accent: 'bg-[#B9FA58]/12 text-[#B9FA58] border-[#B9FA58]/30',
    warning: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
    success: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
        styles[variant],
        className,
      )}
      {...props}
    />
  );
}

export function Card({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-xl border border-[#252925] bg-[#161816]',
        className,
      )}
      {...props}
    />
  );
}
