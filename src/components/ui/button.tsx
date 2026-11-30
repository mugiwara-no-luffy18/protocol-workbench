import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "press inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border font-medium disabled:pointer-events-none disabled:opacity-40 min-h-11 px-3 text-sm",
  {
    variants: {
      variant: {
        primary: "border-transparent bg-accent text-accent-fg hover:opacity-90",
        quiet: "border-border bg-elevated text-fg hover:border-muted",
        ghost: "border-border bg-transparent text-fg hover:bg-elevated",
      },
    },
    defaultVariants: { variant: "ghost" },
  },
);

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, asChild = false, type = "button", ...props }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant }), className)} type={type} {...props} />;
}
