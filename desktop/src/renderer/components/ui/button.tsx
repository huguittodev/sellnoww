import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B9FA58]/60 disabled:pointer-events-none disabled:opacity-40 cursor-pointer',
  {
    variants: {
      variant: {
        primary: 'bg-[#B9FA58] text-[#101110] hover:bg-[#c8fc79] font-semibold',
        secondary: 'bg-[#1c1f1c] text-[#f3f5f3] border border-[#2a2f2a] hover:bg-[#232723] hover:border-[#373d37]',
        ghost: 'text-[#98a098] hover:text-[#f3f5f3] hover:bg-[#1a1d1a]',
        danger: 'bg-[#2a1717] text-[#fca5a5] border border-[#522727] hover:bg-[#381d1d]',
        outline: 'border border-[#2a2f2a] bg-transparent text-[#f3f5f3] hover:bg-[#1a1d1a]',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 px-3 text-xs',
        lg: 'h-10 px-5 text-sm',
        icon: 'h-8 w-8',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
